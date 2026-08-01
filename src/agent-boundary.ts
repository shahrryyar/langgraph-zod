// src/agent-boundary.ts
// Framework-agnostic runtime validation boundary for any async agent.
// Works with LangGraph, Vercel AI SDK, AutoGen TS, or plain async functions /
// async generators — no dependency on any agent framework.

import { z } from "zod";
import {
  InputValidationError,
  OutputValidationError,
  zodErrorToDetails,
} from "./errors";
import type { ValidationResult } from "./types";

export interface AgentBoundaryOptions<
  TInput extends z.ZodTypeAny,
  TOutput extends z.ZodTypeAny
> {
  /** Schema every inbound payload must satisfy. */
  inputSchema: TInput;
  /** Schema every outbound result (or yielded chunk) must satisfy. */
  outputSchema: TOutput;
  /**
   * When true (default), validation failures throw InputValidationError /
   * OutputValidationError. When false, failures are reported via the
   * onInputError / onOutputError callbacks and execution proceeds with the
   * original (unvalidated) value.
   */
  strict?: boolean;
  onInputError?: (error: InputValidationError) => void;
  onOutputError?: (error: OutputValidationError) => void;
  /**
   * Generator-only: when true, invalid chunks are silently skipped instead
   * of throwing — even in strict mode. Useful for best-effort UI streams.
   */
  skipInvalidChunks?: boolean;
}

/**
 * Universal validation boundary for any agent-like callable.
 *
 * @example
 * ```ts
 * const boundary = new AgentBoundary({
 *   inputSchema: z.object({ prompt: z.string() }),
 *   outputSchema: z.object({ text: z.string() }),
 * });
 *
 * const run = boundary.wrapAsyncFn(async (input) => myAgent(input));
 * const stream = boundary.wrapGenerator(async function* (input) { ... });
 * ```
 */
export class AgentBoundary<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny
> {
  public readonly inputSchema: TInput;
  public readonly outputSchema: TOutput;

  constructor(
    private readonly options: AgentBoundaryOptions<TInput, TOutput>
  ) {
    this.inputSchema = options.inputSchema;
    this.outputSchema = options.outputSchema;
  }

  private get strict(): boolean {
    return this.options.strict !== false;
  }

  /** Validate an inbound payload; never throws. */
  public validateInput(data: unknown): ValidationResult<z.infer<TInput>> {
    const result = this.inputSchema.safeParse(data);
    if (!result.success) {
      return { success: false, errors: zodErrorToDetails(result.error) };
    }
    return { success: true, data: result.data };
  }

  /** Validate an outbound payload; never throws. */
  public validateOutput(data: unknown): ValidationResult<z.infer<TOutput>> {
    const result = this.outputSchema.safeParse(data);
    if (!result.success) {
      return { success: false, errors: zodErrorToDetails(result.error) };
    }
    return { success: true, data: result.data };
  }

  private handleInput(data: unknown): unknown {
    const validation = this.validateInput(data);
    if (validation.success) return validation.data;
    const error = new InputValidationError(validation.errors ?? []);
    this.options.onInputError?.(error);
    if (this.strict) throw error;
    return data;
  }

  private handleOutput(data: unknown): unknown {
    const validation = this.validateOutput(data);
    if (validation.success) return validation.data;
    const error = new OutputValidationError(validation.errors ?? []);
    this.options.onOutputError?.(error);
    if (this.strict) throw error;
    return data;
  }

  /**
   * Wrap an async function: validates its first argument against the input
   * schema and its return value against the output schema. Accepts the
   * pre-parse input type (`z.input`), so fields with `.default()` may be
   * omitted by callers.
   */
  public wrapAsyncFn<TRest extends unknown[], TResult>(
    fn: (input: z.infer<TInput>, ...rest: TRest) => Promise<TResult>
  ): (input: z.input<TInput>, ...rest: TRest) => Promise<TResult> {
    return async (input: z.input<TInput>, ...rest: TRest): Promise<TResult> => {
      const validatedInput = this.handleInput(input) as z.infer<TInput>;
      const result = await fn(validatedInput, ...rest);
      return this.handleOutput(result) as TResult;
    };
  }

  /**
   * Wrap an async generator *function*: validates its first argument, then
   * validates every yielded chunk against the output schema.
   */
  public wrapGenerator<TRest extends unknown[], TYield>(
    fn: (input: z.infer<TInput>, ...rest: TRest) => AsyncGenerator<TYield>
  ): (input: z.input<TInput>, ...rest: TRest) => AsyncGenerator<TYield>;
  /**
   * Wrap an existing async generator: validates every yielded chunk.
   */
  public wrapGenerator<TYield>(
    generator: AsyncGenerator<TYield>
  ): AsyncGenerator<TYield>;
  public wrapGenerator(arg: unknown): unknown {
    if (typeof arg === "function") {
      const fn = arg as (
        input: unknown,
        ...rest: unknown[]
      ) => AsyncGenerator<unknown>;
      // Plain (non-async) wrapper: input validation fails fast at call time
      // and the returned value is directly an AsyncGenerator.
      return (input: unknown, ...rest: unknown[]) => {
        const validatedInput = this.handleInput(input);
        return this.wrapChunks(fn(validatedInput, ...rest));
      };
    }
    return this.wrapChunks(arg as AsyncGenerator<unknown>);
  }

  /**
   * Wrap any async iterable (e.g. a Vercel AI SDK `fullStream`) so every
   * chunk is validated against the output schema.
   */
  public wrapStream<TYield>(source: AsyncIterable<TYield>): AsyncGenerator<TYield> {
    return this.wrapChunks(source);
  }

  private async *wrapChunks<TYield>(
    source: AsyncIterable<TYield>
  ): AsyncGenerator<TYield> {
    for await (const chunk of source) {
      const validation = this.validateOutput(chunk);
      if (validation.success) {
        yield validation.data as TYield;
        continue;
      }
      const error = new OutputValidationError(validation.errors ?? []);
      this.options.onOutputError?.(error);
      if (this.options.skipInvalidChunks) continue;
      if (this.strict) throw error;
      yield chunk; // non-strict: pass the raw chunk through
    }
  }
}

/** Factory helper mirroring the rest of the library's create* conventions. */
export function createAgentBoundary<
  TInput extends z.ZodTypeAny,
  TOutput extends z.ZodTypeAny
>(options: AgentBoundaryOptions<TInput, TOutput>): AgentBoundary<TInput, TOutput> {
  return new AgentBoundary(options);
}
