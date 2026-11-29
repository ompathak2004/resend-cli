import type { BrandKit, Leaf } from '../../../src/engine/types';

const leaf = <T>(value: T, source = 'input'): Leaf<T> => ({
  value,
  confidence: 0.9,
  source,
});

export interface BrandOptions {
  url?: string;
  name?: string;
  primary?: string;
  primaryText?: string;
  text?: string;
  background?: string;
  surface?: string;
  link?: string;
  logo?: { url: string; width: number; height: number } | null;
  address?: string | null;
  legalName?: string | null;
  lang?: string;
  bodyFamily?: string | null;
  uppercase?: boolean;
  radius?: number;
}

export const makeBrand = (options: BrandOptions = {}): BrandKit => {
  const name = options.name ?? 'Acme';
  const logo = options.logo === undefined ? null : options.logo;
  return {
    site: {
      url: leaf(options.url ?? 'https://acme.com/'),
      name: leaf(name),
      lang: leaf(options.lang ?? 'en'),
      dir: leaf<'ltr' | 'rtl'>('ltr'),
      colorScheme: leaf<'light' | 'dark'>('light'),
    },
    colors: {
      primary: leaf(options.primary ?? '#4F46E5'),
      primaryText: leaf(options.primaryText ?? '#FFFFFF'),
      text: leaf(options.text ?? '#18181B'),
      background: leaf(options.background ?? '#FFFFFF'),
      surface: leaf(options.surface ?? '#F4F4F5'),
      link: leaf(options.link ?? '#4F46E5'),
    },
    typography: {
      headingFamily: leaf<string | null>(
        options.bodyFamily === undefined ? 'Inter' : options.bodyFamily,
      ),
      bodyFamily: leaf<string | null>(
        options.bodyFamily === undefined ? 'Inter' : options.bodyFamily,
      ),
      headingFallback: leaf(
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      ),
      fallback: leaf(
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      ),
    },
    shape: {
      buttonRadiusPx: leaf(options.radius ?? 8),
      buttonFontWeight: leaf<400 | 500 | 600 | 700>(600),
      buttonUppercase: leaf(options.uppercase ?? false),
    },
    logo: {
      url: leaf<string | null>(logo ? logo.url : null),
      widthPx: leaf<number | null>(logo ? logo.width : null),
      heightPx: leaf<number | null>(logo ? logo.height : null),
      format: leaf<'png' | 'jpeg' | 'gif' | 'webp' | null>(logo ? 'png' : null),
      textFallback: leaf(name),
    },
    voice: {
      funnyToSerious: leaf<1 | 2 | 3 | 4 | 5>(3),
      formalToCasual: leaf<1 | 2 | 3 | 4 | 5>(3),
      respectfulToIrreverent: leaf<1 | 2 | 3 | 4 | 5>(3),
      enthusiasticToMatterOfFact: leaf<1 | 2 | 3 | 4 | 5>(3),
      excerpts: leaf([]),
    },
    legal: {
      legalName: leaf<string | null>(
        options.legalName === undefined ? 'Acme, Inc.' : options.legalName,
      ),
      address: leaf<string | null>(
        options.address === undefined
          ? '1 Market Street, San Francisco, CA 94105, US'
          : options.address,
      ),
      copyright: leaf<string | null>(null),
    },
    social: {
      links: leaf([{ platform: 'x', url: 'https://x.com/acme' }]),
    },
    warnings: leaf([]),
  };
};
