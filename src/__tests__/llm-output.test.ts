import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { extractJson, safeParseLLMOutput, createOutputParser } from '../llm-output';

describe('extractJson', () => {
  it('handles raw JSON string', () => {
    const raw = '{"hello": "world"}';
    expect(extractJson(raw)).toContain(raw);
  });

  it('handles markdown code blocks', () => {
    const raw = 'Here is the JSON:\n```json\n{"a": 1}\n```\nDone.';
    const results = extractJson(raw);
    expect(results).toContain('{"a": 1}');
  });

  it('handles multiple JSON blocks', () => {
    const raw = 'Block 1: ```{"a":1}``` and Block 2: ```{"b":2}```';
    const results = extractJson(raw);
    expect(results).toContain('{"a":1}');
    expect(results).toContain('{"b":2}');
  });

  it('handles surrounding prose with regex extraction', () => {
    const raw = 'Result is {"key": "value"} and [1, 2, 3] ok.';
    const results = extractJson(raw);
    expect(results).toContain('{"key": "value"}');
    expect(results).toContain('[1, 2, 3]');
  });
});

describe('safeParseLLMOutput', () => {
  const schema = z.object({ name: z.string() });

  it('parses valid JSON', async () => {
    const res = await safeParseLLMOutput(schema, '{"name": "Alice"}');
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ name: 'Alice' });
  });

  it('parses JSON in markdown', async () => {
    const res = await safeParseLLMOutput(schema, '```json\n{"name": "Bob"}\n```');
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ name: 'Bob' });
  });

  it('returns errors on invalid JSON', async () => {
    const res = await safeParseLLMOutput(schema, 'invalid');
    expect(res.success).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('returns fallback on failure', async () => {
    const res = await safeParseLLMOutput(schema, 'invalid', { fallback: { name: 'Fallback' } });
    expect(res.success).toBe(false);
    expect(res.data).toEqual({ name: 'Fallback' });
  });

  it('uses repair function', async () => {
    let repaired = false;
    const repair = async () => {
      repaired = true;
      return '{"name": "Repaired"}';
    };
    const res = await safeParseLLMOutput(schema, '{"name": 123}', { repair, retries: 1 });
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ name: 'Repaired' });
    expect(repaired).toBe(true);
  });
});

describe('createOutputParser', () => {
  it('creates a working parser', async () => {
    const parser = createOutputParser(z.object({ age: z.number() }));
    const res = await parser('{"age": 30}');
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ age: 30 });
  });
});
