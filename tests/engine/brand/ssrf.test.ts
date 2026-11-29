import { describe, expect, it } from 'vitest';
import {
  BLOCKED_IPV4_RANGES,
  BLOCKED_IPV6_RANGES,
  canonicalAddress,
  displayHost,
  isBlockedAddress,
  normalizeUrl,
  originKey,
  parseIpv6,
  registrableDomain,
} from '../../../src/engine/brand/ssrf';
import { EngineError } from '../../../src/engine/types';

const errorOf = (input: string) => {
  try {
    normalizeUrl(input);
  } catch (err) {
    expect(err).toBeInstanceOf(EngineError);
    const e = err as EngineError;
    return { code: e.code, reason: e.details?.reason };
  }
  throw new Error(`no error for ${input}`);
};

describe('normalizeUrl', () => {
  it('T-U01 adds https:// and keeps path and query', () => {
    expect(normalizeUrl('acme.com/pricing?x=1#top').href).toBe(
      'https://acme.com/pricing?x=1',
    );
    expect(normalizeUrl('  https://Acme.com.  ').href).toBe(
      'https://acme.com/',
    );
  });

  it('T-U02 converts an IDN to punycode and shows Unicode', () => {
    const url = normalizeUrl('münchen.de');
    expect(url.hostname).toBe('xn--mnchen-3ya.de');
    expect(displayHost(url)).toBe('münchen.de');
  });

  it.each([
    ['', 'invalid_url', 'empty'],
    [`https://acme.com/${'a'.repeat(2_100)}`, 'invalid_url', 'too_long'],
    ['https://exa mple.com', 'invalid_url', 'parse_error'],
    ['http://acme.com', 'url_blocked', 'not_https'],
    ['ftp://acme.com', 'url_blocked', 'not_https'],
    ['file:///etc/passwd', 'url_blocked', 'not_https'],
    ['data:text/html,hi', 'url_blocked', 'not_https'],
    ['javascript:alert(1)', 'url_blocked', 'not_https'],
    ['https://user:pass@acme.com', 'invalid_url', 'credentials'],
    ['https://user@acme.com', 'invalid_url', 'credentials'],
    ['https://acme.com:8443', 'url_blocked', 'bad_port'],
    ['acme.com:8080', 'url_blocked', 'bad_port'],
    ['https://93.184.216.34', 'url_blocked', 'private_address'],
    ['https://[2606:2800:220:1::]', 'url_blocked', 'private_address'],
    ['localhost', 'url_blocked', 'private_address'],
    ['https://intranet', 'url_blocked', 'private_address'],
    ['https://printer.local', 'url_blocked', 'private_address'],
    ['https://app.localhost', 'url_blocked', 'private_address'],
    ['https://db.internal', 'url_blocked', 'private_address'],
    ['https://site.test', 'url_blocked', 'private_address'],
    ['https://x.invalid', 'url_blocked', 'private_address'],
    ['https://nas.home.arpa', 'url_blocked', 'private_address'],
    ['https://hidden.onion', 'url_blocked', 'private_address'],
    [`https://${'a'.repeat(64)}.com`, 'invalid_url', 'host_too_long'],
    [
      `https://${Array.from({ length: 50 }, () => 'abcde').join('.')}.com`,
      'invalid_url',
      'host_too_long',
    ],
  ])('T-U03 rejects %s', (input, code, reason) => {
    expect(errorOf(input)).toEqual({ code, reason });
  });

  it('accepts port 443 written out', () => {
    expect(normalizeUrl('https://acme.com:443/').href).toBe(
      'https://acme.com/',
    );
  });

  it.each([
    'https://2130706433',
    'https://0x7f.1',
    'https://127.1',
    'https://0177.0.0.1',
    'https://[::ffff:127.0.0.1]',
    'https://[::1]',
    'https://169.254.169.254',
  ])('T-U04 blocks the odd IP form %s', (input) => {
    expect(errorOf(input)).toEqual({
      code: 'url_blocked',
      reason: 'private_address',
    });
  });
});

const inside: Record<string, string> = {
  '0.0.0.0/8': '0.1.2.3',
  '10.0.0.0/8': '10.200.1.1',
  '100.64.0.0/10': '100.127.255.254',
  '127.0.0.0/8': '127.0.0.1',
  '169.254.0.0/16': '169.254.169.254',
  '172.16.0.0/12': '172.31.255.255',
  '192.168.0.0/16': '192.168.1.1',
  '224.0.0.0/4': '239.255.255.250',
  '240.0.0.0/4': '255.255.255.255',
  '192.0.0.0/24': '192.0.0.8',
  '192.0.2.0/24': '192.0.2.1',
  '198.18.0.0/15': '198.19.255.1',
  '198.51.100.0/24': '198.51.100.7',
  '203.0.113.0/24': '203.0.113.9',
  '::/96': '::7f00:1',
  '::1/128': '::1',
  'fc00::/7': 'fd12:3456::1',
  'fe80::/10': 'fe80::1%eth0',
  '::/128': '::',
  '64:ff9b::/96': '64:ff9b::7f00:1',
  '64:ff9b:1::/48': '64:ff9b:1:2::1',
  '::ffff:0:0:0/96': '::ffff:0:a00:1',
  'fec0::/10': 'fec0::1',
  '100::/64': '100::1',
  '2001::/32': '2001:0:4136:e378::1',
  '2001:db8::/32': '2001:db8::1',
  '2002::/16': '2002:c000:0204::1',
  'ff00::/8': 'ff02::1',
};

const outside: Record<string, string> = {
  '0.0.0.0/8': '1.0.0.1',
  '10.0.0.0/8': '11.0.0.1',
  '100.64.0.0/10': '100.128.0.1',
  '127.0.0.0/8': '128.0.0.1',
  '169.254.0.0/16': '169.255.0.1',
  '172.16.0.0/12': '172.32.0.1',
  '192.168.0.0/16': '192.169.0.1',
  '224.0.0.0/4': '223.255.255.255',
  '240.0.0.0/4': '223.1.1.1',
  '192.0.0.0/24': '192.0.1.1',
  '192.0.2.0/24': '192.0.3.1',
  '198.18.0.0/15': '198.20.0.1',
  '198.51.100.0/24': '198.51.101.1',
  '203.0.113.0/24': '203.0.114.1',
  '::/96': '2606:4700::1',
  '::1/128': '2606:4700::1111',
  'fc00::/7': 'fe00::1',
  'fe80::/10': 'fe00::1',
  '::/128': '2a00:1450::1',
  '64:ff9b::/96': '64:ff9c::1',
  '64:ff9b:1::/48': '64:ff9b:2::1',
  '::ffff:0:0:0/96': '::fffe:0:a00:1',
  'fec0::/10': 'fe00::3',
  '100::/64': '100:0:0:1::1',
  '2001::/32': '2001:1::1',
  '2001:db8::/32': '2001:db9::1',
  '2002::/16': '2003::1',
  'ff00::/8': 'fe00::2',
};

describe('isBlockedAddress', () => {
  it('has a test case for every blocked range', () => {
    for (const range of [...BLOCKED_IPV4_RANGES, ...BLOCKED_IPV6_RANGES]) {
      expect(inside[range], range).toBeDefined();
      expect(outside[range], range).toBeDefined();
    }
  });

  it.each([
    ...BLOCKED_IPV4_RANGES,
    ...BLOCKED_IPV6_RANGES,
  ])('T-U05 blocks an address inside %s and allows one outside', (range) => {
    expect(isBlockedAddress(inside[range])).toBe(true);
    expect(isBlockedAddress(outside[range])).toBe(false);
  });

  it.each([
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:192.168.0.1',
    '0:0:0:0:0:ffff:172.16.0.1',
    '[::ffff:127.0.0.1]',
  ])('blocks the IPv4-mapped IPv6 address %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it('allows an IPv4-mapped IPv6 address with a public IPv4 inside', () => {
    expect(isBlockedAddress('::ffff:93.184.216.34')).toBe(false);
    expect(canonicalAddress('::ffff:93.184.216.34')).toBe('93.184.216.34');
  });

  it.each([
    '',
    'not-an-ip',
    '1.2.3',
    '256.1.1.1',
    '1::2::3',
    'gggg::1',
    '127.1',
  ])('fails closed on the unparsable address %j', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it('allows public addresses', () => {
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
    expect(isBlockedAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('parses IPv6 forms', () => {
    expect(parseIpv6('::')).toEqual(new Array(16).fill(0));
    expect(parseIpv6('1:2:3:4:5:6:7:8')?.length).toBe(16);
    expect(parseIpv6('1:2:3:4:5:6:7:8:9')).toBeNull();
    expect(parseIpv6(':1')).toBeNull();
  });
});

describe('originKey and registrableDomain', () => {
  it('T-U06 builds the cache key', () => {
    expect(originKey(normalizeUrl('https://www.Acme.com/pricing?x=1'))).toBe(
      'acme.com',
    );
    expect(originKey(normalizeUrl('https://medium.com/@jo'))).toMatch(
      /^medium\.com~-jo-[0-9a-f]{8}$/,
    );
    expect(originKey(normalizeUrl('https://github.com/Resend/x'))).toMatch(
      /^github\.com~resend-[0-9a-f]{8}$/,
    );
    expect(originKey(normalizeUrl('https://medium.com/'))).toBe('medium.com');
    const long = `${Array.from({ length: 4 }, () => 'a'.repeat(60)).join('.')}.com`;
    const key = originKey(normalizeUrl(`https://${long}`));
    expect(key.length).toBe(150 + 1 + 16);
    expect(key).toMatch(/^a{60}\.a{60}\.a{28}-[0-9a-f]{16}$/);
  });

  it('T-U07 finds the registrable domain', () => {
    expect(registrableDomain('a.b.co.uk')).toBe('b.co.uk');
    expect(registrableDomain('www.acme.com')).toBe('acme.com');
    expect(registrableDomain('shop.acme.com.au')).toBe('acme.com.au');
    expect(registrableDomain('acme.com')).toBe('acme.com');
  });
});
