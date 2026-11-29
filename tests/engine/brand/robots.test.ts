import { describe, expect, it } from 'vitest';
import {
  MAX_ROBOTS_BYTES,
  ROBOTS_429_DISALLOW,
} from '../../../src/engine/brand/constants';
import { createSafeFetcher } from '../../../src/engine/brand/fetcher';
import {
  aiAgentsDisallow,
  evaluateRules,
  isAllowed,
  loadRobots,
  matchPattern,
  parseRobots,
  policyFromText,
} from '../../../src/engine/brand/robots';
import { createFakeClock } from '../model/helpers';
import { createDns, createFixtureTransport, type Route } from './helpers';

const page = new URL('https://acme.com/products/shoes?color=red');

const load = async (route: Route | Record<string, Route>) => {
  const routes =
    'status' in route || 'error' in route || 'body' in route
      ? { 'https://acme.com/robots.txt': route as Route }
      : (route as Record<string, Route>);
  const fx = createFixtureTransport(routes);
  const clock = createFakeClock();
  const fetcher = createSafeFetcher({
    transport: fx.transport,
    resolveDns: createDns({ 'private.example': ['10.0.0.1'] }),
    now: () => clock.now(),
    sleep: (ms) => clock.sleep(ms),
    signal: new AbortController().signal,
  });
  return { outcome: await loadRobots(fetcher, page), fx };
};

const allowedBy = (text: string, url = page) =>
  isAllowed(policyFromText(text), url);

describe('robots.txt decision table', () => {
  it('D1 status 200 and the rules permit the path', async () => {
    const { outcome } = await load({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: 'User-agent: *\nDisallow: /admin',
    });
    expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(true);
  });

  it('D2 an empty file or an HTML page gives no rules', async () => {
    for (const route of [
      { status: 200, body: '' },
      {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html>Disallow: /</html>',
      },
    ]) {
      const { outcome } = await load(route);
      expect(outcome.ok && outcome.policy.kind).toBe('none');
      expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(true);
    }
  });

  it.each([
    404, 410, 401, 403, 400, 418,
  ])('T-R01 / D3 status %i allows the page', async (status) => {
    const { outcome } = await load({ status, body: 'Disallow: /' });
    expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(true);
  });

  it.each([
    500, 502, 503, 599,
  ])('T-R02 / D4 status %i disallows (unreachable)', async (status) => {
    const { outcome } = await load({ status });
    expect(outcome.ok && outcome.policy).toMatchObject({
      kind: 'unreachable',
      reason: 'robots_unreachable',
    });
    expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(false);
  });

  it('T-R02 / D5 status 429 disallows (PROPOSAL constant)', async () => {
    expect(ROBOTS_429_DISALLOW).toBe(true);
    const { outcome } = await load({ status: 429 });
    expect(outcome.ok && outcome.policy.kind).toBe('unreachable');
  });

  it.each([
    'ETIMEDOUT',
    'CERT_HAS_EXPIRED',
    'ECONNRESET',
  ])('D6 a %s failure is unreachable: complete disallow (RFC 9309 2.3.1.4)', async (code) => {
    const { outcome } = await load({ error: { code } });
    expect(outcome.ok && outcome.policy).toMatchObject({
      kind: 'unreachable',
      reason: 'robots_unreachable',
    });
    expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(false);
  });

  it('D7 a matching Disallow rule refuses the page', () => {
    expect(allowedBy('User-agent: *\nDisallow: /products')).toBe(false);
  });

  it('D9 Content-Signal ai-input=no in our or the * group', () => {
    expect(
      policyFromText('User-agent: *\nContent-Signal: search=yes, ai-input=no')
        .aiInputNo,
    ).toBe(true);
    expect(
      policyFromText(
        'User-agent: ResendCLI-BrandReader\nContent-Signal: ai-input=no\nAllow: /',
      ).aiInputNo,
    ).toBe(true);
    expect(
      policyFromText('User-agent: Googlebot\nContent-Signal: ai-input=no')
        .aiInputNo,
    ).toBe(false);
  });

  it('D10 ai-train=no and search=no have no effect', () => {
    const policy = policyFromText(
      'User-agent: *\nContent-Signal: ai-train=no, search=no\nAllow: /',
    );
    expect(policy.aiInputNo).toBe(false);
    expect(isAllowed(policy, page)).toBe(true);
  });

  it('T-R12 / D11 AI user agents that disallow the path', () => {
    const policy = policyFromText(
      'User-agent: Claude-User\nDisallow: /\n\nUser-agent: *\nAllow: /',
    );
    expect(isAllowed(policy, page)).toBe(true);
    expect(aiAgentsDisallow(policy, page)).toBe(true);
    expect(
      aiAgentsDisallow(policyFromText('User-agent: *\nDisallow:'), page),
    ).toBe(false);
  });
});

describe('robots.txt rules', () => {
  it('T-R03 the longest match wins', () => {
    const text = 'User-agent: *\nDisallow: /products\nAllow: /products/shoes';
    expect(allowedBy(text)).toBe(true);
    expect(allowedBy(text, new URL('https://acme.com/products/hats'))).toBe(
      false,
    );
  });

  it('T-R04 Allow wins at equal length', () => {
    expect(
      allowedBy('User-agent: *\nDisallow: /products\nAllow: /products'),
    ).toBe(true);
  });

  it('T-R05 handles * and $', () => {
    expect(matchPattern('/*.php$', '/index.php')).toBe(true);
    expect(matchPattern('/*.php$', '/index.php?x=1')).toBe(false);
    expect(matchPattern('/*.php', '/a/b.php5')).toBe(true);
    expect(matchPattern('/fish*', '/fishheads')).toBe(true);
    expect(matchPattern('/fish', '/Fish')).toBe(false);
    expect(matchPattern('/*?color=', '/products/shoes?color=red')).toBe(true);
    expect(allowedBy('User-agent: *\nDisallow: /*?color=')).toBe(false);
    expect(matchPattern(`/${'*a'.repeat(50)}$`, `/${'a'.repeat(2_000)}b`)).toBe(
      false,
    );
  });

  it('compares percent-encoded forms', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /café').groups[0].rules;
    expect(evaluateRules(rules, '/caf%C3%A9').allowed).toBe(false);
    expect(evaluateRules(rules, '/caf%c3%a9').allowed).toBe(false);
    const tilde = parseRobots('User-agent: *\nDisallow: /%7Ejo').groups[0]
      .rules;
    expect(evaluateRules(tilde, '/~jo/').allowed).toBe(false);
  });

  it('always allows /robots.txt', () => {
    expect(
      allowedBy(
        'User-agent: *\nDisallow: /',
        new URL('https://acme.com/robots.txt'),
      ),
    ).toBe(true);
  });

  it('T-R06 merges two groups for our token', () => {
    const text = [
      'User-agent: ResendCLI-BrandReader',
      'Disallow: /a',
      '',
      'User-agent: other',
      'Disallow: /',
      '',
      'User-agent: resendcli-brandreader',
      'Disallow: /products',
    ].join('\n');
    expect(allowedBy(text)).toBe(false);
    expect(allowedBy(text, new URL('https://acme.com/a/b'))).toBe(false);
    expect(allowedBy(text, new URL('https://acme.com/c'))).toBe(true);
  });

  it('T-R07 our token wins over *', () => {
    const text =
      'User-agent: *\nDisallow: /\n\nUser-agent: ResendCLI-BrandReader\nAllow: /';
    expect(allowedBy(text)).toBe(true);
    expect(allowedBy('User-agent: Googlebot\nDisallow: /')).toBe(true);
  });

  it('a user-agent line with several agents shares one group', () => {
    const text = 'User-agent: a\nUser-agent: *\nDisallow: /products';
    expect(allowedBy(text)).toBe(false);
  });

  it('T-R08 handles CRLF, BOM, comments, and bad lines', () => {
    const text =
      '﻿User-agent: * # all\r\nthis line is bad\r\nDisallow: /products # no\r\nCrawl-delay: 1\r\n';
    const policy = policyFromText(text);
    expect(isAllowed(policy, page)).toBe(false);
    expect(policy.crawlDelayMs).toBe(1_000);
    expect(policyFromText('User-agent: *\nCrawl-delay: 30').crawlDelayMs).toBe(
      2_000,
    );
  });

  it('T-R09 parses only the first 500 KiB', () => {
    const filler = `# ${'x'.repeat(600 * 1_024)}\n`;
    const text = `User-agent: *\n${filler}Disallow: /products\n`;
    expect(text.length).toBeGreaterThan(600 * 1_024);
    expect(MAX_ROBOTS_BYTES).toBe(512_000);
    expect(allowedBy(text)).toBe(true);
    expect(allowedBy(`User-agent: *\nDisallow: /products\n${filler}`)).toBe(
      false,
    );
  });

  it('T-R10 parses Content-Signal values', () => {
    const parsed = parseRobots(
      'User-agent: *\nContent-Signal: search=yes, ai-input=no, ai-train=no',
    );
    expect(parsed.groups[0].contentSignals).toEqual({
      search: 'yes',
      'ai-input': 'no',
      'ai-train': 'no',
    });
    expect(
      parseRobots('Content-Signal: ai-input=no\nUser-agent: *').globalSignals,
    ).toEqual({ 'ai-input': 'no' });
  });
});

describe('robots.txt fetch', () => {
  it('T-R11 follows a redirect to another host and applies the rules to the first host', async () => {
    const { outcome, fx } = await load({
      'https://acme.com/robots.txt': {
        status: 301,
        headers: { location: 'https://cdn.acme-static.com/robots.txt' },
      },
      'https://cdn.acme-static.com/robots.txt': {
        status: 200,
        body: 'User-agent: *\nDisallow: /products',
      },
    });
    expect(fx.calls.map((c) => c.url)).toEqual([
      'https://acme.com/robots.txt',
      'https://cdn.acme-static.com/robots.txt',
    ]);
    expect(outcome.ok && isAllowed(outcome.policy, page)).toBe(false);
  });

  it('RB2 more than 5 redirects counts as no file', async () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i <= 6; i++) {
      const from = i === 0 ? 'robots.txt' : `r${i}`;
      routes[`https://acme.com/${from}`] = {
        status: 302,
        headers: { location: `/r${i + 1}` },
      };
    }
    const { outcome } = await load(routes);
    expect(outcome.ok && outcome.policy.kind).toBe('none');
  });

  it('a robots.txt redirect into a private range is blocked', async () => {
    const { outcome } = await load({
      'https://acme.com/robots.txt': {
        status: 301,
        headers: { location: 'https://private.example/robots.txt' },
      },
    });
    expect(!outcome.ok && outcome.error).toMatchObject({
      code: 'url_blocked',
      details: { reason: 'private_address' },
    });
  });
});
