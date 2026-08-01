// src/adapters/next.ts
// Next.js App Router (Route Handlers) adapter for langgraph-zod

import type { ValidatedGraph } from "../validated-graph";
import type { DerivedSchemas } from "../types";
import { InputValidationError } from "../errors";

export interface NextRouteHandlerOptions {
  /** Validated graph instance or raw invoke function */
  graph: ValidatedGraph | ((input: Record<string, unknown>) => Promise<Record<string, unknown>>);
  /** Optional schemas for validation if a raw function is passed */
  schemas?: DerivedSchemas;
  /** Custom error formatter for HTTP responses */
  formatError?: (error: unknown) => { status: number; body: Record<string, unknown> };
}

/**
 * Creates Next.js App Router POST & GET route handlers for a LangGraph agent.
 *
 * @example
 * ```ts
 * // app/api/agent/route.ts
 * import { createNextRouteHandler } from "langgraph-zod/adapters";
 * import { validatedGraph } from "@/agent";
 *
 * export const { POST, GET } = createNextRouteHandler({ graph: validatedGraph });
 * ```
 */
export function createNextRouteHandler(options: NextRouteHandlerOptions) {
  const { graph, schemas, formatError } = options;

  const invokeGraph = async (payload: Record<string, unknown>) => {
    if ("invoke" in graph && typeof graph.invoke === "function") {
      return await graph.invoke(payload);
    } else if (schemas) {
      const validation = schemas.validateInput(payload);
      if (!validation.success) {
        throw new InputValidationError(validation.errors ?? []);
      }
      const rawResult = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(validation.data as Record<string, unknown>);
      const outputValidation = schemas.validateOutput(rawResult);
      return {
        success: outputValidation.success,
        data: outputValidation.data,
        errors: outputValidation.errors,
      };
    } else {
      const data = await (graph as (input: Record<string, unknown>) => Promise<Record<string, unknown>>)(payload);
      return { success: true, data };
    }
  };

  const POST = async (request: Request): Promise<Response> => {
    try {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json(
          { success: false, error: "Invalid JSON payload" },
          { status: 400 }
        );
      }

      const result = await invokeGraph(body);

      if (!result.success) {
        return Response.json(
          { success: false, errors: result.errors },
          { status: 422 }
        );
      }

      return Response.json({ success: true, data: result.data }, { status: 200 });
    } catch (error) {
      if (formatError) {
        const formatted = formatError(error);
        return Response.json(formatted.body, { status: formatted.status });
      }
      return Response.json(
        {
          success: false,
          error: error instanceof Error ? error.message : "Internal Server Error",
        },
        { status: 500 }
      );
    }
  };

  const GET = async (): Promise<Response> => {
    let metadata = {};
    if ("schemas" in graph && (graph as unknown as { schemas?: DerivedSchemas }).schemas) {
      metadata = (graph as unknown as { schemas: DerivedSchemas }).schemas.metadata;
    } else if (schemas) {
      metadata = schemas.metadata;
    }
    return Response.json({ status: "healthy", metadata });
  };

  return { POST, GET };
}
