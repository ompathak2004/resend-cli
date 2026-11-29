import { describe, expect, it, vi } from 'vitest';
import {
  addCorrection,
  canonicalJson,
  createMemoryStore,
  EMAIL_TYPES,
  EngineError,
  type EngineEvent,
  extractBrandKit,
  generateTemplate,
  refineTemplate,
  type Store,
  saveSession,
  toBrandDeps,
} from '../../src/engine/index';
import { createFakeClock } from './model/helpers';

const store: Store = {
  read: async () => undefined,
  write: async () => {},
  remove: async () => {},
  list: async () => [],
  withLock: (_path, fn) => fn(),
};

describe('engine public API', () => {
  it('lists the 19 email types', () => {
    expect(EMAIL_TYPES).toHaveLength(19);
    expect(new Set(EMAIL_TYPES).size).toBe(19);
  });

  it('EngineError carries code, retryable, details, and cause', () => {
    const cause = new Error('inner');
    const err = new EngineError('ai_rate_limited', 'msg', {
      retryable: true,
      details: { bucket: 'tokens_per_minute' },
      cause,
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('EngineError');
    expect(err.code).toBe('ai_rate_limited');
    expect(err.retryable).toBe(true);
    expect(err.details).toEqual({ bucket: 'tokens_per_minute' });
    expect(err.cause).toBe(cause);
    expect(new EngineError('missing_ai_key', 'm').retryable).toBe(false);
  });

  it('refineTemplate rejects with session_not_found for an unknown template', async () => {
    const err = await refineTemplate({ templateId: 'missing' }, {
      store: createMemoryStore(),
      clock: createFakeClock(),
    } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EngineError);
    expect(err).toMatchObject({ code: 'session_not_found' });
  });

  it('saveSession and addCorrection write through the store', async () => {
    const memory = createMemoryStore();
    const deps = { store: memory, clock: createFakeClock() };
    await addCorrection('Never use a hero image.', 'global', deps);
    expect(
      JSON.parse(memory.files.get('preferences.json') ?? ''),
    ).toMatchObject({
      corrections: [{ id: 'c1', text: 'Never use a hero image.' }],
    });
    const err = await saveSession('bad id!', {} as never, deps).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'session_not_found' });
  });

  it('generateTemplate runs the pipeline and checks the prompt first', async () => {
    const err = await generateTemplate({ prompt: '' }, {} as never).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(EngineError);
    expect(err).toMatchObject({ code: 'missing_prompt' });
  });

  it('extractBrandKit without a URL returns the neutral kit', async () => {
    const result = await extractBrandKit(
      { overrides: {}, noCache: false, refreshBrand: false },
      toBrandDeps({
        transport: vi.fn(),
        resolveDns: vi.fn(),
        store,
        clock: createFakeClock(),
      }),
    );
    expect(result.level).toBe('none');
    expect(result.blocked).toBeNull();
    expect(result.requests).toBe(0);
    expect(result.kit.colors.primary.value).toBe('#111111');
  });

  it('toBrandDeps maps the engine deps', async () => {
    const clock = createFakeClock(1_000);
    const events: EngineEvent[] = [];
    const transport = vi.fn();
    const resolveDns = vi.fn();
    const controller = new AbortController();
    const brand = toBrandDeps({
      transport,
      resolveDns,
      store,
      clock,
      signal: controller.signal,
      onEvent: (event) => events.push(event),
    });
    expect(brand.transport).toBe(transport);
    expect(brand.resolveDns).toBe(resolveDns);
    expect(brand.store).toBe(store);
    expect(brand.signal).toBe(controller.signal);
    expect(brand.now()).toBe(1_000);
    await brand.sleep(500);
    expect(clock.sleeps).toEqual([500]);
    brand.emit({ type: 'brand:start', url: 'https://acme.com' });
    expect(events).toEqual([{ type: 'brand:start', url: 'https://acme.com' }]);
  });

  it('toBrandDeps gives a signal and an emit without them', () => {
    const brand = toBrandDeps({
      transport: vi.fn(),
      resolveDns: vi.fn(),
      store,
      clock: createFakeClock(),
    });
    expect(brand.signal.aborted).toBe(false);
    expect(() =>
      brand.emit({ type: 'brand:start', url: 'https://acme.com' }),
    ).not.toThrow();
  });

  it('canonicalJson sorts keys at each level and drops undefined', () => {
    expect(
      canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: undefined } }),
    ).toBe('{"a":{"d":[2,{"y":2,"z":1}]},"b":1}');
  });
});
