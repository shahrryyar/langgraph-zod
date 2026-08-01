// src/__tests__/ast-compat.test.ts
// Zod v3 & v4 AST compatibility: complex primitives, recursion, and
// version-tolerant introspection for JSON Schema generation.
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { zodToJsonSchema } from "../openapi";
import { resolveZodTypeName, getZodDef } from "../zod-ast";

describe("complex Zod primitives", () => {
  it("converts ZodDiscriminatedUnion to oneOf + discriminator", () => {
    const schema = z.discriminatedUnion("type", [
      z.object({ type: z.literal("a"), a: z.string() }),
      z.object({ type: z.literal("b"), b: z.number() }),
    ]);
    expect(zodToJsonSchema(schema)).toEqual({
      oneOf: [
        {
          type: "object",
          properties: { type: { type: "string", const: "a" }, a: { type: "string" } },
          required: ["type", "a"],
        },
        {
          type: "object",
          properties: { type: { type: "string", const: "b" }, b: { type: "number" } },
          required: ["type", "b"],
        },
      ],
      discriminator: { propertyName: "type" },
    });
  });

  it("converts ZodIntersection to allOf", () => {
    const schema = z.intersection(
      z.object({ a: z.string() }),
      z.object({ b: z.number() })
    );
    expect(zodToJsonSchema(schema)).toEqual({
      allOf: [
        { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
        { type: "object", properties: { b: { type: "number" } }, required: ["b"] },
      ],
    });
  });

  it("converts ZodTuple to prefixItems with exact arity", () => {
    const schema = z.tuple([z.string(), z.number()]);
    expect(zodToJsonSchema(schema)).toEqual({
      type: "array",
      prefixItems: [{ type: "string" }, { type: "number" }],
      minItems: 2,
      maxItems: 2,
    });
  });

  it("converts ZodTuple with .rest() to prefixItems + items", () => {
    const schema = z.tuple([z.string()]).rest(z.number());
    expect(zodToJsonSchema(schema)).toEqual({
      type: "array",
      prefixItems: [{ type: "string" }],
      minItems: 1,
      items: { type: "number" },
    });
  });

  it("converts ZodRecord to additionalProperties", () => {
    const schema = z.record(z.string(), z.number());
    expect(zodToJsonSchema(schema)).toEqual({
      type: "object",
      additionalProperties: { type: "number" },
    });
  });

  it("handles recursive ZodLazy schemas without stack overflow", () => {
    type Category = { name: string; children: Category[] };
    const Category: z.ZodType<Category> = z.lazy(() =>
      z.object({ name: z.string(), children: z.array(Category) })
    );
    expect(zodToJsonSchema(Category)).toEqual({
      type: "object",
      properties: {
        name: { type: "string" },
        children: { type: "array", items: {} },
      },
      required: ["name", "children"],
    });
  });

  it("handles deeply nested mixed schemas", () => {
    const schema = z.object({
      a: z.array(z.union([z.object({ b: z.string().optional() }), z.null()])),
      c: z.record(z.string(), z.tuple([z.number(), z.string()])),
    });
    expect(zodToJsonSchema(schema)).toEqual({
      type: "object",
      properties: {
        a: {
          type: "array",
          items: {
            anyOf: [
              { type: "object", properties: { b: { type: "string" } } },
              { type: "null" },
            ],
          },
        },
        c: {
          type: "object",
          additionalProperties: {
            type: "array",
            prefixItems: [{ type: "number" }, { type: "string" }],
            minItems: 2,
            maxItems: 2,
          },
        },
      },
      required: ["a", "c"],
    });
  });

  it("unwraps ZodEffects (refine/transform) to the inner type", () => {
    expect(zodToJsonSchema(z.string().refine((s) => s.length > 0))).toEqual({
      type: "string",
    });
    expect(zodToJsonSchema(z.string().transform((s) => s.length))).toEqual({
      type: "string",
    });
  });

  it("unwraps branded, readonly, catch, and promise schemas", () => {
    expect(zodToJsonSchema(z.string().brand<"UserId">())).toEqual({ type: "string" });
    expect(zodToJsonSchema(z.number().readonly())).toEqual({ type: "number" });
    expect(zodToJsonSchema(z.boolean().catch(true))).toEqual({ type: "boolean" });
    expect(zodToJsonSchema(z.promise(z.string()))).toEqual({ type: "string" });
  });

  it("converts ZodPipeline to its output side", () => {
    const schema = z.string().pipe(z.number());
    expect(zodToJsonSchema(schema)).toEqual({ type: "number" });
  });

  it("converts scalar edge types", () => {
    expect(zodToJsonSchema(z.date())).toEqual({ type: "string", format: "date-time" });
    expect(zodToJsonSchema(z.bigint())).toEqual({ type: "integer" });
    expect(zodToJsonSchema(z.null())).toEqual({ type: "null" });
    expect(zodToJsonSchema(z.any())).toEqual({});
    expect(zodToJsonSchema(z.unknown())).toEqual({});
    expect(zodToJsonSchema(z.never())).toEqual({ not: {} });
  });

  it("converts literals with valid JSON Schema types", () => {
    expect(zodToJsonSchema(z.literal("x"))).toEqual({ type: "string", const: "x" });
    expect(zodToJsonSchema(z.literal(null))).toEqual({ type: "null", const: null });
    expect(zodToJsonSchema(z.literal(5))).toEqual({ type: "number", const: 5 });
    expect(zodToJsonSchema(z.literal(true))).toEqual({ type: "boolean", const: true });
  });

  it("converts native enums (string and numeric)", () => {
    enum Direction {
      Up = "UP",
      Down = "DOWN",
    }
    expect(zodToJsonSchema(z.nativeEnum(Direction))).toEqual({
      type: "string",
      enum: ["UP", "DOWN"],
    });

    enum Level {
      Low,
      High,
    }
    expect(zodToJsonSchema(z.nativeEnum(Level))).toEqual({
      type: "number",
      enum: [0, 1],
    });
  });

  it("maps string format checks", () => {
    expect(zodToJsonSchema(z.string().email())).toEqual({ type: "string", format: "email" });
    expect(zodToJsonSchema(z.string().url())).toEqual({ type: "string", format: "uri" });
    expect(zodToJsonSchema(z.string().uuid())).toEqual({ type: "string", format: "uuid" });
    expect(zodToJsonSchema(z.string().regex(/^a+$/))).toEqual({
      type: "string",
      pattern: "^a+$",
    });
  });

  it("maps numeric checks (int, multipleOf, exclusive bounds)", () => {
    expect(zodToJsonSchema(z.number().int())).toEqual({ type: "integer" });
    expect(zodToJsonSchema(z.number().multipleOf(5))).toEqual({
      type: "number",
      multipleOf: 5,
    });
    expect(zodToJsonSchema(z.number().gt(3))).toEqual({
      type: "number",
      exclusiveMinimum: 3,
    });
    expect(zodToJsonSchema(z.number().lt(9))).toEqual({
      type: "number",
      exclusiveMaximum: 9,
    });
  });

  it("propagates descriptions onto any schema type", () => {
    expect(zodToJsonSchema(z.object({ a: z.string() }).describe("Root"))).toEqual({
      type: "object",
      properties: { a: { type: "string" } },
      required: ["a"],
      description: "Root",
    });
    expect(zodToJsonSchema(z.array(z.number()).describe("nums"))).toEqual({
      type: "array",
      items: { type: "number" },
      description: "nums",
    });
  });
});

describe("version-tolerant introspection (zod-ast)", () => {
  it("resolves real Zod v3 schemas via _def.typeName", () => {
    expect(resolveZodTypeName(z.string())).toBe("ZodString");
    expect(resolveZodTypeName(z.number())).toBe("ZodNumber");
    expect(resolveZodTypeName(z.object({}))).toBe("ZodObject");
  });

  it("falls back to constructor.name when _def.typeName is missing", () => {
    class ZodString {}
    const fake: any = new ZodString();
    fake._def = { checks: [] };
    expect(resolveZodTypeName(fake)).toBe("ZodString");
    expect(zodToJsonSchema(fake)).toEqual({ type: "string" });
  });

  it("maps Zod v4 lowercase _zod.def.type discriminators", () => {
    const fake: any = { _zod: { def: { type: "boolean" } } };
    expect(getZodDef(fake)).toEqual({ type: "boolean" });
    expect(resolveZodTypeName(fake)).toBe("ZodBoolean");
    expect(zodToJsonSchema(fake)).toEqual({ type: "boolean" });
  });

  it("prefers _def.typeName over a minified constructor name", () => {
    const fake: any = { _def: { typeName: "ZodNumber", checks: [{ kind: "int" }] } };
    expect(resolveZodTypeName(fake)).toBe("ZodNumber");
    expect(zodToJsonSchema(fake)).toEqual({ type: "integer" });
  });

  it("reads v4-style plain-object shapes", () => {
    const fake: any = {
      _zod: {
        def: {
          type: "object",
          shape: { name: { _zod: { def: { type: "string" } } } },
        },
      },
    };
    expect(zodToJsonSchema(fake)).toEqual({
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    });
  });

  it("returns undefined for non-schemas and degrades to open schema", () => {
    expect(resolveZodTypeName(null)).toBeUndefined();
    expect(resolveZodTypeName(42)).toBeUndefined();
    expect(zodToJsonSchema(null as any)).toEqual({});
    expect(zodToJsonSchema({ totally: "unknown" } as any)).toEqual({});
  });
});
