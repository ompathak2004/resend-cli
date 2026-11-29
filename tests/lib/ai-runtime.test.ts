import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineError } from '../../src/engine/index';
import {
  createAiRuntime,
  createModelClient,
  createNodeClock,
  createNodeStore,
  MISSING_AI_KEY_MESSAGE,
  needsAiKey,
  readFixtureMode,
  resolveStorePath,
} from '../../src/lib/ai-runtime';
import {
  chatCompletion,
  createFakeClock,
  jsonResponse,
  PLAN_FIXTURE_REQUEST,
  PLAN_FIXTURE_VALUE,
  TEST_API_KEY,
} from '../engine/model/helpers';

const isWindows = process.platform === 'win32';
const REPO_ROOT = resolve(__dirname, '..', '..');

const noFetch = (() =>
  Promise.reject(new Error('network'))) as unknown as typeof fetch;

describe('ai-runtime', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = join(
      tmpdir(),
      `ai-runtime-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(tmp, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  describe('createNodeStore', () => {
    it('writes, reads, lists, and removes files below the root', async () => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      expect(await store.read('sessions/a.json')).toBeUndefined();
      expect(await store.list('sessions')).toEqual([]);

      await store.write('sessions/b.json', '{"b":1}');
      await store.write('sessions/a.json', '{"a":1}');
      writeFileSync(join(tmp, 'ai', 'sessions', 'a.json.lock'), 'x');

      expect(await store.read('sessions/a.json')).toBe('{"a":1}');
      expect(await store.list('sessions')).toEqual(['a.json', 'b.json']);

      await store.remove('sessions/a.json');
      await store.remove('sessions/missing.json');
      expect(await store.read('sessions/a.json')).toBeUndefined();
    });

    it.skipIf(isWindows)('uses mode 0o600 for files', async () => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      await store.write('preferences.json', '{}');
      expect(statSync(join(tmp, 'ai', 'preferences.json')).mode & 0o777).toBe(
        0o600,
      );
    });

    it('runs withLock and releases the lock', async () => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      const result = await store.withLock('sessions/t.json', async () => {
        expect(existsSync(join(tmp, 'ai', 'sessions', 't.json.lock'))).toBe(
          true,
        );
        await store.write('sessions/t.json', 'locked write');
        return 7;
      });
      expect(result).toBe(7);
      expect(existsSync(join(tmp, 'ai', 'sessions', 't.json.lock'))).toBe(
        false,
      );
      expect(await store.read('sessions/t.json')).toBe('locked write');
    });

    it.each([
      '../x.json',
      'a/../../x.json',
      '/etc/passwd',
    ])('rejects the path %s', async (path) => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      await expect(store.read(path)).rejects.toThrow('inside');
      await expect(store.write(path, 'x')).rejects.toThrow('inside');
    });

    it('defaults to <configDir>/ai', async () => {
      const original = process.env.XDG_CONFIG_HOME;
      process.env.XDG_CONFIG_HOME = tmp;
      try {
        await createNodeStore().write('x.json', '1');
        expect(readFileSync(join(tmp, 'resend', 'ai', 'x.json'), 'utf-8')).toBe(
          '1',
        );
      } finally {
        if (original === undefined) {
          delete process.env.XDG_CONFIG_HOME;
        } else {
          process.env.XDG_CONFIG_HOME = original;
        }
      }
    });

    it('resolveStorePath keeps a nested path', () => {
      expect(resolveStorePath(tmp, 'a/b.json')).toBe(join(tmp, 'a', 'b.json'));
    });

    it.each([
      '',
      '.',
      './',
      '.\\',
      'a/./..',
    ])('resolveStorePath rejects the root itself: %j', (path) => {
      expect(() => resolveStorePath(tmp, path)).toThrow('inside');
    });

    it('runs concurrent withLock calls one after another without blocking the event loop', async () => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      const events: string[] = [];
      const pause = (ms: number) =>
        new Promise<void>((done) => setTimeout(done, ms));
      const started = Date.now();
      const first = store.withLock('sessions/q.json', async () => {
        events.push('a:start');
        const tick = pause(40).then(() => {
          events.push('tick');
        });
        await pause(150);
        await tick;
        events.push('a:end');
        return 'a';
      });
      const second = store.withLock('sessions/q.json', async () => {
        events.push('b:start');
        await pause(10);
        events.push('b:end');
        return 'b';
      });
      expect(await Promise.all([first, second])).toEqual(['a', 'b']);
      expect(events).toEqual(['a:start', 'tick', 'a:end', 'b:start', 'b:end']);
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(existsSync(join(tmp, 'ai', 'sessions', 'q.json.lock'))).toBe(
        false,
      );
    }, 20_000);

    it('releases the queue after a failed withLock call', async () => {
      const store = createNodeStore({ root: join(tmp, 'ai') });
      await expect(
        store.withLock('sessions/f.json', async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await store.withLock('sessions/f.json', async () => 2)).toBe(2);
    });
  });

  describe('fixture mode and key', () => {
    it('reads RESEND_AI_FIXTURES', () => {
      expect(readFixtureMode({})).toBeUndefined();
      expect(readFixtureMode({ RESEND_AI_FIXTURES: 'replay' })).toBe('replay');
      expect(readFixtureMode({ RESEND_AI_FIXTURES: 'record' })).toBe('record');
      expect(() => readFixtureMode({ RESEND_AI_FIXTURES: 'yes' })).toThrow(
        'RESEND_AI_FIXTURES',
      );
    });

    it('needs a key unless replaying', () => {
      expect(needsAiKey({})).toBe(true);
      expect(needsAiKey({ RESEND_AI_FIXTURES: 'record' })).toBe(true);
      expect(needsAiKey({ RESEND_AI_FIXTURES: 'replay' })).toBe(false);
    });

    it('throws missing_ai_key with the exact message and no fetch', () => {
      const fetch = vi.fn();
      let err: unknown;
      try {
        createModelClient({
          env: { CEREBRAS_API_KEY: '  ' },
          clock: createFakeClock(),
          fetch: fetch as unknown as typeof globalThis.fetch,
        });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(EngineError);
      expect((err as EngineError).code).toBe('missing_ai_key');
      expect((err as EngineError).message).toBe(MISSING_AI_KEY_MESSAGE);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('record mode needs a key', () => {
      expect(() =>
        createModelClient({
          env: { RESEND_AI_FIXTURES: 'record' },
          clock: createFakeClock(),
          fetch: noFetch,
        }),
      ).toThrow(EngineError);
    });

    it('replays the committed fixture with no key', async () => {
      const client = createModelClient({
        env: {
          RESEND_AI_FIXTURES: 'replay',
          RESEND_AI_FIXTURES_DIR: 'tests/fixtures/ai',
        },
        cwd: REPO_ROOT,
        clock: createFakeClock(),
        fetch: noFetch,
      });
      const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
      expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    });

    it('uses tests/fixtures/ai below the cwd by default', async () => {
      const client = createModelClient({
        env: { RESEND_AI_FIXTURES: 'replay' },
        cwd: REPO_ROOT,
        clock: createFakeClock(),
        fetch: noFetch,
      });
      const res = await client.generateJson(PLAN_FIXTURE_REQUEST);
      expect(res.value).toEqual(PLAN_FIXTURE_VALUE);
    });

    it('records to RESEND_AI_FIXTURES_DIR with the key and base URL from env', async () => {
      const fetch = vi.fn(async () =>
        jsonResponse(chatCompletion(JSON.stringify(PLAN_FIXTURE_VALUE))),
      );
      const client = createModelClient({
        env: {
          RESEND_AI_FIXTURES: 'record',
          RESEND_AI_FIXTURES_DIR: 'recorded',
          CEREBRAS_API_KEY: TEST_API_KEY,
          RESEND_AI_BASE_URL: 'http://localhost:9999/v1',
        },
        cwd: tmp,
        clock: createFakeClock(),
        fetch: fetch as unknown as typeof globalThis.fetch,
      });
      await client.generateJson(PLAN_FIXTURE_REQUEST);
      const calls = fetch.mock.calls as unknown as [string, RequestInit][];
      expect(calls[0][0]).toBe('http://localhost:9999/v1/chat/completions');
      expect(
        (calls[0][1].headers as Record<string, string>)['User-Agent'],
      ).toMatch(/^resend-cli:/);
      expect(existsSync(join(tmp, 'recorded'))).toBe(true);
    });

    it('rejects a base URL without https', () => {
      expect(() =>
        createModelClient({
          env: {
            CEREBRAS_API_KEY: TEST_API_KEY,
            RESEND_AI_BASE_URL: 'http://evil.example/v1',
          },
          clock: createFakeClock(),
          fetch: noFetch,
        }),
      ).toThrow(EngineError);
    });
  });

  describe('createNodeClock', () => {
    it('sleeps and can be aborted', async () => {
      const clock = createNodeClock();
      expect(Math.abs(clock.now() - Date.now())).toBeLessThan(50);
      await clock.sleep(1);
      const controller = new AbortController();
      const reason = new Error('stop');
      const pending = clock.sleep(60_000, controller.signal);
      controller.abort(reason);
      await expect(pending).rejects.toBe(reason);
      await expect(clock.sleep(1, controller.signal)).rejects.toBe(reason);
    });
  });

  describe('createAiRuntime', () => {
    it('builds every engine dependency', async () => {
      const onEvent = vi.fn();
      const deps = createAiRuntime({
        env: { RESEND_AI_FIXTURES: 'replay' },
        cwd: REPO_ROOT,
        storeRoot: join(tmp, 'ai'),
        onEvent,
      });
      expect(typeof deps.fetch).toBe('function');
      expect(typeof deps.transport).toBe('function');
      expect(typeof deps.resolveDns).toBe('function');
      expect(deps.model.id).toBe('cerebras:gpt-oss-120b');
      expect(deps.onEvent).toBe(onEvent);
      await deps.store.write('x.json', '1');
      expect(await deps.store.read('x.json')).toBe('1');
      await expect(
        deps.transport({
          url: new URL('https://acme.com'),
          address: 'not-an-address',
          family: 4,
          headers: {},
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: 'url_blocked' });
    });
  });
});
