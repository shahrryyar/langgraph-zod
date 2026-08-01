// src/adapters/express.ts
// Express / Node.js HTTP framework middleware for langgraph-zod

import type { ValidatedGraph } from "../validated-graph";
import type { DerivedSchemas } from "../types";

export interface ExpressMiddlewareOptions {
  graph: ValidatedGraph | ((input: Record<string, unknown>) => Promise<Record<string, unknown>>);
  schemas?: DerivedSchemas;
}

export interface MinimalExpressReq {
  body?: unknown;
}

export interface MinimalExpressRes {
  status: (code: number) => MinimalExpressRes;
  json: (data: unknown) => void;
}

/**
 * Creates Express middleware for handling LangGraph agent endpoint calls.
 */
export function createExpressMiddleware(options: ExpressMiddlewareOptions) {
  const { graph, schemas } = options;

  return async (req: MinimalExpressReq, res: MinimalExpressRes) => {
    if (!req.body || typeof req.body !== "object") {
      return res.status(400).json({ success: false, error: "Missing or invalid JSON body" });
    }

    const payload = req.body as Record<string, unknown>;

    try {
      if ("invoke" in graph && typeof graph.invoke === "function") {
        const result = await graph.invoke(payload);
        if (!result.success) {
          return res.status(422).json({ success: false, errors: result.errors });
        }
        return res.status(200).json({ success: true, data: result.data });
      }

      if (schemas) {
        const inputVal = schemas.validateInput(payload);
        if (!inputVal.success) {
          return res.status(422).json({ success: false, errors: inputVal.errors });
        }
        const rawRes = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(inputVal.data as Record<string, unknown>);
        const outVal = schemas.validateOutput(rawRes);
        if (!outVal.success) {
          return res.status(422).json({ success: false, errors: outVal.errors });
        }
        return res.status(200).json({ success: true, data: outVal.data });
      }

      const data = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(payload);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : "Internal Server Error",
      });
    }
  };
}
