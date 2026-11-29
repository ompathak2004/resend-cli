import type { AutoFix, BrandKit, EmailAst } from '../types';

export const EXAMPLE_BRAND_NAME = 'Acme';
export const EXAMPLE_BRAND_HOST = 'acme.com';

const NAME_PATTERN = /\bAcme\b/gi;
const HOST_PATTERN = /\b(?:www\.)?acme\.com\b/gi;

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

const isExampleBrand = (name: string | null, host: string | null): boolean =>
  (name !== null && name.trim().toLowerCase() === 'acme') ||
  (host !== null && host.toLowerCase() === EXAMPLE_BRAND_HOST);

const replaceIn = (
  value: unknown,
  path: string,
  name: string,
  host: string | null,
  fixes: AutoFix[],
): unknown => {
  if (typeof value === 'string') {
    let next = value;
    if (host) {
      next = next.replace(HOST_PATTERN, host);
    }
    next = next.replace(NAME_PATTERN, name);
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
      out[key] = replaceIn(item, `${path}/${key}`, name, host, fixes);
    }
    return out;
  }
  return value;
};

export const replaceExampleBrand = (
  ast: EmailAst,
  kit: BrandKit | undefined,
): { ast: EmailAst; fixes: AutoFix[] } => {
  const name = kit?.site.name.value?.trim() || null;
  const host = brandHost(kit);
  if (!name || isExampleBrand(name, host)) {
    return { ast, fixes: [] };
  }
  const fixes: AutoFix[] = [];
  const next = replaceIn(ast, '', name, host, fixes) as EmailAst;
  return { ast: fixes.length > 0 ? next : ast, fixes };
};
