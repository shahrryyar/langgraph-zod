// src/streaming/sse-parser.ts
// Incremental Server-Sent Events (SSE) parsing & zero-overhead Zod validation.
//
// Validators are pre-bound into a Map at construction time so per-chunk work
// is a single lookup + safeParse call (<1ms per chunk by design).

import { z } from "zod";
import { zodErrorToDetails, StreamValidationError } from "../errors";
import type { ValidationErrorDetail } from "../types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A parsed SSE frame. `event` defaults to "message" per the SSE spec. */
export interface SSEEvent {
  event: string;
  data: string;
  id?: string;
  retry?: number;
}

/** Diagnostic emitted whenever an event is dropped or rejected. */
export interface InvalidStreamEventInfo {
  event?: string;
  reason: "schema" | "json" | "unknown_event";
  errors?: ValidationErrorDetail[];
  raw?: unknown;
  error?: string;
}

export interface StreamValidationOptions {
  /** Called for every dropped/rejected event (malformed JSON, schema mismatch). */
  onInvalidEvent?: (info: InvalidStreamEventInfo) => void;
  /** Policy for events with no matching schema. Default: "pass". */
  unknownEventPolicy?: "pass" | "drop";
  /** "drop" (default) skips invalid chunks; "throw" raises StreamValidationError. */
  onInvalid?: "drop" | "throw";
  /** JSON.parse the `data` payload before validation (SSE wire mode). Default: true. */
  parseJson?: boolean;
}

export interface ChunkValidationOptions extends Omit<StreamValidationOptions, "parseJson"> {
  /** Discriminator field used to match chunks to schemas. Default: "event". */
  discriminator?: string;
}

// ---------------------------------------------------------------------------
// Incremental SSE parser
// ---------------------------------------------------------------------------

/**
 * Spec-tolerant incremental SSE parser. Feed arbitrary string chunks and
 * receive complete frames; partial frames are buffered across `feed()` calls.
 * Handles LF / CRLF / CR line endings, multi-line `data:` fields, comments
 * (`:` heartbeat lines), `id:` and `retry:` fields.
 */
export class SSEParser {
  private buffer = "";
  private dataLines: string[] = [];
  private eventType = "";
  private eventId: string | undefined;
  private retryValue: number | undefined;

  feed(chunk: string): SSEEvent[] {
    this.buffer += chunk;
    const events: SSEEvent[] = [];
    const buf = this.buffer;
    const len = buf.length;
    let start = 0;
    let i = 0;

    while (i < len) {
      const code = buf.charCodeAt(i);
      if (code === 10 /* \n */) {
        const evt = this.processLine(buf.slice(start, i));
        if (evt) events.push(evt);
        i += 1;
        start = i;
      } else if (code === 13 /* \r */) {
        // A trailing \r might be half of a CRLF pair split across chunks.
        if (i + 1 === len) break;
        const evt = this.processLine(buf.slice(start, i));
        if (evt) events.push(evt);
        i += buf.charCodeAt(i + 1) === 10 ? 2 : 1;
        start = i;
      } else {
        i += 1;
      }
    }

    this.buffer = buf.slice(start);
    return events;
  }

  /** Flush any buffered partial frame (call at end-of-stream). */
  flush(): SSEEvent[] {
    const events: SSEEvent[] = [];
    if (this.buffer.length > 0) {
      const evt = this.processLine(this.buffer);
      if (evt) events.push(evt);
      this.buffer = "";
    }
    const trailing = this.dispatch();
    if (trailing) events.push(trailing);
    return events;
  }

  private processLine(line: string): SSEEvent | null {
    if (line === "") return this.dispatch();
    if (line.charCodeAt(0) === 58 /* : */) return null; // comment / heartbeat

    const colon = line.indexOf(":");
    let field: string;
    let value: string;
    if (colon === -1) {
      field = line;
      value = "";
    } else {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.charCodeAt(0) === 32 /* space */) value = value.slice(1);
    }

    switch (field) {
      case "data":
        this.dataLines.push(value);
        break;
      case "event":
        this.eventType = value;
        break;
      case "id":
        if (!value.includes("\0")) this.eventId = value;
        break;
      case "retry": {
        const n = Number.parseInt(value, 10);
        if (Number.isFinite(n)) this.retryValue = n;
        break;
      }
      default:
        break; // unknown fields are ignored per spec
    }
    return null;
  }

  private dispatch(): SSEEvent | null {
    if (this.dataLines.length === 0) return null;
    const evt: SSEEvent = {
      event: this.eventType || "message",
      data: this.dataLines.join("\n"),
      id: this.eventId,
      retry: this.retryValue,
    };
    this.dataLines = [];
    this.eventType = "";
    this.retryValue = undefined;
    return evt;
  }
}

/** Serialize a frame back to SSE wire format. */
export function serializeSSEEvent(evt: { event?: string; data: unknown; id?: string }): string {
  let out = "";
  if (evt.event) out += `event: ${evt.event}\n`;
  if (evt.id !== undefined) out += `id: ${evt.id}\n`;
  const data = typeof evt.data === "string" ? evt.data : JSON.stringify(evt.data);
  for (const line of String(data).split(/\r\n|\r|\n/)) {
    out += `data: ${line}\n`;
  }
  return out + "\n";
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

/**
 * Create a validator for raw SSE frames (wire format).
 * Returns the re-serialized frame on success, or `null` when dropped.
 */
export function createEventValidator(
  eventSchemas: Record<string, z.ZodTypeAny>,
  options: StreamValidationOptions = {}
): (evt: SSEEvent) => string | null {
  const validators = new Map<string, z.ZodTypeAny>(Object.entries(eventSchemas));
  const parseJson = options.parseJson !== false;
  const unknownPolicy = options.unknownEventPolicy ?? "pass";

  return (evt: SSEEvent): string | null => {
    const schema = validators.get(evt.event);

    if (!schema) {
      if (unknownPolicy === "drop") {
        options.onInvalidEvent?.({ event: evt.event, reason: "unknown_event", raw: evt.data });
        return null;
      }
      return serializeSSEEvent({ event: evt.event, id: evt.id, data: evt.data });
    }

    let payload: unknown = evt.data;
    if (parseJson) {
      try {
        payload = JSON.parse(evt.data);
      } catch (error) {
        options.onInvalidEvent?.({
          event: evt.event,
          reason: "json",
          raw: evt.data,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    }

    const result = schema.safeParse(payload);
    if (!result.success) {
      options.onInvalidEvent?.({
        event: evt.event,
        reason: "schema",
        errors: zodErrorToDetails(result.error),
        raw: payload,
      });
      return null;
    }

    return serializeSSEEvent({ event: evt.event, id: evt.id, data: result.data });
  };
}

/**
 * Create a `TransformStream<string, string>` that parses inbound SSE wire
 * text, validates each frame's data payload against the matching Zod schema,
 * and re-emits only valid frames. Malformed/invalid frames are dropped (and
 * reported via `onInvalidEvent`) so downstream consumers never see them.
 */
export function createSSEStreamTransformer(
  eventSchemas: Record<string, z.ZodTypeAny>,
  options: StreamValidationOptions = {}
): TransformStream<string, string> {
  const parser = new SSEParser();
  const validate = createEventValidator(eventSchemas, options);

  return new TransformStream<string, string>({
    transform(chunk, controller) {
      for (const evt of parser.feed(chunk)) {
        const frame = validate(evt);
        if (frame !== null) controller.enqueue(frame);
      }
    },
    flush(controller) {
      for (const evt of parser.flush()) {
        const frame = validate(evt);
        if (frame !== null) controller.enqueue(frame);
      }
    },
  });
}

/**
 * Generic chunk validator for object-mode streams (e.g. LangGraph
 * `streamEvents()` objects or Vercel AI SDK `fullStream` parts).
 *
 * Chunks are matched to schemas via a discriminator field ("event" for
 * LangGraph, "type" for Vercel). When the chunk has a `data` property, only
 * that payload is validated and the validated value is merged back into the
 * chunk; otherwise the whole chunk is validated.
 */
export function createChunkValidator<C extends Record<string, any>>(
  chunkSchemas: Record<string, z.ZodTypeAny>,
  options: ChunkValidationOptions = {}
): (chunk: C) => { valid: true; chunk: C } | { valid: false } {
  const key = options.discriminator ?? "event";
  const validators = new Map<string, z.ZodTypeAny>(Object.entries(chunkSchemas));
  const unknownPolicy = options.unknownEventPolicy ?? "pass";
  const onInvalid = options.onInvalid ?? "drop";

  const fail = (info: InvalidStreamEventInfo): { valid: false } => {
    options.onInvalidEvent?.(info);
    if (onInvalid === "throw") {
      throw new StreamValidationError(info.event, info.errors ?? []);
    }
    return { valid: false };
  };

  return (chunk: C) => {
    const type = typeof chunk?.[key] === "string" ? (chunk[key] as string) : undefined;
    const schema = type !== undefined ? validators.get(type) : undefined;

    if (!schema) {
      if (type !== undefined && unknownPolicy === "drop") {
        return fail({ event: type, reason: "unknown_event", raw: chunk });
      }
      return { valid: true, chunk };
    }

    const hasDataField = chunk !== null && typeof chunk === "object" && "data" in chunk;
    const payload = hasDataField ? chunk.data : chunk;
    const result = schema.safeParse(payload);

    if (!result.success) {
      return fail({
        event: type,
        reason: "schema",
        errors: zodErrorToDetails(result.error),
        raw: chunk,
      });
    }

    if (hasDataField) {
      return { valid: true, chunk: { ...chunk, data: result.data } };
    }
    return { valid: true, chunk: result.data as C };
  };
}

/**
 * Wrap an async iterable of event objects (e.g. `graph.streamEvents()`) and
 * yield only schema-valid events. Invalid events are dropped (default) or
 * raise `StreamValidationError` with `onInvalid: "throw"`.
 */
export async function* validateEventStream<E extends Record<string, any>>(
  source: AsyncIterable<E>,
  eventSchemas: Record<string, z.ZodTypeAny>,
  options: ChunkValidationOptions = {}
): AsyncGenerator<E, void, unknown> {
  const validate = createChunkValidator<E>(eventSchemas, options);
  for await (const chunk of source) {
    const result = validate(chunk);
    if (result.valid) yield result.chunk;
  }
}

// ---------------------------------------------------------------------------
// Built-in LangGraph streamEvents() schemas
// ---------------------------------------------------------------------------

/**
 * Baseline data-payload schemas for common LangGraph `streamEvents()` event
 * types. Payloads use `.passthrough()` so extra LangChain serialization
 * fields are preserved. Override with your own strict schemas as needed.
 */
export const defaultStreamEventSchemas: Record<string, z.ZodTypeAny> = {
  on_chat_model_stream: z.object({ chunk: z.any() }).passthrough(),
  on_tool_start: z.object({ input: z.any().optional() }).passthrough(),
  on_tool_end: z.object({ output: z.any().optional() }).passthrough(),
  on_chain_end: z.object({ output: z.any().optional() }).passthrough(),
};
