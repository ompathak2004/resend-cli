import type { Store } from '../types';

export type { Store } from '../types';

const normalizePath = (path: string): string =>
  path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

export const createMemoryStore = (
  initial: Record<string, string> = {},
): Store & { files: Map<string, string> } => {
  const files = new Map<string, string>(
    Object.entries(initial).map(([path, data]) => [normalizePath(path), data]),
  );
  const locks = new Map<string, Promise<unknown>>();
  return {
    files,
    read: async (path) => files.get(normalizePath(path)),
    async write(path, data) {
      files.set(normalizePath(path), data);
    },
    async remove(path) {
      files.delete(normalizePath(path));
    },
    async list(dir) {
      const prefix = `${normalizePath(dir)}/`;
      return Array.from(files.keys())
        .filter(
          (path) =>
            path.startsWith(prefix) && !path.slice(prefix.length).includes('/'),
        )
        .map((path) => path.slice(prefix.length))
        .sort();
    },
    withLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
      const key = normalizePath(path);
      const previous = locks.get(key) ?? Promise.resolve();
      const run = previous.then(fn, fn);
      locks.set(
        key,
        run.then(
          () => undefined,
          () => undefined,
        ),
      );
      return run;
    },
  };
};
