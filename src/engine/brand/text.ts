import { INJECTION_PATTERNS, MAX_EXCERPT_CHARS } from './constants';
import { decodeEntities } from './html';

const isHiddenCodePoint = (code: number): boolean =>
  (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
  (code >= 0x7f && code <= 0x9f) ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x2064) ||
  (code >= 0x2066 && code <= 0x2069) ||
  code === 0xfeff;

const stripHidden = (text: string): string => {
  let out = '';
  for (const ch of text) {
    if (!isHiddenCodePoint(ch.codePointAt(0) ?? 0)) {
      out += ch;
    }
  }
  return out;
};

export const cleanText = (input: string, max = MAX_EXCERPT_CHARS): string => {
  const decoded = decodeEntities(input);
  const stripped = stripHidden(decoded);
  const collapsed = stripped.replace(/\s+/g, ' ').trim();
  return Array.from(collapsed).slice(0, max).join('').trim();
};

export const isSuspicious = (text: string): boolean =>
  INJECTION_PATTERNS.some((pattern) => pattern.test(text));

export type CleanResult = { text: string | null; suspicious: boolean };

export const cleanUntrusted = (
  input: string | null | undefined,
  max = MAX_EXCERPT_CHARS,
): CleanResult => {
  if (input === null || input === undefined) {
    return { text: null, suspicious: false };
  }
  const full = cleanText(input, Number.MAX_SAFE_INTEGER);
  if (full === '') {
    return { text: null, suspicious: false };
  }
  if (isSuspicious(full)) {
    return { text: null, suspicious: true };
  }
  return { text: cleanText(full, max), suspicious: false };
};

export const titleCase = (text: string): string =>
  text
    .split(/[\s_-]+/)
    .filter((word) => word !== '')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');

export const normalizeName = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|gmbh)\b\.?/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
