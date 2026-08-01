// src/telemetry/logger.ts
// Structured logger formatters for SchemaValidationError.
// Pino and Winston compatible, with no hard dependency on either library.

import { SchemaValidationError } from "../errors";
import { firstFailedKey } from "./otel";

/** Flat, structured representation of a validation error for log pipelines. */
export interface ValidationErrorLogObject {
  name: string;
  code: string;
  message: string;
  timestamp?: string;
  errorCount?: number;
  failedKey?: string;
  failedPaths?: string[];
  details?: unknown[];
}

/**
 * Convert any error into a structured log object. SchemaValidationError
 * instances get flattened validation diagnostics (errorCount, failedKey,
 * failedPaths); other errors degrade to name/message/stack.
 */
export function validationErrorToLogObject(
  error: unknown
): ValidationErrorLogObject {
  if (error instanceof SchemaValidationError) {
    return {
      name: error.name,
      code: error.code,
      message: error.message,
      timestamp: error.timestamp.toISOString(),
      errorCount: error.details.length,
      failedKey: firstFailedKey(error.details),
      failedPaths: error.details.map((d) =>
        d.path.length > 0 ? d.path.join(".") : "(root)"
      ),
      details: error.details,
    };
  }
  if (error instanceof Error) {
    return {
      name: error.name,
      code: (error as { code?: string }).code ?? "ERROR",
      message: error.message,
    };
  }
  return { name: "UnknownError", code: "ERROR", message: String(error) };
}

/**
 * Pino-compatible error serializer.
 *
 * @example
 * ```ts
 * import pino from "pino";
 * const logger = pino({
 *   serializers: { err: pinoValidationErrorSerializer },
 * });
 * ```
 */
export function pinoValidationErrorSerializer(error: unknown): ValidationErrorLogObject {
  return validationErrorToLogObject(error);
}

/** Structural subset of a Winston log info object. */
export interface WinstonLogInfo {
  level: string;
  message: string;
  error?: unknown;
  err?: unknown;
  [key: string]: unknown;
}

/** Winston log info enriched with flattened validation fields. */
export type WinstonFormattedInfo<T extends WinstonLogInfo = WinstonLogInfo> = T & {
  code?: string;
  errorCount?: number;
  failedKey?: string;
  validation?: ValidationErrorLogObject;
};

/**
 * Winston-compatible format transform. Wrap with Winston's `format()`:
 *
 * @example
 * ```ts
 * import winston from "winston";
 * const validationFormat = winston.format(winstonValidationErrorFormat);
 * const logger = winston.createLogger({
 *   format: winston.format.combine(validationFormat(), winston.format.json()),
 * });
 * ```
 */
export function winstonValidationErrorFormat<T extends WinstonLogInfo>(
  info: T
): WinstonFormattedInfo<T> {
  const error = info.error ?? info.err;
  if (error === undefined || error === null) return info;
  const logObject = validationErrorToLogObject(error);
  return {
    ...info,
    code: logObject.code,
    errorCount: logObject.errorCount,
    failedKey: logObject.failedKey,
    validation: logObject,
  };
}
