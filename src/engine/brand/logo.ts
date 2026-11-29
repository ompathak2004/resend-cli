import type { BrandKit, BrandWarning, Leaf } from '../types';
import type { Manifest } from './collect';
import {
  LOGO_CONFIDENCE,
  LOGO_LARGE_BYTES,
  LOGO_MAX_DISPLAY_HEIGHT,
  LOGO_MAX_DISPLAY_WIDTH,
  LOGO_MAX_HEIGHT,
  LOGO_MAX_RATIO,
  LOGO_MAX_URL_LENGTH,
  LOGO_MAX_WIDTH,
  LOGO_MIN_HEIGHT,
  LOGO_MIN_MANIFEST_ICON,
  LOGO_MIN_RATIO,
  LOGO_MIN_WIDTH,
  LOGO_WEBP_PENALTY,
  MAX_IMAGE_BYTES,
  MAX_WORDMARK_CHARS,
} from './constants';
import type { PageSignals } from './signals';

export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp';
export type ImageInfo = { format: ImageFormat; width: number; height: number };

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) =>
  b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) =>
  ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const ascii = (b: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...b.subarray(start, start + length));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const readJpeg = (b: Uint8Array): ImageInfo | null => {
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) {
      return null;
    }
    let marker = b[i + 1];
    while (marker === 0xff && i + 2 < b.length) {
      i += 1;
      marker = b[i + 1];
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      if (i + 8 >= b.length) {
        return null;
      }
      return {
        format: 'jpeg',
        height: u16be(b, i + 5),
        width: u16be(b, i + 7),
      };
    }
    const length = u16be(b, i + 2);
    if (length < 2) {
      return null;
    }
    i += 2 + length;
  }
  return null;
};

const readWebp = (b: Uint8Array): ImageInfo | null => {
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8 ' && b.length >= 30) {
    return {
      format: 'webp',
      width: u16le(b, 26) & 0x3fff,
      height: u16le(b, 28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && b.length >= 25) {
    const b0 = b[21];
    const b1 = b[22];
    const b2 = b[23];
    const b3 = b[24];
    return {
      format: 'webp',
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    };
  }
  if (chunk === 'VP8X' && b.length >= 30) {
    return {
      format: 'webp',
      width: 1 + u24le(b, 24),
      height: 1 + u24le(b, 27),
    };
  }
  return null;
};

export const readImageHeader = (bytes: Uint8Array): ImageInfo | null => {
  if (
    bytes.length >= 24 &&
    PNG_SIGNATURE.every((value, index) => bytes[index] === value)
  ) {
    return { format: 'png', width: u32be(bytes, 16), height: u32be(bytes, 20) };
  }
  if (bytes.length >= 10) {
    const head = ascii(bytes, 0, 6);
    if (head === 'GIF87a' || head === 'GIF89a') {
      return { format: 'gif', width: u16le(bytes, 6), height: u16le(bytes, 8) };
    }
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return readJpeg(bytes);
  }
  if (
    bytes.length >= 16 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 4) === 'WEBP'
  ) {
    return readWebp(bytes);
  }
  return null;
};

export const imageAcceptable = (info: ImageInfo, size: number): boolean => {
  if (size > MAX_IMAGE_BYTES) {
    return false;
  }
  const { width, height } = info;
  if (width < LOGO_MIN_WIDTH || width > LOGO_MAX_WIDTH) {
    return false;
  }
  if (height < LOGO_MIN_HEIGHT || height > LOGO_MAX_HEIGHT) {
    return false;
  }
  const ratio = width / height;
  return ratio >= LOGO_MIN_RATIO && ratio <= LOGO_MAX_RATIO;
};

export const displaySize = (
  width: number,
  height: number,
): { widthPx: number; heightPx: number } => {
  let heightPx = Math.min(LOGO_MAX_DISPLAY_HEIGHT, height / 2);
  let widthPx = (heightPx * width) / height;
  if (widthPx > LOGO_MAX_DISPLAY_WIDTH) {
    widthPx = LOGO_MAX_DISPLAY_WIDTH;
    heightPx = (LOGO_MAX_DISPLAY_WIDTH * height) / width;
  }
  return { widthPx: Math.round(widthPx), heightPx: Math.round(heightPx) };
};

export type LogoCandidate = {
  url: string;
  confidence: number;
  source: string;
  hint: string;
};

export type PreCheck = 'ok' | 'svg' | 'reject';

const fileName = (url: URL): string =>
  decodeURIComponentSafe(url.pathname.split('/').pop() ?? '');

const decodeURIComponentSafe = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const preCheckLogo = (raw: string): PreCheck => {
  if (raw.length > LOGO_MAX_URL_LENGTH) {
    return 'reject';
  }
  if (/^\s*data:/i.test(raw)) {
    return /^\s*data:image\/svg/i.test(raw) ? 'svg' : 'reject';
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'reject';
  }
  if (url.protocol !== 'https:') {
    return 'reject';
  }
  const path = url.pathname.toLowerCase();
  if (path.endsWith('.svg') || path.endsWith('.svgz')) {
    return 'svg';
  }
  if (path.endsWith('.ico')) {
    return 'reject';
  }
  return 'ok';
};

const LIGHT_NAME = /white|light|inverse|negative|reversed/i;

export const looksLight = (candidate: LogoCandidate): boolean => {
  let name = '';
  try {
    name = fileName(new URL(candidate.url));
  } catch {}
  return LIGHT_NAME.test(`${name} ${candidate.hint}`);
};

export const isHashedUrl = (url: string): boolean => {
  try {
    return /[0-9a-f]{8,}/i.test(fileName(new URL(url)));
  } catch {
    return false;
  }
};

const largestSrcset = (srcset: string, base: string): string | null => {
  let best: { url: string; score: number } | null = null;
  for (const entry of srcset.split(',')) {
    const parts = entry.trim().split(/\s+/);
    if (!parts[0]) {
      continue;
    }
    const descriptor = parts[1] ?? '1x';
    const score = Number.parseFloat(descriptor) || 1;
    try {
      const url = new URL(parts[0], base).href;
      if (!best || score > best.score) {
        best = { url, score };
      }
    } catch {}
  }
  return best?.url ?? null;
};

const largestSize = (sizes: string): number => {
  let max = 0;
  for (const token of sizes.split(/\s+/)) {
    const match = /^(\d{1,5})x(\d{1,5})$/.exec(token);
    if (match) {
      max = Math.max(max, Number(match[1]), Number(match[2]));
    }
  }
  return max;
};

const resolveUrl = (raw: string, base: string): string | null => {
  if (/^\s*data:/i.test(raw)) {
    return raw.trim();
  }
  try {
    return new URL(raw.trim(), base).href;
  } catch {
    return null;
  }
};

export const logoCandidates = (
  signals: PageSignals,
  manifest: { data: Manifest; url: string } | null,
): LogoCandidate[] => {
  const list: LogoCandidate[] = [];
  const base = signals.baseUrl;
  const push = (
    raw: string | null,
    confidence: number,
    source: string,
    hint = '',
    from = base,
  ) => {
    if (!raw) {
      return;
    }
    const url = resolveUrl(raw, from);
    if (url && !list.some((item) => item.url === url)) {
      list.push({ url, confidence, source, hint });
    }
  };
  const logoWords = /logo|brand/i;
  for (const image of signals.images) {
    const text = `${image.alt} ${image.className} ${image.id} ${image.src} ${image.linkHint}`;
    if (!image.inHomeLink && !logoWords.test(text)) {
      continue;
    }
    const src = image.srcset
      ? (largestSrcset(image.srcset, base) ?? image.src)
      : image.src;
    push(
      src,
      LOGO_CONFIDENCE.header,
      'html:header img',
      `${image.className} ${image.alt}`,
    );
  }
  for (const org of signals.jsonLd) {
    if (org.logo) {
      push(org.logo, LOGO_CONFIDENCE.jsonLd, `jsonld:${org.type}.logo`);
    }
  }
  const touch = signals.icons
    .filter((icon) => icon.rel.startsWith('apple-touch-icon'))
    .sort((a, b) => largestSize(b.sizes) - largestSize(a.sizes));
  for (const icon of touch) {
    push(icon.href, LOGO_CONFIDENCE.appleTouchIcon, 'link:apple-touch-icon');
  }
  if (manifest) {
    const icons = manifest.data.icons
      .filter(
        (icon) =>
          (icon.type === 'image/png' || /\.png(\?|$)/i.test(icon.src)) &&
          largestSize(icon.sizes) >= LOGO_MIN_MANIFEST_ICON,
      )
      .sort((a, b) => largestSize(b.sizes) - largestSize(a.sizes));
    if (icons[0]) {
      push(
        icons[0].src,
        LOGO_CONFIDENCE.manifest,
        'manifest:icons',
        '',
        manifest.url,
      );
    }
  }
  return list;
};

export type LogoChoice = {
  logo: Omit<BrandKit['logo'], 'textFallback'>;
  warnings: BrandWarning[];
  passed: boolean;
};

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence: Math.round(confidence * 1_000) / 1_000,
  source,
});

export const emptyLogo = (): Omit<BrandKit['logo'], 'textFallback'> => ({
  url: leaf(null, 0.2, 'default'),
  widthPx: leaf(null, 0.2, 'default'),
  heightPx: leaf(null, 0.2, 'default'),
  format: leaf(null, 0.2, 'default'),
});

export const acceptLogo = (
  candidate: LogoCandidate,
  bytes: Uint8Array,
): {
  logo: Omit<BrandKit['logo'], 'textFallback'>;
  warnings: BrandWarning[];
} | null => {
  const info = readImageHeader(bytes);
  if (!info || !imageAcceptable(info, bytes.length)) {
    return null;
  }
  const warnings: BrandWarning[] = [];
  let confidence = candidate.confidence;
  if (info.format === 'webp') {
    confidence -= LOGO_WEBP_PENALTY;
    warnings.push('logo_webp');
  }
  if (bytes.length > LOGO_LARGE_BYTES) {
    warnings.push('logo_large');
  }
  if (isHashedUrl(candidate.url)) {
    warnings.push('logo_hashed_url');
  }
  const size = displaySize(info.width, info.height);
  const imageSource = `image:${info.format}`;
  return {
    logo: {
      url: leaf(candidate.url, confidence, candidate.source),
      widthPx: leaf(size.widthPx, confidence, imageSource),
      heightPx: leaf(size.heightPx, confidence, imageSource),
      format: leaf(info.format, 1, imageSource),
    },
    warnings,
  };
};

export const orderCandidates = (
  candidates: LogoCandidate[],
): { usable: LogoCandidate[]; svgOnly: boolean } => {
  const checked = candidates.map((candidate) => ({
    candidate,
    check: preCheckLogo(candidate.url),
  }));
  const ok = checked
    .filter((item) => item.check === 'ok')
    .map((item) => item.candidate);
  const svgOnly =
    checked.length > 0 && checked.every((item) => item.check === 'svg');
  const dark = ok.filter((candidate) => !looksLight(candidate));
  const light = ok.filter((candidate) => looksLight(candidate));
  return { usable: dark.length > 0 ? dark : light, svgOnly };
};

export const wordmark = (name: string): string =>
  Array.from(name).slice(0, MAX_WORDMARK_CHARS).join('').trim();
