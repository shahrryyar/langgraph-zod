import { z } from "zod";
import type { MiddlewareFn, MiddlewareContext, MiddlewareConfig } from "./types";
import { MiddlewareError, zodErrorToDetails } from "./errors";

export function createMiddleware(fn: MiddlewareFn): MiddlewareFn {
  return fn;
}

export function composeMiddleware(...middlewares: MiddlewareFn[]): MiddlewareFn {
  return async (ctx, next) => {
    let index = -1;
    const dispatch = async (i: number): Promise<Record<string, unknown>> => {
      if (i <= index) throw new Error("next() called multiple times");
      index = i;
      let fn = middlewares[i];
      if (i === middlewares.length) {
        return next();
      }
      return fn(ctx, () => dispatch(i + 1));
    };
    return dispatch(0);
  };
}

export function createValidationMiddleware(schema: z.ZodTypeAny): MiddlewareFn {
  return async (ctx, next) => {
    const result = schema.safeParse(ctx.state);
    if (!result.success) {
      const details = zodErrorToDetails(result.error);
      const msg = `Validation failed: ${details.map((d) => d.message).join(", ")}`;
      throw new MiddlewareError(ctx.nodeName, ctx.direction, msg);
    }
    return next();
  };
}

export function createLoggingMiddleware(logger: (msg: string) => void = console.log): MiddlewareFn {
  return async (ctx, next) => {
    const start = Date.now();
    logger(`[${ctx.nodeName}] ${ctx.direction} start`);
    try {
      const result = await next();
      logger(`[${ctx.nodeName}] ${ctx.direction} end (${Date.now() - start}ms)`);
      return result;
    } catch (error) {
      logger(`[${ctx.nodeName}] ${ctx.direction} error (${Date.now() - start}ms): ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };
}

export function createRetryMiddleware(options: { maxRetries: number; shouldRetry?: (error: Error) => boolean }): MiddlewareFn {
  return async (ctx, next) => {
    let attempt = 0;
    while (true) {
      try {
        return await next();
      } catch (error) {
        attempt++;
        if (attempt > options.maxRetries) throw error;
        if (options.shouldRetry && error instanceof Error && !options.shouldRetry(error)) {
          throw error;
        }
      }
    }
  };
}

export function applyMiddleware(
  nodeName: string,
  nodeFn: (state: Record<string, unknown>) => Promise<Record<string, unknown>>,
  config: MiddlewareConfig
): (state: Record<string, unknown>) => Promise<Record<string, unknown>> {
  const pre = [...(config.pre || []), ...(config.nodeOverrides?.[nodeName]?.pre || [])];
  const post = [...(config.post || []), ...(config.nodeOverrides?.[nodeName]?.post || [])];

  const preMiddleware = composeMiddleware(...pre);
  const postMiddleware = composeMiddleware(...post);

  return async (state: Record<string, unknown>) => {
    const preCtx: MiddlewareContext = { nodeName, direction: "pre", state, timestamp: Date.now() };
    await preMiddleware(preCtx, async () => state);
    
    const result = await nodeFn(state);
    
    const postCtx: MiddlewareContext = { nodeName, direction: "post", state: result, timestamp: Date.now() };
    return postMiddleware(postCtx, async () => result);
  };
}
