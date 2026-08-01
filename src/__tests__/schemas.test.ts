import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { createGraphSchemas, mergeSchemas, pickSchema, omitSchema } from '../schemas';

describe('schemas', () => {
  const shape = {
    msg: z.string().describe("the message"),
    count: z.number().default(0),
    flag: z.boolean(),
    internal: z.string()
  };

  it('basic schema extraction', () => {
    const schemas = createGraphSchemas(shape);
    expect(schemas.stateSchema).toBeInstanceOf(z.ZodObject);
    expect(schemas.inputSchema).toBeInstanceOf(z.ZodObject);
    expect(schemas.outputSchema).toBeInstanceOf(z.ZodObject);
  });

  it('requiredInputKeys enforcement', () => {
    const schemas = createGraphSchemas(shape, { requiredInputKeys: ['msg'] });
    const res1 = schemas.validateInput({ msg: "hello" });
    expect(res1.success).toBe(true);
    const res2 = schemas.validateInput({ count: 1 });
    expect(res2.success).toBe(false);
  });

  it('omitOutputKeys', () => {
    const schemas = createGraphSchemas(shape, { omitOutputKeys: ['internal'] });
    const res = schemas.validateOutput({ msg: "h", count: 1, flag: true, internal: "secret" });
    expect('internal' in (schemas.outputSchema as any).shape).toBe(false);
  });

  it('coerce mode', () => {
    const schemas = createGraphSchemas(shape, { coerce: true });
    const res = schemas.validateInput({ msg: 123 });
    expect(res.success).toBe(true);
    expect(res.data).toHaveProperty('msg', "123");
  });

  it('transforms input', () => {
    const schemas = createGraphSchemas(shape, {
      transforms: {
        input: (data) => ({ ...data, msg: (data.msg as string) + " transformed" })
      }
    });
    const res = schemas.validateInput({ msg: "hello" });
    expect(res.data).toHaveProperty('msg', 'hello transformed');
  });

  it('transforms output', () => {
    const schemas = createGraphSchemas(shape, {
      transforms: {
        output: (data) => ({ ...data, count: (data.count as number) + 10 })
      }
    });
    const res = schemas.validateOutput({ msg: "hello", count: 5, flag: true, internal: "test" });
    expect(res.data).toHaveProperty('count', 15);
  });

  it('metadata extraction', () => {
    const schemas = createGraphSchemas(shape, { version: '1.0.0' });
    expect(schemas.metadata.channelCount).toBe(4);
    expect(schemas.metadata.channelDescriptions['msg']).toBe('the message');
    expect(schemas.metadata.channelDefaults['count']).toBe(0);
    expect(schemas.metadata.version).toBe('1.0.0');
  });

  it('mergeSchemas', () => {
    const s1 = { a: z.string() };
    const s2 = { a: z.number(), b: z.boolean() };
    const merged = mergeSchemas(s1, s2);
    expect(merged).toHaveProperty('a');
    expect(merged.a).toBeInstanceOf(z.ZodNumber);
    expect(merged).toHaveProperty('b');
  });

  it('pickSchema', () => {
    const picked = pickSchema(shape, ['msg', 'flag']);
    expect(picked).toHaveProperty('msg');
    expect(picked).toHaveProperty('flag');
    expect(picked).not.toHaveProperty('count');
  });

  it('omitSchema', () => {
    const omitted = omitSchema(shape, ['msg', 'flag']);
    expect(omitted).not.toHaveProperty('msg');
    expect(omitted).not.toHaveProperty('flag');
    expect(omitted).toHaveProperty('count');
  });

  it('toJsonSchema output structure', () => {
    const schemas = createGraphSchemas(shape);
    const jsonSchema = schemas.toJsonSchema();
    expect(jsonSchema.input).toBeDefined();
    expect(jsonSchema.input.type).toBe('object');
    expect(jsonSchema.output.type).toBe('object');
    expect(jsonSchema.state.type).toBe('object');
    expect(jsonSchema.state.properties).toHaveProperty('msg');
  });
});
