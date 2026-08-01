// src/adapters/vercel-ai.ts
// Vercel AI SDK adapter: validate tool() calls and streamText() parameters
// without taking a hard dependency on the `ai` package (structural typing).

import { z } from "zod";
import {
  InputValidationError,
  OutputValidationError,
  zodErrorToDetails,
} from "../errors";
import {
  createChunkValidator,
  type ChunkValidationOptions,
} from "../streaming/sse-parser";

// ---------------------------------------------------------------------------
// tool() validation
// ---------------------------------------------------------------------------

export interface ValidatedToolConfig<TParams extends z.ZodTypeAny, TResult> {
  description?: string;
  /** Zod schema for the tool arguments (same shape as Vercel's `parameters`). */
  parameters: TParams;
  execute: (args: z.infer<TParams>, options?: unknown) => TResult | Promise<TResult>;
  /** Optional schema the tool result must satisfy. */
  outputSchema?: z.ZodTypeAny;
  /** When false, validation failures invoke callbacks instead of throwing. Default: true. */
  strict?: boolean;
  onInputError?: (error: InputValidationError) => void;
  onOutputError?: (error: OutputValidationError) => void;
}

/**
 * Wrap a Vercel AI SDK `tool()` config so `execute` receives schema-validated
 * arguments (and optionally returns a schema-validated result).
 *
 * @example
 * ```ts
 * import { tool } from "ai";
 * const weatherTool = tool(createValidatedTool({
 *   parameters: z.object({ city: z.string() }),
 *   execute: async ({ city }) => ({ temp: 72, city }),
 * }));
 * ```
 */
export function createValidatedTool<TParams extends z.ZodTypeAny, TResult>(
  config: ValidatedToolConfig<TParams, TResult>
): {
  description?: string;
  parameters: TParams;
  execute: (args: unknown, options?: unknown) => Promise<TResult>;
} {
  const strict = config.strict !== false;

  return {
    description: config.description,
    parameters: config.parameters,
    execute: async (args: unknown, options?: unknown): Promise<TResult> => {
      const parsed = config.parameters.safeParse(args);
      if (!parsed.success) {
        const error = new InputValidationError(zodErrorToDetails(parsed.error));
        config.onInputError?.(error);
        if (strict) throw error;
      }
      const result = await config.execute(
        (parsed.success ? parsed.data : args) as z.infer<TParams>,
        options
      );
      if (config.outputSchema) {
        const outParsed = config.outputSchema.safeParse(result);
        if (!outParsed.success) {
          const error = new OutputValidationError(zodErrorToDetails(outParsed.error));
          config.onOutputError?.(error);
          if (strict) throw error;
        } else {
          return outParsed.data as TResult;
        }
      }
      return result;
    },
  };
}

// ---------------------------------------------------------------------------
// streamText() validation
// ---------------------------------------------------------------------------

/**
 * Validate `streamText()` (or `generateText()`) input parameters before the
 * call. Throws InputValidationError on failure.
 */
export function validateStreamTextParams<T extends z.ZodTypeAny>(
  schema: T,
  params: unknown
): z.infer<T> {
  const result = schema.safeParse(params);
  if (!result.success) {
    throw new InputValidationError(zodErrorToDetails(result.error));
  }
  return result.data;
}

/** A Vercel AI SDK `fullStream` part (discriminated by `type`). */
export interface VercelStreamPart {
  type: string;
  [key: string]: unknown;
}

/**
 * TransformStream that validates Vercel `fullStream` parts against per-type
 * schemas (matched on the `type` discriminator). Invalid parts are dropped
 * (default) or raise StreamValidationError with `onInvalid: "throw"`.
 */
export function createVercelStreamTransformer(
  partSchemas: Record<string, z.ZodTypeAny>,
  options?: Omit<ChunkValidationOptions, "discriminator">
): TransformStream<VercelStreamPart, VercelStreamPart> {
  const validate = createChunkValidator<VercelStreamPart>(partSchemas, {
    ...options,
    discriminator: "type",
  });
  return new TransformStream<VercelStreamPart, VercelStreamPart>({
    transform(part, controller) {
      const result = validate(part);
      if (result.valid) controller.enqueue(result.chunk);
    },
  });
}

export interface WrapStreamTextOptions {
  /** Validate the params passed to `streamText()`. */
  inputSchema?: z.ZodTypeAny;
  /** Validate each `fullStream` part by its `type` discriminator. */
  partSchemas?: Record<string, z.ZodTypeAny>;
  onInvalidEvent?: ChunkValidationOptions["onInvalidEvent"];
  unknownEventPolicy?: ChunkValidationOptions["unknownEventPolicy"];
}

/**
 * Wrap a `streamText()`-compatible function: validates its params, then
 * (when `partSchemas` is provided) replaces `result.fullStream` with a
 * validating async generator.
 */
export function wrapStreamText<TParams, TResult extends { fullStream?: AsyncIterable<VercelStreamPart> }>(
  streamTextFn: (params: TParams) => TResult | Promise<TResult>,
  options: WrapStreamTextOptions
): (params: TParams) => Promise<TResult> {
  return async (params: TParams): Promise<TResult> => {
    const validatedParams = options.inputSchema
      ? (validateStreamTextParams(options.inputSchema, params) as TParams)
      : params;
    const result = await streamTextFn(validatedParams);

    if (options.partSchemas && result && typeof result === "object" && result.fullStream) {
      const validate = createChunkValidator<VercelStreamPart>(options.partSchemas, {
        discriminator: "type",
        onInvalidEvent: options.onInvalidEvent,
        unknownEventPolicy: options.unknownEventPolicy,
      });
      const source = result.fullStream;
      const fullStream = (async function* (): AsyncGenerator<VercelStreamPart> {
        for await (const part of source) {
          const check = validate(part);
          if (check.valid) yield check.chunk;
        }
      })();
      return { ...result, fullStream };
    }

    return result;
  };
}
