import { sha256Hex } from '../hash';
import type { Store } from '../types';
import {
  CACHE_SCHEMA_VERSION,
  FETCH_CACHE_DIR,
  HTTP_CACHE_MAX_BYTES,
  HTTP_UNREAD_PRUNE_MS,
} from './constants';
import type { HttpCacheEntry } from './types';

export const httpCachePath = (url: string): string =>
  `${FETCH_CACHE_DIR}/${sha256Hex(url)}.json`;

const isEntry = (value: unknown, url: string): value is HttpCacheEntry => {
  const entry = value as HttpCacheEntry;
  return (
    !!entry &&
    entry.schemaVersion === CACHE_SCHEMA_VERSION &&
    entry.url === url &&
    typeof entry.finalUrl === 'string' &&
    typeof entry.status === 'number' &&
    typeof entry.fetchedAt === 'number' &&
    typeof entry.body === 'string' &&
    typeof entry.contentType === 'string' &&
    typeof entry.bodySha256 === 'string' &&
    sha256Hex(entry.body) === entry.bodySha256
  );
};

export const readHttpCache = async (
  store: Store,
  url: string,
): Promise<HttpCacheEntry | undefined> => {
  let raw: string | undefined;
  try {
    raw = await store.read(httpCachePath(url));
  } catch {
    return undefined;
  }
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isEntry(parsed, url) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export const writeHttpCache = async (
  store: Store,
  entry: HttpCacheEntry,
): Promise<void> => {
  const path = httpCachePath(entry.url);
  await store.withLock(path, () => store.write(path, JSON.stringify(entry)));
};

export const pruneHttpCache = async (
  store: Store,
  now: number,
): Promise<number> => {
  const names = await store.list(FETCH_CACHE_DIR);
  const kept: { path: string; at: number; size: number }[] = [];
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const path = `${FETCH_CACHE_DIR}/${name}`;
    const raw = await store.read(path);
    let at = 0;
    try {
      const parsed = JSON.parse(raw ?? '') as HttpCacheEntry;
      at = Math.max(parsed.readAt ?? 0, parsed.fetchedAt ?? 0);
    } catch {}
    if (now - at > HTTP_UNREAD_PRUNE_MS) {
      await store.remove(path);
      removed += 1;
      continue;
    }
    kept.push({ path, at, size: raw?.length ?? 0 });
  }
  let total = kept.reduce((sum, item) => sum + item.size, 0);
  kept.sort((a, b) => a.at - b.at);
  for (const item of kept) {
    if (total <= HTTP_CACHE_MAX_BYTES) {
      break;
    }
    await store.remove(item.path);
    total -= item.size;
    removed += 1;
  }
  return removed;
};
