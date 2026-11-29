import { domainToUnicode } from 'node:url';
import type { BrandKit, BrandWarning, Leaf, SocialLink } from '../types';
import type { Manifest } from './collect';
import {
  AGREEMENT_STEP,
  COVERAGE_FACTOR,
  FONT_CLASS_STACKS,
  LEAF_NEUTRAL_BELOW,
  LEVEL_HIGH_MIN,
  LEVEL_LOW_MIN,
  MAX_ADDRESS_CHARS,
  MAX_CONFIDENCE,
  MAX_COPYRIGHT_CHARS,
  MAX_NAME_CHARS,
  MAX_SOCIAL_LINKS,
  NEUTRAL_COLORS,
  NEUTRAL_SHAPE,
  SOCIAL_HOSTS,
  TRUST,
} from './constants';
import { wordmark } from './logo';
import type { PageSignals } from './signals';
import { registrableLabel } from './ssrf';
import { cleanUntrusted, normalizeName, titleCase } from './text';
import { isCopyrightLine, neutralVoice } from './voice';

export const round3 = (value: number): number =>
  Math.round(value * 1_000) / 1_000;

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence: round3(confidence),
  source,
});

const neutral = <T>(value: T): Leaf<T> =>
  leaf(value, TRUST.defaultValue, 'default');

export const hostName = (host: string): string => {
  if (!host) {
    return '';
  }
  const unicode = domainToUnicode(host) || host;
  return titleCase(registrableLabel(unicode));
};

export const neutralColors = (): BrandKit['colors'] => ({
  primary: neutral<string>(NEUTRAL_COLORS.primary),
  primaryText: neutral<string>(NEUTRAL_COLORS.primaryText),
  text: neutral<string>(NEUTRAL_COLORS.text),
  background: neutral<string>(NEUTRAL_COLORS.background),
  surface: neutral<string>(NEUTRAL_COLORS.surface),
  link: neutral<string>(NEUTRAL_COLORS.link),
});

export const neutralKit = (url: string, name: string): BrandKit => ({
  site: {
    url: leaf(url, 1, 'input'),
    name: neutral(name),
    lang: neutral('en'),
    dir: neutral<'ltr' | 'rtl'>('ltr'),
    colorScheme: neutral<'light' | 'dark'>('light'),
  },
  colors: neutralColors(),
  typography: {
    headingFamily: neutral<string | null>(null),
    bodyFamily: neutral<string | null>(null),
    headingFallback: neutral<string>(FONT_CLASS_STACKS.sans),
    fallback: neutral<string>(FONT_CLASS_STACKS.sans),
  },
  shape: {
    buttonRadiusPx: neutral<number>(NEUTRAL_SHAPE.buttonRadiusPx),
    buttonFontWeight: neutral<400 | 500 | 600 | 700>(
      NEUTRAL_SHAPE.buttonFontWeight,
    ),
    buttonUppercase: neutral<boolean>(NEUTRAL_SHAPE.buttonUppercase),
  },
  logo: {
    url: neutral<string | null>(null),
    widthPx: neutral<number | null>(null),
    heightPx: neutral<number | null>(null),
    format: neutral<'png' | 'jpeg' | 'gif' | 'webp' | null>(null),
    textFallback: neutral(wordmark(name)),
  },
  voice: neutralVoice(),
  legal: {
    legalName: neutral<string | null>(null),
    address: neutral<string | null>(null),
    copyright: neutral<string | null>(null),
  },
  social: { links: neutral<SocialLink[]>([]) },
  warnings: leaf<BrandWarning[]>([], 1, 'extractor'),
});

export const levelOf = (confidence: number): 'high' | 'low' | 'none' => {
  if (confidence >= LEVEL_HIGH_MIN) {
    return 'high';
  }
  if (confidence >= LEVEL_LOW_MIN) {
    return 'low';
  }
  return 'none';
};

const replaceLow = <S extends Record<string, Leaf<unknown>>>(
  section: S,
  defaults: S,
): void => {
  for (const key of Object.keys(section) as (keyof S)[]) {
    if (section[key].confidence < LEAF_NEUTRAL_BELOW) {
      section[key] = defaults[key];
    }
  }
};

export const applyLevel = (kit: BrandKit): void => {
  if (levelOf(kit.colors.primary.confidence) === 'none') {
    kit.colors = neutralColors();
  }
  const defaults = neutralKit(kit.site.url.value, kit.site.name.value);
  const name = kit.site.name;
  replaceLow(kit.site, defaults.site);
  kit.site.name = name;
  replaceLow(kit.typography, defaults.typography);
  replaceLow(kit.shape, defaults.shape);
  const fallback = kit.logo.textFallback;
  replaceLow(kit.logo, defaults.logo);
  kit.logo.textFallback = fallback;
  replaceLow(kit.legal, defaults.legal);
  replaceLow(kit.social, defaults.social);
};

export const scaleColors = (colors: BrandKit['colors'], factor: number) => {
  for (const key of Object.keys(colors) as (keyof BrandKit['colors'])[]) {
    colors[key] = {
      ...colors[key],
      confidence: round3(colors[key].confidence * factor),
    };
  }
};

export const applyCoverage = (
  colors: BrandKit['colors'],
  coverage: number,
  minimum: number,
): void => {
  if (coverage < minimum) {
    scaleColors(colors, COVERAGE_FACTOR);
  }
};

export const capLeaf = <T>(item: Leaf<T>, cap: number): Leaf<T> =>
  item.confidence > cap ? { ...item, confidence: cap } : item;

type NameSource = { text: string; trust: number; source: string };

const TITLE_SEPARATORS = [' | ', ' - ', ' – ', ' — ', ': '];

export const nameFromTitle = (title: string, host: string): string | null => {
  let parts = [title];
  for (const separator of TITLE_SEPARATORS) {
    parts = parts.flatMap((part) => part.split(separator));
  }
  const cleaned = parts
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (cleaned.length === 0) {
    return null;
  }
  const label = normalizeName(registrableLabel(domainToUnicode(host) || host));
  const exact = cleaned.find((part) => normalizeName(part) === label);
  if (exact) {
    return exact;
  }
  const near = cleaned.find(
    (part) => label !== '' && normalizeName(part).includes(label),
  );
  if (near) {
    return near;
  }
  return [...cleaned].sort((a, b) => a.length - b.length)[0];
};

export const pickName = (
  signals: PageSignals | null,
  manifest: Manifest | null,
  host: string,
): { name: Leaf<string>; warnings: BrandWarning[] } => {
  const warnings: BrandWarning[] = [];
  const sources: NameSource[] = [];
  let dropped = false;
  const add = (
    raw: string | null | undefined,
    trust: number,
    source: string,
  ) => {
    const cleaned = cleanUntrusted(raw, MAX_NAME_CHARS);
    if (cleaned.suspicious) {
      dropped = true;
      return;
    }
    if (cleaned.text) {
      sources.push({ text: cleaned.text, trust, source });
    }
  };
  const og = signals?.ogSiteName ?? null;
  const ld = signals?.jsonLd.find((org) => org.name !== null) ?? null;
  add(og, TRUST.ogSiteName, 'og:site_name');
  add(ld?.name, TRUST.jsonLdName, `jsonld:${ld?.type ?? 'Organization'}.name`);
  add(
    manifest?.shortName ?? manifest?.name,
    TRUST.manifest,
    manifest?.shortName ? 'manifest:short_name' : 'manifest:name',
  );
  add(signals?.applicationName, TRUST.applicationName, 'meta:application-name');
  if (signals?.title) {
    add(nameFromTitle(signals.title, host), TRUST.title, 'html:title');
  }
  add(hostName(host), TRUST.hostLabel, 'derived:host');
  if (dropped) {
    warnings.push('suspicious_text_dropped');
  }
  const ogSource = sources.find((item) => item.source === 'og:site_name');
  const ldSource = sources.find((item) => item.source.startsWith('jsonld:'));
  if (
    ogSource &&
    ldSource &&
    normalizeName(ogSource.text) !== normalizeName(ldSource.text)
  ) {
    warnings.push('multi_brand_parent');
  }
  const winner = sources[0];
  if (!winner) {
    return { name: leaf('', TRUST.defaultValue, 'default'), warnings };
  }
  const agreeing = sources.filter(
    (item) =>
      item !== winner &&
      normalizeName(item.text) === normalizeName(winner.text),
  ).length;
  const confidence = Math.min(
    MAX_CONFIDENCE,
    winner.trust + agreeing * AGREEMENT_STEP,
  );
  if (confidence < 0.5) {
    warnings.push('name_low_confidence');
  }
  return { name: leaf(winner.text, confidence, winner.source), warnings };
};

const socialPlatform = (url: URL): string | null => {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  for (const [domain, platform] of Object.entries(SOCIAL_HOSTS)) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      return platform;
    }
  }
  return null;
};

const socialUrl = (raw: string): { url: string; platform: string } | null => {
  if (raw.length > 300) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return null;
  }
  const platform = socialPlatform(url);
  if (!platform) {
    return null;
  }
  url.hash = '';
  return { url: url.href, platform };
};

export const pickSocial = (signals: PageSignals): Leaf<SocialLink[]> => {
  const links: SocialLink[] = [];
  let source = '';
  let confidence = 0;
  const push = (raw: string, conf: number, src: string) => {
    const found = socialUrl(raw);
    if (!found || links.length >= MAX_SOCIAL_LINKS) {
      return;
    }
    if (links.some((item) => item.url === found.url)) {
      return;
    }
    links.push(found);
    if (conf > confidence) {
      confidence = conf;
      source = src;
    }
  };
  for (const org of signals.jsonLd) {
    for (const raw of org.sameAs) {
      push(raw, TRUST.jsonLdName, `jsonld:${org.type}.sameAs`);
    }
  }
  for (const raw of signals.footerLinks) {
    push(raw, TRUST.footerSocial, 'html:footer');
  }
  if (links.length === 0) {
    return neutral<SocialLink[]>([]);
  }
  return leaf(links, confidence, source);
};

export const pickLegal = (
  signals: PageSignals,
  noPageText: boolean,
): { legal: BrandKit['legal']; suspicious: boolean } => {
  let suspicious = false;
  const clean = (raw: string | null | undefined, max: number) => {
    const result = cleanUntrusted(raw, max);
    if (result.suspicious) {
      suspicious = true;
    }
    return result.text;
  };
  const legalOrg = signals.jsonLd.find((org) => org.legalName !== null);
  const legalName = clean(legalOrg?.legalName, MAX_NAME_CHARS);
  const legal: BrandKit['legal'] = {
    legalName: legalName
      ? leaf<string | null>(
          legalName,
          TRUST.jsonLdName,
          `jsonld:${legalOrg?.type}.legalName`,
        )
      : neutral<string | null>(null),
    address: neutral<string | null>(null),
    copyright: neutral<string | null>(null),
  };
  if (noPageText) {
    return { legal, suspicious };
  }
  const addressOrg = signals.jsonLd.find((org) => org.address !== null);
  const jsonAddress = clean(addressOrg?.address, MAX_ADDRESS_CHARS);
  if (jsonAddress) {
    legal.address = leaf<string | null>(
      jsonAddress,
      TRUST.jsonLdName,
      `jsonld:${addressOrg?.type}.address`,
    );
  } else {
    const htmlAddress = clean(signals.addresses[0], MAX_ADDRESS_CHARS);
    if (htmlAddress) {
      legal.address = leaf<string | null>(
        htmlAddress,
        TRUST.footerAddress,
        'html:address',
      );
    }
  }
  const line = signals.footerLines.find((item) => isCopyrightLine(item.text));
  const copyright = clean(line?.text, MAX_COPYRIGHT_CHARS);
  if (copyright) {
    legal.copyright = leaf<string | null>(
      copyright,
      TRUST.footerCopyright,
      'html:footer',
    );
  }
  return { legal, suspicious };
};
