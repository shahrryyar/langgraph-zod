import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { GraphSchemaRegistry } from '../registry';
import { RegistryError } from '../errors';

describe('GraphSchemaRegistry', () => {
  const dummySchemas = { outputSchema: z.object({ a: z.string() }) } as any;

  it('register and get', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    const res = reg.get('test', '1.0');
    expect(res?.name).toBe('test');
    expect(res?.version).toBe('1.0');
  });

  it('duplicate registration throws', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    expect(() => reg.register('test', '1.0', dummySchemas)).toThrow(RegistryError);
  });

  it('get without version returns latest', async () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    await new Promise(r => setTimeout(r, 10)); // ensure different timestamp
    reg.register('test', '2.0', dummySchemas);
    const res = reg.get('test');
    expect(res?.version).toBe('2.0');
  });

  it('list all entries', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test1', '1.0', dummySchemas);
    reg.register('test2', '1.0', dummySchemas);
    expect(reg.list().length).toBe(2);
  });

  it('list with filter', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test1', '1.0', dummySchemas, { tags: ['a'] });
    reg.register('test2', '1.0', dummySchemas, { tags: ['b'] });
    expect(reg.list({ tags: ['a'] }).length).toBe(1);
    expect(reg.list({ tags: ['a'] })[0].name).toBe('test1');
  });

  it('getVersions', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    reg.register('test', '2.0', dummySchemas);
    expect(reg.getVersions('test')).toEqual(['1.0', '2.0']);
  });

  it('diff detects additions/removals/changes', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', { outputSchema: z.object({ a: z.string(), c: z.boolean() }) } as any);
    reg.register('test', '2.0', { outputSchema: z.object({ a: z.number(), b: z.number() }) } as any);
    const diff = reg.diff('test', '1.0', '2.0');
    expect(diff.addedKeys).toContain('b');
    expect(diff.removedKeys).toContain('c');
    expect(diff.changedKeys).toContain('a');
  });

  it('diff marks removals as breaking', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', { outputSchema: z.object({ a: z.string() }) } as any);
    reg.register('test', '2.0', { outputSchema: z.object({}) } as any);
    expect(reg.diff('test', '1.0', '2.0').isBreaking).toBe(true);
  });

  it('remove entry', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    reg.remove('test', '1.0');
    expect(reg.get('test', '1.0')).toBeUndefined();
  });

  it('export/import roundtrip', () => {
    const reg = new GraphSchemaRegistry();
    reg.register('test', '1.0', dummySchemas);
    const data = reg.export();
    
    const reg2 = new GraphSchemaRegistry();
    reg2.import(data);
    expect(reg2.get('test', '1.0')?.name).toBe('test');
  });
});
