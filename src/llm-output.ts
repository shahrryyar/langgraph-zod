import { z } from "zod";
import type { LLMParseOptions, LLMParseResult } from "./types";

/**
 * Extracts JSON strings from raw text output.
 */
export function extractJson(raw: string): string[] {
  // If the whole string is JSON
  try {
    JSON.parse(raw);
    return [raw];
  } catch (e) {
    // Ignore error
  }

  const results: string[] = [];

  // Match markdown code blocks: ```json ... ``` or ``` ... ```
  const blockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let match;
  while ((match = blockRegex.exec(raw)) !== null) {
    results.push(match[1]);
  }

  // Attempt to find JSON-like objects or arrays
  const objectRegex = /({[\s\S]*})/g;
  const arrayRegex = /(\[[\s\S]*\])/g;

  for (const regex of [objectRegex, arrayRegex]) {
    regex.lastIndex = 0;
    while ((match = regex.exec(raw)) !== null) {
      if (!results.includes(match[1])) {
        // Very rough validation to see if it parses
        try {
          JSON.parse(match[1]);
          results.push(match[1]);
        } catch {
          // not valid
        }
      }
    }
  }

  return results;
}

/**
 * Safely parse LLM output using Zod schema.
 */
export async function safeParseLLMOutput<T>(
  schema: z.ZodType<T>,
  raw: string,
  options?: LLMParseOptions<T>
): Promise<LLMParseResult<T>> {
  const opts = { extractJson: true, retries: 0, ...options };
  const maxAttempts = opts.retries + 1;
  const errors: Array<{ attempt: number; error: string }> = [];

  let currentRaw = raw;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const candidates = opts.extractJson ? extractJson(currentRaw) : [currentRaw];
    
    // Add the original string to candidates as a fallback
    if (!candidates.includes(currentRaw)) {
        candidates.push(currentRaw);
    }

    let lastError: Error | null = null;

    for (const candidate of candidates) {
      try {
        const parsedJson = JSON.parse(candidate);
        const result = schema.safeParse(parsedJson);

        if (result.success) {
          return {
            success: true,
            data: result.data,
            raw,
            attempts: attempt,
            errors,
          };
        } else {
          lastError = new Error(result.error.message);
        }
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
      }
    }

    // Failed attempt
    const errorMsg = lastError?.message || "Unknown parse error";
    errors.push({ attempt, error: errorMsg });

    if (opts.onError && lastError) {
      opts.onError(lastError, attempt);
    }

    if (attempt < maxAttempts && opts.repair && lastError) {
      try {
        currentRaw = await opts.repair(currentRaw, lastError);
      } catch (e) {
        errors.push({ attempt, error: `Repair failed: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
  }

  return {
    success: false,
    data: opts.fallback,
    raw,
    attempts: maxAttempts,
    errors,
  };
}

/**
 * Creates a bound output parser function.
 */
export function createOutputParser<T>(
  schema: z.ZodType<T>,
  defaultOptions?: LLMParseOptions<T>
): (raw: string) => Promise<LLMParseResult<T>> {
  return (raw: string) => safeParseLLMOutput(schema, raw, defaultOptions);
}
