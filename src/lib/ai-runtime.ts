import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import {
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  unlink,
  utimes,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import {
  CEREBRAS_BASE_URL,
  type Clock,
  createCerebrasClient,
  createFixtureClient,
  DEFAULT_FIXTURES_DIR,
  type DnsResolver,
  type EngineDeps,
  EngineError,
  type EngineEvent,
  type FixtureFiles,
  type FixtureMode,
  type ModelClient,
  type RateLimits,
  type Store,
} from '../engine/index';
import { createNodeTransport } from './brand-transport';

export { createNodeTransport } from './brand-transport';

import { getConfigDir } from './config';
import { VERSION } from './version';
import { writeFileAtomic } from './write-file-atomic';

export const AI_DIR_NAME = 'ai';
export const AI_DIR_MODE = 0o700;
export const AI_FILE_MODE = 0o600;
export const FIXTURE_FILE_MODE = 0o644;
export const STORE_LOCK_STALE_MS = 10_000;
export const STORE_LOCK_HEARTBEAT_MS = 2_000;
export const STORE_LOCK_RETRY_MS = 50;
export const STORE_LOCK_MAX_RETRIES = 200;

export const MISSING_AI_KEY_MESSAGE = [
  'CEREBRAS_API_KEY is not set. This command uses the Cerebras model gpt-oss-120b to write the email.',
  '  1. Create an account at https://cloud.cerebras.ai',
  '  2. Create an API key on the API Keys page.',
  '  3. Set it in your shell:  export CEREBRAS_API_KEY="<your key>"',
  '     (PowerShell:  $env:CEREBRAS_API_KEY="<your key>")',
  '  4. Run the command again.',
  'The CLI reads the key from the environment only. It does not store the key.',
  'Cerebras bills the model use to your account. One template costs about 1 US cent or less (estimate).',
].join('\n');

type Env = Record<string, string | undefined>;

export const aiUserAgent = (): string => `resend-cli:${VERSION}`;

export const createNodeClock = (): Clock => ({
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((done, fail) => {
      if (signal?.aborted) {
        fail(signal.reason);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        fail(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        done();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
});

export const createNodeDnsResolver = (): DnsResolver => async (host) => {
  const addresses = await lookup(host, { all: true, verbatim: true });
  return addresses.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
};

const isMissing = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException)?.code === 'ENOENT';

const readIfExists = async (file: string): Promise<string | undefined> => {
  try {
    return await readFile(file, 'utf-8');
  } catch (err) {
    if (isMissing(err)) {
      return undefined;
    }
    throw err;
  }
};

export const resolveStorePath = (root: string, path: string): string => {
  if (isAbsolute(path) || path.split(/[\\/]/).includes('..')) {
    throw new Error(`Store path must stay inside ${root}: ${path}`);
  }
  const base = resolve(root);
  const full = resolve(base, path);
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (full === base || !full.startsWith(prefix)) {
    throw new Error(`Store path must stay inside ${root}: ${path}`);
  }
  return full;
};

const lockQueues = new Map<string, Promise<void>>();

const pause = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms));

const isLockStale = async (lockPath: string): Promise<boolean> => {
  try {
    const info = await stat(lockPath);
    return Date.now() - info.mtimeMs > STORE_LOCK_STALE_MS;
  } catch {
    return true;
  }
};

const acquireStoreLock = async (lockPath: string): Promise<string> => {
  const token = randomUUID();
  for (let attempt = 0; attempt < STORE_LOCK_MAX_RETRIES; attempt++) {
    try {
      const handle = await open(lockPath, 'wx', AI_FILE_MODE);
      try {
        await handle.writeFile(token);
      } finally {
        await handle.close();
      }
      return token;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        throw err;
      }
      if (await isLockStale(lockPath)) {
        await rm(lockPath, { force: true });
        continue;
      }
      await pause(STORE_LOCK_RETRY_MS);
    }
  }
  throw new Error(
    `Could not acquire lock on ${lockPath} after ${STORE_LOCK_MAX_RETRIES} retries. ` +
      'If no other resend process is running, delete the lock file manually.',
  );
};

const releaseStoreLock = async (
  lockPath: string,
  token: string,
): Promise<void> => {
  try {
    if ((await readFile(lockPath, 'utf-8')) === token) {
      await unlink(lockPath);
    }
  } catch {
    return;
  }
};

const runWithStoreLock = async <T>(
  lockPath: string,
  fn: () => Promise<T>,
): Promise<T> => {
  const token = await acquireStoreLock(lockPath);
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lockPath, now, now).catch(() => undefined);
  }, STORE_LOCK_HEARTBEAT_MS);
  heartbeat.unref();
  try {
    return await fn();
  } finally {
    clearInterval(heartbeat);
    await releaseStoreLock(lockPath, token);
  }
};

export const withStoreLock = <T>(
  lockPath: string,
  fn: () => Promise<T>,
  prepare?: () => Promise<unknown>,
): Promise<T> => {
  const previous = lockQueues.get(lockPath) ?? Promise.resolve();
  const run = previous.then(async () => {
    await prepare?.();
    return runWithStoreLock(lockPath, fn);
  });
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  lockQueues.set(lockPath, tail);
  void tail.then(() => {
    if (lockQueues.get(lockPath) === tail) {
      lockQueues.delete(lockPath);
    }
  });
  return run;
};

const isHelperFile = (name: string): boolean =>
  name.endsWith('.lock') || name.includes('.tmp.');

export const createNodeStore = (opts: { root?: string } = {}): Store => {
  const root = opts.root ?? join(getConfigDir(), AI_DIR_NAME);
  return {
    read: async (path) => readIfExists(resolveStorePath(root, path)),
    async write(path, data) {
      const full = resolveStorePath(root, path);
      await mkdir(dirname(full), { recursive: true, mode: AI_DIR_MODE });
      writeFileAtomic(full, data, AI_FILE_MODE);
    },
    async remove(path) {
      await rm(resolveStorePath(root, path), { force: true });
    },
    async list(dir) {
      try {
        const entries = await readdir(resolveStorePath(root, dir), {
          withFileTypes: true,
        });
        return entries
          .filter((entry) => entry.isFile() && !isHelperFile(entry.name))
          .map((entry) => entry.name)
          .sort();
      } catch (err) {
        if (isMissing(err)) {
          return [];
        }
        throw err;
      }
    },
    withLock(path, fn) {
      const full = resolveStorePath(root, path);
      return withStoreLock(`${full}.lock`, fn, () =>
        mkdir(dirname(full), { recursive: true, mode: AI_DIR_MODE }),
      );
    },
  };
};

export const createNodeFixtureFiles = (): FixtureFiles => ({
  read: (path) => readIfExists(path),
  async write(path, data) {
    await mkdir(dirname(path), { recursive: true });
    writeFileAtomic(path, data, FIXTURE_FILE_MODE);
  },
});

export const readFixtureMode = (env: Env): FixtureMode | undefined => {
  const value = env.RESEND_AI_FIXTURES?.trim();
  if (!value) {
    return undefined;
  }
  if (value === 'record' || value === 'replay') {
    return value;
  }
  throw new Error('RESEND_AI_FIXTURES must be "record" or "replay".');
};

export const needsAiKey = (env: Env): boolean =>
  readFixtureMode(env) !== 'replay';

export const hasAiKey = (env: Env): boolean =>
  Boolean(env.CEREBRAS_API_KEY?.trim());

export const missingAiKeyError = (): EngineError =>
  new EngineError('missing_ai_key', MISSING_AI_KEY_MESSAGE);

export const createModelClient = (opts: {
  env: Env;
  clock: Clock;
  fetch: typeof globalThis.fetch;
  cwd?: string;
  limits?: RateLimits;
  random?: () => number;
  files?: FixtureFiles;
  onWait?: (event: Extract<EngineEvent, { type: 'model:wait' }>) => void;
}): ModelClient => {
  const { env, clock } = opts;
  const mode = readFixtureMode(env);
  const dir = resolve(
    opts.cwd ?? process.cwd(),
    env.RESEND_AI_FIXTURES_DIR?.trim() || DEFAULT_FIXTURES_DIR,
  );
  const files = opts.files ?? createNodeFixtureFiles();
  if (mode === 'replay') {
    return createFixtureClient({ mode, dir, files, clock });
  }
  const apiKey = env.CEREBRAS_API_KEY?.trim();
  if (!apiKey) {
    throw missingAiKeyError();
  }
  const inner = createCerebrasClient({
    apiKey,
    baseUrl: env.RESEND_AI_BASE_URL?.trim() || CEREBRAS_BASE_URL,
    fetch: opts.fetch,
    clock,
    random: opts.random,
    userAgent: aiUserAgent(),
    limits: opts.limits,
    onWait: opts.onWait,
  });
  if (mode === 'record') {
    return createFixtureClient({ mode, dir, inner, files, clock });
  }
  return inner;
};

export const createAiRuntime = (
  opts: {
    env?: Env;
    cwd?: string;
    storeRoot?: string;
    signal?: AbortSignal;
    onEvent?: (event: EngineEvent) => void;
    fetch?: typeof globalThis.fetch;
    limits?: RateLimits;
  } = {},
): EngineDeps => {
  const env = opts.env ?? process.env;
  const clock = createNodeClock();
  const fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const onEvent = opts.onEvent;
  return {
    fetch: fetchFn,
    transport: createNodeTransport(),
    resolveDns: createNodeDnsResolver(),
    model: createModelClient({
      env,
      clock,
      fetch: fetchFn,
      cwd: opts.cwd,
      limits: opts.limits,
      onWait: onEvent ? (event) => onEvent(event) : undefined,
    }),
    store: createNodeStore({ root: opts.storeRoot }),
    clock,
    signal: opts.signal,
    onEvent,
  };
};
