import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { zodChannel, listChannel, lastValueChannel, counterChannel, accumulatorChannel } from '../channels';

describe('channels', () => {
  it('zodChannel basic usage', () => {
    const ch = zodChannel({
      schema: z.string(),
      description: 'a test string',
      default: () => 'init',
      reducer: (a, b) => a + b
    });
    expect(ch.schema.description).toBe('a test string');
    expect(ch.annotation.default()).toBe('init');
    expect(ch.annotation.reducer('a', 'b')).toBe('ab');
  });

  it('zodChannel defaults', () => {
    const ch = zodChannel({ schema: z.number() });
    expect(ch.annotation.default()).toBeUndefined();
    expect(ch.annotation.reducer(1, 2)).toBe(2);
  });

  it('listChannel concat behavior', () => {
    const ch = listChannel(z.number());
    expect(ch.annotation.default()).toEqual([]);
    expect(ch.annotation.reducer([1], [2, 3])).toEqual([1, 2, 3]);
  });

  it('lastValueChannel overwrites', () => {
    const ch = lastValueChannel(z.string());
    expect(ch.annotation.reducer('old', 'new')).toBe('new');
  });

  it('counterChannel sums', () => {
    const ch = counterChannel();
    expect(ch.annotation.default()).toBe(0);
    expect(ch.annotation.reducer(5, 3)).toBe(8);
  });

  it('accumulatorChannel custom merge', () => {
    const ch = accumulatorChannel(z.object({ a: z.number(), b: z.number() }), (old, curr) => ({
      a: old.a + curr.a,
      b: old.b * curr.b
    }));
    expect(ch.annotation.reducer({ a: 1, b: 2 }, { a: 2, b: 3 })).toEqual({ a: 3, b: 6 });
  });

  it('description preservation in listChannel', () => {
    const ch = listChannel(z.number().describe('num'));
    expect(ch.schema).toBeInstanceOf(z.ZodArray);
  });
});
