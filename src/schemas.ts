import { z } from "zod";
import type { 
  SchemaMap, 
  GraphSchemaOptions, 
  DerivedSchemas,
  SchemaMetadata,
  ValidationResult 
} from "./types";
import { InputValidationError, OutputValidationError, zodErrorToDetails } from "./errors";

// Helper for coercing primitive types
function coerceZodType(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (schema instanceof z.ZodString) return z.coerce.string();
  if (schema instanceof z.ZodNumber) return z.coerce.number();
  if (schema instanceof z.ZodBoolean) return z.coerce.boolean();
  return schema;
}

export function createGraphSchemas<
  TShape extends SchemaMap = SchemaMap,
  TOutputKeys extends string = Extract<keyof TShape, string>
>(
  shape: TShape,
  options?: GraphSchemaOptions<TOutputKeys>
): DerivedSchemas<TShape> {
  const opts = options || {};
  const omitOutputKeys = opts.omitOutputKeys || [];
  const requiredInputKeys = opts.requiredInputKeys || [];
  const coerce = opts.coerce || false;
  
  const stateSchema = z.object(shape) as any;
  
  // Input schema: partial, but keep requiredInputKeys required
  const inputShape: Record<string, z.ZodTypeAny> = {};
  for (const [key, schema] of Object.entries(shape)) {
    let inputField = schema;
    if (coerce) {
      inputField = coerceZodType(inputField);
    }
    if (!requiredInputKeys.includes(key)) {
      inputField = inputField.optional();
    }
    inputShape[key] = inputField;
  }
  const inputSchema = z.object(inputShape);
  
  // Output schema: omit omitOutputKeys
  const outputShape: Record<string, z.ZodTypeAny> = {};
  for (const [key, schema] of Object.entries(shape)) {
    if (!omitOutputKeys.includes(key as any)) {
      outputShape[key] = schema;
    }
  }
  const outputSchema = z.object(outputShape);
  
  // Metadata extraction
  const channelCount = Object.keys(shape).length;
  const channelDescriptions: Record<string, string | undefined> = {};
  const channelDefaults: Record<string, unknown> = {};
  
  for (const [key, schema] of Object.entries(shape)) {
    if (schema.description) {
      channelDescriptions[key] = schema.description;
    }
    if (schema instanceof z.ZodDefault) {
      channelDefaults[key] = schema._def.defaultValue();
    }
  }
  
  const metadata: SchemaMetadata = {
    channelCount,
    requiredInputKeys,
    omittedOutputKeys: omitOutputKeys as string[],
    channelDescriptions,
    channelDefaults,
    version: opts.version,
    description: opts.description,
    customMetadata: opts.metadata,
  };
  
  const validateInput = (data: unknown): ValidationResult => {
    let toValidate = data;
    if (opts.transforms?.input && typeof data === 'object' && data !== null) {
      toValidate = opts.transforms.input(data as Record<string, unknown>);
    }
    const result = inputSchema.safeParse(toValidate);
    if (result.success) {
      return { success: true, data: result.data };
    }
    return { 
      success: false, 
      errors: zodErrorToDetails(result.error) 
    };
  };

  const validateOutput = (data: unknown): ValidationResult => {
    const result = outputSchema.safeParse(data);
    if (result.success) {
      let finalData = result.data;
      if (opts.transforms?.output && typeof finalData === 'object' && finalData !== null) {
         finalData = opts.transforms.output(finalData as Record<string, unknown>);
      }
      return { success: true, data: finalData };
    }
    return {
      success: false,
      errors: zodErrorToDetails(result.error)
    };
  };

  const basicToJsonSchema = (schema: z.ZodTypeAny): any => {
    if (schema instanceof z.ZodString) return { type: 'string' };
    if (schema instanceof z.ZodNumber) return { type: 'number' };
    if (schema instanceof z.ZodBoolean) return { type: 'boolean' };
    if (schema instanceof z.ZodArray) return { type: 'array', items: basicToJsonSchema(schema.element) };
    if (schema instanceof z.ZodOptional) return basicToJsonSchema(schema.unwrap());
    if (schema instanceof z.ZodDefault) return { ...basicToJsonSchema(schema.removeDefault()), default: schema._def.defaultValue() };
    if (schema instanceof z.ZodObject) {
      const shape = schema.shape;
      const props: any = {};
      const required: string[] = [];
      for (const [k, v] of Object.entries(shape)) {
        props[k] = basicToJsonSchema(v as z.ZodTypeAny);
        if (!(v instanceof z.ZodOptional)) {
          required.push(k);
        }
      }
      const res: any = { type: 'object', properties: props };
      if (required.length > 0) res.required = required;
      return res;
    }
    return {};
  };

  const toJsonSchema = () => {
    return {
      input: basicToJsonSchema(inputSchema),
      output: basicToJsonSchema(outputSchema),
      state: basicToJsonSchema(stateSchema),
    };
  };

  return {
    stateSchema,
    inputSchema,
    outputSchema,
    metadata,
    validateInput,
    validateOutput,
    toJsonSchema
  };
}

export function mergeSchemas(schema1: SchemaMap, schema2: SchemaMap): SchemaMap {
  return { ...schema1, ...schema2 };
}

export function pickSchema(schema: SchemaMap, keys: string[]): SchemaMap {
  const result: SchemaMap = {};
  for (const key of keys) {
    if (key in schema) {
      result[key] = schema[key];
    }
  }
  return result;
}

export function omitSchema(schema: SchemaMap, keys: string[]): SchemaMap {
  const result: SchemaMap = {};
  for (const key of Object.keys(schema)) {
    if (!keys.includes(key)) {
      result[key] = schema[key];
    }
  }
  return result;
}
