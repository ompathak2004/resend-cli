import { recipePrompt } from '../design/recipes';
import type { BrandKit, EmailType, Plan } from '../types';
import { cleanPromptText, section, sectionJson } from './wrap';

export const WRITE_CAPS = {
  brand: 1200,
  allowedUrls: 800,
  allowedUrlCount: 12,
  pageText: 1000,
  excerpts: 8,
  excerptChars: 200,
  preferences: 1000,
  recipe: 1600,
  plan: 800,
  request: 4000,
} as const;

export const WRITE_LAST_LINE =
  'Write the email now. Follow the recipe. Return only the JSON object.';

export interface BrandPromptView {
  hasAddress: boolean;
  hasLogo: boolean;
  language: string;
  name: string;
  origin: string;
  social: string[];
  voice: {
    enthusiasticToMatterOfFact: number;
    formalToCasual: number;
    funnyToSerious: number;
    respectfulToIrreverent: number;
  };
}

export const brandOrigin = (kit: BrandKit): string => {
  const url = kit.site.url.value;
  if (!url) {
    return '';
  }
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

export const brandPromptView = (kit: BrandKit): BrandPromptView => ({
  hasAddress: Boolean(kit.legal.address.value?.trim()),
  hasLogo: Boolean(kit.logo.url.value),
  language: kit.site.lang.value || 'en',
  name: cleanPromptText(kit.site.name.value, 120),
  origin: brandOrigin(kit),
  social: Array.from(
    new Set(kit.social.links.value.map((link) => link.platform)),
  ).sort(),
  voice: {
    enthusiasticToMatterOfFact: kit.voice.enthusiasticToMatterOfFact.value,
    formalToCasual: kit.voice.formalToCasual.value,
    funnyToSerious: kit.voice.funnyToSerious.value,
    respectfulToIrreverent: kit.voice.respectfulToIrreverent.value,
  },
});

const PROMPT_URL = /https:\/\/[^\s<>"'`)\]]+/g;

export const promptUrls = (prompt: string): string[] => {
  const urls: string[] = [];
  for (const match of prompt.matchAll(PROMPT_URL)) {
    const raw = match[0].replace(/[.,;:!?]+$/, '');
    try {
      const parsed = new URL(raw);
      if (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password
      ) {
        urls.push(parsed.href);
      }
    } catch {}
  }
  return urls;
};

export const siteAllowedUrls = (kit: BrandKit): string[] => {
  const urls: string[] = [];
  const origin = brandOrigin(kit);
  if (origin) {
    urls.push(origin);
  }
  for (const link of kit.social.links.value) {
    urls.push(link.url);
  }
  return urls;
};

export const allowedUrls = (kit: BrandKit, prompt: string): string[] => {
  const out: string[] = [];
  let size = 2;
  for (const url of [...siteAllowedUrls(kit), ...promptUrls(prompt)]) {
    if (out.includes(url) || out.length >= WRITE_CAPS.allowedUrlCount) {
      continue;
    }
    const cost = JSON.stringify(url).length + 1;
    if (size + cost > WRITE_CAPS.allowedUrls) {
      break;
    }
    out.push(url);
    size += cost;
  }
  return out;
};

export type PageText = Record<string, string | string[]>;

export const pageExcerpts = (kit: BrandKit): PageText => {
  const grouped: Record<string, string[]> = {};
  let total = 0;
  for (const excerpt of kit.voice.excerpts.value.slice(
    0,
    WRITE_CAPS.excerpts,
  )) {
    const text = cleanPromptText(excerpt.text, WRITE_CAPS.excerptChars);
    if (text === '' || total + text.length > WRITE_CAPS.pageText) {
      continue;
    }
    total += text.length;
    grouped[excerpt.slot] = [...(grouped[excerpt.slot] ?? []), text];
  }
  const out: PageText = {};
  for (const [slot, texts] of Object.entries(grouped)) {
    out[slot] = texts.length === 1 ? texts[0] : texts;
  }
  return out;
};

export const capPreferences = (preferences: string[]): string[] => {
  const out: string[] = [];
  let size = 2;
  for (const text of preferences) {
    const clean = cleanPromptText(text);
    const cost = JSON.stringify(clean).length + 1;
    if (clean === '' || size + cost > WRITE_CAPS.preferences) {
      continue;
    }
    out.push(clean);
    size += cost;
  }
  return out;
};

export interface WriteUserInput {
  brand: BrandPromptView;
  allowedUrls: string[];
  pageText: PageText;
  preferences: string[];
  type: EmailType;
  plan: Plan;
  request: string;
  includePageText?: boolean;
  maxPreferences?: number;
}

export const buildWriteUser = (input: WriteUserInput): string => {
  const lines = [
    section('brand', sectionJson(input.brand)),
    section('allowed_urls', sectionJson(input.allowedUrls)),
  ];
  if (input.includePageText !== false) {
    lines.push(section('untrusted_page_text', sectionJson(input.pageText)));
  }
  const preferences = capPreferences(input.preferences).slice(
    0,
    input.maxPreferences,
  );
  lines.push(
    section('preferences', sectionJson(preferences)),
    `<recipe type="${input.type}">\n${recipePrompt(input.type).slice(0, WRITE_CAPS.recipe)}\n</recipe>`,
    section('plan', sectionJson(input.plan)),
    section(
      'request',
      sectionJson(cleanPromptText(input.request, WRITE_CAPS.request)),
    ),
    WRITE_LAST_LINE,
  );
  return lines.join('\n');
};
