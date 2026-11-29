import { describe, expect, it } from 'vitest';
import { brandKitPath } from '../../../src/engine/brand/brand-cache';
import { collectStyle } from '../../../src/engine/brand/collect';
import {
  MAX_ROBOTS_PATH_CHARS,
  MAX_SELECTOR_CHARS,
  MAX_VAR_VALUE_CHARS,
} from '../../../src/engine/brand/constants';
import {
  buildVarMap,
  resolveVars,
  scanCss,
} from '../../../src/engine/brand/css';
import { extractBrandKit } from '../../../src/engine/brand/extract';
import { createSafeFetcher } from '../../../src/engine/brand/fetcher';
import { httpCachePath } from '../../../src/engine/brand/http-cache';
import {
  isAllowed,
  matchPattern,
  policyFromText,
} from '../../../src/engine/brand/robots';
import { extractSignals } from '../../../src/engine/brand/signals';
import {
  checkUrl,
  isBlockedAddress,
  normalizeUrl,
  originKey,
} from '../../../src/engine/brand/ssrf';
import type { BrandInput } from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';
import {
  CSS_HEADERS,
  createBrandDeps,
  createDns,
  createFixtureTransport,
  createMemoryStore,
  HTML_HEADERS,
  html,
  PNG_HEADERS,
  pngBytes,
  type Route,
} from './helpers';

const input = (url: string, extra: Partial<BrandInput> = {}): BrandInput => ({
  url,
  overrides: {},
  noCache: false,
  refreshBrand: false,
  ...extra,
});

const PAGE =
  '<header><a href="/"><img src="/logo.png" alt="Acme logo"></a></header><main><h1>Payments for the internet</h1><p>Acme helps companies of every size accept payments and manage their business online. Millions of businesses use Acme to sell, to bill, and to grow. Start in minutes with a few lines of code.</p><button class="btn">Start now</button></main><footer><p>© 2026 Acme, Inc.</p></footer>';
const HEAD =
  '<title>Acme</title><meta name="theme-color" content="#635BFF"><link rel="stylesheet" href="/a.css">';

const acme = (
  over: Record<string, Route | (() => Route)> = {},
): Record<string, Route | (() => Route)> => ({
  'https://acme.com/robots.txt': { status: 404 },
  'https://acme.com/': {
    status: 200,
    headers: HTML_HEADERS,
    body: html(PAGE, HEAD),
  },
  'https://acme.com/a.css': {
    status: 200,
    headers: CSS_HEADERS,
    body: ':root{--brand:#635BFF}.btn{background:#635BFF}',
  },
  'https://acme.com/logo.png': {
    status: 200,
    headers: PNG_HEADERS,
    body: pngBytes(400, 100),
  },
  ...over,
});

const fanOutCss = () => {
  const parts = ['--v0:red'];
  for (let i = 1; i <= 8; i++) {
    parts.push(
      `--v${i}:${Array(12)
        .fill(`var(--v${i - 1})`)
        .join(' ')}`,
    );
  }
  parts.push('--brand-primary:var(--v8)');
  return `:root{${parts.join(';')}}`;
};

describe('1. var() fan-out is bounded', () => {
  it('resolves the fan-out quickly to an unresolved value', () => {
    const vars = buildVarMap(scanCss(fanOutCss()).rules);
    const started = Date.now();
    const value = resolveVars('var(--brand-primary)', vars);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(value.length).toBeLessThanOrEqual(MAX_VAR_VALUE_CHARS);
    expect(value).toContain('var(');
  });

  it('collects no candidate from an overflowing variable', () => {
    const signals = extractSignals(html(''), new URL('https://acme.com/'));
    const started = Date.now();
    const style = collectStyle({ signals, css: [fanOutCss()], manifest: null });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(style.candidates).toEqual([]);
  });

  it('still resolves normal chains', () => {
    const vars = buildVarMap(
      scanCss(':root{--a:#111;--b:var(--a);--c:var(--b) var(--b)}').rules,
    );
    expect(resolveVars('var(--c)', vars)).toBe('#111 #111');
  });
});

describe('2. nested selectors are bounded', () => {
  it('drops a rule whose joined selector is too long instead of throwing', () => {
    const css = `${'a,&&{'.repeat(30)}color:red${'}'.repeat(30)}.ok{color:blue}`;
    const { rules } = scanCss(css);
    expect(
      rules.every((rule) => rule.selector.length <= MAX_SELECTOR_CHARS),
    ).toBe(true);
    expect(rules.map((rule) => rule.selector)).toContain('.ok');
  });

  it('does not expand $ patterns of the parent selector', () => {
    const { rules } = scanCss('[data-x="$&$\'"]{&.y{color:red}}');
    expect(rules.map((rule) => rule.selector)).toEqual([
      '[data-x="$&$\'"]',
      '[data-x="$&$\'"].y',
    ]);
  });

  it('an unexpected internal error gives a neutral kit with blocked set', async () => {
    const store = createMemoryStore();
    store.withLock = () => Promise.reject(new Error('disk full'));
    const fixture = createFixtureTransport(acme());
    const result = await extractBrandKit(
      input('acme.com'),
      createBrandDeps({ transport: fixture.transport, store }),
    );
    expect(result.blocked).toEqual({
      code: 'url_fetch_error',
      reason: 'internal_error',
    });
    expect(result.kit.colors.primary.value).toBe('#111111');
  });
});

describe('3. no-page-text mode and the L1 cache', () => {
  it('stores neither the page nor the F4 root page in L1', async () => {
    const store = createMemoryStore();
    const fixture = createFixtureTransport({
      'https://acme.com/robots.txt': {
        status: 200,
        body: 'User-agent: *\nContent-Signal: ai-input=no',
      },
      'https://acme.com/blog/post': {
        status: 200,
        headers: HTML_HEADERS,
        body: html('<h1>Our post</h1>'),
      },
      'https://acme.com/': {
        status: 200,
        headers: HTML_HEADERS,
        body: html(PAGE, HEAD),
      },
      'https://acme.com/a.css': {
        status: 200,
        headers: CSS_HEADERS,
        body: '.btn{background:#635BFF}',
      },
      'https://acme.com/logo.png': {
        status: 200,
        headers: PNG_HEADERS,
        body: pngBytes(400, 100),
      },
    });
    const result = await extractBrandKit(
      input('https://acme.com/blog/post'),
      createBrandDeps({ transport: fixture.transport, store }),
    );
    expect(result.kit.warnings.value).toContain('deep_url_root_used');
    expect(store.files.has(httpCachePath('https://acme.com/blog/post'))).toBe(
      false,
    );
    expect(store.files.has(httpCachePath('https://acme.com/'))).toBe(false);
  });

  it('a fresh L1 hit still runs the robots guard', async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    const first = createFixtureTransport(acme());
    await extractBrandKit(
      input('acme.com', { noCache: true }),
      createBrandDeps({ transport: first.transport, store, clock }),
    );
    expect(store.files.has(httpCachePath('https://acme.com/'))).toBe(true);
    store.files.delete(brandKitPath('acme.com'));
    store.files.delete(httpCachePath('https://acme.com/robots.txt'));
    const second = createFixtureTransport(
      acme({
        'https://acme.com/robots.txt': {
          status: 200,
          body: 'User-agent: *\nDisallow: /',
        },
      }),
    );
    const result = await extractBrandKit(
      input('acme.com', { refreshBrand: false }),
      createBrandDeps({
        transport: second.transport,
        store,
        clock,
      }),
    );
    expect(result.blocked).toEqual({
      code: 'robots_disallowed',
      reason: 'rule',
    });
  });

  it('the fetcher runs the guard before returning a fresh cache entry', async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    const make = () =>
      createSafeFetcher({
        transport: createFixtureTransport({
          'https://acme.com/': {
            status: 200,
            headers: HTML_HEADERS,
            body: 'x',
          },
        }).transport,
        resolveDns: createDns(),
        now: () => clock.now(),
        sleep: (ms) => clock.sleep(ms),
        signal: new AbortController().signal,
        store,
        cache: { read: true, conditional: true, write: true },
      });
    await make().fetch(new URL('https://acme.com/'), 'page');
    const guarded: string[] = [];
    await expect(
      make().fetch(new URL('https://acme.com/'), 'page', {
        guard: async (url) => {
          guarded.push(url.href);
          throw new Error('refused');
        },
      }),
    ).rejects.toThrow('refused');
    expect(guarded).toEqual(['https://acme.com/']);
  });
});

describe('4. robots.txt matching is bounded', () => {
  it('a 500 KB file of wildcard rules against a long path is fast', () => {
    const unit = '%E4%B8%80';
    const rule = `/*${unit.repeat(1_000)}Z`;
    let text = 'User-agent: *\n';
    while (text.length < 500_000) {
      text += `Disallow: ${rule}\n`;
    }
    const policy = policyFromText(text);
    const url = checkUrl(
      new URL(`/${'一'.repeat(1_990)}`, 'https://acme.com/'),
    );
    const started = Date.now();
    isAllowed(policy, url);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('pathological * patterns run in linear time', () => {
    const started = Date.now();
    expect(
      matchPattern(`/${'*a'.repeat(1_000)}b$`, `/${'a'.repeat(2_000)}`),
    ).toBe(false);
    expect(matchPattern('/*a*b*c', '/xxaxxbxxcxx')).toBe(true);
    expect(matchPattern('/*.php$', '/a.php.php')).toBe(true);
    expect(matchPattern('/a*b$', '/ab/b')).toBe(true);
    expect(matchPattern('/a*b$', '/abc')).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('a path longer than the cap is refused', () => {
    const policy = policyFromText('User-agent: *\nAllow: /');
    const url = new URL(
      `https://acme.com/${'a'.repeat(MAX_ROBOTS_PATH_CHARS + 10)}`,
    );
    expect(isAllowed(policy, url)).toBe(false);
  });
});

describe('5. DNS and the landmark stack are bounded', () => {
  it('a DNS lookup that never answers times out', async () => {
    const clock = createFakeClock();
    const fetcher = createSafeFetcher({
      transport: createFixtureTransport({}).transport,
      resolveDns: () => new Promise(() => {}),
      now: () => clock.now(),
      sleep: (ms) => clock.sleep(ms),
      signal: new AbortController().signal,
      requestTimeoutMs: 20,
    });
    await expect(
      fetcher.fetch(new URL('https://acme.com/'), 'page'),
    ).rejects.toMatchObject({
      code: 'url_fetch_error',
      details: { reason: 'timeout' },
    });
  });

  it('a hanging DNS lookup follows the user abort', async () => {
    const clock = createFakeClock();
    const controller = new AbortController();
    const fetcher = createSafeFetcher({
      transport: createFixtureTransport({}).transport,
      resolveDns: () => new Promise(() => {}),
      now: () => clock.now(),
      sleep: (ms) => clock.sleep(ms),
      signal: controller.signal,
    });
    const pending = fetcher.fetch(new URL('https://acme.com/'), 'page');
    const reason = new Error('cancelled');
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it('deeply nested landmarks scan in linear time', () => {
    const n = 20_000;
    const page = `<html><body>${'<main>'.repeat(n)}${'<i>x</i>'.repeat(n)}</body></html>`;
    const started = Date.now();
    extractSignals(page, new URL('https://acme.com/'));
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

describe('6. network failures on robots.txt are unreachable', () => {
  it.each([
    'ETIMEDOUT',
    'CERT_HAS_EXPIRED',
    'ECONNRESET',
  ])('%s gives robots_disallowed/robots_unreachable', async (code) => {
    const fixture = createFixtureTransport(
      acme({ 'https://acme.com/robots.txt': { error: { code } } }),
    );
    const result = await extractBrandKit(
      input('acme.com'),
      createBrandDeps({ transport: fixture.transport }),
    );
    expect(result.blocked).toEqual({
      code: 'robots_disallowed',
      reason: 'robots_unreachable',
    });
    expect(fixture.calls.map((c) => c.url)).toEqual([
      'https://acme.com/robots.txt',
    ]);
  });
});

describe('7. bad redirect hops never throw invalid_url', () => {
  it.each([
    'https://user:pw@acme.com/',
    `https://${'a'.repeat(64)}.com/`,
  ])('a redirect to %s gives a neutral kit with blocked set', async (location) => {
    const fixture = createFixtureTransport(
      acme({ 'https://acme.com/': { status: 302, headers: { location } } }),
    );
    const result = await extractBrandKit(
      input('acme.com'),
      createBrandDeps({ transport: fixture.transport }),
    );
    expect(result.blocked).toEqual({
      code: 'url_fetch_error',
      reason: 'bad_redirect',
    });
  });

  it('user input with credentials still throws invalid_url', () => {
    expect(() => normalizeUrl('https://user:pw@acme.com/')).toThrow(
      expect.objectContaining({ code: 'invalid_url' }),
    );
  });
});

describe('8. more translated and deprecated IPv6 ranges', () => {
  it.each([
    ['64:ff9b:1::/48', '64:ff9b:1::a00:1', '64:ff9b:2::1'],
    ['::ffff:0:0:0/96', '::ffff:0:7f00:1', '::fffe:0:7f00:1'],
    ['fec0::/10', 'fec0::1', 'ff00::1'],
  ])('blocks %s', (_range, inside, outside) => {
    expect(isBlockedAddress(inside)).toBe(true);
    if (outside !== 'ff00::1') {
      expect(isBlockedAddress(outside)).toBe(false);
    }
  });
});

describe('9. shared-host cache keys do not collide', () => {
  it('keeps jo.smith and jo_smith apart', () => {
    const a = originKey(normalizeUrl('https://medium.com/@jo.smith'));
    const b = originKey(normalizeUrl('https://medium.com/@jo_smith'));
    expect(a).not.toBe(b);
    expect(a).toMatch(/^medium\.com~-jo-smith-[0-9a-f]{8}$/);
  });
});

describe('10. asset redirects check robots.txt of each new host', () => {
  it('skips a CSS file that redirects to a host whose robots.txt disallows it', async () => {
    const fixture = createFixtureTransport(
      acme({
        'https://acme.com/a.css': {
          status: 302,
          headers: { location: 'https://cdn.other.com/a.css' },
        },
        'https://cdn.other.com/robots.txt': {
          status: 200,
          body: 'User-agent: *\nDisallow: /',
        },
        'https://cdn.other.com/a.css': {
          status: 200,
          headers: CSS_HEADERS,
          body: '.btn{background:#FF0000}',
        },
      }),
    );
    const result = await extractBrandKit(
      input('acme.com'),
      createBrandDeps({ transport: fixture.transport }),
    );
    const urls = fixture.calls.map((c) => c.url);
    expect(urls).toContain('https://cdn.other.com/robots.txt');
    expect(urls).not.toContain('https://cdn.other.com/a.css');
    expect(result.kit.warnings.value).toContain('asset_robots_disallowed');
  });
});
