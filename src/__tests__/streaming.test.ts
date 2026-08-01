// src/__tests__/streaming.test.ts
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import {
  SSEParser,
  serializeSSEEvent,
  createEventValidator,
  createSSEStreamTransformer,
  createChunkValidator,
  validateEventStream,
  defaultStreamEventSchemas,
  type SSEEvent,
  type InvalidStreamEventInfo,
} from "../streaming/sse-parser";
import {
  createNextStreamHandler,
  createHonoStreamHandler,
  type StreamEventObject,
} from "../adapters/streaming";
import { createGraphSchemas } from "../schemas";
import { StreamValidationError } from "../errors";

const eventSchemas = {
  on_chat_model_stream: z
    .object({ chunk: z.object({ content: z.string() }).passthrough() })
    .passthrough(),
  on_tool_end: z.object({ output: z.string() }).passthrough(),
};

async function* makeSource(events: StreamEventObject[]) {
  for (const e of events) yield e;
}

async function pushThrough(
  transformer: TransformStream<string, string>,
  chunks: string[]
): Promise<string> {
  const writer = transformer.writable.getWriter();
  const reader = transformer.readable.getReader();
  const done = (async () => {
    let out = "";
    for (;;) {
      const { value, done: isDone } = await reader.read();
      if (isDone) break;
      out += value;
    }
    return out;
  })();
  for (const c of chunks) await writer.write(c);
  await writer.close();
  return done;
}

describe("SSEParser", () => {
  it("parses a basic frame", () => {
    const parser = new SSEParser();
    const events = parser.feed("event: foo\ndata: bar\n\n");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: "foo", data: "bar" });
  });

  it("buffers partial frames across chunks", () => {
    const parser = new SSEParser();
    expect(parser.feed("event: foo\nda")).toHaveLength(0);
    const events = parser.feed("ta: bar\n\n");
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe("bar");
  });

  it("joins multi-line data fields", () => {
    const parser = new SSEParser();
    const events = parser.feed("data: line1\ndata: line2\n\n");
    expect(events[0].data).toBe("line1\nline2");
  });

  it("handles CRLF line endings", () => {
    const parser = new SSEParser();
    const events = parser.feed("event: a\r\ndata: x\r\n\r\n");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: "a", data: "x" });
  });

  it("handles a CR split across chunk boundaries", () => {
    const parser = new SSEParser();
    expect(parser.feed("data: x\r")).toHaveLength(0);
    const events = parser.feed("\n\n");
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe("x");
  });

  it("ignores comment / heartbeat lines", () => {
    const parser = new SSEParser();
    const events = parser.feed(": ping\n\nevent: a\ndata: x\n\n");
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe("a");
  });

  it("captures id and retry fields", () => {
    const parser = new SSEParser();
    const events = parser.feed("id: 7\nretry: 1000\nevent: a\ndata: x\n\n");
    expect(events[0].id).toBe("7");
    expect(events[0].retry).toBe(1000);
  });

  it("flush() emits a trailing frame without a blank line", () => {
    const parser = new SSEParser();
    expect(parser.feed("event: a\ndata: x")).toHaveLength(0);
    const events = parser.flush();
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe("x");
  });
});

describe("serializeSSEEvent", () => {
  it("serializes object data as JSON", () => {
    expect(serializeSSEEvent({ event: "a", data: { b: 1 } })).toBe(
      'event: a\ndata: {"b":1}\n\n'
    );
  });

  it("serializes multi-line string data into multiple data fields", () => {
    expect(serializeSSEEvent({ data: "l1\nl2" })).toBe("data: l1\ndata: l2\n\n");
  });

  it("includes id when provided", () => {
    expect(serializeSSEEvent({ event: "a", id: "9", data: "x" })).toBe(
      "event: a\nid: 9\ndata: x\n\n"
    );
  });
});

describe("createEventValidator", () => {
  it("passes and re-serializes valid events", () => {
    const validate = createEventValidator(eventSchemas);
    const out = validate({
      event: "on_chat_model_stream",
      data: JSON.stringify({ chunk: { content: "hi" } }),
    });
    expect(out).toBe(
      'event: on_chat_model_stream\ndata: {"chunk":{"content":"hi"}}\n\n'
    );
  });

  it("drops schema-invalid events and reports them", () => {
    const invalid: InvalidStreamEventInfo[] = [];
    const validate = createEventValidator(eventSchemas, { onInvalidEvent: (i) => invalid.push(i) });
    const out = validate({
      event: "on_chat_model_stream",
      data: JSON.stringify({ chunk: { content: 42 } }),
    });
    expect(out).toBeNull();
    expect(invalid).toHaveLength(1);
    expect(invalid[0].reason).toBe("schema");
    expect(invalid[0].errors?.length).toBeGreaterThan(0);
  });

  it("drops malformed JSON payloads", () => {
    const invalid: InvalidStreamEventInfo[] = [];
    const validate = createEventValidator(eventSchemas, { onInvalidEvent: (i) => invalid.push(i) });
    const out = validate({ event: "on_chat_model_stream", data: "{not json" });
    expect(out).toBeNull();
    expect(invalid[0].reason).toBe("json");
  });

  it("passes unknown events by default and drops them with policy 'drop'", () => {
    const passValidate = createEventValidator(eventSchemas);
    expect(passValidate({ event: "on_custom", data: "{}" })).not.toBeNull();

    const dropped: InvalidStreamEventInfo[] = [];
    const dropValidate = createEventValidator(eventSchemas, {
      unknownEventPolicy: "drop",
      onInvalidEvent: (i) => dropped.push(i),
    });
    expect(dropValidate({ event: "on_custom", data: "{}" })).toBeNull();
    expect(dropped[0].reason).toBe("unknown_event");
  });

  it("validates chunks with sub-millisecond average latency", () => {
    const validate = createEventValidator(eventSchemas);
    const evt: SSEEvent = {
      event: "on_chat_model_stream",
      data: JSON.stringify({ chunk: { content: "hello" } }),
    };
    validate(evt); // warmup
    const iterations = 2000;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) validate(evt);
    const avgMs = (performance.now() - start) / iterations;
    expect(avgMs).toBeLessThan(1);
  });
});

describe("createSSEStreamTransformer", () => {
  it("emits only valid frames end-to-end", async () => {
    const invalid: InvalidStreamEventInfo[] = [];
    const transformer = createSSEStreamTransformer(eventSchemas, {
      onInvalidEvent: (i) => invalid.push(i),
    });
    const out = await pushThrough(transformer, [
      'event: on_chat_model_stream\ndata: {"chunk":{"content":"a"}}\n\n',
      'event: on_chat_model_stream\ndata: {"chunk":{"content":42}}\n\n',
      'event: on_tool_end\ndata: {"output":"done"}\n\n',
    ]);
    expect(out).toContain('"content":"a"');
    expect(out).not.toContain("42");
    expect(out).toContain('"output":"done"');
    expect(invalid).toHaveLength(1);
  });

  it("handles frames split across chunks", async () => {
    const transformer = createSSEStreamTransformer(eventSchemas);
    const out = await pushThrough(transformer, [
      'event: on_chat_model_st',
      'ream\ndata: {"chunk":{"con',
      'tent":"split"}}\n\n',
    ]);
    expect(out).toContain('"content":"split"');
  });

  it("flushes a trailing partial frame on close", async () => {
    const transformer = createSSEStreamTransformer(eventSchemas);
    const out = await pushThrough(transformer, [
      'event: on_tool_end\ndata: {"output":"tail"}',
    ]);
    expect(out).toContain('"output":"tail"');
  });

  it("handles backpressure with a slow consumer without losing events", async () => {
    const transformer = createSSEStreamTransformer(eventSchemas);
    const writer = transformer.writable.getWriter();
    const reader = transformer.readable.getReader();

    const total = 500;
    const frame = (i: number) =>
      `event: on_chat_model_stream\ndata: {"chunk":{"content":"c${i}"}}\n\n`;

    // Do not await writes immediately: with default HWM=1 they would block
    // until the reader drains the queue — exactly the backpressure behavior
    // under test.
    const writes: Promise<void>[] = [];
    for (let i = 0; i < total; i++) writes.push(writer.write(frame(i)));

    let received = "";
    let frames = 0;
    while (frames < total) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value;
      frames = received.split("\n\n").filter((s) => s.length > 0).length;
      if (frames % 25 === 0) await new Promise((r) => setTimeout(r, 1)); // slow consumer
    }

    await Promise.all(writes);
    await writer.close();
    expect(frames).toBe(total);
    expect(received).toContain('"content":"c0"');
    expect(received).toContain('"content":"c499"');
  });
});

describe("validateEventStream / createChunkValidator", () => {
  it("drops invalid object-mode events by default", async () => {
    const invalid: InvalidStreamEventInfo[] = [];
    const source = makeSource([
      { event: "on_chat_model_stream", data: { chunk: { content: "ok" } } },
      { event: "on_chat_model_stream", data: { chunk: { content: 1 } } },
      { event: "on_unknown", data: { free: true } },
    ]);
    const collected: StreamEventObject[] = [];
    for await (const e of validateEventStream(source, eventSchemas, {
      onInvalidEvent: (i) => invalid.push(i),
    })) {
      collected.push(e);
    }
    expect(collected).toHaveLength(2);
    expect(collected[0].event).toBe("on_chat_model_stream");
    expect(collected[1].event).toBe("on_unknown");
    expect(invalid).toHaveLength(1);
  });

  it("throws StreamValidationError with onInvalid: 'throw'", async () => {
    const source = makeSource([
      { event: "on_chat_model_stream", data: { chunk: { content: 42 } } },
    ]);
    const gen = validateEventStream(source, eventSchemas, { onInvalid: "throw" });
    await expect(gen.next()).rejects.toBeInstanceOf(StreamValidationError);
  });

  it("validates whole chunks when there is no data field", () => {
    const validate = createChunkValidator(
      { ping: z.object({ type: z.literal("ping") }).passthrough() },
      {}
    );
    expect(validate({ type: "ping", at: 1 }).valid).toBe(true);
    expect(validate({ type: "ping", extra: 1 }).valid).toBe(true);
  });

  it("ships baseline schemas for common LangGraph events", () => {
    expect(defaultStreamEventSchemas.on_chat_model_stream).toBeDefined();
    expect(defaultStreamEventSchemas.on_tool_start).toBeDefined();
    expect(defaultStreamEventSchemas.on_tool_end).toBeDefined();
    expect(defaultStreamEventSchemas.on_chain_end).toBeDefined();
    const validate = createChunkValidator(defaultStreamEventSchemas);
    expect(
      validate({ event: "on_chat_model_stream", data: { chunk: { kwargs: {} } } }).valid
    ).toBe(true);
  });
});

describe("createNextStreamHandler", () => {
  const schemas = createGraphSchemas(
    { query: z.string() },
    { requiredInputKeys: ["query"] }
  );

  const events: StreamEventObject[] = [
    { event: "on_chat_model_stream", data: { chunk: { content: "Hello" } }, name: "model" },
    { event: "on_chat_model_stream", data: { chunk: { content: 42 } }, name: "model" },
    { event: "on_custom_event", data: { anything: true } },
  ];

  const graph = {
    streamEvents: vi.fn((_input: Record<string, unknown>) => makeSource(events)),
  };

  it("streams validated SSE frames with correct headers", async () => {
    const { POST } = createNextStreamHandler({ graph, schemas, eventSchemas });
    const res = await POST(
      new Request("http://localhost/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "hi" }),
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-cache");

    const text = await res.text();
    expect(text).toContain("event: on_chat_model_stream");
    expect(text).toContain('"content":"Hello"');
    expect(text).not.toContain("42");
    expect(text).toContain("event: on_custom_event"); // unknown events pass
    expect(graph.streamEvents).toHaveBeenCalledWith({ query: "hi" }, undefined);
  });

  it("returns 422 when the request payload fails input validation", async () => {
    const { POST } = createNextStreamHandler({ graph, schemas, eventSchemas });
    const res = await POST(
      new Request("http://localhost/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wrong: true }),
      })
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.success).toBe(false);
  });

  it("returns 400 on malformed JSON", async () => {
    const { POST } = createNextStreamHandler({ graph, schemas, eventSchemas });
    const res = await POST(
      new Request("http://localhost/api/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{oops",
      })
    );
    expect(res.status).toBe(400);
  });

  it("supports a plain async-iterable factory as the source", async () => {
    const { POST } = createNextStreamHandler({
      graph: () => makeSource([{ event: "on_tool_end", data: { output: "done" } }]),
      eventSchemas,
    });
    const res = await POST(
      new Request("http://localhost/api/stream", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"output":"done"');
  });

  it("emits an error frame when the source fails mid-stream", async () => {
    const failing = () =>
      (async function* (): AsyncGenerator<StreamEventObject> {
        yield { event: "on_tool_end", data: { output: "ok" } };
        throw new Error("boom");
      })();
    const { POST } = createNextStreamHandler({ graph: failing, eventSchemas });
    const res = await POST(
      new Request("http://localhost/api/stream", { method: "POST", body: JSON.stringify({}) })
    );
    const text = await res.text();
    expect(text).toContain('"output":"ok"');
    expect(text).toContain("event: error");
    expect(text).toContain("boom");
  });
});

describe("createHonoStreamHandler", () => {
  const schemas = createGraphSchemas(
    { query: z.string() },
    { requiredInputKeys: ["query"] }
  );

  function makeStream() {
    const writes: Array<{ event?: string; data: string; id?: string }> = [];
    let abortCb: (() => void) | undefined;
    return {
      writes,
      getAbort: () => abortCb,
      stream: {
        writeSSE: async (m: { event?: string; data: string; id?: string }) => {
          writes.push(m);
        },
        onAbort: (cb: () => void) => {
          abortCb = cb;
        },
      },
    };
  }

  it("writes validated SSE messages and drops invalid ones", async () => {
    const { writes, stream } = makeStream();
    const graph = {
      streamEvents: () =>
        makeSource([
          { event: "on_chat_model_stream", data: { chunk: { content: "hi" } } },
          { event: "on_chat_model_stream", data: { chunk: { content: 9 } } },
        ]),
    };
    const handler = createHonoStreamHandler({ graph, schemas, eventSchemas });
    await handler({ req: { json: async () => ({ query: "q" }) } }, stream);

    expect(writes).toHaveLength(1);
    expect(writes[0].event).toBe("on_chat_model_stream");
    expect(JSON.parse(writes[0].data)).toEqual({ chunk: { content: "hi" } });
  });

  it("writes an error frame on invalid input and registers onAbort", async () => {
    const { writes, stream, getAbort } = makeStream();
    const graph = { streamEvents: () => makeSource([]) };
    const handler = createHonoStreamHandler({ graph, schemas, eventSchemas });
    await handler({ req: { json: async () => ({ bad: true }) } }, stream);

    expect(writes).toHaveLength(1);
    expect(writes[0].event).toBe("error");
    expect(JSON.parse(writes[0].data).errors).toBeDefined();
    expect(getAbort()).toBeTypeOf("function");
  });

  it("writes an error frame when the source throws mid-stream", async () => {
    const { writes, stream } = makeStream();
    const graph = {
      streamEvents: () =>
        (async function* (): AsyncGenerator<StreamEventObject> {
          throw new Error("stream exploded");
        })(),
    };
    const handler = createHonoStreamHandler({ graph, schemas, eventSchemas });
    await handler({ req: { json: async () => ({ query: "q" }) } }, stream);
    expect(writes[0].event).toBe("error");
    expect(JSON.parse(writes[0].data).message).toBe("stream exploded");
  });
});
