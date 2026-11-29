import type { Store } from '../types';

export const STORE_SCHEMA_PATH = 'schema.json';
export const STORE_SCHEMA_VERSION = 1;
export const CACHE_DIRS = ['cache/responses', 'cache/fetch'] as const;
export const STORE_NEWER_WARNING = 'store_schema_newer';

export type StoreMigration = (store: Store) => Promise<void>;

export const STORE_MIGRATIONS: Record<number, StoreMigration> = {};

export const nullStore = (): Store => ({
  read: async () => undefined,
  write: async () => {},
  remove: async () => {},
  list: async () => [],
  withLock: (_path, fn) => fn(),
});

const readVersion = async (store: Store): Promise<number | undefined> => {
  const text = await store.read(STORE_SCHEMA_PATH);
  if (text === undefined) {
    return undefined;
  }
  try {
    const value = (JSON.parse(text) as { schemaVersion?: unknown })
      ?.schemaVersion;
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
      ? value
      : undefined;
  } catch {
    return undefined;
  }
};

const clearCaches = async (store: Store): Promise<void> => {
  for (const dir of CACHE_DIRS) {
    for (const name of await store.list(dir)) {
      await store.remove(`${dir}/${name}`);
    }
  }
};

const writeVersion = (store: Store): Promise<void> =>
  store.write(
    STORE_SCHEMA_PATH,
    `${JSON.stringify({ schemaVersion: STORE_SCHEMA_VERSION })}\n`,
  );

export const prepareStore = async (
  store: Store,
): Promise<{ store: Store; warnings: string[] }> => {
  try {
    return await store.withLock(STORE_SCHEMA_PATH, async () => {
      const version = await readVersion(store);
      if (version === STORE_SCHEMA_VERSION) {
        return { store, warnings: [] };
      }
      if (version !== undefined && version > STORE_SCHEMA_VERSION) {
        return { store: nullStore(), warnings: [STORE_NEWER_WARNING] };
      }
      if (version !== undefined) {
        await clearCaches(store);
        for (let step = version; step < STORE_SCHEMA_VERSION; step++) {
          await STORE_MIGRATIONS[step + 1]?.(store);
        }
      }
      await writeVersion(store);
      return { store, warnings: [] };
    });
  } catch {
    return { store, warnings: [] };
  }
};
