import { z } from "zod";
import type { ChannelConfig } from "./types";

export interface LangGraphAnnotation<T> {
  reducer: (a: T, b: T) => T;
  default: () => T;
}

export interface ZodChannelResult<T> {
  schema: z.ZodType<T>;
  annotation: LangGraphAnnotation<T>;
}

export function zodChannel<T>(config: ChannelConfig<T>): ZodChannelResult<T> {
  let schema = config.schema;
  if (config.description) {
    schema = schema.describe(config.description);
  }
  
  const reducer = config.reducer || ((_a: T, b: T) => b);
  const def = config.default || (() => undefined as unknown as T);
  
  return {
    schema,
    annotation: {
      reducer,
      default: def
    }
  };
}

export function listChannel<T>(itemSchema: z.ZodType<T>): ZodChannelResult<T[]> {
  return zodChannel({
    schema: z.array(itemSchema),
    reducer: (a: T[] = [], b: T[] = []) => [...a, ...b],
    default: () => []
  });
}

export function lastValueChannel<T>(schema: z.ZodType<T>): ZodChannelResult<T> {
  return zodChannel({
    schema,
    reducer: (_a, b) => b
  });
}

export function counterChannel(): ZodChannelResult<number> {
  return zodChannel({
    schema: z.number(),
    reducer: (a = 0, b = 0) => a + b,
    default: () => 0
  });
}

export function accumulatorChannel<T>(schema: z.ZodType<T>, mergeFn: (a: T, b: T) => T): ZodChannelResult<T> {
  return zodChannel({
    schema,
    reducer: (a, b) => {
       if (a === undefined) return b;
       return mergeFn(a, b);
    }
  });
}
