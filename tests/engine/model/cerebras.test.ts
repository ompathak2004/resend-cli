import { describe, expect, it, vi } from 'vitest';
import {
  CEREBRAS_BASE_URL,
  checkBaseUrl,
  createCerebrasClient,
  FREE_TIER_CONTEXT_TOKENS,
  rateLimitWaitMs,
  readUsage,
} from '../../../src/engine/model/cerebras';
import {
  estimateRequestTokens,
  type JsonRequest,
} from '../../../src/engine/model/client';
import { EngineError, type ModelWaitEvent } from '../../../src/engine/types';
import {
  chatCompletion,
  createFakeClock,
  jsonResponse,
  PLAN_FIXTURE_REQUEST,
  PLAN_FIXTURE_VALUE,
  TEST_API_KEY,
} from './helpers';

const ok = () =>
  jsonResponse(chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE)));

const setup = (
  responses: Array<Response | Error>,
  opts: { random?: () => number } = {},
) => {
  const clock = createFakeClock();
  const waits: ModelWaitEvent[] = [];
  const fetch = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) => {
      const next = responses.shift();
      if (!next) {
        throw new Error('no more responses');
      }
      if (next instanceof Error) {
        throw next;
      }
      return next;
    },
  );
  const client = createCerebrasClient({
    apiKey: TEST_API_KEY,
    fetch: fetch as unknown as typeof globalThis.fetch,
    clock,
    random: opts.random ?? (() => 0.5),
    userAgent: 'resend-cli:test',
    limits: { rpm: 1_000, uncachedTpm: 500_000 },
    onWait: (event) => waits.push(event),
  });
  return { client, clock, fetch, waits };
};

const rejection = async (promise: Promise<unknown>): Promise<EngineError> => {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(EngineError);
    return err as EngineError;
  }
  throw new Error('expected a rejection');
};

describe('createCerebrasClient request', () => {
  it('posts the documented body and headers', async () => {
    const { client, fetch } = setup([ok()]);
    await client.generateJson({
      ...PLAN_FIXTURE_REQUEST,
      promptCacheKey: 'resend-ai:none',
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${CEREBRAS_BASE_URL}/chat/completions`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${TEST_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': 'resend-cli:test',
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      model: 'gpt-oss-120b',
      messages: [
        { role: 'system', content: PLAN_FIXTURE_REQUEST.system },
        { role: 'user', content: PLAN_FIXTURE_REQUEST.user },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'email_plan',
          strict: true,
          schema: PLAN_FIXTURE_REQUEST.schema,
        },
      },
      max_completion_tokens: 800,
      reasoning_effort: 'low',
      temperature: 0,
    });
    for (const field of [
      'prompt_cache_key',
      'tools',
      'tool_choice',
      'stream',
      'min_tokens',
      'reasoning_format',
      'seed',
    ]) {
      expect(body).not.toHaveProperty(field);
    }
  });

  it('returns the parsed value, usage, and model', async () => {
    const { client } = setup([ok()]);
    const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(client.id).toBe('cerebras:gpt-oss-120b');
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    expect(res.model).toBe('gpt-oss-120b');
    expect(res.usage).toEqual({
      step: 'plan',
      inputTokens: 412,
      cachedInputTokens: 0,
      outputTokens: 96,
      latencyMs: 0,
    });
  });

  it('uses a custom base URL', async () => {
    const clock = createFakeClock();
    const fetch = vi.fn(async () => ok());
    const client = createCerebrasClient({
      apiKey: TEST_API_KEY,
      baseUrl: 'http://127.0.0.1:8787/v1/',
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      userAgent: 'ua',
    });
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(fetch.mock.calls[0]).toContain(
      'http://127.0.0.1:8787/v1/chat/completions',
    );
  });
});

describe('readUsage', () => {
  it('reads prompt_tokens_details.cached_tokens', () => {
    expect(
      readUsage(
        {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_tokens_details: { cached_tokens: 64 },
        },
        'write',
        5,
      ),
    ).toEqual({
      step: 'write',
      inputTokens: 100,
      cachedInputTokens: 64,
      outputTokens: 20,
      latencyMs: 5,
    });
  });

  it('reads prompt_token_details.cached_tokens', () => {
    expect(
      readUsage(
        {
          prompt_tokens: 100,
          completion_tokens: 20,
          prompt_token_details: { cached_tokens: 32 },
        },
        'write',
        0,
      ).cachedInputTokens,
    ).toBe(32);
  });

  it('defaults missing fields to 0', () => {
    expect(readUsage(undefined, 'plan', 0)).toEqual({
      step: 'plan',
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
    });
  });
});

describe('checkBaseUrl', () => {
  it.each([
    ['https://api.cerebras.ai/v1', 'https://api.cerebras.ai/v1'],
    ['https://proxy.example/v1/', 'https://proxy.example/v1'],
    ['http://localhost:8080/v1', 'http://localhost:8080/v1'],
    ['http://127.0.0.1/v1', 'http://127.0.0.1/v1'],
  ])('accepts %s', (input, expected) => {
    expect(checkBaseUrl(input)).toBe(expected);
  });

  it.each([
    'http://api.cerebras.ai/v1',
    'http://10.0.0.1/v1',
    'ftp://localhost/v1',
    'not a url',
    'https://user:pass@api.cerebras.ai/v1',
  ])('rejects %s', (input) => {
    expect(() => checkBaseUrl(input)).toThrow(EngineError);
  });

  it.each([
    'https://api.cerebras.ai/v1?key=1',
    'https://api.cerebras.ai/v1?',
    'https://api.cerebras.ai/v1#frag',
    'https://api.cerebras.ai/v1#',
    'http://localhost:8080/v1/?a=b#c',
  ])('rejects the query or fragment in %s', (input) => {
    let err: unknown;
    try {
      checkBaseUrl(input);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(EngineError);
    expect((err as EngineError).details?.reason).toBe('invalid_base_url');
  });
});

describe('error mapping without retry', () => {
  it.each([
    [401, 'ai_auth_error'],
    [403, 'ai_auth_error'],
    [402, 'ai_quota_error'],
    [404, 'ai_unavailable'],
    [400, 'ai_unavailable'],
    [413, 'ai_unavailable'],
    [422, 'ai_unavailable'],
  ])('HTTP %i gives %s after one call', async (status, code) => {
    const { client, fetch } = setup([
      jsonResponse({ message: 'secret body text' }, status),
    ]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe(code);
    expect(err.retryable).toBe(false);
    expect(err.details?.status).toBe(status);
    expect(err.message).toContain(String(status));
    expect(err.message).not.toContain('secret body text');
    expect(err.message).not.toContain(TEST_API_KEY);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('transport retries', () => {
  it.each([
    408, 500, 502, 503, 504,
  ])('retries HTTP %i twice with backoff, then fails', async (status) => {
    const { client, fetch, clock, waits } = setup([
      jsonResponse({}, status),
      jsonResponse({}, status),
      jsonResponse({}, status),
    ]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe(status === 408 ? 'ai_timeout' : 'ai_unavailable');
    expect(err.retryable).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(clock.sleeps).toEqual([1_000, 2_000]);
    expect(waits.map((w) => w.reason)).toEqual(['retry', 'retry']);
  });

  it('applies the random factor to the server backoff', async () => {
    const { client, clock } = setup(
      [jsonResponse({}, 503), jsonResponse({}, 503), ok()],
      { random: () => 0 },
    );
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(clock.sleeps).toEqual([500, 1_000]);
  });

  it('recovers after a 503', async () => {
    const { client, fetch } = setup([jsonResponse({}, 503), ok()]);
    const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries network errors twice', async () => {
    const { client, fetch } = setup([
      new TypeError('fetch failed'),
      new TypeError('fetch failed'),
      new TypeError('fetch failed'),
    ]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_unavailable');
    expect(err.details?.reason).toBe('network');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('takes a request token from the limiter before each retry', async () => {
    const clock = createFakeClock();
    const waits: ModelWaitEvent[] = [];
    const responses: Response[] = [];
    for (let i = 0; i < 5; i++) {
      responses.push(jsonResponse({}, 503), jsonResponse({}, 503), ok());
    }
    const fetch = vi.fn(async () => {
      const next = responses.shift();
      if (!next) {
        throw new Error('no more responses');
      }
      return next;
    });
    const client = createCerebrasClient({
      apiKey: TEST_API_KEY,
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      random: () => 0.5,
      userAgent: 'ua',
      limits: { rpm: 5, uncachedTpm: 500_000 },
      deadlineMs: Number.POSITIVE_INFINITY,
      onWait: (event) => waits.push(event),
    });
    for (let i = 0; i < 5; i++) {
      await client.generateJson(PLAN_FIXTURE_REQUEST);
    }
    expect(fetch).toHaveBeenCalledTimes(15);
    const limiterWaits = waits.filter(
      (w) => w.reason === 'rate_limit' && w.bucket === 'requests_per_minute',
    );
    expect(limiterWaits.length).toBeGreaterThan(0);
    expect(waits.filter((w) => w.reason === 'retry')).toHaveLength(10);
    const total = clock.sleeps.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeGreaterThanOrEqual((15 - 5) * 12_000);
  });

  it('does not retry other 5xx statuses', async () => {
    const { client, fetch } = setup([jsonResponse({}, 501)]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_unavailable');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries a timeout once with no wait', async () => {
    const timeout = () =>
      new DOMException('The operation timed out.', 'TimeoutError');
    const { client, fetch, clock } = setup([timeout(), timeout()]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_timeout');
    expect(err.details?.timeoutSeconds).toBe(20);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(clock.sleeps).toEqual([]);
  });

  it('never retries a user abort', async () => {
    const controller = new AbortController();
    const reason = new DOMException('cancelled', 'AbortError');
    const clock = createFakeClock();
    const fetch = vi.fn(async () => {
      controller.abort(reason);
      throw reason;
    });
    const client = createCerebrasClient({
      apiKey: TEST_API_KEY,
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      userAgent: 'ua',
    });
    await expect(
      client.generateJson({
        ...PLAN_FIXTURE_REQUEST,
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('HTTP 429', () => {
  const tooMany = (headers: Record<string, string> = {}, message = '') =>
    jsonResponse({ message }, 429, headers);

  it('waits for retry-after seconds', async () => {
    const { client, clock, waits } = setup([
      tooMany({ 'retry-after': '7' }, 'Requests per minute limit exceeded'),
      ok(),
    ]);
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(clock.sleeps).toEqual([7_000]);
    expect(waits).toEqual([
      {
        type: 'model:wait',
        reason: 'rate_limit',
        waitMs: 7_000,
        bucket: 'requests_per_minute',
      },
    ]);
  });

  it('uses x-ratelimit-reset-tokens-minute when retry-after is absent', async () => {
    const { client, clock } = setup([
      tooMany({ 'x-ratelimit-reset-tokens-minute': '3.25' }),
      ok(),
    ]);
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(clock.sleeps).toEqual([3_250]);
  });

  it('falls back to 12 s times the attempt with no headers', async () => {
    const { client, clock, fetch } = setup([
      tooMany(),
      tooMany(),
      tooMany({}, 'Tokens per minute limit exceeded'),
    ]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(clock.sleeps).toEqual([12_000, 24_000]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(err.code).toBe('ai_rate_limited');
    expect(err.retryable).toBe(true);
    expect(err.details?.bucket).toBe('tokens_per_minute');
    expect(err.details?.retryAfterMs).toBe(36_000);
  });

  it('gives retryAfterMs from retry-after on the final 429', async () => {
    const { client } = setup([
      tooMany({ 'retry-after': '1' }),
      tooMany({ 'retry-after': '1' }),
      tooMany({ 'retry-after': '9' }),
    ]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_rate_limited');
    expect(err.details?.retryAfterMs).toBe(9_000);
  });

  it('caps retry-after at 60 s', () => {
    const headers = new Headers({ 'retry-after': '600' });
    expect(rateLimitWaitMs(headers, 1, 0)).toBe(60_000);
  });

  it('reads retry-after as an HTTP date', () => {
    const now = Date.parse('2026-11-29T00:00:00Z');
    const headers = new Headers({
      'retry-after': 'Sun, 29 Nov 2026 00:00:05 GMT',
    });
    expect(rateLimitWaitMs(headers, 1, now)).toBe(5_000);
  });

  it('stops when the wait passes the total deadline', async () => {
    const clock = createFakeClock();
    const fetch = vi.fn(async () => tooMany({ 'retry-after': '30' }));
    const client = createCerebrasClient({
      apiKey: TEST_API_KEY,
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      userAgent: 'ua',
      deadlineMs: 20_000,
    });
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_rate_limited');
    expect(err.details?.retryAfterMs).toBe(30_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(clock.sleeps).toEqual([]);
  });
});

describe('invalid 200 responses', () => {
  it.each([
    ['length', chatCompletion('{"job":', { finishReason: 'length' }), 'length'],
    [
      'a tool call',
      chatCompletion(null, {
        finishReason: 'tool_calls',
        toolCalls: [{ id: 't', type: 'function' }],
      }),
      'tool_call',
    ],
    [
      'tool_calls with stop',
      chatCompletion('{}', { toolCalls: [{ id: 't', type: 'function' }] }),
      'tool_call',
    ],
    ['empty content', chatCompletion(''), 'parse'],
    ['invalid JSON', chatCompletion('{"job": nope'), 'parse'],
    ['null content', chatCompletion(null), 'parse'],
  ])('%s gives ai_invalid_output', async (_name, body, reason) => {
    const { client, fetch } = setup([jsonResponse(body)]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_invalid_output');
    expect(err.details).toMatchObject({
      reason,
      counted: true,
      step: 'plan',
      inputTokens: 412,
      outputTokens: 96,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a body that is not JSON gives parse', async () => {
    const { client } = setup([new Response('<html>', { status: 200 })]);
    const err = await rejection(client.generateJson(PLAN_FIXTURE_REQUEST));
    expect(err.code).toBe('ai_invalid_output');
    expect(err.details?.reason).toBe('parse');
  });
});

describe('token settlement', () => {
  const cost =
    estimateRequestTokens(PLAN_FIXTURE_REQUEST) +
    PLAN_FIXTURE_REQUEST.maxCompletionTokens;

  const run = async (first: unknown) => {
    const clock = createFakeClock();
    const responses = [jsonResponse(first), ok()];
    const fetch = vi.fn(async () => responses.shift() as Response);
    const client = createCerebrasClient({
      apiKey: TEST_API_KEY,
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      userAgent: 'ua',
      limits: { rpm: 1_000, uncachedTpm: Math.floor(cost * 1.5) },
    });
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    return clock.sleeps;
  };

  it('refunds unused tokens when the response has usage', async () => {
    const body = chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE), {
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    expect(await run(body)).toEqual([]);
  });

  it('keeps the whole reservation when the response has no usage', async () => {
    const body = {
      ...chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE)),
      usage: undefined,
    };
    const sleeps = await run(body);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThan(0);
  });
});

describe('context guard', () => {
  it('rejects a request at or above the free-tier context', async () => {
    const { client, fetch } = setup([ok()]);
    const req: JsonRequest = {
      ...PLAN_FIXTURE_REQUEST,
      user: 'x'.repeat(3 * 60_000),
      maxCompletionTokens: 5_000,
    };
    const err = await rejection(client.generateJson(req));
    expect(err.code).toBe('ai_unavailable');
    expect(err.details).toMatchObject({
      reason: 'context_limit',
      limit: FREE_TIER_CONTEXT_TOKENS,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
