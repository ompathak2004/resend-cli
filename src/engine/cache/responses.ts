import type { EmailAst, Plan, Store, Usage } from '../types';

export const RESPONSES_DIR = 'cache/responses';
export const RESPONSE_SCHEMA_VERSION = 1;
export const RESPONSE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const RESPONSE_MAX_FILES = 500;

export interface ResponseEntry {
  schemaVersion: 1;
  key: string;
  createdAt: string;
  expiresAt: string;
  promptVersion: number;
  model: string;
  plan: Plan;
  ast: EmailAst;
  usage: Usage;
}

export const responsePath = (key: string): string =>
  `${RESPONSES_DIR}/${key}.json`;

const parseEntry = (
  text: string,
  key: string | undefined,
  now: number,
): ResponseEntry | undefined => {
  try {
    const entry = JSON.parse(text) as ResponseEntry;
    if (
      entry?.schemaVersion !== RESPONSE_SCHEMA_VERSION ||
      (key !== undefined && entry.key !== key) ||
      typeof entry.expiresAt !== 'string' ||
      !(Date.parse(entry.expiresAt) > now) ||
      entry.plan === undefined ||
      entry.ast === undefined
    ) {
      return undefined;
    }
    return entry;
  } catch {
    return undefined;
  }
};

const quietly = async (fn: () => Promise<unknown>): Promise<void> => {
  try {
    await fn();
  } catch {}
};

export const readResponse = async (
  store: Store,
  key: string,
  now: number,
): Promise<ResponseEntry | undefined> => {
  let text: string | undefined;
  try {
    text = await store.read(responsePath(key));
  } catch {
    return undefined;
  }
  if (text === undefined) {
    return undefined;
  }
  const entry = parseEntry(text, key, now);
  if (!entry) {
    await quietly(() => store.remove(responsePath(key)));
  }
  return entry;
};

export const removeResponse = (store: Store, key: string): Promise<void> =>
  quietly(() => store.remove(responsePath(key)));

export const writeResponse = async (
  store: Store,
  entry: Omit<ResponseEntry, 'schemaVersion' | 'createdAt' | 'expiresAt'>,
  now: number,
): Promise<void> => {
  const full: ResponseEntry = {
    schemaVersion: RESPONSE_SCHEMA_VERSION,
    key: entry.key,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + RESPONSE_TTL_MS).toISOString(),
    promptVersion: entry.promptVersion,
    model: entry.model,
    plan: entry.plan,
    ast: entry.ast,
    usage: entry.usage,
  };
  await quietly(() =>
    store.write(responsePath(entry.key), `${JSON.stringify(full)}\n`),
  );
};

export const sweepResponses = async (
  store: Store,
  now: number,
  maxFiles = RESPONSE_MAX_FILES,
): Promise<number> => {
  let names: string[];
  try {
    names = await store.list(RESPONSES_DIR);
  } catch {
    return 0;
  }
  const kept: { name: string; createdAt: number }[] = [];
  let removed = 0;
  for (const name of names.filter((entry) => entry.endsWith('.json'))) {
    const path = `${RESPONSES_DIR}/${name}`;
    let text: string | undefined;
    try {
      text = await store.read(path);
    } catch {
      text = undefined;
    }
    const entry =
      text === undefined ? undefined : parseEntry(text, undefined, now);
    if (!entry) {
      await quietly(() => store.remove(path));
      removed += 1;
      continue;
    }
    kept.push({ name, createdAt: Date.parse(entry.createdAt) || 0 });
  }
  if (kept.length > maxFiles) {
    kept.sort((a, b) => a.createdAt - b.createdAt);
    for (const entry of kept.slice(0, kept.length - maxFiles)) {
      await quietly(() => store.remove(`${RESPONSES_DIR}/${entry.name}`));
      removed += 1;
    }
  }
  return removed;
};
