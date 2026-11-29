import { checkShape } from '../ast/validate';
import { PLAN_JOB_MAX } from '../prompts/plan';
import { redactForStorage } from '../redact';
import {
  EMAIL_TYPES,
  type EngineDeps,
  EngineError,
  type Session,
  type SessionBrandOverrides,
  type SessionLogEntry,
  type Store,
} from '../types';

export const SESSIONS_DIR = 'sessions';
export const SESSION_SCHEMA_VERSION = 1;
export const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const SESSION_LOG_MAX = 20;
export const SESSION_REQUEST_MAX = 200;
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const LOG_MODES = ['patch', 'rewrite', 'render'] as const;
const OVERRIDE_FIELDS = ['brandColor', 'logoUrl', 'font'] as const;
const CLI_FIELDS = ['outDir', 'name', 'url', 'remoteUpdatedAt'] as const;

export const normalizeTemplateId = (templateId: string): string =>
  templateId.trim().toLowerCase();

export const sessionPath = (templateId: string): string =>
  `${SESSIONS_DIR}/${normalizeTemplateId(templateId)}.json`;

export const sessionConflict = (templateId: string): EngineError =>
  new EngineError(
    'session_conflict',
    `Another run changed the generation session of template ${templateId} while this refine ran. Its change is kept and this refine was not saved. Run the refine again.`,
    { details: { templateId } },
  );

export const lastTurn = (session: Pick<Session, 'log'>): number =>
  session.log[session.log.length - 1]?.turn ?? 0;

export const sessionNotFound = (templateId: string): EngineError =>
  new EngineError(
    'session_not_found',
    `No generation session for template ${templateId} on this machine. --refine works only for templates that "resend templates generate" created with this config directory. To change another template, use "resend templates update <id>" or the dashboard editor.`,
    { details: { templateId } },
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const isLogEntry = (value: unknown): value is SessionLogEntry =>
  isRecord(value) &&
  typeof value.turn === 'number' &&
  typeof value.at === 'string' &&
  typeof value.request === 'string' &&
  (LOG_MODES as readonly unknown[]).includes(value.mode) &&
  isStringArray(value.changed);

export const isSession = (
  value: unknown,
  templateId: string,
): value is Session => {
  if (!isRecord(value)) {
    return false;
  }
  const plan = value.plan;
  return (
    value.schemaVersion === SESSION_SCHEMA_VERSION &&
    value.templateId === templateId &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    !Number.isNaN(Date.parse(value.updatedAt)) &&
    (value.originKey === null || typeof value.originKey === 'string') &&
    typeof value.brandKitHash === 'string' &&
    typeof value.promptVersion === 'number' &&
    typeof value.model === 'string' &&
    typeof value.promptSha256 === 'string' &&
    isRecord(plan) &&
    (EMAIL_TYPES as readonly unknown[]).includes(plan.type) &&
    Array.isArray(plan.variables) &&
    checkShape(value.ast, 'stored').length === 0 &&
    isStringArray(value.approvedDomains) &&
    Array.isArray(value.log) &&
    value.log.every(isLogEntry) &&
    CLI_FIELDS.every(
      (field) => value[field] === undefined || typeof value[field] === 'string',
    ) &&
    (value.brandOverrides === undefined || isRecord(value.brandOverrides))
  );
};

const cleanOverrides = (
  value: SessionBrandOverrides | undefined,
): SessionBrandOverrides | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const out: SessionBrandOverrides = {};
  for (const field of OVERRIDE_FIELDS) {
    const entry = value[field];
    if (typeof entry === 'string' && entry !== '') {
      out[field] = entry;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

const cleanLog = (log: SessionLogEntry[]): SessionLogEntry[] =>
  log.slice(-SESSION_LOG_MAX).map((entry) => ({
    turn: entry.turn,
    at: entry.at,
    request: redactForStorage(entry.request, SESSION_REQUEST_MAX),
    mode: entry.mode,
    changed: entry.changed.filter((path) => typeof path === 'string'),
  }));

export const toStoredSession = (
  session: Session,
  templateId: string,
  updatedAt: string,
): Session => {
  const stored: Session = {
    schemaVersion: SESSION_SCHEMA_VERSION,
    templateId,
    createdAt: session.createdAt || updatedAt,
    updatedAt,
    originKey: session.originKey ?? null,
    brandKitHash: session.brandKitHash,
    promptVersion: session.promptVersion,
    model: session.model,
    promptSha256: session.promptSha256,
    plan: {
      ...session.plan,
      job: redactForStorage(session.plan.job ?? '', PLAN_JOB_MAX),
    },
    ast: session.ast,
    approvedDomains: [...session.approvedDomains],
    log: cleanLog(session.log ?? []),
  };
  for (const field of CLI_FIELDS) {
    const value = session[field];
    if (typeof value === 'string') {
      stored[field] = value;
    }
  }
  const overrides = cleanOverrides(session.brandOverrides);
  if (overrides) {
    stored.brandOverrides = overrides;
  }
  return stored;
};

export const isExpired = (session: Session, now: number): boolean =>
  Date.parse(session.updatedAt) + SESSION_TTL_MS <= now;

const quietly = async (fn: () => Promise<unknown>): Promise<void> => {
  try {
    await fn();
  } catch {}
};

export const readSession = async (
  store: Store,
  templateId: string,
  now: number,
): Promise<Session | undefined> => {
  const id = normalizeTemplateId(templateId);
  if (!SESSION_ID_PATTERN.test(id)) {
    return undefined;
  }
  let text: string | undefined;
  try {
    text = await store.read(sessionPath(id));
  } catch {
    return undefined;
  }
  if (text === undefined) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isSession(parsed, id)) {
    return undefined;
  }
  if (isExpired(parsed, now)) {
    await quietly(() => store.remove(sessionPath(id)));
    return undefined;
  }
  return parsed;
};

export const sweepSessions = async (
  store: Store,
  now: number,
): Promise<number> => {
  let names: string[];
  try {
    names = await store.list(SESSIONS_DIR);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names.filter((entry) => entry.endsWith('.json'))) {
    const templateId = name.slice(0, -'.json'.length);
    const path = sessionPath(templateId);
    try {
      const parsed: unknown = JSON.parse((await store.read(path)) ?? '');
      if (isSession(parsed, templateId) && isExpired(parsed, now)) {
        await store.remove(path);
        removed += 1;
      }
    } catch {}
  }
  return removed;
};

export const loadSession = (
  templateId: string,
  deps: Pick<EngineDeps, 'store' | 'clock'>,
): Promise<Session | undefined> =>
  readSession(deps.store, templateId, deps.clock.now());

export const writeSession = async (
  templateId: string,
  session: Session,
  deps: Pick<EngineDeps, 'store' | 'clock'>,
): Promise<void> => {
  const id = normalizeTemplateId(templateId);
  if (!SESSION_ID_PATTERN.test(id)) {
    throw sessionNotFound(templateId);
  }
  const now = deps.clock.now();
  const record = toStoredSession(session, id, new Date(now).toISOString());
  const path = sessionPath(id);
  await deps.store.withLock(path, async () => {
    const existing = await readSession(deps.store, id, now);
    if (
      existing &&
      record.log.length > 0 &&
      lastTurn(record) <= lastTurn(existing)
    ) {
      throw sessionConflict(id);
    }
    await deps.store.write(path, `${JSON.stringify(record, null, 2)}\n`);
  });
  await sweepSessions(deps.store, now);
};

export const withLogEntry = (
  session: Session,
  entry: Omit<SessionLogEntry, 'turn' | 'at'>,
  at: string,
): Session => {
  const log = session.log ?? [];
  const turn = (log[log.length - 1]?.turn ?? 0) + 1;
  return {
    ...session,
    updatedAt: at,
    log: cleanLog([...log, { ...entry, turn, at }]),
  };
};
