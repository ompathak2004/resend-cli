import {
  APP_ROOT_IDS,
  JSONLD_MAX_DEPTH,
  JSONLD_TYPES,
  MAX_BRIDGE_BUTTONS,
  MAX_JSONLD_CHARS,
  MAX_PATTERN_INPUT,
} from './constants';
import { type HtmlToken, scanHtml, VOID_TAGS } from './html';

export type ThemeColor = { value: string; scheme: 'light' | 'dark' };

export type IconLink = {
  rel: string;
  href: string;
  sizes: string;
  type: string;
  color: string | null;
};

export type JsonLdOrg = {
  type: string;
  name: string | null;
  legalName: string | null;
  logo: string | null;
  sameAs: string[];
  address: string | null;
};

export type ButtonTag = {
  tag: string;
  classes: string[];
  style: string;
  text: string;
  inNav: boolean;
};

export type ImageCandidate = {
  src: string;
  srcset: string;
  alt: string;
  className: string;
  id: string;
  width: number | null;
  height: number | null;
  inHeader: boolean;
  inHomeLink: boolean;
  linkHint: string;
};

export type FooterLine = { text: string; linkOnly: boolean; address: boolean };

export type PageSignals = {
  baseUrl: string;
  lang: string | null;
  dir: string | null;
  htmlClasses: string[];
  htmlDataTheme: string | null;
  htmlStyle: string;
  bodyStyle: string;
  colorSchemeMeta: string | null;
  title: string | null;
  metaDescription: string | null;
  ogSiteName: string | null;
  ogDescription: string | null;
  applicationName: string | null;
  metaRobots: string;
  themeColors: ThemeColor[];
  tileColor: string | null;
  icons: IconLink[];
  manifestHref: string | null;
  stylesheets: string[];
  fontLinks: string[];
  inlineStyles: string[];
  jsonLd: JsonLdOrg[];
  buttons: ButtonTag[];
  utilityColors: string[];
  images: ImageCandidate[];
  h1: string | null;
  h2: string | null;
  footerLines: FooterLine[];
  addresses: string[];
  footerLinks: string[];
  visibleTextLength: number;
  visibleText: string;
  emptyAppRoot: boolean;
  tagsTruncated: boolean;
};

const LANDMARKS = new Set([
  'head',
  'header',
  'nav',
  'main',
  'footer',
  'a',
  'button',
  'address',
]);

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'br',
  'section',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'footer',
  'address',
  'nav',
  'table',
  'tr',
  'td',
  'header',
  'article',
  'aside',
]);

const VISIBLE_TEXT_SAMPLE = 5_000;

const bounded = (value: string | undefined): string =>
  (value ?? '').slice(0, MAX_PATTERN_INPUT);

export const isHiddenElement = (attrs: Record<string, string>): boolean => {
  if ('hidden' in attrs) {
    return true;
  }
  if ((attrs['aria-hidden'] ?? '').trim().toLowerCase() === 'true') {
    return true;
  }
  const style = bounded(attrs.style).toLowerCase();
  return (
    /display\s*:\s*none/.test(style) ||
    /visibility\s*:\s*hidden/.test(style) ||
    /font-size\s*:\s*0(?![\d.])/.test(style)
  );
};

export const isCookieElement = (attrs: Record<string, string>): boolean =>
  /cookie|consent|gdpr|onetrust/i.test(
    `${bounded(attrs.id)} ${bounded(attrs.class)}`,
  );

const classList = (attrs: Record<string, string>): string[] =>
  bounded(attrs.class)
    .split(/\s+/)
    .filter((item) => item !== '');

export const isButtonLike = (
  name: string,
  attrs: Record<string, string>,
): boolean => {
  if (name === 'button') {
    return true;
  }
  if (name === 'input') {
    return (attrs.type ?? '').toLowerCase() === 'submit';
  }
  if (name === 'a') {
    if ((attrs.role ?? '').toLowerCase() === 'button') {
      return true;
    }
    return /btn|button|cta/i.test(bounded(attrs.class));
  }
  return false;
};

const toNumber = (value: string | undefined): number | null => {
  if (!value) {
    return null;
  }
  const match = /^\s*(\d{1,5})/.exec(value);
  return match ? Number(match[1]) : null;
};

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();

const typesOf = (node: Record<string, unknown>): string[] => {
  const raw = node['@type'];
  if (typeof raw === 'string') {
    return [raw];
  }
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  return [];
};

const stringOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

const logoOf = (value: unknown): string | null => {
  if (typeof value === 'string') {
    return stringOf(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = logoOf(item);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    return stringOf(node.url) ?? stringOf(node.contentUrl);
  }
  return null;
};

const ADDRESS_PARTS = [
  'streetAddress',
  'addressLocality',
  'addressRegion',
  'postalCode',
  'addressCountry',
];

const addressOf = (value: unknown): string | null => {
  if (typeof value === 'string') {
    return stringOf(value);
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? addressOf(value[0]) : null;
  }
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    const parts = ADDRESS_PARTS.map((key) => {
      const part = node[key];
      if (part && typeof part === 'object') {
        return stringOf((part as Record<string, unknown>).name);
      }
      return stringOf(part);
    }).filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  return null;
};

const sameAsOf = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
};

const acceptedTypes = new Set<string>(JSONLD_TYPES);

export const parseJsonLd = (text: string): JsonLdOrg[] => {
  if (text.length > MAX_JSONLD_CHARS) {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const found: JsonLdOrg[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > JSONLD_MAX_DEPTH || node === null || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }
    const record = node as Record<string, unknown>;
    if (record['@graph'] !== undefined) {
      walk(record['@graph'], depth + 1);
    }
    const type = typesOf(record).find((item) => acceptedTypes.has(item));
    if (type) {
      found.push({
        type,
        name: stringOf(record.name),
        legalName: stringOf(record.legalName),
        logo: logoOf(record.logo),
        sameAs: sameAsOf(record.sameAs),
        address: addressOf(record.address),
      });
    }
  };
  walk(data, 0);
  return found;
};

const UTILITY_PATTERN = /(?:^|\s)(?:bg|text)-\[(#[0-9a-fA-F]{3,8})\]/g;

type Capture = { name: string; depth: number; text: string };

export const extractSignals = (html: string, pageUrl: URL): PageSignals => {
  const { tokens, truncated } = scanHtml(html);
  const signals: PageSignals = {
    baseUrl: pageUrl.href,
    lang: null,
    dir: null,
    htmlClasses: [],
    htmlDataTheme: null,
    htmlStyle: '',
    bodyStyle: '',
    colorSchemeMeta: null,
    title: null,
    metaDescription: null,
    ogSiteName: null,
    ogDescription: null,
    applicationName: null,
    metaRobots: '',
    themeColors: [],
    tileColor: null,
    icons: [],
    manifestHref: null,
    stylesheets: [],
    fontLinks: [],
    inlineStyles: [],
    jsonLd: [],
    buttons: [],
    utilityColors: [],
    images: [],
    h1: null,
    h2: null,
    footerLines: [],
    addresses: [],
    footerLinks: [],
    visibleTextLength: 0,
    visibleText: '',
    emptyAppRoot: false,
    tagsTruncated: truncated,
  };
  let base = pageUrl;
  let baseSet = false;
  const landmarks: { name: string; attrs: Record<string, string> }[] = [];
  const regions: { name: string; depth: number }[] = [];
  let bodySeen = false;
  let rawParent: {
    name: string;
    attrs: Record<string, string>;
    skipped: boolean;
  } | null = null;
  let heading: (Capture & { slot: 'h1' | 'h2' }) | null = null;
  let button: (Capture & { index: number }) | null = null;
  let address: Capture | null = null;
  let footerBuffer: {
    text: string;
    linkOnly: boolean;
    address: boolean;
  } | null = null;
  let pendingRoot = false;

  const resolve = (href: string | undefined): string | null => {
    if (!href || href.length > MAX_PATTERN_INPUT) {
      return null;
    }
    try {
      return new URL(href.trim(), base).href;
    } catch {
      return null;
    }
  };

  const counts = new Map<string, number>();
  const anchors: number[] = [];
  const has = (name: string) => (counts.get(name) ?? 0) > 0;
  const pushLandmark = (name: string, attrs: Record<string, string>) => {
    if (name === 'a') {
      anchors.push(landmarks.length);
    }
    landmarks.push({ name, attrs });
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  const popLandmarks = (name: string) => {
    if (!has(name)) {
      return;
    }
    let i = landmarks.length - 1;
    while (i >= 0) {
      const mark = landmarks[i];
      counts.set(mark.name, (counts.get(mark.name) ?? 1) - 1);
      landmarks.pop();
      if (mark.name === name) {
        break;
      }
      i -= 1;
    }
    while (
      anchors.length > 0 &&
      anchors[anchors.length - 1] >= landmarks.length
    ) {
      anchors.pop();
    }
  };

  const inHomeLink = (): { yes: boolean; hint: string } => {
    const top = anchors[anchors.length - 1];
    if (top !== undefined) {
      const mark = landmarks[top];
      const href = resolve(mark.attrs.href);
      if (!href) {
        return { yes: false, hint: '' };
      }
      const url = new URL(href);
      const yes =
        url.hostname.replace(/^www\./, '') ===
          pageUrl.hostname.replace(/^www\./, '') &&
        url.pathname === '/' &&
        url.search === '';
      return {
        yes,
        hint: `${bounded(mark.attrs.class)} ${bounded(mark.attrs.id)}`,
      };
    }
    return { yes: false, hint: '' };
  };

  const flushFooter = () => {
    if (footerBuffer) {
      const text = collapse(footerBuffer.text);
      if (text !== '') {
        signals.footerLines.push({
          text,
          linkOnly: footerBuffer.linkOnly,
          address: footerBuffer.address,
        });
      }
      footerBuffer = null;
    }
  };

  const handleOpen = (token: Extract<HtmlToken, { type: 'open' }>) => {
    const { name, attrs, selfClosing } = token;
    const isVoid = VOID_TAGS.has(name) || selfClosing;
    if (pendingRoot) {
      pendingRoot = false;
    }
    if (regions.length > 0) {
      const top = regions[regions.length - 1];
      if (top.name === name && !isVoid) {
        top.depth += 1;
      }
    }
    if (LANDMARKS.has(name) && !isVoid) {
      pushLandmark(name, attrs);
    }
    const hidden = isHiddenElement(attrs) || isCookieElement(attrs);
    if (hidden && !isVoid && name !== 'html' && name !== 'body') {
      regions.push({ name, depth: 1 });
    }
    const skipped = regions.length > 0 || hidden;
    if (BLOCK_TAGS.has(name)) {
      flushFooter();
    }
    if (name === 'html') {
      signals.lang = attrs.lang?.trim() || signals.lang;
      signals.dir = attrs.dir?.trim().toLowerCase() || signals.dir;
      signals.htmlClasses = classList(attrs);
      signals.htmlDataTheme = attrs['data-theme'] ?? attrs['data-mode'] ?? null;
      signals.htmlStyle = bounded(attrs.style);
      return;
    }
    if (name === 'body') {
      bodySeen = true;
      signals.bodyStyle = bounded(attrs.style);
      if (!signals.dir && attrs.dir) {
        signals.dir = attrs.dir.trim().toLowerCase();
      }
      return;
    }
    if (name === 'script' || name === 'style' || name === 'title') {
      rawParent = { name, attrs, skipped };
      return;
    }
    if (skipped) {
      return;
    }
    if (name === 'base' && !baseSet) {
      const href = resolve(attrs.href);
      if (href) {
        base = new URL(href);
        baseSet = true;
        signals.baseUrl = href;
      }
      return;
    }
    if (name === 'meta') {
      handleMeta(attrs);
      return;
    }
    if (name === 'link') {
      handleLink(attrs);
      return;
    }
    if (name === 'div' && APP_ROOT_IDS.some((id) => attrs.id === id)) {
      pendingRoot = true;
    }
    if ((name === 'h1' || name === 'h2') && !heading) {
      const slot = name;
      if (signals[slot] === null) {
        heading = { name, depth: 1, text: '', slot };
      }
    } else if (heading && heading.name === name) {
      heading.depth += 1;
    }
    if (name === 'address' && !address) {
      address = { name, depth: 1, text: '' };
    }
    if (has('footer') && footerBuffer === null && name === 'a') {
      footerBuffer = { text: '', linkOnly: true, address: has('address') };
    }
    if (name === 'a' && has('footer')) {
      const href = resolve(attrs.href);
      if (href) {
        signals.footerLinks.push(href);
      }
    }
    if (isButtonLike(name, attrs)) {
      const classes = classList(attrs);
      for (const match of bounded(attrs.class).matchAll(UTILITY_PATTERN)) {
        signals.utilityColors.push(match[1]);
      }
      if (signals.buttons.length < MAX_BRIDGE_BUTTONS) {
        const entry: ButtonTag = {
          tag: name,
          classes,
          style: bounded(attrs.style),
          text: name === 'input' ? collapse(attrs.value ?? '') : '',
          inNav: has('nav'),
        };
        signals.buttons.push(entry);
        if (name !== 'input' && !isVoid && !button) {
          button = {
            name,
            depth: 1,
            text: '',
            index: signals.buttons.length - 1,
          };
        }
      }
    } else if (button && button.name === name && !isVoid) {
      button.depth += 1;
    }
    if (name === 'img') {
      const home = inHomeLink();
      const inHeader = has('header') || has('nav');
      if (inHeader || home.yes) {
        signals.images.push({
          src: attrs.src ?? '',
          srcset: bounded(attrs.srcset),
          alt: bounded(attrs.alt),
          className: bounded(attrs.class),
          id: bounded(attrs.id),
          width: toNumber(attrs.width),
          height: toNumber(attrs.height),
          inHeader,
          inHomeLink: home.yes,
          linkHint: home.hint,
        });
      }
    }
  };

  const handleMeta = (attrs: Record<string, string>) => {
    const key = (attrs.name ?? attrs.property ?? '').trim().toLowerCase();
    const content = attrs.content ?? '';
    if (key === '' && attrs['http-equiv']?.toLowerCase() === 'x-robots-tag') {
      signals.metaRobots += ` ${content}`;
      return;
    }
    switch (key) {
      case 'description':
        signals.metaDescription ??= content;
        break;
      case 'application-name':
        signals.applicationName ??= content;
        break;
      case 'og:site_name':
        signals.ogSiteName ??= content;
        break;
      case 'og:description':
        signals.ogDescription ??= content;
        break;
      case 'theme-color': {
        const media = bounded(attrs.media).toLowerCase();
        const scheme = /prefers-color-scheme\s*:\s*dark/.test(media)
          ? 'dark'
          : 'light';
        signals.themeColors.push({ value: bounded(content), scheme });
        break;
      }
      case 'msapplication-tilecolor':
        signals.tileColor ??= bounded(content);
        break;
      case 'robots':
        signals.metaRobots += ` ${content}`;
        break;
      case 'color-scheme':
        signals.colorSchemeMeta ??= bounded(content);
        break;
      default:
        break;
    }
  };

  const handleLink = (attrs: Record<string, string>) => {
    const rels = (attrs.rel ?? '').toLowerCase().split(/\s+/);
    const href = resolve(attrs.href);
    if (!href) {
      return;
    }
    if (rels.includes('stylesheet') && !rels.includes('alternate')) {
      const host = new URL(href).hostname;
      if (host === 'fonts.googleapis.com') {
        signals.fontLinks.push(href);
      } else {
        signals.stylesheets.push(href);
      }
      return;
    }
    if (rels.includes('preconnect') || rels.includes('dns-prefetch')) {
      return;
    }
    if (rels.includes('manifest')) {
      signals.manifestHref ??= href;
      return;
    }
    if (new URL(href).hostname === 'fonts.googleapis.com') {
      signals.fontLinks.push(href);
      return;
    }
    const iconRel = rels.find(
      (rel) =>
        rel === 'icon' ||
        rel === 'apple-touch-icon' ||
        rel === 'apple-touch-icon-precomposed' ||
        rel === 'mask-icon',
    );
    if (iconRel) {
      signals.icons.push({
        rel: iconRel,
        href,
        sizes: bounded(attrs.sizes).toLowerCase(),
        type: bounded(attrs.type).toLowerCase(),
        color: attrs.color ? bounded(attrs.color) : null,
      });
    }
  };

  const handleClose = (name: string) => {
    if (regions.length > 0) {
      const top = regions[regions.length - 1];
      if (top.name === name) {
        top.depth -= 1;
        if (top.depth === 0) {
          regions.pop();
        }
      }
    }
    if (pendingRoot) {
      pendingRoot = false;
      if (name === 'div') {
        signals.emptyAppRoot = true;
      }
    }
    if (BLOCK_TAGS.has(name)) {
      flushFooter();
    }
    if (heading && heading.name === name) {
      heading.depth -= 1;
      if (heading.depth === 0) {
        signals[heading.slot] = collapse(heading.text);
        heading = null;
      }
    }
    if (button && button.name === name) {
      button.depth -= 1;
      if (button.depth === 0) {
        signals.buttons[button.index].text = collapse(button.text);
        button = null;
      }
    }
    if (address && address.name === name) {
      address.depth -= 1;
      if (address.depth === 0) {
        const text = collapse(address.text);
        if (text) {
          signals.addresses.push(text);
        }
        address = null;
      }
    }
    if (LANDMARKS.has(name)) {
      popLandmarks(name);
    }
  };

  const handleRaw = (text: string) => {
    const parent = rawParent;
    rawParent = null;
    if (!parent) {
      return;
    }
    if (parent.name === 'style') {
      signals.inlineStyles.push(text);
      return;
    }
    if (parent.skipped) {
      return;
    }
    if (parent.name === 'title') {
      if (signals.title === null && !bodySeen && !has('a')) {
        signals.title = collapse(text);
      }
      return;
    }
    if (
      parent.name === 'script' &&
      (parent.attrs.type ?? '').trim().toLowerCase() === 'application/ld+json'
    ) {
      signals.jsonLd.push(...parseJsonLd(text));
    }
  };

  const handleText = (text: string) => {
    if (pendingRoot && text.trim() !== '') {
      pendingRoot = false;
    }
    if (regions.length > 0 || has('head')) {
      return;
    }
    const visible = collapse(text);
    if (visible !== '') {
      signals.visibleTextLength += visible.length + 1;
      if (signals.visibleText.length < VISIBLE_TEXT_SAMPLE) {
        signals.visibleText += `${visible} `;
      }
    }
    if (heading && !has('nav')) {
      heading.text += text;
    }
    if (button) {
      button.text += text;
    }
    if (address) {
      address.text += text;
    }
    if (has('footer')) {
      if (footerBuffer === null) {
        footerBuffer = {
          text: '',
          linkOnly: has('a'),
          address: has('address'),
        };
      }
      footerBuffer.text += text;
      if (!has('a') && text.trim() !== '') {
        footerBuffer.linkOnly = false;
      }
      if (has('address')) {
        footerBuffer.address = true;
      }
    }
  };

  for (const token of tokens) {
    if (token.type === 'open') {
      handleOpen(token);
    } else if (token.type === 'close') {
      handleClose(token.name);
    } else if (token.raw) {
      handleRaw(token.text);
    } else {
      handleText(token.text);
    }
  }
  flushFooter();
  if (heading) {
    const open = heading as Capture & { slot: 'h1' | 'h2' };
    signals[open.slot] ??= collapse(open.text);
  }
  signals.visibleText = signals.visibleText.trim();
  return signals;
};
