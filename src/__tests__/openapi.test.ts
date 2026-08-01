import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { zodToJsonSchema, generateOpenAPISpec } from '../openapi';

describe('zodToJsonSchema', () => {
  it('handles ZodString with description, min, max', () => {
    const schema = z.string().describe('A test string').min(2).max(10);
    const result = zodToJsonSchema(schema);
    expect(result).toEqual({
      type: 'string',
      description: 'A test string',
      minLength: 2,
      maxLength: 10,
    });
  });

  it('handles ZodNumber with description, min, max', () => {
    const schema = z.number().describe('A test number').min(1).max(100);
    const result = zodToJsonSchema(schema);
    expect(result).toEqual({
      type: 'number',
      description: 'A test number',
      minimum: 1,
      maximum: 100,
    });
  });

  it('handles ZodBoolean', () => {
    const schema = z.boolean();
    expect(zodToJsonSchema(schema)).toEqual({ type: 'boolean' });
  });

  it('handles ZodArray', () => {
    const schema = z.array(z.string());
    expect(zodToJsonSchema(schema)).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });

  it('handles ZodObject with required and optional fields', () => {
    const schema = z.object({
      req: z.string(),
      opt: z.number().optional(),
    });
    expect(zodToJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        req: { type: 'string' },
        opt: { type: 'number' },
      },
      required: ['req'],
    });
  });

  it('handles ZodOptional', () => {
    const schema = z.string().optional();
    expect(zodToJsonSchema(schema)).toEqual({ type: 'string' });
  });

  it('handles ZodDefault', () => {
    const schema = z.string().default('hello');
    expect(zodToJsonSchema(schema)).toEqual({ type: 'string', default: 'hello' });
  });

  it('handles ZodEnum', () => {
    const schema = z.enum(['A', 'B']);
    expect(zodToJsonSchema(schema)).toEqual({ type: 'string', enum: ['A', 'B'] });
  });

  it('handles ZodUnion', () => {
    const schema = z.union([z.string(), z.number()]);
    expect(zodToJsonSchema(schema)).toEqual({
      anyOf: [{ type: 'string' }, { type: 'number' }],
    });
  });

  it('handles ZodNullable', () => {
    const schema = z.string().nullable();
    expect(zodToJsonSchema(schema)).toEqual({
      anyOf: [{ type: 'string' }, { type: 'null' }],
    });
  });
});

describe('generateOpenAPISpec', () => {
  it('generates a full OpenAPI spec', () => {
    const spec = generateOpenAPISpec(
      {
        inputSchema: z.object({ id: z.string() }),
        outputSchema: z.object({ success: z.boolean() }),
      },
      {
        title: 'Test API',
        version: '1.0.0',
        description: 'A test API',
        serverUrl: 'https://api.test.com',
      }
    );

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info).toEqual({
      title: 'Test API',
      version: '1.0.0',
      description: 'A test API',
    });
    expect(spec.servers).toEqual([{ url: 'https://api.test.com' }]);
    expect(spec.components).toBeDefined();
    expect((spec.components as any).schemas.Input).toBeDefined();
    expect((spec.components as any).schemas.Output).toBeDefined();
    expect(spec.paths).toHaveProperty('/invoke');
    expect(spec.paths).toHaveProperty('/batch');
  });
});
