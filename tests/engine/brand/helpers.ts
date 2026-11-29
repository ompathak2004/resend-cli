import { gzipSync } from 'node:zlib';
import type {
  BrandDeps,
  DnsResolver,
  EngineEvent,
  HttpTransport,
  Store,
} from '../../../src/engine/types';
import { createFakeClock, type FakeClock } from '../model/helpers';

export const PUBLIC_IP = '93.184.216.34';

export type Route = {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  gzip?: boolean;
  hang?: boolean;
  error?: { code: string };
};

export type TransportCall = {
  url: string;
  address: string;
  family: 4 | 6;
  headers: Record<string, string>;
};

const chunked = async function* (
  bytes: Uint8Array,
  size = 16_384,
): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < bytes.length; i += size) {
    yield bytes.subarray(i, i + size);
  }
};

const waitForAbort = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    });
  });

export type FixtureTransport = {
  transport: HttpTransport;
  calls: TransportCall[];
  unplanned: string[];
};

export const createFixtureTransport = (
  routes: Record<string, Route | ((call: TransportCall) => Route)>,
): FixtureTransport => {
  const calls: TransportCall[] = [];
  const unplanned: string[] = [];
  const transport: HttpTransport = async (req) => {
    const call: TransportCall = {
      url: req.url.href,
      address: req.address,
      family: req.family,
      headers: { ...req.headers },
    };
    calls.push(call);
    const entry = routes[req.url.href];
    if (!entry) {
      unplanned.push(req.url.href);
      throw Object.assign(new Error(`Unplanned request ${req.url.href}`), {
        code: 'ECONNRESET',
      });
    }
    const route = typeof entry === 'function' ? entry(call) : entry;
    if (route.error) {
      throw Object.assign(new Error(route.error.code), route.error);
    }
    if (route.hang) {
      return waitForAbort(req.signal);
    }
    let bytes =
      typeof route.body === 'string'
        ? new TextEncoder().encode(route.body)
        : (route.body ?? new Uint8Array(0));
    const headers = { ...(route.headers ?? {}) };
    if (route.gzip) {
      bytes = new Uint8Array(gzipSync(bytes));
      headers['content-encoding'] = 'gzip';
    }
    return {
      status: route.status ?? 200,
      headers,
      body: chunked(bytes),
    };
  };
  return { transport, calls, unplanned };
};

export const createDns = (
  overrides: Record<string, string[] | Error> = {},
): DnsResolver & { lookups: string[] } => {
  const lookups: string[] = [];
  const resolver = async (host: string) => {
    lookups.push(host);
    const entry = overrides[host];
    if (entry instanceof Error) {
      throw entry;
    }
    const addresses = entry ?? [PUBLIC_IP];
    return addresses.map((address) => ({
      address,
      family: (address.includes(':') ? 6 : 4) as 4 | 6,
    }));
  };
  return Object.assign(resolver, { lookups });
};

export const createMemoryStore = (): Store & {
  files: Map<string, string>;
} => {
  const files = new Map<string, string>();
  return {
    files,
    read: async (path) => files.get(path),
    write: async (path, data) => {
      files.set(path, data);
    },
    remove: async (path) => {
      files.delete(path);
    },
    list: async (dir) =>
      [...files.keys()]
        .filter((key) => key.startsWith(`${dir}/`))
        .map((key) => key.slice(dir.length + 1))
        .filter((key) => !key.includes('/'))
        .sort(),
    withLock: (_path, fn) => fn(),
  };
};

export const createBrandDeps = (opts: {
  transport: HttpTransport;
  resolveDns?: DnsResolver;
  store?: Store;
  clock?: FakeClock;
  signal?: AbortSignal;
}): BrandDeps & { events: EngineEvent[]; clock: FakeClock } => {
  const clock = opts.clock ?? createFakeClock();
  const events: EngineEvent[] = [];
  return {
    transport: opts.transport,
    resolveDns: opts.resolveDns ?? createDns(),
    store: opts.store ?? createMemoryStore(),
    now: () => clock.now(),
    sleep: (ms) => clock.sleep(ms),
    signal: opts.signal ?? new AbortController().signal,
    emit: (event) => events.push(event),
    events,
    clock,
  };
};

const u32 = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];

export const pngBytes = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    ...u32(width),
    ...u32(height),
    8,
    6,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

export const gifBytes = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    ...new TextEncoder().encode('GIF89a'),
    width & 0xff,
    width >> 8,
    height & 0xff,
    height >> 8,
    0,
    0,
    0,
  ]);

export const jpegBytes = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x10,
    ...new TextEncoder().encode('JFIF'),
    0,
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    0xff,
    0xc4,
    0x00,
    0x04,
    0,
    0,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    3,
  ]);

const riff = (chunk: string, payload: number[]): Uint8Array =>
  new Uint8Array([
    ...new TextEncoder().encode('RIFF'),
    0,
    0,
    0,
    0,
    ...new TextEncoder().encode('WEBP'),
    ...new TextEncoder().encode(chunk),
    ...payload,
  ]);

export const webpLossy = (width: number, height: number): Uint8Array =>
  riff('VP8 ', [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    width & 0xff,
    (width >> 8) & 0x3f,
    height & 0xff,
    (height >> 8) & 0x3f,
  ]);

export const webpLossless = (width: number, height: number): Uint8Array => {
  const w = width - 1;
  const h = height - 1;
  return riff('VP8L', [
    0,
    0,
    0,
    0,
    0x2f,
    w & 0xff,
    ((w >> 8) & 0x3f) | ((h & 0x03) << 6),
    (h >> 2) & 0xff,
    (h >> 10) & 0x0f,
  ]);
};

export const webpExtended = (width: number, height: number): Uint8Array => {
  const w = width - 1;
  const h = height - 1;
  return riff('VP8X', [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    w & 0xff,
    (w >> 8) & 0xff,
    (w >> 16) & 0xff,
    h & 0xff,
    (h >> 8) & 0xff,
    (h >> 16) & 0xff,
  ]);
};

export const html = (body: string, head = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;

export const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8' };
export const CSS_HEADERS = { 'content-type': 'text/css' };
export const TEXT_HEADERS = { 'content-type': 'text/plain' };
export const PNG_HEADERS = { 'content-type': 'image/png' };
