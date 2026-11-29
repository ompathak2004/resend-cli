import { describe, expect, it } from 'vitest';
import { createInflight } from '../../../src/engine/cache/inflight';
import {
  brandViewHash,
  type L4KeyInput,
  l4Key,
  normalisePrompt,
  preferencesHash,
  sortedVarFlags,
} from '../../../src/engine/cache/keys';
import {
  RESPONSE_TTL_MS,
  readResponse,
  responsePath,
  sweepResponses,
  writeResponse,
} from '../../../src/engine/cache/responses';
import { createMemoryStore } from '../../../src/engine/cache/store';
import {
  brandPromptView,
  pageExcerpts,
  siteAllowedUrls,
} from '../../../src/engine/prompts/write';
import type { EmailAst, Plan, Usage } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';

const KEY_INPUT: L4KeyInput = {
  modelId: 'cerebras:gpt-oss-120b',
  promptVersion: 1,
  astSchemaVersion: 1,
  brandKitHash: 'abc',
  prompt: 'Password reset email',
  reasoningEffort: 'low',
  variables: [],
  preferencesHash: preferencesHash([]),
};

const viewHash = (kit = makeBrand()) =>
  brandViewHash(brandPromptView(kit), siteAllowedUrls(kit), pageExcerpts(kit));

describe('L4 key (4.8.2)', () => {
  it('is stable and ignores white-space differences', () => {
    expect(l4Key(KEY_INPUT)).toMatch(/^[0-9a-f]{64}$/);
    expect(l4Key({ ...KEY_INPUT, prompt: '  Password   reset\nemail ' })).toBe(
      l4Key(KEY_INPUT),
    );
    expect(normalisePrompt('a \t b')).toBe('a b');
  });

  it.each([
    ['prompt case', { prompt: 'password reset email' }],
    ['type override', { typeOverride: 'otp' as const }],
    ['reasoning effort', { reasoningEffort: 'medium' as const }],
    ['prompt version', { promptVersion: 2 }],
    ['schema version', { astSchemaVersion: 2 }],
    ['model', { modelId: 'other' }],
    ['brand view', { brandKitHash: 'def' }],
    [
      'preferences',
      { preferencesHash: preferencesHash(['Never use a hero.']) },
    ],
    ['variables', { variables: [{ key: 'a', type: 'string' as const }] }],
  ])('changes with the %s', (_name, change) => {
    expect(l4Key({ ...KEY_INPUT, ...change })).not.toBe(l4Key(KEY_INPUT));
  });

  it('sorts --var flags by key', () => {
    expect(
      sortedVarFlags([
        { key: 'b', type: 'number', fallbackValue: 1 },
        { key: 'a', type: 'string' },
      ]),
    ).toEqual([
      ['a', 'string', null],
      ['b', 'number', 1],
    ]);
  });

  it('hashes only what the model sees: a new colour keeps the key', () => {
    const red = makeBrand({ primary: '#FF0000' });
    const blue = makeBrand({ primary: '#0000FF' });
    expect(viewHash(red)).toBe(viewHash(blue));
    expect(viewHash(makeBrand({ name: 'Other' }))).not.toBe(viewHash(blue));
  });
});

const usage: Usage = {
  model: 'm',
  calls: 2,
  inputTokens: 1,
  cachedInputTokens: 0,
  outputTokens: 1,
  costUsd: 0,
  steps: [],
};
const plan: Plan = {
  job: 'j',
  type: 'password_reset',
  legalClass: 'transactional',
  language: 'en',
  tone: 'neutral',
  variables: [],
};
const ast = FIXTURE_ASTS.password_reset as EmailAst;

describe('L4 response files', () => {
  it('writes and reads an entry until it expires', async () => {
    const store = createMemoryStore();
    await writeResponse(
      store,
      { key: 'k1', promptVersion: 1, model: 'm', plan, ast, usage },
      1_000,
    );
    const entry = await readResponse(store, 'k1', 2_000);
    expect(entry?.ast).toEqual(ast);
    expect(entry?.schemaVersion).toBe(1);
    expect(await readResponse(store, 'k1', 1_000 + RESPONSE_TTL_MS + 1)).toBe(
      undefined,
    );
    expect(store.files.has(responsePath('k1'))).toBe(false);
  });

  it('deletes a file that does not parse or has an unknown version', async () => {
    const store = createMemoryStore({
      [responsePath('bad')]: '{not json',
      [responsePath('old')]: JSON.stringify({ schemaVersion: 9, key: 'old' }),
    });
    expect(await readResponse(store, 'bad', 0)).toBeUndefined();
    expect(await readResponse(store, 'old', 0)).toBeUndefined();
    expect(store.files.size).toBe(0);
  });

  it('never fails the run for a store error', async () => {
    const store = createMemoryStore();
    store.read = async () => {
      throw new Error('disk');
    };
    store.write = async () => {
      throw new Error('disk');
    };
    expect(await readResponse(store, 'k', 0)).toBeUndefined();
    await expect(
      writeResponse(
        store,
        { key: 'k', promptVersion: 1, model: 'm', plan, ast, usage },
        0,
      ),
    ).resolves.toBeUndefined();
  });

  it('sweeps expired files and keeps the newest files under the limit', async () => {
    const store = createMemoryStore();
    for (let index = 0; index < 5; index++) {
      await writeResponse(
        store,
        { key: `k${index}`, promptVersion: 1, model: 'm', plan, ast, usage },
        index * 1_000,
      );
    }
    await store.write(responsePath('broken'), 'x');
    const removed = await sweepResponses(store, 10_000, 3);
    expect(removed).toBe(3);
    expect(await store.list('cache/responses')).toEqual([
      'k2.json',
      'k3.json',
      'k4.json',
    ]);
  });
});

describe('memory store and in-flight de-duplication', () => {
  it('lists only direct children', async () => {
    const store = createMemoryStore();
    await store.write('a/b.json', '1');
    await store.write('a/c/d.json', '2');
    expect(await store.list('a')).toEqual(['b.json']);
    await store.remove('a/b.json');
    expect(await store.read('a/b.json')).toBeUndefined();
  });

  it('runs locked work one at a time', async () => {
    const store = createMemoryStore();
    const order: string[] = [];
    await Promise.all([
      store.withLock('x', async () => {
        order.push('a1');
        await new Promise((done) => setTimeout(done, 5));
        order.push('a2');
      }),
      store.withLock('x', async () => {
        order.push('b');
      }),
    ]);
    expect(order).toEqual(['a1', 'a2', 'b']);
  });

  it('shares one promise for the same key', async () => {
    const inflight = createInflight();
    let runs = 0;
    const work = () =>
      new Promise<number>((done) => {
        runs += 1;
        setTimeout(() => done(42), 5);
      });
    const [a, b] = await Promise.all([
      inflight.run('k', work),
      inflight.run('k', work),
    ]);
    expect([a, b, runs]).toEqual([42, 42, 1]);
    expect(inflight.size()).toBe(0);
  });

  it('aborts and forgets the shared work only when every caller aborted', async () => {
    const inflight = createInflight();
    const signals: AbortSignal[] = [];
    const work = (signal: AbortSignal) =>
      new Promise<number>((done) => {
        signals.push(signal);
        setTimeout(() => done(7), 5);
      });
    const one = new AbortController();
    const two = new AbortController();
    const a = inflight.join('k', work, one.signal);
    const b = inflight.join('k', work, two.signal);
    expect([a.leader, b.leader]).toEqual([true, false]);
    await Promise.resolve();
    one.abort(new Error('one'));
    await expect(a.promise).rejects.toThrow('one');
    expect(signals[0].aborted).toBe(false);
    two.abort(new Error('two'));
    await expect(b.promise).rejects.toThrow('two');
    expect(signals[0].aborted).toBe(true);
    expect(inflight.size()).toBe(0);
    const c = inflight.join('k', work);
    expect(c.leader).toBe(true);
    await expect(c.promise).resolves.toBe(7);
  });
});
