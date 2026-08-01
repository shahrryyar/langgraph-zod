// src/telemetry/otel.ts
// OpenTelemetry hook integration for validation observability.
// Uses structural interfaces so `@opentelemetry/api` is an optional peer —
// pass real OTel tracer/meter objects or lightweight test doubles.

import { SchemaValidationError } from "../errors";
import type { ValidationErrorDetail } from "../types";

// ---------------------------------------------------------------------------
// Structural OpenTelemetry interfaces (subset of @opentelemetry/api)
// ---------------------------------------------------------------------------

export interface OtelSpanLike {
  setAttribute(key: string, value: unknown): void;
  setStatus?(status: { code: number; message?: string }): void;
  recordException?(error: unknown): void;
  end(): void;
}

export interface OtelTracerLike {
  startSpan(name: string, options?: { attributes?: Record<string, unknown> }): OtelSpanLike;
}

export interface OtelCounterLike {
  add(value: number, attributes?: Record<string, unknown>): void;
}

export interface OtelHistogramLike {
  record(value: number, attributes?: Record<string, unknown>): void;
}

export interface OtelMeterLike {
  createCounter(name: string, options?: Record<string, unknown>): OtelCounterLike;
  createHistogram(name: string, options?: Record<string, unknown>): OtelHistogramLike;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const TELEMETRY_SPAN_NAME = "langgraph_zod.validation";

export const TELEMETRY_METRICS = {
  TOTAL: "langgraph_zod.validation.total",
  FAILURES: "langgraph_zod.validation.failures",
  DURATION: "langgraph_zod.validation.duration_ms",
} as const;

/** Standard attribute names emitted on validation spans & metrics. */
export const TelemetryAttributes = {
  ERROR_COUNT: "validation.error_count",
  FAILED_KEY: "channel.failed_key",
  SUCCESS: "validation.success",
  DURATION_MS: "validation.duration_ms",
  OPERATION: "validation.operation",
} as const;

// ---------------------------------------------------------------------------
// Telemetry factory
// ---------------------------------------------------------------------------

export interface ValidationTelemetryOptions {
  tracer?: OtelTracerLike;
  meter?: OtelMeterLike;
  /** Added as `service.name` attribute to every span/metric. */
  serviceName?: string;
  /** Clock override for testing (defaults to performance.now / Date.now). */
  now?: () => number;
}

export interface RecordValidationEvent {
  operation?: string;
  durationMs: number;
  success: boolean;
  errorCount?: number;
  failedKey?: string;
  attributes?: Record<string, unknown>;
}

export interface ValidationTelemetry {
  /** Emit a span + metrics for a single validation operation. */
  recordValidation(event: RecordValidationEvent): void;
  /**
   * Run `fn`, timing it and recording success/failure telemetry.
   * Thrown SchemaValidationErrors are recorded with `validation.error_count`
   * and `channel.failed_key` attributes, then re-thrown.
   */
  traceValidation<T>(
    operation: string,
    fn: () => T,
    attributes?: Record<string, unknown>
  ): T;
}

/** Extract the first failing channel path from structured error details. */
export function firstFailedKey(details: ValidationErrorDetail[]): string | undefined {
  const first = details[0];
  if (!first) return undefined;
  return first.path.length > 0 ? first.path.join(".") : "(root)";
}

/**
 * Create a validation telemetry emitter. With no tracer/meter provided it
 * degrades to a zero-cost no-op (still times and invokes `fn`).
 */
export function createValidationTelemetry(
  options: ValidationTelemetryOptions = {}
): ValidationTelemetry {
  const now =
    options.now ??
    (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));

  const baseAttributes: Record<string, unknown> = {};
  if (options.serviceName) baseAttributes["service.name"] = options.serviceName;

  const totalCounter = options.meter?.createCounter(TELEMETRY_METRICS.TOTAL);
  const failureCounter = options.meter?.createCounter(TELEMETRY_METRICS.FAILURES);
  const durationHistogram = options.meter?.createHistogram(TELEMETRY_METRICS.DURATION, {
    unit: "ms",
  });

  const recordValidation = (event: RecordValidationEvent): void => {
    const attributes: Record<string, unknown> = {
      ...baseAttributes,
      ...event.attributes,
      [TelemetryAttributes.SUCCESS]: event.success,
      [TelemetryAttributes.DURATION_MS]: event.durationMs,
    };
    if (event.operation) attributes[TelemetryAttributes.OPERATION] = event.operation;
    if (event.errorCount !== undefined) {
      attributes[TelemetryAttributes.ERROR_COUNT] = event.errorCount;
    }
    if (event.failedKey) attributes[TelemetryAttributes.FAILED_KEY] = event.failedKey;

    const span = options.tracer?.startSpan(TELEMETRY_SPAN_NAME, { attributes });
    try {
      if (span) {
        for (const [key, value] of Object.entries(attributes)) {
          span.setAttribute(key, value);
        }
        if (!event.success) {
          span.setStatus?.({ code: 2, message: "validation failed" });
        }
      }
      totalCounter?.add(1, attributes);
      if (!event.success) failureCounter?.add(1, attributes);
      durationHistogram?.record(event.durationMs, attributes);
    } finally {
      span?.end();
    }
  };

  const traceValidation = <T,>(
    operation: string,
    fn: () => T,
    attributes?: Record<string, unknown>
  ): T => {
    const start = now();
    try {
      const result = fn();
      // Support ValidationResult-shaped returns ({ success: false, errors }).
      const asResult = result as { success?: boolean; errors?: ValidationErrorDetail[] };
      if (
        asResult &&
        typeof asResult === "object" &&
        asResult.success === false &&
        Array.isArray(asResult.errors)
      ) {
        recordValidation({
          operation,
          durationMs: now() - start,
          success: false,
          errorCount: asResult.errors.length,
          failedKey: firstFailedKey(asResult.errors),
          attributes,
        });
        return result;
      }
      recordValidation({
        operation,
        durationMs: now() - start,
        success: true,
        attributes,
      });
      return result;
    } catch (error) {
      let errorCount: number | undefined;
      let failedKey: string | undefined;
      if (error instanceof SchemaValidationError) {
        errorCount = error.details.length;
        failedKey = firstFailedKey(error.details);
      }
      recordValidation({
        operation,
        durationMs: now() - start,
        success: false,
        errorCount,
        failedKey,
        attributes,
      });
      throw error;
    }
  };

  return { recordValidation, traceValidation };
}
