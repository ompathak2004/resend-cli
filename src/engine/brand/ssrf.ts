import { domainToUnicode } from 'node:url';
import { sha256Hex } from '../hash';
import { EngineError } from '../types';
import {
  BLOCKED_HOST_SUFFIXES,
  MAX_HOST_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_ORIGIN_KEY_LENGTH,
  MAX_URL_LENGTH,
  ORIGIN_KEY_HEAD,
  SHARED_HOSTS,
  TWO_LEVEL_SUFFIXES,
} from './constants';

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
const BARE_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:(?![0-9])/i;

export const invalidUrl = (reason: string, message: string): EngineError =>
  new EngineError('invalid_url', message, { details: { reason } });

export const blockedUrl = (reason: string, message: string): EngineError =>
  new EngineError('url_blocked', message, { details: { reason } });

export const parseIpv4 = (text: string): number[] | null => {
  const parts = text.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const out: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (value > 255) {
      return null;
    }
    out.push(value);
  }
  return out;
};

const parseGroups = (text: string): number[] | null => {
  if (text === '') {
    return [];
  }
  const groups: number[] = [];
  for (const part of text.split(':')) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) {
      return null;
    }
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
};

export const parseIpv6 = (input: string): number[] | null => {
  let text = input;
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1);
  }
  const zone = text.indexOf('%');
  if (zone >= 0) {
    text = text.slice(0, zone);
  }
  if (!text.includes(':')) {
    return null;
  }
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (!v4) {
      return null;
    }
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  let groups: number[];
  if (halves.length === 2) {
    const head = parseGroups(halves[0]);
    const rest = parseGroups(halves[1]);
    if (!head || !rest || head.length + rest.length > 7) {
      return null;
    }
    groups = [
      ...head,
      ...new Array<number>(8 - head.length - rest.length).fill(0),
      ...rest,
    ];
  } else {
    const all = parseGroups(text);
    if (!all || all.length !== 8) {
      return null;
    }
    groups = all;
  }
  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push(group >> 8, group & 0xff);
  }
  return bytes;
};

type Range = { prefix: number[]; bits: number };

const v4Range = (cidr: string): Range => {
  const [ip, bits] = cidr.split('/');
  return { prefix: parseIpv4(ip) ?? [], bits: Number(bits) };
};

const v6Range = (cidr: string): Range => {
  const [ip, bits] = cidr.split('/');
  return { prefix: parseIpv6(ip) ?? [], bits: Number(bits) };
};

export const BLOCKED_IPV4_RANGES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
] as const;

export const BLOCKED_IPV6_RANGES = [
  '::/96',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
  '::/128',
  '64:ff9b::/96',
  '64:ff9b:1::/48',
  '::ffff:0:0:0/96',
  'fec0::/10',
  '100::/64',
  '2001::/32',
  '2001:db8::/32',
  '2002::/16',
  'ff00::/8',
] as const;

const V4_RANGES = BLOCKED_IPV4_RANGES.map(v4Range);
const V6_RANGES = BLOCKED_IPV6_RANGES.map(v6Range);

const inRange = (bytes: number[], range: Range): boolean => {
  let bits = range.bits;
  for (let i = 0; bits > 0; i++) {
    const take = Math.min(8, bits);
    const mask = (0xff << (8 - take)) & 0xff;
    if ((bytes[i] & mask) !== (range.prefix[i] & mask)) {
      return false;
    }
    bits -= take;
  }
  return true;
};

const isMappedV4 = (bytes: number[]): boolean =>
  bytes.slice(0, 10).every((b) => b === 0) &&
  bytes[10] === 0xff &&
  bytes[11] === 0xff;

export const isBlockedAddress = (ip: string): boolean => {
  const v4 = parseIpv4(ip);
  if (v4) {
    return V4_RANGES.some((range) => inRange(v4, range));
  }
  const v6 = parseIpv6(ip);
  if (!v6) {
    return true;
  }
  if (isMappedV4(v6)) {
    const inner = v6.slice(12);
    return V4_RANGES.some((range) => inRange(inner, range));
  }
  return V6_RANGES.some((range) => inRange(v6, range));
};

export const canonicalAddress = (ip: string): string | null => {
  const v4 = parseIpv4(ip);
  if (v4) {
    return v4.join('.');
  }
  const v6 = parseIpv6(ip);
  if (!v6) {
    return null;
  }
  if (isMappedV4(v6)) {
    return v6.slice(12).join('.');
  }
  return v6.map((b) => b.toString(16).padStart(2, '0')).join('');
};

export const isIpLiteral = (host: string): boolean =>
  host.startsWith('[') || host.includes(':') || parseIpv4(host) !== null;

export const checkUrl = (input: URL): URL => {
  const url = new URL(input.href);
  url.hash = '';
  if (url.hostname.endsWith('.')) {
    url.hostname = url.hostname.replace(/\.+$/, '');
  }
  if (url.protocol !== 'https:') {
    throw blockedUrl('not_https', 'Only https URLs can be read.');
  }
  if (url.username || url.password) {
    throw invalidUrl(
      'credentials',
      'The URL must not contain a user name or password.',
    );
  }
  if (url.port !== '' && url.port !== '443') {
    throw blockedUrl('bad_port', 'Only the default https port 443 is allowed.');
  }
  const host = url.hostname.toLowerCase();
  if (isIpLiteral(host)) {
    throw blockedUrl(
      'private_address',
      'An IP address cannot be read. Use a domain name.',
    );
  }
  if (
    !host.includes('.') ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw blockedUrl(
      'private_address',
      'This host name points to a local or private network.',
    );
  }
  if (
    host.length > MAX_HOST_LENGTH ||
    host.split('.').some((label) => label.length > MAX_LABEL_LENGTH)
  ) {
    throw invalidUrl('host_too_long', 'The host name is too long.');
  }
  return url;
};

export const normalizeUrl = (input: string): URL => {
  const trimmed = input.trim();
  if (trimmed === '') {
    throw invalidUrl('empty', 'The URL is empty.');
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw invalidUrl('too_long', 'The URL is longer than 2,048 characters.');
  }
  let text = trimmed;
  if (!SCHEME_PATTERN.test(text)) {
    if (BARE_SCHEME_PATTERN.test(text) && !/^[^:]+:\d/.test(text)) {
      const scheme = text.slice(0, text.indexOf(':')).toLowerCase();
      if (!scheme.includes('.')) {
        throw blockedUrl('not_https', 'Only https URLs can be read.');
      }
    }
    text = `https://${text}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalidUrl('parse_error', 'The URL could not be parsed.');
  }
  return checkUrl(url);
};

export const displayHost = (url: URL): string =>
  domainToUnicode(url.hostname) || url.hostname;

const sharedHostSet = new Set<string>(SHARED_HOSTS);
const twoLevelSet = new Set<string>(TWO_LEVEL_SUFFIXES);

export const isSharedHost = (host: string): boolean =>
  sharedHostSet.has(host.toLowerCase().replace(/^www\./, ''));

export const originKey = (url: URL): string => {
  let key = url.hostname.toLowerCase().replace(/^www\./, '');
  if (sharedHostSet.has(key)) {
    const segment = url.pathname.split('/').find((part) => part !== '');
    if (segment) {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {}
      const safe = decoded.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      key = `${key}~${safe}-${sha256Hex(segment).slice(0, 8)}`;
    }
  }
  if (key.length > MAX_ORIGIN_KEY_LENGTH) {
    key = `${key.slice(0, ORIGIN_KEY_HEAD)}-${sha256Hex(key).slice(0, 16)}`;
  }
  return key;
};

export const registrableDomain = (host: string): string => {
  const labels = host
    .toLowerCase()
    .replace(/\.+$/, '')
    .split('.')
    .filter((label) => label !== '');
  if (labels.length <= 2) {
    return labels.join('.');
  }
  const lastTwo = labels.slice(-2).join('.');
  if (twoLevelSet.has(lastTwo)) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
};

export const registrableLabel = (host: string): string =>
  registrableDomain(host).split('.')[0] ?? '';

export const publicSuffix = (host: string): string => {
  const domain = registrableDomain(host);
  return domain.slice(domain.indexOf('.') + 1);
};
