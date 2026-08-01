import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import {
  createMiddleware,
  composeMiddleware,
  createValidationMiddleware,
  createLoggingMiddleware,
  createRetryMiddleware,
  applyMiddleware
} from '../middleware';
import { MiddlewareError } from '../errors';

describe('middleware', () => {
  it('createMiddleware basic', () => {
    const fn = async (ctx: any, next: any) => next();
    const mw = createMiddleware(fn);
    expect(mw).toBe(fn);
  });

  it('composeMiddleware chains in order', async () => {
    const order: number[] = [];
    const m1 = createMiddleware(async (ctx, next) => { order.push(1); await next(); order.push(4); return {}; });
    const m2 = createMiddleware(async (ctx, next) => { order.push(2); await next(); order.push(3); return {}; });
    const composed = composeMiddleware(m1, m2);
    await composed({} as any, async () => { order.push(99); return {}; });
    expect(order).toEqual([1, 2, 99, 3, 4]);
  });

  it('createValidationMiddleware passes valid data', async () => {
    const schema = z.object({ count: z.number() });
    const mw = createValidationMiddleware(schema);
    const ctx = { state: { count: 1 }, nodeName: 'test', direction: 'pre' } as any;
    let nextCalled = false;
    await mw(ctx, async () => { nextCalled = true; return {}; });
    expect(nextCalled).toBe(true);
  });

  it('createValidationMiddleware throws on invalid data', async () => {
    const schema = z.object({ count: z.number() });
    const mw = createValidationMiddleware(schema);
    const ctx = { state: { count: 'str' }, nodeName: 'test', direction: 'pre' } as any;
    await expect(mw(ctx, async () => ({}))).rejects.toThrow(MiddlewareError);
  });

  it('createLoggingMiddleware logs entry/exit', async () => {
    const logger = vi.fn();
    const mw = createLoggingMiddleware(logger);
    const ctx = { nodeName: 'testNode', direction: 'pre' } as any;
    await mw(ctx, async () => ({}));
    expect(logger).toHaveBeenCalledTimes(2);
    expect(logger.mock.calls[0][0]).toContain('[testNode] pre start');
    expect(logger.mock.calls[1][0]).toContain('[testNode] pre end');
  });

  it('createRetryMiddleware retries on failure', async () => {
    const mw = createRetryMiddleware({ maxRetries: 2 });
    let attempts = 0;
    const next = async () => {
      attempts++;
      if (attempts < 2) throw new Error('fail');
      return { success: true };
    };
    const res = await mw({} as any, next);
    expect(attempts).toBe(2);
    expect(res).toEqual({ success: true });
  });

  it('createRetryMiddleware respects maxRetries', async () => {
    const mw = createRetryMiddleware({ maxRetries: 1 });
    let attempts = 0;
    const next = async () => {
      attempts++;
      throw new Error('fail');
    };
    await expect(mw({} as any, next)).rejects.toThrow('fail');
    expect(attempts).toBe(2);
  });

  it('applyMiddleware applies pre and post middleware', async () => {
    const preOrder: string[] = [];
    const mPre = createMiddleware(async (ctx, next) => { preOrder.push(ctx.direction); return next(); });
    const mPost = createMiddleware(async (ctx, next) => { preOrder.push(ctx.direction); return next(); });
    const config = { pre: [mPre], post: [mPost] };
    const wrapped = applyMiddleware('test', async (state) => ({ ...state, updated: true }), config);
    const res = await wrapped({ init: true });
    expect(preOrder).toEqual(['pre', 'post']);
    expect(res).toEqual({ init: true, updated: true });
  });
});
