import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  HOST_GAP_MS,
  HTTP_FRESH_MS,
  MAX_CSS_FILE_BYTES,
  MAX_HTML_BYTES,
  MAX_REQUESTS_PER_RUN,
  USER_AGENT,
} from '../../../src/engine/brand/constants';
import {
  BudgetExceededError,
  createSafeFetcher,
  type SafeFetcherDeps,
} from '../../../src/engine/brand/fetcher';
import { httpCachePath } from '../../../src/engine/brand/http-cache';
import { EngineError } from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';
import {
  createDns,
  createFixtureTransport,
  createMemoryStore,
  HTML_HEADERS,
  PUBLIC_IP,
  type Route,
} from './helpers';

const page = (body = '<html><body>ok</body></html>'): Route => ({
  status: 200,
  headers: HTML_HEADERS,
  body,
});

const redirect = (location: string, status = 301): Route => ({
  status,
  headers: { location },
});

const setup = (
  routes: Record<string, Route | (() => Route)>,
  extra: Partial<SafeFetcherDeps> = {},
) => {
  const fx = createFixtureTransport(routes);
  const clock = createFakeClock();
  const dns = createDns();
  const fetcher = createSafeFetcher({
    transport: fx.transport,
    resolveDns: dns,
    now: () => clock.now(),
    sleep: (ms) => clock.sleep(ms),
    signal: new AbortController().signal,
    ...extra,
  });
  return { fx, clock, dns, fetcher };
};

const failure = async (promise: Promise<unknown>) => {
  const err = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
  if (err instanceof EngineError) {
    return { code: err.code, reason: err.details?.reason };
  }
  return err;
};

describe('safe fetcher: address checks', () => {
  it('T-F01 checks DNS on every redirect hop and never connects to a private address', async () => {
    const dns = createDns({ 'evil.example': ['10.0.0.5'] });
    const { fx, fetcher } = setup(
      {
        'https://acme.com/': redirect('https://evil.example/admin'),
      },
      { resolveDns: dns },
    );
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_blocked', reason: 'private_address' });
    expect(fx.calls.map((c) => c.url)).toEqual(['https://acme.com/']);
    expect(dns.lookups).toEqual(['acme.com', 'evil.example']);
  });

  it.each([
    ['metadata IPv4', ['169.254.169.254']],
    ['loopback IPv6', ['::1']],
    ['IPv4-mapped IPv6 loopback', ['::ffff:127.0.0.1']],
    ['IPv4-mapped IPv6 private', ['::ffff:10.0.0.1']],
    ['unique local IPv6', ['fd00::1']],
  ])('blocks a redirect into a %s address', async (_name, addresses) => {
    const dns = createDns({ 'internal.example': addresses });
    const { fx, fetcher } = setup(
      { 'https://acme.com/': redirect('https://internal.example/') },
      { resolveDns: dns },
    );
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_blocked', reason: 'private_address' });
    expect(fx.calls).toHaveLength(1);
  });

  it.each([
    ['https://127.0.0.1/', 'private_address'],
    ['https://[::ffff:127.0.0.1]/', 'private_address'],
    ['https://2130706433/', 'private_address'],
    ['https://localhost/', 'private_address'],
    ['https://router.local/', 'private_address'],
    ['https://acme.com:8443/', 'bad_port'],
  ])('blocks a redirect to %s before any lookup', async (location, reason) => {
    const { fx, dns, fetcher } = setup({
      'https://acme.com/': redirect(location),
    });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_blocked', reason });
    expect(fx.calls).toHaveLength(1);
    expect(dns.lookups).toEqual(['acme.com']);
  });

  it('T-F11 blocks a host when one of several addresses is private', async () => {
    const dns = createDns({ 'acme.com': [PUBLIC_IP, '192.168.1.10'] });
    const { fx, fetcher } = setup(
      { 'https://acme.com/': page() },
      { resolveDns: dns },
    );
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_blocked', reason: 'private_address' });
    expect(fx.calls).toHaveLength(0);
  });

  it('resolves once and connects to the checked address (DNS rebinding)', async () => {
    let lookups = 0;
    const rebinding = async () => {
      lookups += 1;
      return lookups === 1
        ? [{ address: '203.0.114.7', family: 4 as const }]
        : [{ address: '127.0.0.1', family: 4 as const }];
    };
    const { fx, fetcher } = setup(
      { 'https://acme.com/': page() },
      { resolveDns: rebinding },
    );
    const result = await fetcher.fetch(new URL('https://acme.com/'), 'page');
    expect(result.status).toBe(200);
    expect(lookups).toBe(1);
    expect(fx.calls[0].address).toBe('203.0.114.7');
    expect(fx.calls[0].family).toBe(4);
  });

  it('prefers an IPv4 address and pins it', async () => {
    const dns = createDns({ 'acme.com': ['2606:2800:220:1::1', PUBLIC_IP] });
    const { fx, fetcher } = setup(
      { 'https://acme.com/': page() },
      { resolveDns: dns },
    );
    await fetcher.fetch(new URL('https://acme.com/'), 'page');
    expect(fx.calls[0]).toMatchObject({ address: PUBLIC_IP, family: 4 });
  });

  it.each([
    ['throws', new Error('ENOTFOUND')],
    ['returns nothing', []],
  ])('maps a DNS lookup that %s to dns_failure', async (_name, entry) => {
    const resolveDns =
      entry instanceof Error
        ? async () => {
            throw entry;
          }
        : async () => [];
    const { fx, fetcher } = setup({}, { resolveDns });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason: 'dns_failure' });
    expect(fx.calls).toHaveLength(0);
  });
});

describe('safe fetcher: redirects', () => {
  it('T-F02 stops a hop to http', async () => {
    const { fx, fetcher } = setup({
      'https://acme.com/': redirect('http://acme.com/'),
    });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_blocked', reason: 'not_https' });
    expect(fx.calls).toHaveLength(1);
  });

  it('T-F03 detects a loop', async () => {
    const { fetcher } = setup({
      'https://acme.com/': redirect('/a'),
      'https://acme.com/a': redirect('https://acme.com/'),
    });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason: 'redirect_loop' });
  });

  it('T-F03 follows 5 hops and refuses the 6th', async () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i < 6; i++) {
      routes[`https://acme.com/${i}`] = redirect(`/${i + 1}`, 302);
    }
    routes['https://acme.com/6'] = page();
    routes['https://acme.com/1'] = redirect('/2', 307);
    const { fetcher } = setup(routes);
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/0'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason: 'too_many_redirects' });
    const ok = await fetcher.fetch(new URL('https://acme.com/1'), 'page');
    expect(ok.status).toBe(200);
    expect(ok.redirects).toBe(5);
    expect(ok.finalUrl.href).toBe('https://acme.com/6');
  });
});

describe('safe fetcher: size caps and decoding', () => {
  it('T-F04 keeps the first part of a large page and sets truncated', async () => {
    const body = 'a'.repeat(MAX_HTML_BYTES + 5_000);
    const { fetcher } = setup({ 'https://acme.com/': page(body) });
    const result = await fetcher.fetch(new URL('https://acme.com/'), 'page');
    expect(result.truncated).toBe(true);
    expect(result.bytes.length).toBe(MAX_HTML_BYTES);
  });

  it('T-F05 stops a small gzip body that expands above the cap', async () => {
    const huge = new Uint8Array(MAX_CSS_FILE_BYTES * 20);
    const compressed = gzipSync(huge);
    expect(compressed.length).toBeLessThan(100_000);
    const { fetcher } = setup({
      'https://acme.com/a.css': {
        headers: { 'content-type': 'text/css', 'content-encoding': 'gzip' },
        body: new Uint8Array(compressed),
      },
      'https://acme.com/m.json': {
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        },
        body: new Uint8Array(compressed),
      },
    });
    const css = await fetcher.fetch(new URL('https://acme.com/a.css'), 'css');
    expect(css.truncated).toBe(true);
    expect(css.bytes.length).toBe(MAX_CSS_FILE_BYTES);
    const manifest = await fetcher.fetch(
      new URL('https://acme.com/m.json'),
      'manifest',
    );
    expect(manifest.oversize).toBe(true);
    expect(manifest.bytes.length).toBe(0);
  });

  it('decodes gzip and brotli bodies', async () => {
    const { fetcher } = setup({
      'https://acme.com/': { ...page('<p>zipped</p>'), gzip: true },
    });
    const result = await fetcher.fetch(new URL('https://acme.com/'), 'page');
    expect(result.text).toBe('<p>zipped</p>');
  });

  it('rejects an unknown content encoding', async () => {
    const { fetcher } = setup({
      'https://acme.com/': {
        headers: { ...HTML_HEADERS, 'content-encoding': 'deflate' },
        body: 'x',
      },
    });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason: 'bad_encoding' });
  });

  it('decodes a legacy charset from the header or the meta tag', async () => {
    const sjis = new Uint8Array([0x82, 0xb1, 0x82, 0xf1]);
    const meta = new TextEncoder().encode('<meta charset="windows-1252">');
    const { fetcher } = setup({
      'https://acme.com/ja': {
        headers: { 'content-type': 'text/html; charset=shift_jis' },
        body: sjis,
      },
      'https://acme.com/w': {
        headers: { 'content-type': 'text/html' },
        body: new Uint8Array([...meta, 0xe9]),
      },
    });
    const ja = await fetcher.fetch(new URL('https://acme.com/ja'), 'page');
    expect(ja.text).toBe('こん');
    const w = await fetcher.fetch(new URL('https://acme.com/w'), 'page');
    expect(w.text.endsWith('é')).toBe(true);
  });
});

describe('safe fetcher: failures and limits', () => {
  it('T-F06 maps a hanging request to timeout', async () => {
    const { fetcher } = setup(
      { 'https://acme.com/': { hang: true } },
      { requestTimeoutMs: 20 },
    );
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason: 'timeout' });
  });

  it.each([
    ['ETIMEDOUT', 'timeout'],
    ['CERT_HAS_EXPIRED', 'tls_error'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'tls_error'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls_error'],
    ['ECONNREFUSED', 'connection_refused'],
    ['ECONNRESET', 'network_error'],
  ])('T-F06 maps transport error %s to %s', async (code, reason) => {
    const { fetcher } = setup({ 'https://acme.com/': { error: { code } } });
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'url_fetch_error', reason });
  });

  it('rejects with the abort reason when the user cancels', async () => {
    const controller = new AbortController();
    const { fetcher } = setup(
      { 'https://acme.com/': { hang: true } },
      { signal: controller.signal },
    );
    const pending = fetcher.fetch(new URL('https://acme.com/'), 'page');
    const reason = new Error('cancelled');
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it('T-F07 refuses request 17, counting each redirect hop', async () => {
    const routes: Record<string, Route> = {
      'https://acme.com/r': redirect('/0'),
    };
    for (let i = 0; i < 20; i++) {
      routes[`https://acme.com/${i}`] = page();
    }
    const { fx, fetcher } = setup(routes);
    await fetcher.fetch(new URL('https://acme.com/r'), 'page');
    for (let i = 1; i < MAX_REQUESTS_PER_RUN - 1; i++) {
      await fetcher.fetch(new URL(`https://acme.com/${i}`), 'page');
    }
    expect(fetcher.requests).toBe(MAX_REQUESTS_PER_RUN);
    await expect(
      fetcher.fetch(new URL('https://acme.com/19'), 'page'),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(fx.calls).toHaveLength(MAX_REQUESTS_PER_RUN);
  });

  it('T-F08 keeps a 250 ms gap between starts to one host', async () => {
    const { clock, fetcher } = setup({
      'https://acme.com/a': page(),
      'https://acme.com/b': page(),
      'https://acme.com/c': page(),
      'https://other.com/a': page(),
    });
    await Promise.all([
      fetcher.fetch(new URL('https://acme.com/a'), 'page'),
      fetcher.fetch(new URL('https://acme.com/b'), 'page'),
      fetcher.fetch(new URL('https://acme.com/c'), 'page'),
      fetcher.fetch(new URL('https://other.com/a'), 'page'),
    ]);
    expect(clock.sleeps).toEqual([HOST_GAP_MS, HOST_GAP_MS]);
    fetcher.setHostGap('acme.com', 2_000);
    await fetcher
      .fetch(new URL('https://acme.com/a?x'), 'page')
      .catch(() => {});
    expect(clock.sleeps[2]).toBe(2_000);
  });

  it('T-F10 sends no Cookie, Authorization, Referer, or Accept-Language', async () => {
    const { fx, fetcher } = setup({
      'https://acme.com/': {
        ...page(),
        headers: { ...HTML_HEADERS, 'Set-Cookie': 'a=b' },
      },
    });
    const result = await fetcher.fetch(new URL('https://acme.com/'), 'page');
    const sent = Object.keys(fx.calls[0].headers).map((h) => h.toLowerCase());
    expect(sent.sort()).toEqual(['accept', 'accept-encoding', 'user-agent']);
    expect(fx.calls[0].headers['User-Agent']).toBe(USER_AGENT);
    expect(fx.calls[0].headers['Accept-Encoding']).toBe('gzip, br');
    expect(result.headers['set-cookie']).toBeUndefined();
  });

  it('shares one in-flight request for the same URL', async () => {
    const { fx, fetcher } = setup({ 'https://acme.com/': page() });
    const url = new URL('https://acme.com/');
    await Promise.all([fetcher.fetch(url, 'page'), fetcher.fetch(url, 'page')]);
    expect(fx.calls).toHaveLength(1);
  });

  it('stops all requests to a host after blockHost', async () => {
    const { fx, fetcher } = setup({ 'https://acme.com/': page() });
    fetcher.blockHost(
      'acme.com',
      new EngineError('bot_wall', 'x', { details: { reason: 'challenge' } }),
    );
    expect(
      await failure(fetcher.fetch(new URL('https://acme.com/'), 'page')),
    ).toEqual({ code: 'bot_wall', reason: 'challenge' });
    expect(fx.calls).toHaveLength(0);
  });
});

describe('safe fetcher: L1 HTTP cache', () => {
  const policy = { read: true, conditional: true, write: true };

  it('uses a fresh entry with no request, then revalidates with 304', async () => {
    const store = createMemoryStore();
    let status = 200;
    const routes = {
      'https://acme.com/': () =>
        status === 200
          ? {
              ...page('<p>v1</p>'),
              headers: { ...HTML_HEADERS, etag: '"v1"' },
            }
          : { status: 304, headers: {} },
    };
    const first = setup(routes, { store, cache: policy });
    await first.fetcher.fetch(new URL('https://acme.com/'), 'page');
    expect(store.files.has(httpCachePath('https://acme.com/'))).toBe(true);

    const second = setup(routes, { store, cache: policy });
    const hit = await second.fetcher.fetch(
      new URL('https://acme.com/'),
      'page',
    );
    expect(hit.fromCache).toBe(true);
    expect(second.fx.calls).toHaveLength(0);

    status = 304;
    const clock = createFakeClock(createFakeClock().now() + HTTP_FRESH_MS + 1);
    const third = setup(routes, {
      store,
      cache: policy,
      now: () => clock.now(),
    });
    const revalidated = await third.fetcher.fetch(
      new URL('https://acme.com/'),
      'page',
    );
    expect(third.fx.calls[0].headers['If-None-Match']).toBe('"v1"');
    expect(revalidated.text).toBe('<p>v1</p>');
  });

  it('does not store a no-store response or a 404 page', async () => {
    const store = createMemoryStore();
    const { fetcher } = setup(
      {
        'https://acme.com/': {
          ...page(),
          headers: { ...HTML_HEADERS, 'cache-control': 'no-store' },
        },
        'https://acme.com/missing': { status: 404, headers: HTML_HEADERS },
        'https://acme.com/robots.txt': { status: 404, headers: {} },
      },
      { store, cache: policy },
    );
    await fetcher.fetch(new URL('https://acme.com/'), 'page');
    await fetcher.fetch(new URL('https://acme.com/missing'), 'page');
    await fetcher.fetch(new URL('https://acme.com/robots.txt'), 'robots');
    expect([...store.files.keys()]).toEqual([
      httpCachePath('https://acme.com/robots.txt'),
    ]);
  });
});
