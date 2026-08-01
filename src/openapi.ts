import { z } from "zod";
import type { OpenAPIConfig } from "./types";
import {
  resolveZodTypeName,
  getZodDef,
  getObjectShape,
  getDefaultValue,
  getEnumValues,
  getInnerType,
  getNormalizedChecks,
} from "./zod-ast";

// ---------------------------------------------------------------------------
// Safe AST visitor: Zod (v3 & v4) -> JSON Schema
// ---------------------------------------------------------------------------

/** Conversion context: schemas currently on the resolution stack (cycle guard). */
interface ConvertContext {
  stack: Set<unknown>;
}

function withDescription(
  schema: unknown,
  result: Record<string, unknown>
): Record<string, unknown> {
  const description = (schema as { description?: string }).description;
  if (description && result.description === undefined) {
    return { ...result, description };
  }
  return result;
}

function convertString(def: Record<string, any>): Record<string, unknown> {
  const res: Record<string, unknown> = { type: "string" };
  for (const check of getNormalizedChecks(def)) {
    switch (check.kind) {
      case "min":
        if (check.value !== undefined) res.minLength = check.value;
        break;
      case "max":
        if (check.value !== undefined) res.maxLength = check.value;
        break;
      case "length":
        if (check.value !== undefined) {
          res.minLength = check.value;
          res.maxLength = check.value;
        }
        break;
      case "email":
        res.format = "email";
        break;
      case "url":
        res.format = "uri";
        break;
      case "uuid":
        res.format = "uuid";
        break;
      case "datetime":
        res.format = "date-time";
        break;
      case "regex":
        if (check.pattern) res.pattern = check.pattern;
        break;
      default:
        break;
    }
  }
  return res;
}

function convertNumber(def: Record<string, any>): Record<string, unknown> {
  const res: Record<string, unknown> = {};
  let type = "number";
  for (const check of getNormalizedChecks(def)) {
    switch (check.kind) {
      case "int":
        type = "integer";
        break;
      case "min":
        if (check.value !== undefined) {
          if (check.inclusive === false) res.exclusiveMinimum = check.value;
          else res.minimum = check.value;
        }
        break;
      case "max":
        if (check.value !== undefined) {
          if (check.inclusive === false) res.exclusiveMaximum = check.value;
          else res.maximum = check.value;
        }
        break;
      case "multipleOf":
        if (check.value !== undefined) res.multipleOf = check.value;
        break;
      default:
        break;
    }
  }
  res.type = type;
  return res;
}

function convertLiteral(def: Record<string, any>): Record<string, unknown> {
  const value = def.value;
  const primitiveMap: Record<string, string> = {
    string: "string",
    number: "number",
    boolean: "boolean",
    bigint: "integer",
  };
  const jsonType = value === null ? "null" : primitiveMap[typeof value];
  return jsonType ? { type: jsonType, const: value } : { const: value };
}

function convertNativeEnum(def: Record<string, any>): Record<string, unknown> {
  const enumObj = (def.values ?? {}) as Record<string, unknown>;
  // TypeScript numeric enums emit reverse mappings; filter those keys out.
  const keys = Object.keys(enumObj).filter(
    (k) => typeof enumObj[enumObj[k] as string] !== "number"
  );
  const values = keys.map((k) => enumObj[k]);
  if (values.length > 0 && values.every((v) => typeof v === "string")) {
    return { type: "string", enum: values };
  }
  if (values.length > 0 && values.every((v) => typeof v === "number")) {
    return { type: "number", enum: values };
  }
  return { enum: values };
}

function convertDiscriminatedUnion(
  def: Record<string, any>,
  ctx: ConvertContext
): Record<string, unknown> {
  const options: unknown[] = Array.isArray(def.options)
    ? def.options
    : def.optionsMap instanceof Map
      ? Array.from(def.optionsMap.values())
      : [];
  const res: Record<string, unknown> = {
    oneOf: options.map((o) => convertSchema(o, ctx)),
  };
  if (typeof def.discriminator === "string" && def.discriminator.length > 0) {
    res.discriminator = { propertyName: def.discriminator };
  }
  return res;
}

function convertSchema(schema: unknown, ctx: ConvertContext): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return {};
  // Cycle guard: recursive schemas (ZodLazy) resolve to an open schema {}.
  if (ctx.stack.has(schema)) return {};

  const typeName = resolveZodTypeName(schema);
  const def = getZodDef(schema);

  ctx.stack.add(schema);
  try {
    let result: Record<string, unknown>;
    switch (typeName) {
      case "ZodString":
        result = convertString(def);
        break;
      case "ZodNumber":
        result = convertNumber(def);
        break;
      case "ZodBoolean":
        result = { type: "boolean" };
        break;
      case "ZodArray": {
        const el = def.element ?? getInnerType(def);
        result = { type: "array", items: convertSchema(el, ctx) };
        break;
      }
      case "ZodObject": {
        const shape = getObjectShape(schema);
        const properties: Record<string, unknown> = {};
        const required: string[] = [];
        for (const [key, value] of Object.entries(shape)) {
          properties[key] = convertSchema(value, ctx);
          const childType = resolveZodTypeName(value);
          if (childType !== "ZodOptional" && childType !== "ZodDefault") {
            required.push(key);
          }
        }
        const res: Record<string, unknown> = { type: "object", properties };
        if (required.length > 0) res.required = required;
        result = res;
        break;
      }
      case "ZodOptional":
      case "ZodNonOptional":
        result = convertSchema(getInnerType(def), ctx);
        break;
      case "ZodDefault": {
        const inner = convertSchema(getInnerType(def), ctx);
        inner.default = getDefaultValue(def);
        result = inner;
        break;
      }
      case "ZodNullable":
        result = { anyOf: [convertSchema(getInnerType(def), ctx), { type: "null" }] };
        break;
      case "ZodEnum":
        result = { type: "string", enum: getEnumValues(def) };
        break;
      case "ZodNativeEnum":
        result = convertNativeEnum(def);
        break;
      case "ZodLiteral":
        result = convertLiteral(def);
        break;
      case "ZodUnion":
        // Zod v4 folds discriminated unions into ZodUnion + discriminator.
        result =
          typeof def.discriminator === "string"
            ? convertDiscriminatedUnion(def, ctx)
            : { anyOf: (Array.isArray(def.options) ? def.options : []).map((o: unknown) => convertSchema(o, ctx)) };
        break;
      case "ZodDiscriminatedUnion":
        result = convertDiscriminatedUnion(def, ctx);
        break;
      case "ZodIntersection":
        result = {
          allOf: [convertSchema(def.left, ctx), convertSchema(def.right, ctx)],
        };
        break;
      case "ZodTuple": {
        const items: unknown[] = Array.isArray(def.items) ? def.items : [];
        const res: Record<string, unknown> = {
          type: "array",
          prefixItems: items.map((i) => convertSchema(i, ctx)),
          minItems: items.length,
        };
        if (def.rest) res.items = convertSchema(def.rest, ctx);
        else res.maxItems = items.length;
        result = res;
        break;
      }
      case "ZodRecord":
        result = {
          type: "object",
          additionalProperties: convertSchema(def.valueType, ctx),
        };
        break;
      case "ZodLazy": {
        const getter = def.getter;
        if (typeof getter !== "function") {
          result = {};
          break;
        }
        try {
          result = convertSchema(getter(), ctx);
        } catch {
          result = {};
        }
        break;
      }
      case "ZodDate":
        result = { type: "string", format: "date-time" };
        break;
      case "ZodBigInt":
        result = { type: "integer" };
        break;
      case "ZodNull":
        result = { type: "null" };
        break;
      case "ZodAny":
      case "ZodUnknown":
        result = {};
        break;
      case "ZodNever":
      case "ZodNaN":
      case "ZodUndefined":
      case "ZodVoid":
        result = { not: {} };
        break;
      case "ZodEffects":
        // refinements/transforms: JSON Schema describes the inner type
        result = convertSchema(def.schema ?? getInnerType(def), ctx);
        break;
      case "ZodPipeline":
        result = convertSchema(def.out ?? def.in ?? getInnerType(def), ctx);
        break;
      case "ZodBranded":
      case "ZodReadonly":
      case "ZodCatch":
      case "ZodPromise":
        result = convertSchema(getInnerType(def), ctx);
        break;
      default:
        // ZodMap, ZodSet, ZodFunction, ZodSymbol, unknown future types:
        // degrade to an open schema instead of throwing.
        result = {};
    }
    return withDescription(schema, result);
  } finally {
    ctx.stack.delete(schema);
  }
}

/**
 * Convert a Zod schema to a JSON Schema object.
 *
 * Built on the safe AST visitor in `./zod-ast` (constructor-name +
 * version-tolerant def inspection) so it keeps working across Zod v3 and v4.
 * Unsupported/unknown types degrade to an open `{}` schema rather than
 * throwing; recursive schemas resolve their cycle point to `{}`.
 */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  return convertSchema(schema, { stack: new Set() });
}

/**
 * Generate a full OpenAPI 3.1 spec object from input/output schemas and config.
 */
export function generateOpenAPISpec(
  schemas: { inputSchema: z.ZodTypeAny; outputSchema: z.ZodTypeAny },
  config: OpenAPIConfig
): Record<string, unknown> {
  const inputJsonSchema = zodToJsonSchema(schemas.inputSchema);
  const outputJsonSchema = zodToJsonSchema(schemas.outputSchema);

  const spec: Record<string, unknown> = {
    openapi: "3.1.0",
    info: {
      title: config.title,
      version: config.version,
    },
    paths: {
      "/invoke": {
        post: {
          operationId: "invoke",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Input" },
              },
            },
          },
          responses: {
            "200": {
              description: "Successful invocation",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Output" },
                },
              },
            },
          },
        },
      },
      "/batch": {
        post: {
          operationId: "batch",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "array",
                  items: { $ref: "#/components/schemas/Input" },
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Successful batch invocation",
              content: {
                "application/json": {
                  schema: {
                    type: "array",
                    items: { $ref: "#/components/schemas/Output" },
                  },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Input: inputJsonSchema,
        Output: outputJsonSchema,
      },
    },
  };

  if (config.description) (spec.info as any).description = config.description;
  if (config.contact) (spec.info as any).contact = config.contact;
  if (config.serverUrl) spec.servers = [{ url: config.serverUrl }];
  if (config.tags) spec.tags = config.tags.map(t => ({ name: t }));

  return spec;
}
