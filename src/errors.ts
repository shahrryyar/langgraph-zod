// src/errors.ts
// Rich, structured error types for validation failures across the library

import type { ValidationErrorDetail } from "./types";

/**
 * Base error for all langgraph-zod validation failures.
 * Extends native Error with structured diagnostic information.
 */
export class SchemaValidationError extends Error {
  public readonly code: string = "SCHEMA_VALIDATION_ERROR";
  public readonly details: ValidationErrorDetail[];
  public readonly timestamp: Date;

  constructor(
    message: string,
    details: ValidationErrorDetail[],
    options?: { cause?: Error }
  ) {
    super(message, options);
    this.name = "SchemaValidationError";
    this.details = details;
    this.timestamp = new Date();
  }

  /**
   * Format errors into a human-readable diagnostic string.
   */
  toDiagnostic(): string {
    const lines = [`SchemaValidationError: ${this.message}`, ""];
    for (const detail of this.details) {
      const path = detail.path.length > 0 ? detail.path.join(".") : "(root)";
      lines.push(`  ✗ [${path}] ${detail.message}`);
      if (detail.expected) lines.push(`    expected: ${detail.expected}`);
      if (detail.received) lines.push(`    received: ${detail.received}`);
    }
    return lines.join("\n");
  }

  /**
   * Serialize for structured logging / JSON APIs.
   */
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      timestamp: this.timestamp.toISOString(),
    };
  }
}

/**
 * Thrown when an input payload fails validation before graph.invoke().
 */
export class InputValidationError extends SchemaValidationError {
  public override readonly code = "INPUT_VALIDATION_ERROR";

  constructor(details: ValidationErrorDetail[], options?: { cause?: Error }) {
    super(
      `Input validation failed with ${details.length} error(s)`,
      details,
      options
    );
    this.name = "InputValidationError";
  }
}

/**
 * Thrown when a graph output fails validation after execution.
 */
export class OutputValidationError extends SchemaValidationError {
  public override readonly code = "OUTPUT_VALIDATION_ERROR";

  constructor(details: ValidationErrorDetail[], options?: { cause?: Error }) {
    super(
      `Output validation failed with ${details.length} error(s)`,
      details,
      options
    );
    this.name = "OutputValidationError";
  }
}

/**
 * Thrown when LLM output cannot be parsed or validated.
 */
export class LLMOutputError extends Error {
  public readonly code = "LLM_OUTPUT_ERROR";
  public readonly raw: string;
  public readonly attempts: number;
  public readonly parseErrors: Array<{ attempt: number; error: string }>;
  public readonly timestamp: Date;

  constructor(
    raw: string,
    attempts: number,
    parseErrors: Array<{ attempt: number; error: string }>,
    options?: { cause?: Error }
  ) {
    super(
      `Failed to parse LLM output after ${attempts} attempt(s)`,
      options
    );
    this.name = "LLMOutputError";
    this.raw = raw;
    this.attempts = attempts;
    this.parseErrors = parseErrors;
    this.timestamp = new Date();
  }

  toDiagnostic(): string {
    const lines = [
      `LLMOutputError: ${this.message}`,
      `  Raw output (first 200 chars): ${this.raw.slice(0, 200)}`,
      "",
    ];
    for (const e of this.parseErrors) {
      lines.push(`  Attempt ${e.attempt}: ${e.error}`);
    }
    return lines.join("\n");
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      raw: this.raw,
      attempts: this.attempts,
      parseErrors: this.parseErrors,
      timestamp: this.timestamp.toISOString(),
    };
  }
}

/**
 * Thrown when a streaming event/chunk fails validation and the stream is
 * configured with `onInvalid: "throw"` instead of the default drop policy.
 */
export class StreamValidationError extends SchemaValidationError {
  public override readonly code = "STREAM_VALIDATION_ERROR";
  public readonly eventName?: string;

  constructor(
    eventName: string | undefined,
    details: ValidationErrorDetail[],
    options?: { cause?: Error }
  ) {
    super(
      `Stream event validation failed${eventName ? ` for "${eventName}"` : ""} with ${details.length} error(s)`,
      details,
      options
    );
    this.name = "StreamValidationError";
    this.eventName = eventName;
  }
}

/**
 * Thrown when a schema registry operation fails (e.g. duplicate name+version).
 */
export class RegistryError extends Error {
  public readonly code = "REGISTRY_ERROR";

  constructor(message: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = "RegistryError";
  }
}

/**
 * Thrown when a middleware pipeline encounters an error.
 */
export class MiddlewareError extends Error {
  public readonly code = "MIDDLEWARE_ERROR";
  public readonly nodeName: string;
  public readonly direction: "pre" | "post";

  constructor(
    nodeName: string,
    direction: "pre" | "post",
    message: string,
    options?: { cause?: Error }
  ) {
    super(message, options);
    this.name = "MiddlewareError";
    this.nodeName = nodeName;
    this.direction = direction;
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      nodeName: this.nodeName,
      direction: this.direction,
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Convert a ZodError into our structured ValidationErrorDetail format.
 */
export function zodErrorToDetails(
  zodError: { issues: Array<{ path: (string | number)[]; message: string; code: string; expected?: unknown; received?: unknown }> }
): ValidationErrorDetail[] {
  return zodError.issues.map((issue) => ({
    path: issue.path,
    message: issue.message,
    code: issue.code,
    expected: issue.expected !== undefined ? String(issue.expected) : undefined,
    received: issue.received !== undefined ? String(issue.received) : undefined,
  }));
}
