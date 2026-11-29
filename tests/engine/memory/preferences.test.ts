import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../../src/engine/cache/store';
import {
  addCorrection,
  applyDefaults,
  CORRECTION_MAX_CHARS,
  emptyPreferences,
  listCorrections,
  MAX_CORRECTIONS,
  PREFERENCES_PATH,
  PROMPT_PREFERENCES_MAX,
  preferencesFor,
  preferencesKey,
  readPreferences,
  removeCorrection,
  STANDING_RULE_PATTERN,
} from '../../../src/engine/memory/preferences';
import {
  nullStore,
  prepareStore,
  STORE_NEWER_WARNING,
  STORE_SCHEMA_PATH,
} from '../../../src/engine/memory/schema';
import type { Plan } from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';

const setup = () => {
  const store = createMemoryStore();
  const clock = createFakeClock();
  return { store, clock, deps: { store, clock } };
};

describe('preferences file', () => {
  it('adds corrections with ids, a scope, and a time inside the lock', async () => {
    const t = setup();
    const lock = vi.spyOn(t.store, 'withLock');
    await addCorrection('Never use a hero image.', 'global', t.deps);
    await addCorrection('Write Acme Cloud, not AcmeCloud.', 'Acme.com', t.deps);
    expect(lock).toHaveBeenCalledWith(PREFERENCES_PATH, expect.any(Function));
    const prefs = await readPreferences(t.store);
    expect(prefs.corrections).toEqual([
      {
        id: 'c1',
        scope: 'global',
        text: 'Never use a hero image.',
        createdAt: new Date(t.clock.now()).toISOString(),
      },
      {
        id: 'c2',
        scope: 'acme.com',
        text: 'Write Acme Cloud, not AcmeCloud.',
        createdAt: new Date(t.clock.now()).toISOString(),
      },
    ]);
  });

  it('cuts a correction at 200 characters and redacts secrets and addresses', async () => {
    const t = setup();
    await addCorrection('x'.repeat(300), 'global', t.deps);
    await addCorrection(
      'Never show csk-0123456789abcdef0123 or ops@acme.com',
      'global',
      t.deps,
    );
    const [long, secret] = await listCorrections(t.deps);
    expect(long.text).toHaveLength(CORRECTION_MAX_CHARS);
    expect(secret.text).toBe('Never show [REDACTED] or [email]');
    expect(t.store.files.get(PREFERENCES_PATH)).not.toContain('csk-');
  });

  it('keeps at most 20 corrections and drops the oldest', async () => {
    const t = setup();
    for (let index = 1; index <= MAX_CORRECTIONS + 2; index++) {
      await addCorrection(`Rule ${index}`, 'global', t.deps);
    }
    const corrections = await listCorrections(t.deps);
    expect(corrections).toHaveLength(MAX_CORRECTIONS);
    expect(corrections[0].text).toBe('Rule 3');
    expect(corrections.at(-1)?.id).toBe(`c${MAX_CORRECTIONS + 2}`);
  });

  it('rejects an empty text or scope', async () => {
    const t = setup();
    await expect(addCorrection('   ', 'global', t.deps)).rejects.toThrow();
    await expect(addCorrection('Rule', ' ', t.deps)).rejects.toThrow();
    expect(t.store.files.size).toBe(0);
  });

  it('removes a correction by id', async () => {
    const t = setup();
    await addCorrection('Rule one', 'global', t.deps);
    await addCorrection('Rule two', 'global', t.deps);
    expect(await removeCorrection('c1', t.deps)).toBe(true);
    expect(await removeCorrection('c9', t.deps)).toBe(false);
    expect((await listCorrections(t.deps)).map((entry) => entry.id)).toEqual([
      'c2',
    ]);
  });

  it('treats a corrupt or other-version file as empty', async () => {
    const t = setup();
    t.store.files.set(PREFERENCES_PATH, '{oops');
    expect(await readPreferences(t.store)).toEqual(emptyPreferences());
    t.store.files.set(
      PREFERENCES_PATH,
      JSON.stringify({ schemaVersion: 9, corrections: [] }),
    );
    expect(await readPreferences(t.store)).toEqual(emptyPreferences());
  });

  it('sends global and same-brand rules, newest first, at most 10', async () => {
    const t = setup();
    await addCorrection('Other brand rule', 'other.com', t.deps);
    for (let index = 1; index <= PROMPT_PREFERENCES_MAX + 1; index++) {
      await addCorrection(`Rule ${index}`, 'global', t.deps);
    }
    await addCorrection('Acme rule', 'acme.com', t.deps);
    const prefs = await readPreferences(t.store);
    const sent = preferencesFor(prefs, 'acme.com');
    expect(sent).toHaveLength(PROMPT_PREFERENCES_MAX);
    expect(sent[0]).toBe('Acme rule');
    expect(sent).not.toContain('Other brand rule');
    expect(sent).not.toContain('Rule 1');
    expect(preferencesFor(prefs, null)).not.toContain('Acme rule');
  });

  it('applies valid defaults to the plan and adds them to the key', () => {
    const plan = { tone: 'neutral', language: 'en' } as Plan;
    expect(applyDefaults(plan, { tone: 'friendly', language: 'de' })).toEqual({
      tone: 'friendly',
      language: 'de',
    });
    expect(applyDefaults(plan, { tone: 'loud', language: 'German' })).toEqual(
      plan,
    );
    const none = preferencesKey(['A'], { tone: '', language: '' });
    expect(preferencesKey(['A'], { tone: 'loud', language: '' })).toBe(none);
    expect(preferencesKey(['A'], { tone: 'formal', language: '' })).not.toBe(
      none,
    );
    expect(preferencesKey(['B'], { tone: '', language: '' })).not.toBe(none);
  });

  it('detects requests that read like a standing rule', () => {
    expect(STANDING_RULE_PATTERN.test('Never use a hero image')).toBe(true);
    expect(STANDING_RULE_PATTERN.test('From now on sign as Ada')).toBe(true);
    expect(STANDING_RULE_PATTERN.test('Make the button shorter')).toBe(false);
  });
});

describe('store schema file', () => {
  it('creates schema.json when it is missing', async () => {
    const store = createMemoryStore();
    const prepared = await prepareStore(store);
    expect(prepared.store).toBe(store);
    expect(prepared.warnings).toEqual([]);
    expect(JSON.parse(store.files.get(STORE_SCHEMA_PATH) ?? '')).toEqual({
      schemaVersion: 1,
    });
  });

  it('clears the caches and keeps sessions and preferences for an older version', async () => {
    const store = createMemoryStore({
      [STORE_SCHEMA_PATH]: '{"schemaVersion":0}',
      'cache/responses/a.json': '{}',
      'cache/fetch/b.json': '{}',
      'sessions/t.json': '{}',
      [PREFERENCES_PATH]: '{}',
    });
    await prepareStore(store);
    expect(Array.from(store.files.keys()).sort()).toEqual(
      [PREFERENCES_PATH, STORE_SCHEMA_PATH, 'sessions/t.json'].sort(),
    );
    expect(JSON.parse(store.files.get(STORE_SCHEMA_PATH) ?? '')).toEqual({
      schemaVersion: 1,
    });
  });

  it('reads and writes nothing for a newer version and warns', async () => {
    const store = createMemoryStore({
      [STORE_SCHEMA_PATH]: '{"schemaVersion":7}',
      'sessions/t.json': '{}',
    });
    const prepared = await prepareStore(store);
    expect(prepared.warnings).toEqual([STORE_NEWER_WARNING]);
    expect(await prepared.store.read('sessions/t.json')).toBeUndefined();
    await prepared.store.write('sessions/x.json', '{}');
    expect(store.files.has('sessions/x.json')).toBe(false);
    expect(await nullStore().list('sessions')).toEqual([]);
  });
});
