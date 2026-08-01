// src/adapters/hono.ts
// Hono framework adapter for langgraph-zod

import type { ValidatedGraph } from "../validated-graph";
import type { DerivedSchemas } from "../types";

export interface HonoHandlerOptions {
  graph: ValidatedGraph | ((input: Record<string, unknown>) => Promise<Record<string, unknown>>);
  schemas?: DerivedSchemas;
}

/**
 * Creates a Hono web handler for invoking a LangGraph agent.
 * Compatible with Hono c.json() and fetch Request/Response standard.
 */
export function createHonoHandler(options: HonoHandlerOptions) {
  const { graph, schemas } = options;

  return async (c: { req: { json: () => Promise<unknown> }; json: (body: unknown, status?: number) => unknown }) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ success: false, error: "Invalid JSON body" }, 400);
    }

    if ("invoke" in graph && typeof graph.invoke === "function") {
      const result = await graph.invoke(body);
      if (!result.success) {
        return c.json({ success: false, errors: result.errors }, 422);
      }
      return c.json({ success: true, data: result.data }, 200);
    }

    if (schemas) {
      const inputVal = schemas.validateInput(body);
      if (!inputVal.success) {
        return c.json({ success: false, errors: inputVal.errors }, 422);
      }
      const rawRes = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(inputVal.data as Record<string, unknown>);
      const outVal = schemas.validateOutput(rawRes);
      if (!outVal.success) {
        return c.json({ success: false, errors: outVal.errors }, 422);
      }
      return c.json({ success: true, data: outVal.data }, 200);
    }

    const raw = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(body);
    return c.json({ success: true, data: raw }, 200);
  };
}
