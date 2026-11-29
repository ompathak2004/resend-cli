import type { Clock, ModelStep, ModelWaitEvent, StepUsage } from '../types';
import { rateLimitDeadlineError, rateLimitNeverFitsError } from './errors';

export interface RateLimits {
  rpm: number;
  uncachedTpm: number;
}

export const FREE_TRIAL_LIMITS: RateLimits = { rpm: 5, uncachedTpm: 30_000 };
export const DEVELOPER_LIMITS: RateLimits = {
  rpm: 1_000,
  uncachedTpm: 500_000,
};
export const TOTAL_DEADLINE_MS = 120_000;

export interface RateLimiter {
  schedule<T>(fn: () => Promise<T>): Promise<T>;
  acquire(
    cost: number,
    opts: { step: ModelStep; deadline: number; signal?: AbortSignal },
  ): Promise<void>;
  settle(cost: number, usage: StepUsage | undefined): void;
  on429(bucket?: string): void;
  snapshot(): { reqTokens: number; tokTokens: number };
}

export const createRateLimiter = (opts: {
  limits?: RateLimits;
  clock: Clock;
  onWait?: (event: ModelWaitEvent) => void;
}): RateLimiter => {
  const { rpm, uncachedTpm } = opts.limits ?? FREE_TRIAL_LIMITS;
  const { clock } = opts;
  let reqTokens = rpm;
  let tokTokens = uncachedTpm;
  let last = clock.now();
  let queue: Promise<unknown> = Promise.resolve();

  const refill = (): void => {
    const now = clock.now();
    const dt = Math.max(0, now - last) / 1000;
    last = now;
    reqTokens = Math.min(rpm, reqTokens + (dt * rpm) / 60);
    tokTokens = Math.min(uncachedTpm, tokTokens + (dt * uncachedTpm) / 60);
  };

  return {
    schedule<T>(fn: () => Promise<T>): Promise<T> {
      const run = queue.then(fn, fn);
      queue = run.catch(() => undefined);
      return run;
    },

    async acquire(cost, { step, deadline, signal }) {
      if (cost > uncachedTpm) {
        throw rateLimitNeverFitsError(step, cost, uncachedTpm);
      }
      for (;;) {
        signal?.throwIfAborted();
        refill();
        if (reqTokens >= 1 && tokTokens >= cost) {
          reqTokens -= 1;
          tokTokens -= cost;
          return;
        }
        const reqWait = ((1 - reqTokens) * 60_000) / rpm;
        const tokWait = ((cost - tokTokens) * 60_000) / uncachedTpm;
        const waitMs = Math.ceil(Math.max(reqWait, tokWait, 0));
        if (clock.now() + waitMs > deadline) {
          throw rateLimitDeadlineError(step, waitMs);
        }
        opts.onWait?.({
          type: 'model:wait',
          reason: 'rate_limit',
          waitMs,
          bucket:
            tokWait > reqWait ? 'tokens_per_minute' : 'requests_per_minute',
        });
        await clock.sleep(waitMs, signal);
      }
    },

    settle(cost, usage) {
      if (!usage) {
        return;
      }
      const actual =
        usage.inputTokens - usage.cachedInputTokens + usage.outputTokens;
      tokTokens = Math.min(uncachedTpm, tokTokens + Math.max(0, cost - actual));
    },

    on429(bucket) {
      refill();
      reqTokens = 0;
      if (bucket?.startsWith('tokens')) {
        tokTokens = 0;
      }
    },

    snapshot() {
      return { reqTokens, tokTokens };
    },
  };
};
