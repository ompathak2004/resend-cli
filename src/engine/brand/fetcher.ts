import { sha256Hex } from '../hash';
import {
  type DnsResolver,
  EngineError,
  type HttpTransport,
  type Store,
} from '../types';
import {
  HOST_GAP_MS,
  HTTP_FRESH_MS,
  MAX_CSS_FILE_BYTES,
  MAX_HTML_BYTES,
  MAX_IMAGE_BYTES,
  MAX_MANIFEST_BYTES,
  MAX_REDIRECTS,
  MAX_REQUESTS_PER_RUN,
  MAX_ROBOTS_BYTES,
  REQUEST_TIMEOUT_MS,
  USER_AGENT,
} from './constants';
import {
  type BodyLimit,
  decodeText,
  discardBody,
  mediaType,
  readBody,
} from './decode';
import { readHttpCache, writeHttpCache } from './http-cache';
import { blockedUrl, checkUrl, isBlockedAddress } from './ssrf';
import type {
  FetchOptions,
  FetchResult,
  HttpCacheEntry,
  ResourceKind,
} from './types';

export const ACCEPT: Record<ResourceKind, string> = {
  page: 'text/html,application/xhtml+xml',
  css: 'text/css',
  manifest: 'application/manifest+json,application/json',
  robots: 'text/plain',
  image: 'image/png,image/jpeg,image/gif,image/webp',
};

export const BODY_LIMITS: Record<ResourceKind, BodyLimit> = {
  page: { bytes: MAX_HTML_BYTES, mode: 'truncate' },
  css: { bytes: MAX_CSS_FILE_BYTES, mode: 'truncate' },
  manifest: { bytes: MAX_MANIFEST_BYTES, mode: 'discard' },
  robots: { bytes: MAX_ROBOTS_BYTES, mode: 'truncate' },
  image: { bytes: MAX_IMAGE_BYTES, mode: 'discard' },
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class BudgetExceededError extends Error {
  constructor() {
    super('The request budget for the brand step is used up.');
    this.name = 'BudgetExceededError';
  }
}

export const fetchError = (reason: string, message?: string): EngineError =>
  new EngineError(
    'url_fetch_error',
    message ?? `The website could not be read (${reason}).`,
    { details: { reason } },
  );

const TLS_CODE =
  /^(CERT_|ERR_TLS_|ERR_SSL_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_MISMATCH|ERR_CERT)/;

export const classifyTransportError = (err: unknown): EngineError => {
  if (err instanceof EngineError) {
    return err;
  }
  const code = String((err as { code?: unknown })?.code ?? '');
  const name = String((err as { name?: unknown })?.name ?? '');
  if (TLS_CODE.test(code)) {
    return fetchError('tls_error');
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKETTIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    name === 'TimeoutError'
  ) {
    return fetchError('timeout');
  }
  if (code === 'ECONNREFUSED') {
    return fetchError('connection_refused');
  }
  return fetchError('network_error');
};

export type CachePolicy = {
  read: boolean;
  conditional: boolean;
  write: boolean;
};

export type SafeFetcherDeps = {
  transport: HttpTransport;
  resolveDns: DnsResolver;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  signal: AbortSignal;
  store?: Store;
  cache?: CachePolicy;
  requestTimeoutMs?: number;
  maxRequests?: number;
};

export interface SafeFetcher {
  fetch(
    url: URL,
    kind: ResourceKind,
    opts?: FetchOptions,
  ): Promise<FetchResult>;
  readonly requests: number;
  remaining(): number;
  setHostGap(host: string, ms: number): void;
  blockHost(host: string, err: EngineError): void;
  hostBlock(host: string): EngineError | undefined;
}

const lowerHeaders = (
  headers: Record<string, string>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (name === 'set-cookie') {
      continue;
    }
    out[name] = String(value);
  }
  return out;
};

const isTextKind = (kind: ResourceKind): boolean => kind !== 'image';

const fromEntry = (entry: HttpCacheEntry, stale: boolean): FetchResult => ({
  requestedUrl: entry.url,
  finalUrl: new URL(entry.finalUrl),
  status: entry.status,
  headers: { 'content-type': entry.contentType },
  contentType: entry.contentType,
  bytes: new TextEncoder().encode(entry.body),
  text: entry.body,
  truncated: entry.truncated,
  oversize: false,
  fromCache: true,
  stale,
  bodySha256: entry.bodySha256,
  redirects: 0,
});

export const createSafeFetcher = (deps: SafeFetcherDeps): SafeFetcher => {
  const cache: CachePolicy = deps.cache ?? {
    read: false,
    conditional: false,
    write: false,
  };
  const maxRequests = deps.maxRequests ?? MAX_REQUESTS_PER_RUN;
  const timeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const inFlight = new Map<string, Promise<FetchResult>>();
  const hostQueue = new Map<string, Promise<void>>();
  const lastStart = new Map<string, number>();
  const hostGap = new Map<string, number>();
  const blockedHosts = new Map<string, EngineError>();
  let requests = 0;

  const throwIfAborted = () => {
    if (deps.signal.aborted) {
      throw deps.signal.reason;
    }
  };

  const withHostSlot = async <T>(
    host: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const previous = hostQueue.get(host) ?? Promise.resolve();
    let release = () => {};
    const mine = new Promise<void>((done) => {
      release = done;
    });
    hostQueue.set(
      host,
      previous.then(() => mine),
    );
    await previous;
    try {
      const gap = hostGap.get(host) ?? HOST_GAP_MS;
      const last = lastStart.get(host);
      if (last !== undefined) {
        const wait = last + gap - deps.now();
        if (wait > 0) {
          await deps.sleep(wait);
        }
      }
      throwIfAborted();
      lastStart.set(host, deps.now());
      return await fn();
    } finally {
      release();
    }
  };

  const resolvePin = async (
    host: string,
  ): Promise<{ address: string; family: 4 | 6 }> => {
    let addresses: { address: string; family: 4 | 6 }[];
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([deps.signal, timeout]);
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    aborted.catch(() => {});
    try {
      addresses = await Promise.race([deps.resolveDns(host), aborted]);
    } catch {
      throwIfAborted();
      if (timeout.aborted) {
        throw fetchError('timeout');
      }
      throw fetchError('dns_failure');
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    if (!Array.isArray(addresses) || addresses.length === 0) {
      throw fetchError('dns_failure');
    }
    if (addresses.some((entry) => isBlockedAddress(entry.address))) {
      throw blockedUrl(
        'private_address',
        'The host resolves to a private or reserved address.',
      );
    }
    const pin = addresses.find((entry) => entry.family === 4) ?? addresses[0];
    return { address: pin.address, family: pin.family === 6 ? 6 : 4 };
  };

  const doFetch = async (
    start: URL,
    kind: ResourceKind,
    opts: FetchOptions,
  ): Promise<FetchResult> => {
    const requestedUrl = start.href;
    const textKind = isTextKind(kind);
    let entry: HttpCacheEntry | undefined;
    if (textKind && deps.store && (cache.read || cache.conditional)) {
      entry = await readHttpCache(deps.store, requestedUrl);
      if (entry && cache.read && deps.now() - entry.fetchedAt < HTTP_FRESH_MS) {
        if (opts.guard) {
          await opts.guard(start);
          if (entry.finalUrl !== start.href) {
            await opts.guard(checkUrl(new URL(entry.finalUrl)));
          }
        }
        return fromEntry(entry, false);
      }
      if (!cache.conditional) {
        entry = undefined;
      }
    }
    try {
      return await network(start, kind, opts, requestedUrl, entry);
    } catch (err) {
      if (
        opts.staleOnError &&
        entry &&
        err instanceof EngineError &&
        err.code === 'url_fetch_error'
      ) {
        return fromEntry(entry, true);
      }
      throw err;
    }
  };

  const network = async (
    start: URL,
    kind: ResourceKind,
    opts: FetchOptions,
    requestedUrl: string,
    entry: HttpCacheEntry | undefined,
  ): Promise<FetchResult> => {
    const seen = new Set<string>();
    const textKind = isTextKind(kind);
    const maxRedirects = opts.maxRedirects ?? MAX_REDIRECTS;
    let current = start;
    let redirects = 0;
    while (true) {
      throwIfAborted();
      try {
        current = checkUrl(current);
      } catch (err) {
        if (
          redirects > 0 &&
          err instanceof EngineError &&
          err.code === 'invalid_url'
        ) {
          throw fetchError('bad_redirect');
        }
        throw err;
      }
      if (seen.has(current.href)) {
        throw fetchError('redirect_loop');
      }
      seen.add(current.href);
      const host = current.hostname.toLowerCase();
      const hostError = blockedHosts.get(host);
      if (hostError) {
        throw hostError;
      }
      if (opts.guard) {
        await opts.guard(current);
      }
      if (requests >= maxRequests) {
        throw new BudgetExceededError();
      }
      requests += 1;
      const pin = await resolvePin(host);
      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: ACCEPT[kind],
        'Accept-Encoding': 'gzip, br',
      };
      if (entry && redirects === 0) {
        if (entry.etag) {
          headers['If-None-Match'] = entry.etag;
        }
        if (entry.lastModified) {
          headers['If-Modified-Since'] = entry.lastModified;
        }
      }
      const url = current;
      const outcome = await withHostSlot(host, async () => {
        const timeout = AbortSignal.timeout(timeoutMs);
        const signal = AbortSignal.any([deps.signal, timeout]);
        const mapError = (err: unknown): unknown => {
          if (deps.signal.aborted) {
            return deps.signal.reason;
          }
          if (timeout.aborted) {
            return fetchError('timeout');
          }
          return classifyTransportError(err);
        };
        let response: Awaited<ReturnType<HttpTransport>>;
        try {
          response = await deps.transport({
            url,
            address: pin.address,
            family: pin.family,
            headers,
            signal,
          });
        } catch (err) {
          throw mapError(err);
        }
        const status = response.status;
        const responseHeaders = lowerHeaders(response.headers ?? {});
        const location = responseHeaders.location;
        if (REDIRECT_STATUSES.has(status) && location) {
          discardBody(response.body);
          return { redirect: location, status, headers: responseHeaders };
        }
        if (status === 304) {
          discardBody(response.body);
          return { redirect: undefined, status, headers: responseHeaders };
        }
        let body: Awaited<ReturnType<typeof readBody>>;
        try {
          const limit = opts.capBytes
            ? { ...BODY_LIMITS[kind], bytes: opts.capBytes }
            : BODY_LIMITS[kind];
          body = await readBody(
            response.body,
            responseHeaders['content-encoding'],
            limit,
            signal,
          );
        } catch (err) {
          throw mapError(err);
        }
        return {
          redirect: undefined,
          status,
          headers: responseHeaders,
          body,
        };
      });
      if (outcome.redirect !== undefined) {
        let next: URL;
        try {
          next = new URL(outcome.redirect, current);
        } catch {
          throw fetchError('bad_redirect');
        }
        if (next.protocol !== 'https:') {
          throw blockedUrl(
            'not_https',
            'A redirect pointed to a non-https URL.',
          );
        }
        redirects += 1;
        if (redirects > maxRedirects) {
          throw fetchError('too_many_redirects');
        }
        current = next;
        continue;
      }
      if (outcome.status === 304 && entry) {
        const refreshed: HttpCacheEntry = { ...entry, fetchedAt: deps.now() };
        if (cache.write && deps.store) {
          await writeHttpCache(deps.store, refreshed);
        }
        return { ...fromEntry(refreshed, false), fromCache: false };
      }
      const contentType = outcome.headers['content-type'] ?? '';
      const body = outcome.body ?? {
        bytes: new Uint8Array(0),
        truncated: false,
        oversize: false,
      };
      const text = textKind
        ? decodeText(body.bytes, contentType, kind === 'page')
        : '';
      const bodySha256 = textKind
        ? sha256Hex(text)
        : sha256Hex(Buffer.from(body.bytes).toString('base64'));
      const result: FetchResult = {
        requestedUrl,
        finalUrl: current,
        status: outcome.status,
        headers: outcome.headers,
        contentType,
        bytes: body.bytes,
        text,
        truncated: body.truncated,
        oversize: body.oversize,
        fromCache: false,
        stale: false,
        bodySha256,
        redirects,
      };
      const cacheable =
        outcome.status === 200 ||
        (kind === 'robots' && outcome.status >= 400 && outcome.status < 500);
      const noStore = /\bno-store\b/i.test(
        outcome.headers['cache-control'] ?? '',
      );
      if (
        textKind &&
        cache.write &&
        deps.store &&
        cacheable &&
        !noStore &&
        (typeof opts.storeBody === 'function'
          ? opts.storeBody()
          : opts.storeBody !== false) &&
        !body.oversize
      ) {
        const stored: HttpCacheEntry = {
          schemaVersion: 1,
          url: requestedUrl,
          finalUrl: current.href,
          status: outcome.status,
          fetchedAt: deps.now(),
          etag: outcome.headers.etag ?? null,
          lastModified: outcome.headers['last-modified'] ?? null,
          contentType,
          truncated: body.truncated,
          bodySha256: outcome.status === 200 ? bodySha256 : sha256Hex(''),
          body: outcome.status === 200 ? text : '',
        };
        await writeHttpCache(deps.store, stored);
      }
      return result;
    }
  };

  return {
    fetch(url, kind, opts = {}) {
      const key = `${kind} ${url.href}`;
      const existing = inFlight.get(key);
      if (existing) {
        return existing;
      }
      const promise = doFetch(url, kind, opts);
      inFlight.set(key, promise);
      const settle = () => {
        inFlight.delete(key);
      };
      promise.then(settle, settle);
      return promise;
    },
    get requests() {
      return requests;
    },
    remaining: () => Math.max(0, maxRequests - requests),
    setHostGap(host, ms) {
      hostGap.set(host.toLowerCase(), ms);
    },
    blockHost(host, err) {
      blockedHosts.set(host.toLowerCase(), err);
    },
    hostBlock: (host) => blockedHosts.get(host.toLowerCase()),
  };
};

export const isHtmlType = (contentType: string): boolean => {
  const type = mediaType(contentType);
  return type === 'text/html' || type === 'application/xhtml+xml';
};
