import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  FREE_TRIAL_LIMITS,
} from '../../../src/engine/model/rate-limiter';
import { EngineError, type ModelWaitEvent } from '../../../src/engine/types';
import { createFakeClock } from './helpers';

const usage = (input: number, cached: number, output: number) => ({
  step: 'plan' as const,
  inputTokens: input,
  cachedInputTokens: cached,
  outputTokens: output,
  latencyMs: 0,
});

describe('createRateLimiter', () => {
  it('defaults to the free-trial limits', () => {
    const limiter = createRateLimiter({ clock: createFakeClock() });
    expect(FREE_TRIAL_LIMITS).toEqual({ rpm: 5, uncachedTpm: 30_000 });
    expect(limiter.snapshot()).toEqual({ reqTokens: 5, tokTokens: 30_000 });
  });

  it('lets 5 requests pass and makes the 6th wait 12 s', async () => {
    const clock = createFakeClock();
    const waits: ModelWaitEvent[] = [];
    const limiter = createRateLimiter({
      clock,
      onWait: (event) => waits.push(event),
    });
    const deadline = clock.now() + 120_000;
    for (let i = 0; i < 5; i++) {
      await limiter.acquire(100, { step: 'plan', deadline });
    }
    expect(clock.sleeps).toEqual([]);
    await limiter.acquire(100, { step: 'plan', deadline });
    expect(clock.sleeps).toEqual([12_000]);
    expect(waits).toEqual([
      {
        type: 'model:wait',
        reason: 'rate_limit',
        waitMs: 12_000,
        bucket: 'requests_per_minute',
      },
    ]);
  });

  it('waits for the token bucket to refill', async () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    const deadline = clock.now() + 120_000;
    await limiter.acquire(25_000, { step: 'write', deadline });
    await limiter.acquire(10_000, { step: 'write', deadline });
    expect(clock.sleeps).toEqual([10_000]);
  });

  it('rejects a request that can never fit', async () => {
    const limiter = createRateLimiter({ clock: createFakeClock() });
    await expect(
      limiter.acquire(30_001, { step: 'write', deadline: Infinity }),
    ).rejects.toMatchObject({ code: 'ai_rate_limited', retryable: false });
  });

  it('rejects a wait past the deadline without sleeping', async () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    const deadline = clock.now() + 5_000;
    await limiter.acquire(30_000, { step: 'write', deadline });
    const err = await limiter
      .acquire(3_000, { step: 'write', deadline })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EngineError);
    expect((err as EngineError).code).toBe('ai_rate_limited');
    expect(clock.sleeps).toEqual([]);
  });

  it('gives back unused reserved tokens on settle', async () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    await limiter.acquire(10_400, { step: 'write', deadline: Infinity });
    expect(limiter.snapshot().tokTokens).toBe(19_600);
    limiter.settle(10_400, usage(5_600, 2_000, 1_750));
    expect(limiter.snapshot().tokTokens).toBe(19_600 + 10_400 - 5_350);
  });

  it('keeps the reservation on settle without usage', async () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    await limiter.acquire(10_400, { step: 'write', deadline: Infinity });
    limiter.settle(10_400, undefined);
    expect(limiter.snapshot().tokTokens).toBe(19_600);
  });

  it('takes only a request token for a cost of 0', async () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    await limiter.acquire(10_400, { step: 'write', deadline: Infinity });
    await limiter.acquire(0, { step: 'write', deadline: Infinity });
    expect(limiter.snapshot()).toEqual({ reqTokens: 3, tokTokens: 19_600 });
  });

  it('empties the request bucket on 429 and the token bucket for tokens', () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock });
    limiter.on429('requests_per_minute');
    expect(limiter.snapshot()).toEqual({ reqTokens: 0, tokTokens: 30_000 });
    limiter.on429('tokens_per_minute');
    expect(limiter.snapshot()).toEqual({ reqTokens: 0, tokTokens: 0 });
  });

  it('runs scheduled calls one at a time', async () => {
    const limiter = createRateLimiter({ clock: createFakeClock() });
    const order: string[] = [];
    let release: () => void = () => {};
    const first = limiter.schedule(async () => {
      order.push('a:start');
      await new Promise<void>((done) => {
        release = done;
      });
      order.push('a:end');
    });
    const second = limiter.schedule(async () => {
      order.push('b');
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['a:start']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['a:start', 'a:end', 'b']);
  });

  it('keeps the queue running after a failure', async () => {
    const limiter = createRateLimiter({ clock: createFakeClock() });
    await expect(
      limiter.schedule(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    await expect(limiter.schedule(async () => 'next')).resolves.toBe('next');
  });
});
