// src/adapters/fastify.ts
// Fastify framework adapter for langgraph-zod

import type { ValidatedGraph } from "../validated-graph";
import type { DerivedSchemas } from "../types";

export interface FastifyHandlerOptions {
  graph: ValidatedGraph | ((input: Record<string, unknown>) => Promise<Record<string, unknown>>);
  schemas?: DerivedSchemas;
}

export interface MinimalFastifyReq {
  body?: unknown;
}

export interface MinimalFastifyReply {
  code: (statusCode: number) => MinimalFastifyReply;
  send: (data: unknown) => void;
}

/**
 * Creates a Fastify route handler for invoking a LangGraph agent.
 */
export function createFastifyHandler(options: FastifyHandlerOptions) {
  const { graph, schemas } = options;

  return async (req: MinimalFastifyReq, reply: MinimalFastifyReply) => {
    if (!req.body || typeof req.body !== "object") {
      return reply.code(400).send({ success: false, error: "Missing or invalid JSON body" });
    }

    const payload = req.body as Record<string, unknown>;

    try {
      if ("invoke" in graph && typeof graph.invoke === "function") {
        const result = await graph.invoke(payload);
        if (!result.success) {
          return reply.code(422).send({ success: false, errors: result.errors });
        }
        return reply.code(200).send({ success: true, data: result.data });
      }

      if (schemas) {
        const inputVal = schemas.validateInput(payload);
        if (!inputVal.success) {
          return reply.code(422).send({ success: false, errors: inputVal.errors });
        }
        const rawRes = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(inputVal.data as Record<string, unknown>);
        const outVal = schemas.validateOutput(rawRes);
        if (!outVal.success) {
          return reply.code(422).send({ success: false, errors: outVal.errors });
        }
        return reply.code(200).send({ success: true, data: outVal.data });
      }

      const data = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(payload);
      return reply.code(200).send({ success: true, data });
    } catch (err) {
      return reply.code(500).send({
        success: false,
        error: err instanceof Error ? err.message : "Internal Server Error",
      });
    }
  };
}
