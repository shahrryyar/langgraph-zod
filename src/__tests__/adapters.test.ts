// src/__tests__/adapters.test.ts
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createGraphSchemas } from "../schemas";
import { createValidatedGraph } from "../validated-graph";
import { createNextRouteHandler, createHonoHandler, createExpressMiddleware, createFastifyHandler } from "../adapters";

describe("HTTP Framework Adapters", () => {
  const schemas = createGraphSchemas(
    {
      query: z.string(),
      secret: z.string(),
    },
    { omitOutputKeys: ["secret"], requiredInputKeys: ["query"] }
  );

  const mockExecutor = vi.fn(async (input: Record<string, unknown>) => ({
    query: String(input.query),
    secret: "super-secret-123",
  }));

  const validatedGraph = createValidatedGraph(mockExecutor, {
    inputSchema: schemas.inputSchema,
    outputSchema: schemas.outputSchema,
  });

  describe("Next.js App Router Adapter", () => {
    it("handles valid POST request successfully", async () => {
      const { POST } = createNextRouteHandler({ graph: validatedGraph });
      const req = new Request("http://localhost/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "Hello Next.js" }),
      });

      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.data.query).toBe("Hello Next.js");
      expect(json.data.secret).toBeUndefined();
    });

    it("returns 422 on invalid payload", async () => {
      const { POST } = createNextRouteHandler({ graph: validatedGraph });
      const req = new Request("http://localhost/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wrongField: 123 }),
      });

      const res = await POST(req);
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.errors).toBeDefined();
    });

    it("handles GET health check", async () => {
      const { GET } = createNextRouteHandler({ graph: validatedGraph });
      const res = await GET();
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe("healthy");
    });
  });

  describe("Hono Adapter", () => {
    it("handles valid request", async () => {
      const handler = createHonoHandler({ graph: validatedGraph });
      const mockC = {
        req: { json: async () => ({ query: "Hello Hono" }) },
        json: (data: any, status?: number) => ({ data, status: status || 200 }),
      };

      const res = (await handler(mockC as any)) as any;
      expect(res.status).toBe(200);
      expect(res.data.success).toBe(true);
      expect(res.data.data.query).toBe("Hello Hono");
    });
  });

  describe("Express Adapter", () => {
    it("handles valid request", async () => {
      const middleware = createExpressMiddleware({ graph: validatedGraph });
      let statusResult = 200;
      let jsonResult: any = null;

      const req = { body: { query: "Hello Express" } };
      const res = {
        status: (code: number) => {
          statusResult = code;
          return res;
        },
        json: (data: any) => {
          jsonResult = data;
        },
      };

      await middleware(req, res);
      expect(statusResult).toBe(200);
      expect(jsonResult.success).toBe(true);
      expect(jsonResult.data.query).toBe("Hello Express");
    });
  });

  describe("Fastify Adapter", () => {
    it("handles valid request successfully", async () => {
      const handler = createFastifyHandler({ graph: validatedGraph });
      let codeResult = 200;
      let sendResult: any = null;

      const req = { body: { query: "Hello Fastify" } };
      const reply = {
        code: (statusCode: number) => {
          codeResult = statusCode;
          return reply;
        },
        send: (data: any) => {
          sendResult = data;
        },
      };

      await handler(req, reply);
      expect(codeResult).toBe(200);
      expect(sendResult.success).toBe(true);
      expect(sendResult.data.query).toBe("Hello Fastify");
    });

    it("returns 400 on missing request body", async () => {
      const handler = createFastifyHandler({ graph: validatedGraph });
      let codeResult = 200;
      let sendResult: any = null;

      const req = { body: undefined };
      const reply = {
        code: (statusCode: number) => {
          codeResult = statusCode;
          return reply;
        },
        send: (data: any) => {
          sendResult = data;
        },
      };

      await handler(req, reply);
      expect(codeResult).toBe(400);
      expect(sendResult.success).toBe(false);
    });
  });
});
