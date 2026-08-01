// src/__tests__/universal.test.ts
// Framework-agnostic AgentBoundary + Vercel AI SDK adapter tests.
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import {
  AgentBoundary,
  createAgentBoundary,
} from "../agent-boundary";
import {
  createValidatedTool,
  validateStreamTextParams,
  createVercelStreamTransformer,
  wrapStreamText,
  type VercelStreamPart,
} from "../adapters/vercel-ai";
import {
  InputValidationError,
  OutputValidationError,
} from "../errors";
import type { InvalidStreamEventInfo } from "../streaming/sse-parser";

describe("AgentBoundary.wrapAsyncFn", () => {
  const boundary = new AgentBoundary({
    inputSchema: z.object({ prompt: z.string(), temperature: z.number().default(0.7) }),
    outputSchema: z.object({ text: z.string() }),
  });

  it("passes parsed input (with defaults) and validated output", async () => {
    const fn = vi.fn(async (input: { prompt: string; temperature: number }) => ({
      text: `echo:${input.prompt}`,
    }));
    const wrapped = boundary.wrapAsyncFn(fn);
    const res = await wrapped({ prompt: "hi" });
    expect(res).toEqual({ text: "echo:hi" });
    expect(fn).toHaveBeenCalledWith({ prompt: "hi", temperature: 0.7 });
  });

  it("throws InputValidationError on invalid input (strict default)", async () => {
    const fn = vi.fn(async () => ({ text: "x" }));
    const wrapped = boundary.wrapAsyncFn(fn);
    await expect(wrapped({ temperature: 1 } as any)).rejects.toBeInstanceOf(
      InputValidationError
    );
    expect(fn).not.toHaveBeenCalled();
  });

  it("throws OutputValidationError on invalid output", async () => {
    const wrapped = boundary.wrapAsyncFn(async () => ({ wrong: true }) as any);
    await expect(wrapped({ prompt: "x" })).rejects.toBeInstanceOf(OutputValidationError);
  });

  it("non-strict mode reports errors and proceeds with raw values", async () => {
    const onInputError = vi.fn();
    const onOutputError = vi.fn();
    const loose = new AgentBoundary({
      inputSchema: z.object({ prompt: z.string() }),
      outputSchema: z.object({ text: z.string() }),
      strict: false,
      onInputError,
      onOutputError,
    });
    const res = await loose.wrapAsyncFn(async (input: any) => ({
      text: String(input?.prompt ?? "none"),
    }))({ wrong: 1 } as any);
    expect(res).toEqual({ text: "none" });
    expect(onInputError).toHaveBeenCalledOnce();
    expect(onInputError.mock.calls[0][0]).toBeInstanceOf(InputValidationError);

    const raw = await loose.wrapAsyncFn(async () => ({ bad: 1 }) as any)({ prompt: "ok" });
    expect(raw).toEqual({ bad: 1 });
    expect(onOutputError).toHaveBeenCalledOnce();
  });

  it("exposes schemas and non-throwing validators", () => {
    const b = createAgentBoundary({
      inputSchema: z.string(),
      outputSchema: z.number(),
    });
    expect(b.inputSchema).toBeDefined();
    expect(b.outputSchema).toBeDefined();
    expect(b.validateInput("ok").success).toBe(true);
    expect(b.validateInput(1).success).toBe(false);
    expect(b.validateOutput(5).success).toBe(true);
    expect(b.validateOutput("x").success).toBe(false);
  });
});

describe("AgentBoundary.wrapGenerator / wrapStream", () => {
  const boundary = new AgentBoundary({
    inputSchema: z.object({ n: z.number() }),
    outputSchema: z.object({ i: z.number() }),
  });

  async function* counter(input: { n: number }) {
    for (let i = 0; i < input.n; i++) yield { i };
  }

  it("validates input and every yielded chunk", async () => {
    const wrapped = boundary.wrapGenerator(counter);
    const collected: Array<{ i: number }> = [];
    for await (const c of wrapped({ n: 3 })) collected.push(c);
    expect(collected).toEqual([{ i: 0 }, { i: 1 }, { i: 2 }]);
  });

  it("throws on invalid generator input (fail-fast at call time)", () => {
    const wrapped = boundary.wrapGenerator(counter);
    expect(() => wrapped({ n: "x" } as any)).toThrow(InputValidationError);
  });

  it("throws OutputValidationError on an invalid chunk in strict mode", async () => {
    async function* bad() {
      yield { i: 0 };
      yield { i: "nope" } as any;
    }
    const wrapped = boundary.wrapGenerator(() => bad());
    const iter = wrapped({ n: 2 });
    await iter.next();
    await expect(iter.next()).rejects.toBeInstanceOf(OutputValidationError);
  });

  it("skips invalid chunks when skipInvalidChunks is set", async () => {
    const onOutputError = vi.fn();
    const skipping = new AgentBoundary({
      inputSchema: z.object({ n: z.number() }),
      outputSchema: z.object({ i: z.number() }),
      skipInvalidChunks: true,
      onOutputError,
    });
    async function* bad() {
      yield { i: 0 };
      yield { i: "nope" } as any;
      yield { i: 2 };
    }
    const wrapped = skipping.wrapGenerator(() => bad());
    const collected: Array<{ i: number }> = [];
    for await (const c of wrapped({ n: 3 })) collected.push(c);
    expect(collected).toEqual([{ i: 0 }, { i: 2 }]);
    expect(onOutputError).toHaveBeenCalledOnce();
  });

  it("accepts an existing async generator instance", async () => {
    const gen = boundary.wrapGenerator(counter({ n: 2 }));
    const collected: Array<{ i: number }> = [];
    for await (const c of gen) collected.push(c);
    expect(collected).toEqual([{ i: 0 }, { i: 1 }]);
  });

  it("wrapStream validates any async iterable's chunks", async () => {
    async function* parts() {
      yield { i: 5 };
    }
    const collected: Array<{ i: number }> = [];
    for await (const c of boundary.wrapStream(parts())) collected.push(c);
    expect(collected).toEqual([{ i: 5 }]);
  });
});

describe("Vercel AI SDK adapter", () => {
  describe("createValidatedTool", () => {
    const execute = vi.fn(async (args: { city: string }) => ({
      temp: 72,
      city: args.city,
    }));

    it("executes with validated arguments", async () => {
      const tool = createValidatedTool({
        description: "Get weather",
        parameters: z.object({ city: z.string() }),
        execute,
        outputSchema: z.object({ temp: z.number(), city: z.string() }),
      });
      await expect(tool.execute({ city: "Paris" })).resolves.toEqual({
        temp: 72,
        city: "Paris",
      });
      expect(tool.description).toBe("Get weather");
      expect(tool.parameters).toBeDefined();
    });

    it("throws InputValidationError on invalid tool arguments", async () => {
      const tool = createValidatedTool({
        parameters: z.object({ city: z.string() }),
        execute,
      });
      await expect(tool.execute({ city: 42 })).rejects.toBeInstanceOf(InputValidationError);
      expect(execute).not.toHaveBeenCalledWith({ city: 42 });
    });

    it("enforces outputSchema on tool results", async () => {
      const tool = createValidatedTool({
        parameters: z.object({}),
        execute: async () => ({ nope: 1 }),
        outputSchema: z.object({ temp: z.number() }),
      });
      await expect(tool.execute({})).rejects.toBeInstanceOf(OutputValidationError);
    });

    it("non-strict tools report errors but still execute", async () => {
      const onInputError = vi.fn();
      const tool = createValidatedTool({
        parameters: z.object({ city: z.string() }),
        execute: async (args: any) => args,
        strict: false,
        onInputError,
      });
      await expect(tool.execute({ city: 1 })).resolves.toEqual({ city: 1 });
      expect(onInputError).toHaveBeenCalledOnce();
    });
  });

  describe("validateStreamTextParams", () => {
    const schema = z.object({ model: z.string(), prompt: z.string() });

    it("returns parsed params when valid", () => {
      expect(validateStreamTextParams(schema, { model: "m", prompt: "p" })).toEqual({
        model: "m",
        prompt: "p",
      });
    });

    it("throws InputValidationError when invalid", () => {
      expect(() => validateStreamTextParams(schema, { model: "m" })).toThrow(
        InputValidationError
      );
    });
  });

  describe("createVercelStreamTransformer", () => {
    it("validates parts by their type discriminator and drops invalid ones", async () => {
      const invalid: InvalidStreamEventInfo[] = [];
      const transformer = createVercelStreamTransformer(
        { "text-delta": z.object({ textDelta: z.string() }).passthrough() },
        { onInvalidEvent: (i) => invalid.push(i) }
      );
      const writer = transformer.writable.getWriter();
      const reader = transformer.readable.getReader();

      const done = (async () => {
        const parts: VercelStreamPart[] = [];
        for (;;) {
          const { value, done: isDone } = await reader.read();
          if (isDone) break;
          parts.push(value);
        }
        return parts;
      })();

      await writer.write({ type: "text-delta", textDelta: "hi" });
      await writer.write({ type: "text-delta", textDelta: 42 });
      await writer.write({ type: "finish", finishReason: "stop" });
      await writer.close();

      const parts = await done;
      expect(parts).toHaveLength(2);
      expect(parts[0]).toMatchObject({ type: "text-delta", textDelta: "hi" });
      expect(parts[1]).toMatchObject({ type: "finish" });
      expect(invalid).toHaveLength(1);
      expect(invalid[0].event).toBe("text-delta");
      expect(invalid[0].reason).toBe("schema");
    });
  });

  describe("wrapStreamText", () => {
    it("validates params and wraps fullStream with part validation", async () => {
      const invalid: InvalidStreamEventInfo[] = [];
      const streamText = vi.fn(async (_params: { prompt: string }) => ({
        fullStream: (async function* (): AsyncGenerator<VercelStreamPart> {
          yield { type: "text-delta", textDelta: "a" };
          yield { type: "text-delta", textDelta: 7 };
          yield { type: "finish", finishReason: "stop" };
        })(),
      }));

      const wrapped = wrapStreamText(streamText, {
        inputSchema: z.object({ prompt: z.string() }),
        partSchemas: { "text-delta": z.object({ textDelta: z.string() }).passthrough() },
        onInvalidEvent: (i) => invalid.push(i),
      });

      const result = await wrapped({ prompt: "hi" });
      const parts: VercelStreamPart[] = [];
      for await (const p of result.fullStream!) parts.push(p);
      expect(parts.map((p) => p.type)).toEqual(["text-delta", "finish"]);
      expect(invalid).toHaveLength(1);

      await expect(wrapped({ prompt: 1 } as any)).rejects.toBeInstanceOf(
        InputValidationError
      );
    });

    it("passes results through untouched when no partSchemas are given", async () => {
      const fullStream = (async function* (): AsyncGenerator<VercelStreamPart> {
        yield { type: "anything", value: 1 };
      })();
      const streamText = async () => ({ fullStream });
      const wrapped = wrapStreamText(streamText, {});
      const result = await wrapped({});
      expect(result.fullStream).toBe(fullStream);
    });
  });
});
