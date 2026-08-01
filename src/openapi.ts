import { z } from "zod";
import type { OpenAPIConfig } from "./types";

/**
 * Convert a Zod schema to a JSON Schema object.
 */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const typeName = schema._def.typeName;

  switch (typeName) {
    case "ZodString": {
      const res: Record<string, unknown> = { type: "string" };
      if (schema.description) res.description = schema.description;
      const minCheck = schema._def.checks?.find((c: any) => c.kind === "min");
      const maxCheck = schema._def.checks?.find((c: any) => c.kind === "max");
      if (minCheck) res.minLength = minCheck.value;
      if (maxCheck) res.maxLength = maxCheck.value;
      return res;
    }
    case "ZodNumber": {
      const res: Record<string, unknown> = { type: "number" };
      if (schema.description) res.description = schema.description;
      const minCheck = schema._def.checks?.find((c: any) => c.kind === "min");
      const maxCheck = schema._def.checks?.find((c: any) => c.kind === "max");
      if (minCheck) res.minimum = minCheck.value;
      if (maxCheck) res.maximum = maxCheck.value;
      return res;
    }
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodArray":
      return { type: "array", items: zodToJsonSchema(schema._def.type) };
    case "ZodObject": {
      const shape = schema._def.shape();
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const [key, value] of Object.entries(shape)) {
        const valSchema = value as z.ZodTypeAny;
        properties[key] = zodToJsonSchema(valSchema);
        if (
          valSchema._def.typeName !== "ZodOptional" &&
          valSchema._def.typeName !== "ZodDefault"
        ) {
          required.push(key);
        }
      }

      const res: Record<string, unknown> = { type: "object", properties };
      if (required.length > 0) res.required = required;
      return res;
    }
    case "ZodOptional":
      return zodToJsonSchema(schema._def.innerType);
    case "ZodDefault": {
      const inner = zodToJsonSchema(schema._def.innerType);
      inner.default = schema._def.defaultValue();
      return inner;
    }
    case "ZodEnum":
      return { type: "string", enum: schema._def.values };
    case "ZodLiteral":
      return { type: typeof schema._def.value, const: schema._def.value };
    case "ZodUnion":
      return { anyOf: schema._def.options.map(zodToJsonSchema) };
    case "ZodNullable":
      return { anyOf: [zodToJsonSchema(schema._def.innerType), { type: "null" }] };
    case "ZodRecord":
      return { type: "object", additionalProperties: zodToJsonSchema(schema._def.valueType) };
    default:
      return {};
  }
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
