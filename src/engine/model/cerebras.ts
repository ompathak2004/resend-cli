import {
  type Clock,
  EngineError,
  type ModelStep,
  type ModelWaitEvent,
  type StepUsage,
} from '../types';
import {
  estimateRequestTokens,
  type JsonRequest,
  type JsonResponse,
  type ModelClient,
} from './client';
import {
  contextLimitError,
  errorForStatus,
  invalidOutputError,
  networkError,
  RETRYABLE_STATUSES,
  timeoutError,
} from './errors';
import {
  createRateLimiter,
  type RateLimits,
  TOTAL_DEADLINE_MS,
} from './rate-limiter';

export const CEREBRAS_BASE_URL = 'https://api.cerebras.ai/v1';
export const CEREBRAS_MODEL = 'gpt-oss-120b';
export const CEREBRAS_CLIENT_ID = `cerebras:${CEREBRAS_MODEL}`;
export const FREE_TIER_CONTEXT_TOKENS = 65_000;
export const TRANSPORT_RETRIES = 2;
export const TIMEOUT_RETRIES = 1;
export const RETRY_AFTER_MAX_MS = 60_000;
export const RATE_LIMIT_FALLBACK_STEP_MS = 12_000;
export const SERVER_RETRY_BASE_MS: readonly number[] = [1_000, 2_000];

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

export interface CerebrasClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch: typeof globalThis.fetch;
  clock: Clock;
  random?: () => number;
  userAgent: string;
  limits?: RateLimits;
  contextTokens?: number;
  deadlineMs?: number;
  onWait?: (event: ModelWaitEvent) => void;
}

export const checkBaseUrl = (baseUrl: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new EngineError(
      'ai_unavailable',
      'The model base URL is not a valid URL.',
      { details: { reason: 'invalid_base_url' } },
    );
  }
  const local = LOCAL_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new EngineError(
      'ai_unavailable',
      'The model base URL must use https, except for localhost.',
      { details: { reason: 'base_url_not_https' } },
    );
  }
  if (parsed.username || parsed.password) {
    throw new EngineError(
      'ai_unavailable',
      'The model base URL must not contain credentials.',
      { details: { reason: 'invalid_base_url' } },
    );
  }
  if (parsed.search || parsed.hash || /[?#]/.test(parsed.href)) {
    throw new EngineError(
      'ai_unavailable',
      'The model base URL must not contain a query or a fragment.',
      { details: { reason: 'invalid_base_url' } },
    );
  }
  return parsed.toString().replace(/\/+$/, '');
};

export const buildCerebrasBody = (req: JsonRequest) => ({
  model: CEREBRAS_MODEL,
  messages: [
    { role: 'system', content: req.system },
    { role: 'user', content: req.user },
  ],
  response_format: {
    type: 'json_schema',
    json_schema: { name: req.schemaName, strict: true, schema: req.schema },
  },
  max_completion_tokens: req.maxCompletionTokens,
  reasoning_effort: req.reasoningEffort,
  temperature: req.temperature,
});

const toNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;

export const readUsage = (
  raw: unknown,
  step: ModelStep,
  latencyMs: number,
): StepUsage => {
  const usage = asRecord(raw) ?? {};
  const details =
    asRecord(usage.prompt_tokens_details) ??
    asRecord(usage.prompt_token_details) ??
    {};
  return {
    step,
    inputTokens: toNumber(usage.prompt_tokens),
    cachedInputTokens: toNumber(details.cached_tokens),
    outputTokens: toNumber(usage.completion_tokens),
    latencyMs,
  };
};

const parseSecondsHeader = (value: string | null): number | undefined => {
  if (value === null || value.trim() === '') {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  return undefined;
};

export const rateLimitWaitMs = (
  headers: Headers,
  attempt: number,
  now: number,
): number => {
  const retryAfter = headers.get('retry-after');
  let waitMs = parseSecondsHeader(retryAfter);
  if (waitMs === undefined && retryAfter) {
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) {
      waitMs = Math.max(0, date - now);
    }
  }
  waitMs ??= parseSecondsHeader(headers.get('x-ratelimit-reset-tokens-minute'));
  waitMs ??= RATE_LIMIT_FALLBACK_STEP_MS * attempt;
  return Math.min(RETRY_AFTER_MAX_MS, Math.ceil(waitMs));
};

const BUCKET_WORDS: Record<string, string> = {
  rpm: 'requests_per_minute',
  rph: 'requests_per_hour',
  rpd: 'requests_per_day',
  tpm: 'tokens_per_minute',
  tph: 'tokens_per_hour',
  tpd: 'tokens_per_day',
};

export const detectBucket = (
  message: string,
  headers: Headers,
): string | undefined => {
  const phrase = /\b(requests?|tokens?)\s+per\s+(minute|hour|day)\b/i.exec(
    message,
  );
  if (phrase) {
    const kind = phrase[1].toLowerCase().startsWith('request')
      ? 'requests'
      : 'tokens';
    return `${kind}_per_${phrase[2].toLowerCase()}`;
  }
  const short = /\b(rpm|rph|rpd|tpm|tph|tpd)\b/i.exec(message);
  if (short) {
    return BUCKET_WORDS[short[1].toLowerCase()];
  }
  if (headers.get('x-ratelimit-remaining-tokens-minute') === '0') {
    return 'tokens_per_minute';
  }
  if (headers.get('x-ratelimit-remaining-requests-day') === '0') {
    return 'requests_per_day';
  }
  return undefined;
};

const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    const text = await response.text();
    try {
      const parsed = asRecord(JSON.parse(text));
      const message = parsed?.message ?? asRecord(parsed?.error)?.message;
      return typeof message === 'string' ? message : text;
    } catch {
      return text;
    }
  } catch {
    return '';
  }
};

const discardBody = async (response: Response): Promise<void> => {
  try {
    await response.body?.cancel();
  } catch {
    return;
  }
};

type Attempt<T> =
  | { kind: 'ok'; response: JsonResponse<T> }
  | {
      kind: 'retry';
      error: EngineError;
      class: 'rate_limit' | 'server' | 'timeout';
      response?: Response;
    };

export const createCerebrasClient = (
  options: CerebrasClientOptions,
): ModelClient => {
  const baseUrl = checkBaseUrl(options.baseUrl ?? CEREBRAS_BASE_URL);
  const endpoint = `${baseUrl}/chat/completions`;
  const { clock } = options;
  const random = options.random ?? Math.random;
  const contextTokens = options.contextTokens ?? FREE_TIER_CONTEXT_TOKENS;
  const deadlineMs = options.deadlineMs ?? TOTAL_DEADLINE_MS;
  const limiter = createRateLimiter({
    limits: options.limits,
    clock,
    onWait: options.onWait,
  });

  const attempt = async <T>(
    req: JsonRequest,
    cost: number,
  ): Promise<Attempt<T>> => {
    const timeout = AbortSignal.timeout(req.timeoutMs);
    const signal = req.signal
      ? AbortSignal.any([timeout, req.signal])
      : timeout;
    const started = clock.now();
    let response: Response;
    let text: string;
    try {
      response = await options.fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': options.userAgent,
        },
        body: JSON.stringify(buildCerebrasBody(req)),
        signal,
      });
      if (response.status !== 200) {
        return await failure(req, response);
      }
      text = await response.text();
    } catch (err) {
      if (req.signal?.aborted) {
        throw req.signal.reason;
      }
      if (err instanceof EngineError) {
        throw err;
      }
      if (timeout.aborted || (err as Error)?.name === 'TimeoutError') {
        return {
          kind: 'retry',
          error: timeoutError(req.step, req.timeoutMs, err),
          class: 'timeout',
        };
      }
      return {
        kind: 'retry',
        error: networkError(req.step, err),
        class: 'server',
      };
    }
    const usageLatency = clock.now() - started;
    let body: Record<string, unknown> | undefined;
    try {
      body = asRecord(JSON.parse(text));
    } catch {
      body = undefined;
    }
    if (!body) {
      throw invalidOutputError(req.step, 'parse');
    }
    const usage = readUsage(body.usage, req.step, usageLatency);
    limiter.settle(cost, asRecord(body.usage) ? usage : undefined);
    const choices = Array.isArray(body.choices) ? body.choices : [];
    const choice = asRecord(choices[0]);
    const message = asRecord(choice?.message);
    const finish = choice?.finish_reason;
    const toolCalls = message?.tool_calls;
    if (
      finish === 'tool_calls' ||
      (Array.isArray(toolCalls) && toolCalls.length > 0)
    ) {
      throw invalidOutputError(req.step, 'tool_call', usage);
    }
    if (finish === 'length') {
      throw invalidOutputError(req.step, 'length', usage);
    }
    const content = message?.content;
    if (
      finish !== 'stop' ||
      typeof content !== 'string' ||
      content.trim() === ''
    ) {
      throw invalidOutputError(req.step, 'parse', usage);
    }
    let value: T;
    try {
      value = JSON.parse(content) as T;
    } catch {
      throw invalidOutputError(req.step, 'parse', usage);
    }
    return {
      kind: 'ok',
      response: {
        value,
        usage,
        model: typeof body.model === 'string' ? body.model : CEREBRAS_MODEL,
      },
    };
  };

  const failure = async <T>(
    req: JsonRequest,
    response: Response,
  ): Promise<Attempt<T>> => {
    const { status } = response;
    if (status === 429) {
      const message = await readErrorMessage(response);
      const bucket = detectBucket(message, response.headers);
      limiter.on429(bucket);
      return {
        kind: 'retry',
        error: errorForStatus(status, req.step, { bucket }),
        class: 'rate_limit',
        response,
      };
    }
    await discardBody(response);
    const error = errorForStatus(status, req.step);
    if (RETRYABLE_STATUSES.has(status)) {
      return { kind: 'retry', error, class: 'server' };
    }
    throw error;
  };

  const run = async <T>(req: JsonRequest): Promise<JsonResponse<T>> => {
    req.signal?.throwIfAborted();
    const deadline = clock.now() + deadlineMs;
    const cost = estimateRequestTokens(req) + req.maxCompletionTokens;
    if (cost >= contextTokens) {
      throw contextLimitError(req.step, cost, contextTokens);
    }
    await limiter.acquire(cost, {
      step: req.step,
      deadline,
      signal: req.signal,
    });
    let transportRetries = 0;
    let timeoutRetries = 0;
    for (;;) {
      const result = await attempt<T>(req, cost);
      if (result.kind === 'ok') {
        return result.response;
      }
      let waitMs = 0;
      let error = result.error;
      if (result.class === 'timeout') {
        if (timeoutRetries >= TIMEOUT_RETRIES) {
          throw error;
        }
        timeoutRetries += 1;
      } else {
        if (result.class === 'rate_limit' && result.response) {
          waitMs = rateLimitWaitMs(
            result.response.headers,
            transportRetries + 1,
            clock.now(),
          );
          error = errorForStatus(429, req.step, {
            bucket: String(error.details?.bucket ?? 'unknown'),
            retryAfterMs: waitMs,
          });
        }
        if (transportRetries >= TRANSPORT_RETRIES) {
          throw error;
        }
        transportRetries += 1;
        if (result.class !== 'rate_limit') {
          const base = SERVER_RETRY_BASE_MS[transportRetries - 1] ?? 2_000;
          waitMs = Math.round(base * (0.5 + random()));
        }
      }
      if (clock.now() + waitMs > deadline) {
        throw error;
      }
      if (waitMs > 0) {
        const bucket = error.details?.bucket;
        options.onWait?.({
          type: 'model:wait',
          reason: result.class === 'rate_limit' ? 'rate_limit' : 'retry',
          waitMs,
          ...(typeof bucket === 'string' ? { bucket } : {}),
        });
        await clock.sleep(waitMs, req.signal);
      }
      req.signal?.throwIfAborted();
      if (result.class !== 'rate_limit') {
        await limiter.acquire(0, {
          step: req.step,
          deadline,
          signal: req.signal,
        });
      }
    }
  };

  return {
    id: CEREBRAS_CLIENT_ID,
    generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
      return limiter.schedule(() => run<T>(req));
    },
  };
};
