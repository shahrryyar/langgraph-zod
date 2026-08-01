// src/adapters/streaming.ts
// Streaming HTTP adapters (Server-Sent Events) for graph.streamEvents() sources

import type { z } from "zod";
import type { DerivedSchemas } from "../types";
import {
  serializeSSEEvent,
  createChunkValidator,
  defaultStreamEventSchemas,
  type InvalidStreamEventInfo,
} from "../streaming/sse-parser";

/** An event object as emitted by LangGraph `graph.streamEvents()`. */
export interface StreamEventObject {
  event: string;
  data?: unknown;
  name?: string;
  run_id?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Structural interface for graphs that support event streaming. */
export interface StreamEventsCapable {
  streamEvents(
    input: Record<string, unknown>,
    config?: Record<string, unknown>
  ): AsyncIterable<StreamEventObject>;
}

/** A streaming source: a streamEvents-capable graph or an async-iterable factory. */
export type StreamEventSource =
  | StreamEventsCapable
  | ((input: Record<string, unknown>) => AsyncIterable<StreamEventObject>);

export interface StreamHandlerOptions {
  /** Graph with `streamEvents()` or a factory returning an event async iterable. */
  graph: StreamEventSource;
  /** Optional derived schemas used to validate the inbound request payload. */
  schemas?: DerivedSchemas;
  /** Per-event data-payload schemas. Defaults to `defaultStreamEventSchemas`. */
  eventSchemas?: Record<string, z.ZodTypeAny>;
  /** Optional config forwarded to `graph.streamEvents(input, config)`. */
  streamConfig?: Record<string, unknown>;
  /** Called for every dropped (invalid/malformed) event. */
  onInvalidEvent?: (info: InvalidStreamEventInfo) => void;
  /** Policy for events with no matching schema. Default: "pass". */
  unknownEventPolicy?: "pass" | "drop";
  /** Custom error formatter for pre-stream HTTP failures. */
  formatError?: (error: unknown) => { status: number; body: Record<string, unknown> };
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
};

function resolveEventSource(
  source: StreamEventSource,
  input: Record<string, unknown>,
  config?: Record<string, unknown>
): AsyncIterable<StreamEventObject> {
  if (typeof source === "function") return source(input);
  if (source && typeof source.streamEvents === "function") {
    return source.streamEvents(input, config);
  }
  throw new Error(
    "Provided graph does not support streaming: expected a streamEvents(input) method or an async-iterable factory function."
  );
}

function eventToFrame(evt: StreamEventObject): string {
  const { event, data, ...rest } = evt;
  return serializeSSEEvent({ event, data: data !== undefined ? data : rest });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates a Next.js App Router POST handler that streams validated agent
 * events as Server-Sent Events.
 *
 * The response body is a pull-based `ReadableStream`, so backpressure from
 * slow clients naturally throttles event production.
 *
 * @example
 * ```ts
 * // app/api/agent/stream/route.ts
 * import { createNextStreamHandler } from "langgraph-zod/adapters";
 *
 * export const { POST } = createNextStreamHandler({
 *   graph: compiledGraph,
 *   schemas: graphSchemas,
 * });
 * ```
 */
export function createNextStreamHandler(options: StreamHandlerOptions) {
  const eventSchemas = options.eventSchemas ?? defaultStreamEventSchemas;

  const POST = async (request: Request): Promise<Response> => {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return Response.json(
        { success: false, error: "Invalid JSON payload" },
        { status: 400 }
      );
    }

    if (options.schemas) {
      const validation = options.schemas.validateInput(body);
      if (!validation.success) {
        return Response.json(
          { success: false, errors: validation.errors },
          { status: 422 }
        );
      }
      body = validation.data as Record<string, unknown>;
    }

    let source: AsyncIterable<StreamEventObject>;
    try {
      source = resolveEventSource(options.graph, body, options.streamConfig);
    } catch (error) {
      if (options.formatError) {
        const formatted = options.formatError(error);
        return Response.json(formatted.body, { status: formatted.status });
      }
      return Response.json(
        { success: false, error: errorMessage(error) },
        { status: 500 }
      );
    }

    const validate = createChunkValidator<StreamEventObject>(eventSchemas, {
      onInvalidEvent: options.onInvalidEvent,
      unknownEventPolicy: options.unknownEventPolicy,
    });
    const iterator = source[Symbol.asyncIterator]();
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          // Skip dropped events without consuming more than one pull.
          for (;;) {
            const { done, value } = await iterator.next();
            if (done) {
              controller.close();
              return;
            }
            const result = validate(value);
            if (!result.valid) continue;
            controller.enqueue(encoder.encode(eventToFrame(result.chunk)));
            return;
          }
        } catch (error) {
          try {
            controller.enqueue(
              encoder.encode(
                serializeSSEEvent({
                  event: "error",
                  data: { message: errorMessage(error) },
                })
              )
            );
          } finally {
            controller.close();
          }
        }
      },
      async cancel() {
        await iterator.return?.();
      },
    });

    return new Response(stream, { status: 200, headers: SSE_HEADERS });
  };

  return { POST };
}

/** Structural subset of Hono's SSE stream writer (from `streamSSE()`). */
export interface HonoSSEWriterLike {
  writeSSE(message: { event?: string; data: string; id?: string }): Promise<void>;
  onAbort?(callback: () => void): void;
}

/** Structural subset of the Hono context needed by the stream handler. */
export interface HonoStreamContextLike {
  req: { json(): Promise<unknown> };
}

/**
 * Creates a Hono streaming handler for use inside `streamSSE()`.
 *
 * @example
 * ```ts
 * import { streamSSE } from "hono/streaming";
 *
 * const handler = createHonoStreamHandler({ graph: compiledGraph, schemas });
 * app.post("/stream", (c) => streamSSE(c, (stream) => handler(c, stream)));
 * ```
 */
export function createHonoStreamHandler(options: StreamHandlerOptions) {
  const eventSchemas = options.eventSchemas ?? defaultStreamEventSchemas;

  return async (
    c: HonoStreamContextLike,
    stream: HonoSSEWriterLike
  ): Promise<void> => {
    // Register the abort hook immediately so client disconnects are always
    // observed, even when the request fails validation before streaming.
    let iterator: AsyncIterator<StreamEventObject> | undefined;
    stream.onAbort?.(() => {
      void iterator?.return?.();
    });

    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ message: "Invalid JSON payload" }),
      });
      return;
    }

    if (options.schemas) {
      const validation = options.schemas.validateInput(body);
      if (!validation.success) {
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ errors: validation.errors }),
        });
        return;
      }
      body = validation.data as Record<string, unknown>;
    }

    const validate = createChunkValidator<StreamEventObject>(eventSchemas, {
      onInvalidEvent: options.onInvalidEvent,
      unknownEventPolicy: options.unknownEventPolicy,
    });

    try {
      const source = resolveEventSource(options.graph, body, options.streamConfig);
      iterator = source[Symbol.asyncIterator]();
      for (;;) {
        const { done, value } = await iterator.next();
        if (done) break;
        const result = validate(value);
        if (!result.valid) continue;
        const { event, data, ...rest } = result.chunk;
        await stream.writeSSE({
          event,
          data: JSON.stringify(data !== undefined ? data : rest),
        });
      }
    } catch (error) {
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ message: errorMessage(error) }),
      });
    }
  };
}
