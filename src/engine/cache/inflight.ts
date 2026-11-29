export interface Joined<T> {
  promise: Promise<T>;
  leader: boolean;
}

export interface Inflight {
  join<T>(
    key: string,
    fn: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Joined<T>;
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  size(): number;
}

interface Shared {
  promise: Promise<unknown>;
  controller: AbortController;
  waiting: number;
}

export const createInflight = (): Inflight => {
  const pending = new Map<string, Shared>();

  const join = <T>(
    key: string,
    fn: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Joined<T> => {
    let shared = pending.get(key);
    const leader = shared === undefined;
    if (!shared) {
      const controller = new AbortController();
      const created: Shared = {
        controller,
        waiting: 0,
        promise: Promise.resolve(),
      };
      created.promise = Promise.resolve()
        .then(() => fn(controller.signal))
        .finally(() => {
          if (pending.get(key) === created) {
            pending.delete(key);
          }
        });
      pending.set(key, created);
      shared = created;
    }
    const entry = shared;
    entry.waiting += 1;
    const promise = new Promise<T>((resolve, reject) => {
      let settled = false;
      const settle = (): boolean => {
        if (settled) {
          return false;
        }
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        entry.waiting -= 1;
        return true;
      };
      const onAbort = () => {
        if (!settle()) {
          return;
        }
        if (entry.waiting === 0) {
          if (pending.get(key) === entry) {
            pending.delete(key);
          }
          entry.controller.abort(signal?.reason);
        }
        reject(signal?.reason);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (value) => {
          if (settle()) {
            resolve(value as T);
          }
        },
        (error: unknown) => {
          if (settle()) {
            reject(error);
          }
        },
      );
    });
    return { promise, leader };
  };

  return {
    join,
    run: <T>(key: string, fn: () => Promise<T>) =>
      join(key, () => fn()).promise,
    size: () => pending.size,
  };
};

export const inflight: Inflight = createInflight();
