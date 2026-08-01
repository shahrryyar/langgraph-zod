// src/__tests__/telemetry.test.ts
// OpenTelemetry hooks + structured logger formatter tests.
import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  createValidationTelemetry,
  firstFailedKey,
  TelemetryAttributes,
  TELEMETRY_SPAN_NAME,
  TELEMETRY_METRICS,
  type OtelTracerLike,
  type OtelMeterLike,
} from "../telemetry/otel";
import {
  validationErrorToLogObject,
  pinoValidationErrorSerializer,
  winstonValidationErrorFormat,
} from "../telemetry/logger";
import { InputValidationError, SchemaValidationError } from "../errors";

interface RecordedSpan {
  name: string;
  attributes?: Record<string, unknown>;
  setAttributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: unknown[];
  ended: boolean;
}

function makeOtelMocks() {
  const spans: RecordedSpan[] = [];
  const tracer: OtelTracerLike = {
    startSpan: (name, options) => {
      const span: RecordedSpan = {
        name,
        attributes: options?.attributes,
        setAttributes: {},
        status: undefined,
        exceptions: [],
        ended: false,
      };
      spans.push(span);
      return {
        setAttribute: (k, v) => {
          span.setAttributes[k] = v;
        },
        setStatus: (s) => {
          span.status = s;
        },
        recordException: (e) => {
          span.exceptions.push(e);
        },
        end: () => {
          span.ended = true;
        },
      };
    },
  };

  const counters: Array<{ name: string; adds: Array<{ value: number; attributes?: Record<string, unknown> }> }> = [];
  const histograms: Array<{ name: string; records: Array<{ value: number; attributes?: Record<string, unknown> }> }> = [];
  const meter: OtelMeterLike = {
    createCounter: (name) => {
      const c = { name, adds: [] as Array<{ value: number; attributes?: Record<string, unknown> }> };
      counters.push(c);
      return { add: (value: number, attributes?: Record<string, unknown>) => void c.adds.push({ value, attributes }) };
    },
    createHistogram: (name) => {
      const h = { name, records: [] as Array<{ value: number; attributes?: Record<string, unknown> }> };
      histograms.push(h);
      return { record: (value: number, attributes?: Record<string, unknown>) => void h.records.push({ value, attributes }) };
    },
  };

  return { spans, tracer, counters, histograms, meter };
}

describe("createValidationTelemetry", () => {
  it("emits a span, counter, and histogram for successful validation", () => {
    const { spans, tracer, counters, histograms, meter } = makeOtelMocks();
    const telemetry = createValidationTelemetry({ tracer, meter, serviceName: "agent-svc" });

    telemetry.recordValidation({ operation: "input", durationMs: 3.2, success: true });

    expect(spans).toHaveLength(1);
    expect(spans[0].name).toBe(TELEMETRY_SPAN_NAME);
    expect(spans[0].ended).toBe(true);
    expect(spans[0].setAttributes[TelemetryAttributes.SUCCESS]).toBe(true);
    expect(spans[0].setAttributes[TelemetryAttributes.DURATION_MS]).toBe(3.2);
    expect(spans[0].setAttributes[TelemetryAttributes.OPERATION]).toBe("input");
    expect(spans[0].setAttributes["service.name"]).toBe("agent-svc");

    const total = counters.find((c) => c.name === TELEMETRY_METRICS.TOTAL);
    const failures = counters.find((c) => c.name === TELEMETRY_METRICS.FAILURES);
    expect(total?.adds).toHaveLength(1);
    expect(failures?.adds).toHaveLength(0);

    const duration = histograms.find((h) => h.name === TELEMETRY_METRICS.DURATION);
    expect(duration?.records[0].value).toBe(3.2);
  });

  it("emits error attributes and failure counter on failed validation", () => {
    const { spans, tracer, counters, meter } = makeOtelMocks();
    const telemetry = createValidationTelemetry({ tracer, meter });

    telemetry.recordValidation({
      operation: "output",
      durationMs: 1.1,
      success: false,
      errorCount: 2,
      failedKey: "user.name",
    });

    expect(spans[0].setAttributes[TelemetryAttributes.ERROR_COUNT]).toBe(2);
    expect(spans[0].setAttributes[TelemetryAttributes.FAILED_KEY]).toBe("user.name");
    expect(spans[0].status?.code).toBe(2);

    const failures = counters.find((c) => c.name === TELEMETRY_METRICS.FAILURES);
    expect(failures?.adds).toHaveLength(1);
    expect(failures?.adds[0].attributes?.[TelemetryAttributes.FAILED_KEY]).toBe("user.name");
  });

  it("traceValidation times and records successful executions", () => {
    const { spans, tracer, histograms, meter } = makeOtelMocks();
    let clock = 100;
    const telemetry = createValidationTelemetry({ tracer, meter, now: () => (clock += 5) });

    const out = telemetry.traceValidation("validateInput", () => "result");
    expect(out).toBe("result");

    const duration = histograms.find((h) => h.name === TELEMETRY_METRICS.DURATION);
    expect(duration?.records[0].value).toBe(5);
    expect(spans[0].setAttributes[TelemetryAttributes.SUCCESS]).toBe(true);
  });

  it("traceValidation records ValidationResult-shaped failures", () => {
    const { spans, tracer, counters, meter } = makeOtelMocks();
    const telemetry = createValidationTelemetry({ tracer, meter });

    const schema = z.object({ name: z.string() });
    const result = telemetry.traceValidation("parse", () => {
      const parsed = schema.safeParse({ name: 1 });
      return {
        success: parsed.success,
        errors: parsed.success
          ? undefined
          : parsed.error.issues.map((i) => ({
              path: i.path,
              message: i.message,
              code: i.code,
            })),
      };
    });

    expect(result.success).toBe(false);
    expect(spans[0].setAttributes[TelemetryAttributes.ERROR_COUNT]).toBe(1);
    expect(spans[0].setAttributes[TelemetryAttributes.FAILED_KEY]).toBe("name");
    const failures = counters.find((c) => c.name === TELEMETRY_METRICS.FAILURES);
    expect(failures?.adds).toHaveLength(1);
  });

  it("traceValidation records and rethrows SchemaValidationError", () => {
    const { spans, tracer, meter } = makeOtelMocks();
    const telemetry = createValidationTelemetry({ tracer, meter });
    const error = new InputValidationError([
      { path: ["user", "name"], message: "Required", code: "invalid_type" },
    ]);

    expect(() =>
      telemetry.traceValidation("invoke", () => {
        throw error;
      })
    ).toThrow(InputValidationError);

    expect(spans[0].setAttributes[TelemetryAttributes.ERROR_COUNT]).toBe(1);
    expect(spans[0].setAttributes[TelemetryAttributes.FAILED_KEY]).toBe("user.name");
  });

  it("traceValidation records generic errors without error_count", () => {
    const { spans, tracer, counters, meter } = makeOtelMocks();
    const telemetry = createValidationTelemetry({ tracer, meter });

    expect(() =>
      telemetry.traceValidation("invoke", () => {
        throw new Error("boom");
      })
    ).toThrow("boom");

    expect(spans[0].setAttributes[TelemetryAttributes.SUCCESS]).toBe(false);
    expect(spans[0].setAttributes[TelemetryAttributes.ERROR_COUNT]).toBeUndefined();
    const failures = counters.find((c) => c.name === TELEMETRY_METRICS.FAILURES);
    expect(failures?.adds).toHaveLength(1);
  });

  it("degrades to a working no-op without tracer or meter", () => {
    const telemetry = createValidationTelemetry();
    expect(telemetry.traceValidation("op", () => 42)).toBe(42);
    expect(() =>
      telemetry.recordValidation({ durationMs: 1, success: true })
    ).not.toThrow();
  });
});

describe("firstFailedKey", () => {
  it("joins the first error path", () => {
    expect(
      firstFailedKey([{ path: ["user", "name"], message: "m", code: "c" }])
    ).toBe("user.name");
  });

  it("returns (root) for empty paths and undefined for no details", () => {
    expect(firstFailedKey([{ path: [], message: "m", code: "c" }])).toBe("(root)");
    expect(firstFailedKey([])).toBeUndefined();
  });
});

describe("structured logger formatters", () => {
  const details = [
    { path: ["query"], message: "Required", code: "invalid_type" },
    { path: ["options", "limit"], message: "Too big", code: "too_big" },
  ];
  const error = new InputValidationError(details);

  it("validationErrorToLogObject flattens SchemaValidationError", () => {
    const obj = validationErrorToLogObject(error);
    expect(obj.name).toBe("InputValidationError");
    expect(obj.code).toBe("INPUT_VALIDATION_ERROR");
    expect(obj.errorCount).toBe(2);
    expect(obj.failedKey).toBe("query");
    expect(obj.failedPaths).toEqual(["query", "options.limit"]);
    expect(obj.details).toEqual(details);
    expect(obj.timestamp).toBeTypeOf("string");
  });

  it("validationErrorToLogObject degrades for generic errors and non-errors", () => {
    expect(validationErrorToLogObject(new Error("x"))).toMatchObject({
      name: "Error",
      code: "ERROR",
      message: "x",
    });
    expect(validationErrorToLogObject(42)).toMatchObject({
      name: "UnknownError",
      message: "42",
    });
  });

  it("pinoValidationErrorSerializer produces the structured shape", () => {
    const obj = pinoValidationErrorSerializer(error);
    expect(obj.code).toBe("INPUT_VALIDATION_ERROR");
    expect(obj.errorCount).toBe(2);
  });

  it("winstonValidationErrorFormat enriches info objects carrying an error", () => {
    const info = { level: "error", message: "validation failed", error };
    const out = winstonValidationErrorFormat(info);
    expect(out.level).toBe("error");
    expect(out.code).toBe("INPUT_VALIDATION_ERROR");
    expect(out.errorCount).toBe(2);
    expect(out.failedKey).toBe("query");
    expect((out.validation as { name: string }).name).toBe("InputValidationError");
  });

  it("winstonValidationErrorFormat passes through info without errors", () => {
    const info = { level: "info", message: "all good" };
    expect(winstonValidationErrorFormat(info)).toBe(info);
  });

  it("winstonValidationErrorFormat supports the err alias", () => {
    const info = { level: "error", message: "m", err: error };
    const out = winstonValidationErrorFormat(info);
    expect(out.errorCount).toBe(2);
  });
});
