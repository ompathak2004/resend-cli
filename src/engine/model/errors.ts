import {
  EngineError,
  type EngineErrorDetails,
  type ModelStep,
  type StepUsage,
} from '../types';

export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([
  408, 429, 500, 502, 503, 504,
]);

export type InvalidOutputReason = 'length' | 'tool_call' | 'parse';

export const FIXTURE_MISS_MESSAGE =
  'No recorded model response for this request. Record it with RESEND_AI_FIXTURES=record and a CEREBRAS_API_KEY.';

export const errorForStatus = (
  status: number,
  step: ModelStep,
  opts: { bucket?: string; retryAfterMs?: number; cause?: unknown } = {},
): EngineError => {
  const where = `HTTP ${status} in step ${step}`;
  if (status === 401 || status === 403) {
    return new EngineError('ai_auth_error', `Cerebras returned ${where}.`, {
      details: { status, step },
    });
  }
  if (status === 402) {
    return new EngineError('ai_quota_error', `Cerebras returned ${where}.`, {
      details: { status, step },
    });
  }
  if (status === 429) {
    const bucket = opts.bucket ?? 'unknown';
    const details: EngineErrorDetails = { status, step, bucket };
    if (opts.retryAfterMs !== undefined) {
      details.retryAfterMs = opts.retryAfterMs;
    }
    return new EngineError(
      'ai_rate_limited',
      `Cerebras returned ${where} (${bucket}).`,
      { retryable: true, details, cause: opts.cause },
    );
  }
  if (status === 408) {
    return new EngineError('ai_timeout', `Cerebras returned ${where}.`, {
      retryable: true,
      details: { status, step },
    });
  }
  return new EngineError('ai_unavailable', `Cerebras returned ${where}.`, {
    retryable: status >= 500,
    details: { status, step, reason: `http_${status}` },
  });
};

export const networkError = (step: ModelStep, cause: unknown): EngineError =>
  new EngineError(
    'ai_unavailable',
    `Cerebras could not be reached in step ${step}.`,
    { retryable: true, details: { step, reason: 'network' }, cause },
  );

export const timeoutError = (
  step: ModelStep,
  timeoutMs: number,
  cause?: unknown,
): EngineError =>
  new EngineError(
    'ai_timeout',
    `Cerebras did not answer in ${Math.round(timeoutMs / 1000)} s in step ${step}.`,
    {
      retryable: true,
      details: { step, timeoutSeconds: Math.round(timeoutMs / 1000) },
      cause,
    },
  );

export const invalidOutputError = (
  step: ModelStep,
  reason: InvalidOutputReason,
  usage?: StepUsage,
): EngineError => {
  const details: EngineErrorDetails = { step, reason, counted: true };
  if (usage) {
    details.inputTokens = usage.inputTokens;
    details.cachedInputTokens = usage.cachedInputTokens;
    details.outputTokens = usage.outputTokens;
  }
  return new EngineError(
    'ai_invalid_output',
    `Cerebras returned output that is not usable in step ${step} (${reason}).`,
    { retryable: true, details },
  );
};

export const rateLimitNeverFitsError = (
  step: ModelStep,
  cost: number,
  limit: number,
): EngineError =>
  new EngineError(
    'ai_rate_limited',
    `The request of step ${step} needs ${cost} tokens, above the limit of ${limit} tokens per minute.`,
    { details: { step, bucket: 'tokens_per_minute', cost, limit } },
  );

export const rateLimitDeadlineError = (
  step: ModelStep,
  waitMs: number,
): EngineError =>
  new EngineError(
    'ai_rate_limited',
    `The rate limit wait for step ${step} passes the total deadline.`,
    {
      retryable: true,
      details: { step, bucket: 'client', retryAfterMs: Math.ceil(waitMs) },
    },
  );

export const contextLimitError = (
  step: ModelStep,
  tokens: number,
  limit: number,
): EngineError =>
  new EngineError(
    'ai_unavailable',
    `The request of step ${step} needs about ${tokens} tokens, above the context limit of ${limit}.`,
    { details: { step, reason: 'context_limit', tokens, limit } },
  );

export const fixtureMissError = (step: ModelStep, hash: string): EngineError =>
  new EngineError('ai_unavailable', FIXTURE_MISS_MESSAGE, {
    details: { fixtureMiss: true, step, hash },
  });
