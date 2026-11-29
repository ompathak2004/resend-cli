import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../../src/engine/cache/store';
import {
  loadSession,
  SESSION_LOG_MAX,
  SESSION_REQUEST_MAX,
  SESSION_TTL_MS,
  sessionPath,
  withLogEntry,
  writeSession,
} from '../../../src/engine/memory/session';
import type { Session } from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';
import { FIXTURE_ASTS } from '../render/asts';
import { makeSession } from './helpers';

const ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';

const setup = () => {
  const store = createMemoryStore();
  const clock = createFakeClock();
  return { store, clock, deps: { store, clock } };
};

describe('session file', () => {
  it('saves under sessions/<id>.json and loads the same session', async () => {
    const t = setup();
    await writeSession(ID, makeSession({ outDir: '/tmp/out' }), t.deps);
    expect(Array.from(t.store.files.keys())).toEqual([sessionPath(ID)]);
    const loaded = await loadSession(ID, t.deps);
    expect(loaded).toMatchObject({
      schemaVersion: 1,
      templateId: ID,
      updatedAt: new Date(t.clock.now()).toISOString(),
      outDir: '/tmp/out',
    });
    expect(loaded?.ast).toEqual(FIXTURE_ASTS.password_reset);
  });

  it('writes inside the lock of the session path', async () => {
    const t = setup();
    const lock = vi.spyOn(t.store, 'withLock');
    await writeSession(ID, makeSession(), t.deps);
    expect(lock).toHaveBeenCalledWith(sessionPath(ID), expect.any(Function));
  });

  it('keeps a valid file when two saves run at the same time', async () => {
    const t = setup();
    await Promise.all([
      writeSession(ID, makeSession({ name: 'One' }), t.deps),
      writeSession(ID, makeSession({ name: 'Two' }), t.deps),
    ]);
    expect((await loadSession(ID, t.deps))?.name).toBe('Two');
  });

  it('treats a missing, corrupt, or other-version file as missing', async () => {
    const t = setup();
    expect(await loadSession(ID, t.deps)).toBeUndefined();
    t.store.files.set(sessionPath(ID), '{not json');
    expect(await loadSession(ID, t.deps)).toBeUndefined();
    t.store.files.set(
      sessionPath(ID),
      JSON.stringify({ ...makeSession(), templateId: ID, schemaVersion: 2 }),
    );
    expect(await loadSession(ID, t.deps)).toBeUndefined();
    t.store.files.set(
      sessionPath(ID),
      JSON.stringify({ ...makeSession(), templateId: ID, ast: { blocks: 1 } }),
    );
    expect(await loadSession(ID, t.deps)).toBeUndefined();
  });

  it('rejects an id that is not a safe file name', async () => {
    const t = setup();
    expect(await loadSession('../secrets', t.deps)).toBeUndefined();
    await expect(
      writeSession('../secrets', makeSession(), t.deps),
    ).rejects.toMatchObject({ code: 'session_not_found' });
  });

  it('expires 90 days after the last change and deletes the file', async () => {
    const t = setup();
    await writeSession(ID, makeSession(), t.deps);
    t.clock.advance(SESSION_TTL_MS - 1);
    expect(await loadSession(ID, t.deps)).toBeDefined();
    t.clock.advance(1);
    expect(await loadSession(ID, t.deps)).toBeUndefined();
    expect(t.store.files.has(sessionPath(ID))).toBe(false);
  });

  it('sweeps expired sessions of other templates on save', async () => {
    const t = setup();
    await writeSession('old-template', makeSession(), t.deps);
    t.clock.advance(SESSION_TTL_MS + 1);
    await writeSession(ID, makeSession(), t.deps);
    expect(t.store.files.has(sessionPath('old-template'))).toBe(false);
    expect(t.store.files.has(sessionPath(ID))).toBe(true);
  });

  it('stores no secrets, no recipient addresses, and no unknown fields', async () => {
    const t = setup();
    const secret = 're_abcdefghijklmnopqrstuvwxyz123456';
    const session = {
      ...makeSession(),
      apiKey: secret,
      brandKit: { colors: {} },
      headers: { authorization: `Bearer ${secret}` },
      log: [
        {
          turn: 1,
          at: '2025-11-29T00:00:00.000Z',
          request: `Use key ${secret} and mail jane@example.com`,
          mode: 'patch' as const,
          changed: ['/blocks/3/text'],
        },
      ],
    } as Session;
    await writeSession(ID, session, t.deps);
    const text = t.store.files.get(sessionPath(ID)) ?? '';
    expect(text).not.toContain(secret);
    expect(text).not.toContain('jane@example.com');
    expect(text).not.toContain('apiKey');
    expect(text).not.toContain('brandKit"');
    expect(text).not.toContain('authorization');
    const loaded = await loadSession(ID, t.deps);
    expect(loaded?.log[0].request).toBe('Use key [REDACTED] and mail [email]');
  });

  it('redacts recipient addresses in the stored plan job', async () => {
    const t = setup();
    const session = makeSession();
    session.plan.job = 'Tell jane@example.com her order shipped';
    await writeSession(ID, session, t.deps);
    const text = t.store.files.get(sessionPath(ID)) ?? '';
    expect(text).not.toContain('jane@example.com');
    expect((await loadSession(ID, t.deps))?.plan.job).toBe(
      'Tell [email] her order shipped',
    );
  });

  it('stores and finds a session by an upper-case template id', async () => {
    const t = setup();
    await writeSession(ID.toUpperCase(), makeSession(), t.deps);
    expect(Array.from(t.store.files.keys())).toEqual([`sessions/${ID}.json`]);
    expect((await loadSession(ID.toUpperCase(), t.deps))?.templateId).toBe(ID);
    expect((await loadSession(ID, t.deps))?.templateId).toBe(ID);
  });

  it('rejects a save whose last turn is not newer than the stored one', async () => {
    const t = setup();
    await writeSession(ID, makeSession(), t.deps);
    const base = await loadSession(ID, t.deps);
    if (!base) {
      throw new Error('missing');
    }
    const at = '2025-11-30T00:00:00.000Z';
    const one = withLogEntry(
      base,
      { request: 'a', mode: 'patch', changed: [] },
      at,
    );
    const two = withLogEntry(
      base,
      { request: 'b', mode: 'patch', changed: [] },
      at,
    );
    await writeSession(ID, one, t.deps);
    await expect(writeSession(ID, two, t.deps)).rejects.toMatchObject({
      code: 'session_conflict',
    });
    expect((await loadSession(ID, t.deps))?.log[0].request).toBe('a');
  });

  it('keeps the last 20 log entries and cuts each request at 200 characters', () => {
    let session = makeSession();
    for (let turn = 0; turn < SESSION_LOG_MAX + 5; turn++) {
      session = withLogEntry(
        session,
        { request: 'x'.repeat(300), mode: 'patch', changed: [] },
        '2025-11-30T00:00:00.000Z',
      );
    }
    expect(session.log).toHaveLength(SESSION_LOG_MAX);
    expect(session.log[0].turn).toBe(6);
    expect(session.log.at(-1)?.turn).toBe(SESSION_LOG_MAX + 5);
    expect(session.log[0].request).toHaveLength(SESSION_REQUEST_MAX);
    expect(session.updatedAt).toBe('2025-11-30T00:00:00.000Z');
  });
});
