import type { BrandKit } from '../types';
import { isWholeVariable, replacePlaceholders } from './variables';

export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

export interface LinkPolicy {
  brandHost: string | null;
  approved: string[];
  social: string[];
}

const stripWww = (host: string): string => host.replace(/^www\./, '');

const hostOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.hostname === '' ? null : parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
};

export const brandHostname = (brand?: BrandKit): string | null => {
  const url = brand?.site.url.value ?? '';
  if (url === '') {
    return null;
  }
  const host = hostOf(url);
  return host ? stripWww(host) : null;
};

const toHost = (value: string): string | null => {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === '') {
    return null;
  }
  if (trimmed.includes('://')) {
    const host = hostOf(trimmed);
    return host ? stripWww(host) : null;
  }
  return stripWww(trimmed.replace(/\/.*$/, ''));
};

export const linkPolicy = (
  brand?: BrandKit,
  approvedDomains: string[] = [],
): LinkPolicy => {
  const approved = approvedDomains
    .map(toHost)
    .filter((host): host is string => host !== null);
  const social = (brand?.social.links.value ?? [])
    .map((link) => toHost(link.url))
    .filter((host): host is string => host !== null);
  return { brandHost: brandHostname(brand), approved, social };
};

export const hostAllowed = (
  host: string,
  policy: LinkPolicy,
  footer = false,
): boolean => {
  const bare = stripWww(host.toLowerCase());
  const matches = (candidate: string) =>
    bare === candidate || bare.endsWith(`.${candidate}`);
  if (policy.brandHost && matches(policy.brandHost)) {
    return true;
  }
  if (policy.approved.some(matches)) {
    return true;
  }
  return footer && policy.social.some(matches);
};

export type UrlCheck =
  | {
      ok: true;
      kind: 'variable' | 'https' | 'mailto';
      host: string | null;
      warnings: Array<'idn' | 'domain_mismatch'>;
    }
  | { ok: false; reason: string };

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const MAILTO_RECIPIENT_KEYS = ['to', 'cc', 'bcc'];

const fullyDecode = (value: string): string => {
  let current = value;
  for (let round = 0; round < 5; round += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return current;
    }
    if (next === current) {
      return current;
    }
    current = next;
  }
  return current;
};

const authorityOf = (url: string): string => {
  const afterScheme = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const end = afterScheme.search(/[/?#]/);
  return end === -1 ? afterScheme : afterScheme.slice(0, end);
};

const checkHost = (
  host: string,
  policy: LinkPolicy,
  footer: boolean,
): UrlCheck => {
  if (IPV4.test(host) || host.startsWith('[')) {
    return { ok: false, reason: 'The host is an IP address.' };
  }
  if (!hostAllowed(host, policy, footer)) {
    return {
      ok: false,
      reason: `The host "${host}" is not the brand host or an approved host.`,
    };
  }
  const warnings: Array<'idn' | 'domain_mismatch'> = [];
  if (host.split('.').some((label) => label.startsWith('xn--'))) {
    warnings.push('idn');
  }
  const bare = stripWww(host);
  const onBrand =
    policy.brandHost !== null &&
    (bare === policy.brandHost || bare.endsWith(`.${policy.brandHost}`));
  if (!onBrand) {
    warnings.push('domain_mismatch');
  }
  return { ok: true, kind: 'https', host, warnings };
};

export const checkHref = (
  value: string,
  policy: LinkPolicy,
  footer = false,
): UrlCheck => {
  if (isWholeVariable(value)) {
    return { ok: true, kind: 'variable', host: null, warnings: [] };
  }
  if (/^mailto:/i.test(value)) {
    const [raw, ...queryParts] = value.slice(7).split('?');
    const address = fullyDecode(raw);
    if (
      /[,;]|%2c|%3b/i.test(raw) ||
      /[,;]/.test(address) ||
      address.split('@').length !== 2 ||
      raw.split('@').length !== 2
    ) {
      return {
        ok: false,
        reason: 'A mailto link must have exactly one address.',
      };
    }
    const keys = queryParts
      .join('?')
      .split('&')
      .map((pair) => fullyDecode(pair.split('=')[0]).trim().toLowerCase());
    if (keys.some((key) => MAILTO_RECIPIENT_KEYS.includes(key))) {
      return {
        ok: false,
        reason: 'A mailto link must not add recipients with to, cc, or bcc.',
      };
    }
    const at = raw.lastIndexOf('@');
    if (at <= 0) {
      return { ok: false, reason: 'The mailto address is not valid.' };
    }
    const host = raw.slice(at + 1).toLowerCase();
    if (host.includes('{')) {
      return {
        ok: false,
        reason: 'A variable is in the host part of the URL.',
      };
    }
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) {
      return { ok: false, reason: 'The mailto address is not valid.' };
    }
    const result = checkHost(host, policy, footer);
    return result.ok ? { ...result, kind: 'mailto' } : result;
  }
  if (!/^https:\/\//i.test(value)) {
    return {
      ok: false,
      reason: 'A link must be one variable, an https URL, or a mailto address.',
    };
  }
  const authority = authorityOf(value);
  if (authority.includes('{{{') || authority.includes('}}}')) {
    return { ok: false, reason: 'A variable is in the host part of the URL.' };
  }
  if (authority.includes('@')) {
    return { ok: false, reason: 'The URL has a user name or password.' };
  }
  if (/:\d*$/.test(authority)) {
    return { ok: false, reason: 'The URL has a port.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(replacePlaceholders(value, 'x'));
  } catch {
    return { ok: false, reason: 'The URL does not parse.' };
  }
  return checkHost(parsed.hostname.toLowerCase(), policy, footer);
};

export const checkSrc = (value: string, policy: LinkPolicy): UrlCheck => {
  if (isWholeVariable(value)) {
    return { ok: true, kind: 'variable', host: null, warnings: [] };
  }
  if (/^data:/i.test(value)) {
    return { ok: false, reason: 'An image must not be a data: URL.' };
  }
  if (!/^https:\/\//i.test(value)) {
    return {
      ok: false,
      reason: 'An image must be one variable or an https URL.',
    };
  }
  const result = checkHref(value, policy);
  if (!result.ok) {
    return result;
  }
  const path = new URL(replacePlaceholders(value, 'x')).pathname.toLowerCase();
  if (path.endsWith('.svg')) {
    return { ok: false, reason: 'An image must not be an SVG file.' };
  }
  if (!IMAGE_EXTENSIONS.some((extension) => path.endsWith(extension))) {
    return {
      ok: false,
      reason: 'An image path must end in .png, .jpg, .jpeg, .gif, or .webp.',
    };
  }
  return result;
};

export const upgradeHttp = (
  value: string,
  policy: LinkPolicy,
  footer = false,
): string | null => {
  if (!/^http:\/\//i.test(value)) {
    return null;
  }
  const next = `https://${value.slice(7)}`;
  const result = checkHref(next, policy, footer);
  return result.ok ? next : null;
};
