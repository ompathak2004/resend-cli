import type { BrandKit, BrandWarning, Leaf, VoiceExcerpt } from '../types';
import {
  MAX_CTA_CHARS,
  MAX_CTA_EXCERPTS,
  MAX_EXCERPT_CHARS,
  MAX_EXCERPT_TOTAL_CHARS,
  MAX_EXCERPTS,
  NEUTRAL_SLIDER,
} from './constants';
import type { PageSignals } from './signals';
import { cleanUntrusted } from './text';

type Scale = 1 | 2 | 3 | 4 | 5;

export const COPYRIGHT_PATTERN = /(©|\(c\)|copyright)/i;
const YEAR = /\b(19|20)\d{2}\b/;

export const isCopyrightLine = (text: string): boolean =>
  COPYRIGHT_PATTERN.test(text) && YEAR.test(text);

export type ExcerptResult = {
  excerpts: VoiceExcerpt[];
  dropped: number;
};

export const collectExcerpts = (signals: PageSignals): ExcerptResult => {
  const raw: {
    slot: VoiceExcerpt['slot'];
    text: string | null;
    max?: number;
  }[] = [
    { slot: 'title', text: signals.title },
    {
      slot: 'description',
      text: signals.metaDescription ?? signals.ogDescription,
    },
    { slot: 'h1', text: signals.h1 },
    { slot: 'h2', text: signals.h2 },
  ];
  let ctas = 0;
  for (const button of signals.buttons) {
    if (ctas >= MAX_CTA_EXCERPTS) {
      break;
    }
    if (button.inNav) {
      continue;
    }
    const text = button.text.trim();
    if (text === '' || Array.from(text).length > MAX_CTA_CHARS) {
      continue;
    }
    raw.push({ slot: 'cta', text });
    ctas += 1;
  }
  const tagline = signals.footerLines.find(
    (line) =>
      !line.linkOnly &&
      !line.address &&
      !isCopyrightLine(line.text) &&
      line.text.split(/\s+/).length >= 3,
  );
  raw.push({ slot: 'tagline', text: tagline?.text ?? null });

  const excerpts: VoiceExcerpt[] = [];
  let dropped = 0;
  let total = 0;
  for (const item of raw) {
    if (excerpts.length >= MAX_EXCERPTS || total >= MAX_EXCERPT_TOTAL_CHARS) {
      break;
    }
    const cleaned = cleanUntrusted(item.text, MAX_EXCERPT_CHARS);
    if (cleaned.suspicious) {
      dropped += 1;
      continue;
    }
    if (!cleaned.text) {
      continue;
    }
    if (excerpts.some((excerpt) => excerpt.text === cleaned.text)) {
      continue;
    }
    const room = MAX_EXCERPT_TOTAL_CHARS - total;
    const chars = Array.from(cleaned.text);
    const text = chars.slice(0, room).join('').trim();
    if (text === '') {
      break;
    }
    excerpts.push({ slot: item.slot, text });
    total += Array.from(text).length;
  }
  return { excerpts, dropped };
};

const EMOJI = /\p{Extended_Pictographic}/u;
const CONTRACTION = /\b\w+(?:['’](?:re|ll|s)|n['’]t)\b/i;
const FORMAL = /\b(we are pleased|kindly|hereby)\b/gi;
const SUPERLATIVE =
  /\b(best|greatest|fastest|easiest|simplest|smartest|ultimate)\b/i;
const ENTHUSIASM = /\b(amazing|love|awesome|incredible|best)\b/gi;
const SERIOUS = /\b(secure|compliance|enterprise|trusted)\b/gi;
const FUNNY = /\b(oops|yay|whoa|magic)\b/gi;
const IRREVERENT = /\b(damn|hell|sucks|boring)\b/gi;

const count = (pattern: RegExp, text: string): number =>
  text.match(pattern)?.length ?? 0;

const clampScale = (value: number): Scale =>
  Math.min(5, Math.max(1, value)) as Scale;

export type Sliders = {
  funnyToSerious: Scale;
  formalToCasual: Scale;
  respectfulToIrreverent: Scale;
  enthusiasticToMatterOfFact: Scale;
};

export const scoreSliders = (excerpts: VoiceExcerpt[]): Sliders => {
  const texts = excerpts.map((excerpt) => excerpt.text);
  const all = texts.join('\n');
  const words = all.split(/[^\p{L}']+/u).filter((word) => word !== '');
  const longWords = words.filter((word) => word.length > 9).length;

  let casualUp = 0;
  if (CONTRACTION.test(all)) {
    casualUp += 1;
  }
  if (texts.filter((text) => /\b(you|your)\b/i.test(text)).length >= 2) {
    casualUp += 1;
  }
  if (EMOJI.test(all)) {
    casualUp += 1;
  }
  let casualDown = count(FORMAL, all);
  if (words.length > 0 && longWords / words.length > 0.3) {
    casualDown += 1;
  }

  const bangs = (all.match(/!/g) ?? []).length;
  const factUp = bangs === 0 && !SUPERLATIVE.test(all) ? 1 : 0;
  const factDown = bangs + count(ENTHUSIASM, all);

  const seriousUp = count(SERIOUS, all);
  const seriousDown = (EMOJI.test(all) ? 1 : 0) + count(FUNNY, all);

  const irreverentUp = count(IRREVERENT, all);

  const move = (up: number, down: number) =>
    clampScale(NEUTRAL_SLIDER + Math.min(2, up) - Math.min(2, down));

  return {
    funnyToSerious: move(seriousUp, seriousDown),
    formalToCasual: move(casualUp, casualDown),
    respectfulToIrreverent: move(irreverentUp, 0),
    enthusiasticToMatterOfFact: move(factUp, factDown),
  };
};

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence,
  source,
});

export const neutralVoice = (): BrandKit['voice'] => ({
  funnyToSerious: leaf(NEUTRAL_SLIDER, 0, 'default'),
  formalToCasual: leaf(NEUTRAL_SLIDER, 0, 'default'),
  respectfulToIrreverent: leaf(NEUTRAL_SLIDER, 0, 'default'),
  enthusiasticToMatterOfFact: leaf(NEUTRAL_SLIDER, 0, 'default'),
  excerpts: leaf([], 0, 'default'),
});

export const buildVoice = (
  signals: PageSignals,
  lang: string,
  noPageText: boolean,
  excludeBody: boolean,
): { voice: BrandKit['voice']; warnings: BrandWarning[] } => {
  if (noPageText) {
    return { voice: neutralVoice(), warnings: [] };
  }
  const source: PageSignals = excludeBody
    ? { ...signals, h1: null, h2: null, buttons: [], footerLines: [] }
    : signals;
  const { excerpts, dropped } = collectExcerpts(source);
  const warnings: BrandWarning[] =
    dropped > 0 ? ['suspicious_text_dropped'] : [];
  const english = lang.toLowerCase().startsWith('en');
  const confidence = !english ? 0.2 : excerpts.length < 5 ? 0.4 : 0.6;
  const limited = Math.min(confidence, 0.4);
  const sliders = scoreSliders(excerpts);
  return {
    voice: {
      funnyToSerious: leaf(sliders.funnyToSerious, limited, 'text-rules'),
      formalToCasual: leaf(sliders.formalToCasual, confidence, 'text-rules'),
      respectfulToIrreverent: leaf(
        sliders.respectfulToIrreverent,
        limited,
        'text-rules',
      ),
      enthusiasticToMatterOfFact: leaf(
        sliders.enthusiasticToMatterOfFact,
        confidence,
        'text-rules',
      ),
      excerpts: leaf(excerpts, excerpts.length > 0 ? confidence : 0, 'html'),
    },
    warnings,
  };
};
