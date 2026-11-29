import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCerebrasClient } from '../../../src/engine/model/cerebras';
import type { ModelClient } from '../../../src/engine/model/client';
import {
  createFixtureClient,
  fixtureHash,
  fixturePath,
} from '../../../src/engine/model/fixtures';
import { EngineError } from '../../../src/engine/types';
import { createNodeFixtureFiles } from '../../../src/lib/ai-runtime';
import {
  chatCompletion,
  createFakeClock,
  jsonResponse,
  PLAN_FIXTURE_REQUEST,
  PLAN_FIXTURE_VALUE,
  TEST_API_KEY,
} from './helpers';

const FIXTURES_DIR = resolve(__dirname, '..', '..', 'fixtures', 'ai');

const failingInner: ModelClient = {
  id: 'cerebras:gpt-oss-120b',
  generateJson: () => Promise.reject(new Error('network must not be used')),
};

describe('createFixtureClient replay', () => {
  it('returns the recorded answer with no network and latency 0', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = createFixtureClient({
      mode: 'replay',
      dir: FIXTURES_DIR,
      files: createNodeFixtureFiles(),
      clock: createFakeClock(),
    });
    const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    expect(res.model).toBe('gpt-oss-120b');
    expect(res.usage).toEqual({
      step: 'plan',
      inputTokens: 412,
      cachedInputTokens: 0,
      outputTokens: 96,
      latencyMs: 0,
    });
    expect(client.id).toBe('cerebras:gpt-oss-120b');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ignores promptCacheKey and timeoutMs in the hash', async () => {
    const client = createFixtureClient({
      mode: 'replay',
      dir: FIXTURES_DIR,
      files: createNodeFixtureFiles(),
      clock: createFakeClock(),
    });
    const res = await client.generateJson({
      ...PLAN_FIXTURE_REQUEST,
      promptCacheKey: 'other',
      timeoutMs: 1,
    });
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
  });

  it('throws a fixture miss for a changed request', async () => {
    const client = createFixtureClient({
      mode: 'replay',
      dir: FIXTURES_DIR,
      files: createNodeFixtureFiles(),
      clock: createFakeClock(),
    });
    const req = { ...PLAN_FIXTURE_REQUEST, user: 'something else' };
    const err = await client.generateJson(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EngineError);
    expect(err).toMatchObject({
      code: 'ai_unavailable',
      retryable: false,
      message:
        'No recorded model response for this request. Record it with RESEND_AI_FIXTURES=record and a CEREBRAS_API_KEY.',
      details: {
        fixtureMiss: true,
        step: 'plan',
        hash: fixtureHash('cerebras:gpt-oss-120b', req),
      },
    });
  });

  it('names the committed fixture by step and hash prefix', () => {
    const hash = fixtureHash('cerebras:gpt-oss-120b', PLAN_FIXTURE_REQUEST);
    const path = fixturePath(FIXTURES_DIR, 'plan', hash);
    expect(path.endsWith(`plan-${hash.slice(0, 16)}.json`)).toBe(true);
    const stored = JSON.parse(readFileSync(path, 'utf-8'));
    expect(stored.hash).toBe(hash);
    expect(stored.schemaVersion).toBe(1);
    expect(stored.promptVersion).toBe(1);
  });

  it('hash changes with each hashed field', () => {
    const base = fixtureHash('m', PLAN_FIXTURE_REQUEST);
    for (const change of [
      { system: 'x' },
      { user: 'x' },
      { schemaName: 'email_ast' as const },
      { schema: {} },
      { maxCompletionTokens: 1 },
      { reasoningEffort: 'medium' as const },
      { temperature: 0.3 },
    ]) {
      expect(fixtureHash('m', { ...PLAN_FIXTURE_REQUEST, ...change })).not.toBe(
        base,
      );
    }
    expect(fixtureHash('other', PLAN_FIXTURE_REQUEST)).not.toBe(base);
  });
});

describe('createFixtureClient record', () => {
  let dir: string;

  beforeEach(() => {
    dir = join(
      tmpdir(),
      `fixtures-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const recordingClient = (body: unknown) => {
    const clock = createFakeClock(Date.parse('2026-11-29T00:00:00.000Z'));
    const fetch = vi.fn(async () => jsonResponse(body));
    const inner = createCerebrasClient({
      apiKey: TEST_API_KEY,
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock,
      userAgent: 'resend-cli:test',
    });
    const client = createFixtureClient({
      mode: 'record',
      dir: join(dir, 'nested'),
      inner,
      files: createNodeFixtureFiles(),
      clock,
    });
    return { client, fetch };
  };

  it('writes a fixture that holds no key and no header', async () => {
    const { client, fetch } = recordingClient(
      chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE)),
    );
    const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    expect(fetch).toHaveBeenCalledTimes(1);

    const files = readdirSync(join(dir, 'nested'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^plan-[0-9a-f]{16}\.json$/);
    const text = readFileSync(join(dir, 'nested', files[0]), 'utf-8');
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).not.toContain('csk-');
    expect(text).not.toMatch(/authorization/i);
    expect(text).not.toMatch(/bearer/i);
    expect(text).not.toContain('User-Agent');
    expect(text).not.toContain(PLAN_FIXTURE_REQUEST.system);

    const stored = JSON.parse(text);
    expect(Object.keys(stored).sort()).toEqual([
      'hash',
      'model',
      'promptVersion',
      'recordedAt',
      'request',
      'response',
      'schemaVersion',
      'step',
    ]);
    expect(Object.keys(stored.request).sort()).toEqual([
      'maxCompletionTokens',
      'reasoningEffort',
      'schemaName',
      'systemSha256',
      'temperature',
      'user',
    ]);
    expect(stored.recordedAt).toBe('2026-11-29T00:00:00.000Z');
  });

  it('writes the same content as the committed fixture', async () => {
    const { client } = recordingClient(
      chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE)),
    );
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    const [name] = readdirSync(join(dir, 'nested'));
    const recorded = readFileSync(join(dir, 'nested', name), 'utf-8');
    const committed = readFileSync(join(FIXTURES_DIR, name), 'utf-8');
    expect(JSON.parse(recorded)).toEqual(JSON.parse(committed));
  });

  it('replays what it recorded', async () => {
    const { client } = recordingClient(
      chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE)),
    );
    await client.generateJson(PLAN_FIXTURE_REQUEST);
    const replay = createFixtureClient({
      mode: 'replay',
      dir: join(dir, 'nested'),
      files: createNodeFixtureFiles(),
      clock: createFakeClock(),
    });
    const res = await replay.generateJson(PLAN_FIXTURE_REQUEST);
    expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
  });

  it('does not record an invalid response', async () => {
    const { client } = recordingClient(
      chatCompletion('{"job":', { finishReason: 'length' }),
    );
    await expect(
      client.generateJson(PLAN_FIXTURE_REQUEST),
    ).rejects.toMatchObject({ code: 'ai_invalid_output' });
    expect(() => readdirSync(join(dir, 'nested'))).toThrow();
  });

  it('needs an inner client', () => {
    expect(() =>
      createFixtureClient({
        mode: 'record',
        dir,
        files: createNodeFixtureFiles(),
        clock: createFakeClock(),
      }),
    ).toThrow('inner');
    expect(
      createFixtureClient({
        mode: 'record',
        dir,
        inner: failingInner,
        files: createNodeFixtureFiles(),
        clock: createFakeClock(),
      }).id,
    ).toBe('cerebras:gpt-oss-120b');
  });
});
