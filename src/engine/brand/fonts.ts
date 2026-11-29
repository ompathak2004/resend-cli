import type { BrandKit, BrandWarning, Leaf } from '../types';
import type { FontInfo } from './collect';
import { FONT_ALLOWLIST, FONT_CLASS_STACKS, TRUST } from './constants';

export type FontClass = keyof typeof FONT_CLASS_STACKS;

const ALLOWED = new Map<string, { name: string; cls: FontClass }>();
for (const cls of Object.keys(FONT_ALLOWLIST) as FontClass[]) {
  for (const name of FONT_ALLOWLIST[cls]) {
    ALLOWED.set(name.toLowerCase(), { name, cls });
  }
}

export const lookupFont = (
  name: string,
): { name: string; cls: FontClass } | undefined =>
  ALLOWED.get(name.trim().toLowerCase());

const NEXT_FONT = /^__(.+?)(_Fallback)?_[0-9a-f]{6}$/;
const VALID_NAME = /^[A-Za-z0-9 ]{2,40}$/;
const HASH_LIKE = /^[_-]*[a-z0-9]*[0-9][a-z0-9]*$|^__/i;

const familyFromSrc = (src: string): string | null => {
  const match = /url\(\s*["']?([^"')]{1,500})["']?\s*\)/i.exec(src);
  if (!match) {
    return null;
  }
  const file = match[1].split(/[?#]/)[0].split('/').pop() ?? '';
  const stem = file.replace(/\.(woff2?|ttf|otf|eot)$/i, '');
  const word = stem.split(/[-_.]/)[0];
  if (!word || !/^[A-Za-z]{2,40}$/.test(word)) {
    return null;
  }
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
};

export const cleanFontName = (
  raw: string,
  fontFaces: FontInfo['fontFaces'] = [],
): string | null => {
  if (raw.length > 200) {
    return null;
  }
  let name = raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
  const next = NEXT_FONT.exec(name);
  if (next) {
    name = next[1].replace(/_/g, ' ').trim();
  }
  if (HASH_LIKE.test(name) || !VALID_NAME.test(name)) {
    const face = fontFaces.find((item) => item.family === raw.trim());
    const fromFile = face ? familyFromSrc(face.src) : null;
    if (fromFile) {
      name = fromFile;
    }
  }
  return VALID_NAME.test(name) ? name : null;
};

const GENERIC: Record<string, FontClass> = {
  serif: 'serif',
  'sans-serif': 'sans',
  monospace: 'mono',
  'ui-monospace': 'mono',
  'ui-serif': 'serif',
  'ui-sans-serif': 'sans',
  'system-ui': 'sans',
};

const classFromStack = (stack: string | null): FontClass => {
  if (!stack) {
    return 'sans';
  }
  const parts = stack.split(',').map((part) =>
    part
      .trim()
      .replace(/^["']|["']$/g, '')
      .toLowerCase(),
  );
  for (let i = parts.length - 1; i >= 0; i--) {
    const cls = GENERIC[parts[i]];
    if (cls) {
      return cls;
    }
  }
  return 'sans';
};

const SYSTEM_NAMES = new Set([
  ...Object.keys(GENERIC),
  '-apple-system',
  'blinkmacsystemfont',
  'ui-rounded',
  'inherit',
  'initial',
]);

const isSystemStack = (stack: string | null): boolean => {
  const first = firstName(stack);
  return (
    first !== null &&
    SYSTEM_NAMES.has(first.replace(/^["']|["']$/g, '').toLowerCase())
  );
};

const firstName = (stack: string | null): string | null =>
  stack ? (stack.split(',')[0] ?? '').trim() || null : null;

type Choice = {
  family: string | null;
  cls: FontClass;
  source: string;
  confidence: number;
  rejected: boolean;
};

const choose = (
  raw: string | null,
  stack: string | null,
  info: FontInfo,
  source: string,
): Choice | null => {
  if (!raw) {
    return null;
  }
  const cleaned = cleanFontName(raw, info.fontFaces);
  if (!cleaned) {
    return null;
  }
  const known = lookupFont(cleaned);
  const fromLink = info.googleFamilies.some(
    (family) => family.toLowerCase() === cleaned.toLowerCase(),
  );
  if (!known) {
    return {
      family: null,
      cls: classFromStack(stack),
      source,
      confidence: fromLink ? TRUST.fontLink : TRUST.fontOther,
      rejected: true,
    };
  }
  return {
    family: known.name,
    cls: known.cls,
    source: fromLink ? 'link:fonts.googleapis.com' : source,
    confidence: fromLink ? TRUST.fontLink : TRUST.fontOther,
    rejected: false,
  };
};

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence,
  source,
});

export const pickFonts = (
  info: FontInfo,
  flagFont: { value: string; source: 'flag' | 'memory' } | null,
): { typography: BrandKit['typography']; warnings: BrandWarning[] } => {
  const warnings: BrandWarning[] = [];
  if (flagFont) {
    const known = lookupFont(flagFont.value);
    if (known) {
      const stack = FONT_CLASS_STACKS[known.cls];
      return {
        typography: {
          headingFamily: leaf(known.name, 1, flagFont.source),
          bodyFamily: leaf(known.name, 1, flagFont.source),
          headingFallback: leaf(stack, 1, 'default'),
          fallback: leaf(stack, 1, 'default'),
        },
        warnings,
      };
    }
  }
  const bodyStack = info.body;
  const varStack = info.vars[0]?.value ?? null;
  const systemBody = isSystemStack(bodyStack)
    ? {
        family: null,
        cls: classFromStack(bodyStack),
        source: 'css-rule:body',
        confidence: TRUST.fontOther,
        rejected: false,
      }
    : null;
  const body =
    systemBody ??
    choose(firstName(bodyStack), bodyStack, info, 'css-rule:body') ??
    choose(
      firstName(varStack),
      varStack,
      info,
      `css-var:${info.vars[0]?.name}`,
    ) ??
    choose(
      info.googleFamilies[0] ?? null,
      null,
      info,
      'link:fonts.googleapis.com',
    ) ??
    choose(
      info.fontFaces[0]?.family ?? null,
      null,
      info,
      'css-rule:@font-face',
    );
  const heading =
    choose(firstName(info.heading), info.heading, info, 'css-rule:h1') ?? body;
  if (body?.rejected || heading?.rejected) {
    warnings.push('font_not_in_allowlist');
  }
  const bodyCls = body?.cls ?? 'sans';
  const headingCls = heading?.cls ?? bodyCls;
  const familyLeaf = (choice: Choice | null): Leaf<string | null> =>
    choice?.family
      ? leaf(choice.family, choice.confidence, choice.source)
      : choice
        ? leaf(null, choice.confidence, choice.source)
        : leaf(null, TRUST.defaultValue, 'default');
  return {
    typography: {
      headingFamily: familyLeaf(heading),
      bodyFamily: familyLeaf(body),
      headingFallback: leaf(FONT_CLASS_STACKS[headingCls], 1, 'default'),
      fallback: leaf(FONT_CLASS_STACKS[bodyCls], 1, 'default'),
    },
    warnings,
  };
};
