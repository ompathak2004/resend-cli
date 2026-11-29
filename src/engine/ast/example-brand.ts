import type { AutoFix, BrandKit, EmailAst } from '../types';

export const EXAMPLE_BRAND_NAME = 'Acme';
export const EXAMPLE_BRAND_HOST = 'acme.com';
export const COMPANY_NAME_PLACEHOLDER = '{{{company_name}}}';

const TOKEN_PATTERN =
  /https?:\/\/[^\s)\]]+|\{\{\{[^}]*\}\}\}|\b(?:www\.)?acme\.com\b|\bAcme\b/gi;
const HOST_PATTERN = /^(?:www\.)?acme\.com$/i;
const SKIPPED_KEYS = new Set([
  'href',
  'src',
  'url',
  'why',
  'rationale',
  'key',
  'type',
  'variant',
  'align',
  'variables',
]);

const brandHost = (kit: BrandKit | undefined): string | null => {
  const url = kit?.site.url.value;
  if (!url) {
    return null;
  }
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

const brandName = (kit: BrandKit | undefined): string =>
  kit?.site.name.value?.trim() ||
  kit?.logo?.textFallback?.value?.trim() ||
  COMPANY_NAME_PLACEHOLDER;

const isExampleBrand = (name: string, host: string | null): boolean =>
  name.toLowerCase() === EXAMPLE_BRAND_NAME.toLowerCase() ||
  (host !== null && host.toLowerCase() === EXAMPLE_BRAND_HOST);

const replaceText = (
  value: string,
  name: string,
  host: string | null,
): string =>
  value.replace(TOKEN_PATTERN, (token) => {
    if (HOST_PATTERN.test(token)) {
      return host ?? token;
    }
    if (token.toLowerCase() === EXAMPLE_BRAND_NAME.toLowerCase()) {
      return name;
    }
    return token;
  });

const replaceIn = (
  value: unknown,
  path: string,
  name: string,
  host: string | null,
  fixes: AutoFix[],
): unknown => {
  if (typeof value === 'string') {
    const next = replaceText(value, name, host);
    if (next !== value) {
      fixes.push({
        path,
        rule: 'F14',
        message: `Replaced the example brand "${EXAMPLE_BRAND_NAME}" with "${name}"`,
      });
    }
    return next;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      replaceIn(item, `${path}/${index}`, name, host, fixes),
    );
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SKIPPED_KEYS.has(key)
        ? item
        : replaceIn(item, `${path}/${key}`, name, host, fixes);
    }
    return out;
  }
  return value;
};

export const replaceExampleBrand = (
  ast: EmailAst,
  kit: BrandKit | undefined,
): { ast: EmailAst; fixes: AutoFix[] } => {
  const host = brandHost(kit);
  const name = brandName(kit);
  if (isExampleBrand(name, host)) {
    return { ast, fixes: [] };
  }
  const fixes: AutoFix[] = [];
  const next = replaceIn(ast, '', name, host, fixes) as EmailAst;
  return { ast: fixes.length > 0 ? next : ast, fixes };
};
