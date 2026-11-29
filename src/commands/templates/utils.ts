import type {
  CreateTemplateOptions,
  ListTemplatesResponseSuccess,
} from 'resend';
import { parseFiniteNumber } from '../../lib/parse-number';
import type { PickerConfig } from '../../lib/prompts';

type TemplateVariableCreationOptions = NonNullable<
  CreateTemplateOptions['variables']
>[number];

import {
  MAX_VARIABLE_KEY_LENGTH,
  MAX_VARIABLES,
  RESERVED_VARIABLES,
  VARIABLE_KEY_PATTERN,
} from '../../engine/ast/variables';
import { FONT_ALLOWLIST } from '../../engine/brand/constants';
import type {
  BrandKit,
  EmailAst,
  EmailType,
  Leaf,
  TemplateVariable,
} from '../../engine/types';
import { renderTable } from '../../lib/table';

export const TEMPLATE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TEMPLATE_NAME_MAX = 80;
export const TEMPLATE_NAME_MIN = 3;
export const SLUG_MAX = 48;
export const CONFIDENCE_HIGH = 0.7;
export const CONFIDENCE_MEDIUM = 0.5;

export type ConfidenceBand = 'high' | 'medium' | 'low';

const typeWords = (type: EmailType): string => type.replace(/_/g, ' ');

export function deriveTemplateName(
  subject: string,
  type: EmailType,
  name?: string,
): string {
  const given = name?.trim();
  if (given) {
    return given;
  }
  const clean = subject
    .replace(/\{\{\{[^{}]*\}\}\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let cut = clean;
  if (cut.length > TEMPLATE_NAME_MAX) {
    const slice = cut.slice(0, TEMPLATE_NAME_MAX + 1);
    const space = slice.lastIndexOf(' ');
    cut = (
      space > 0 ? slice.slice(0, space) : cut.slice(0, TEMPLATE_NAME_MAX)
    ).trim();
  }
  if (cut.length >= TEMPLATE_NAME_MIN) {
    return cut;
  }
  const words = `${typeWords(type)} email`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function slugify(name: string, type: EmailType): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
  return slug || type.replace(/_/g, '-');
}

export function normalizeHexColor(value: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) {
    return null;
  }
  const hex =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((char) => char + char)
          .join('')
      : match[1];
  return `#${hex.toUpperCase()}`;
}

export function normalizeUrlFlag(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.username || url.password || url.hostname === '') {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export const ALLOWED_FONTS: readonly string[] =
  Object.values(FONT_ALLOWLIST).flat();

export function matchFont(value: string): string | null {
  const wanted = value.trim().toLowerCase();
  return ALLOWED_FONTS.find((font) => font.toLowerCase() === wanted) ?? null;
}

export function variableKeyMessage(key: string): string {
  return `Invalid --var key "${key}". Use letters, digits, and underscores, start with a letter or an underscore, maximum ${MAX_VARIABLE_KEY_LENGTH} characters. Example: order_id:string`;
}

export function checkGenerateVariables(
  variables: TemplateVariable[],
): string | null {
  if (variables.length > MAX_VARIABLES) {
    return `Too many --var flags (${variables.length}). The maximum is ${MAX_VARIABLES}.`;
  }
  const seen = new Set<string>();
  for (const variable of variables) {
    if (
      !VARIABLE_KEY_PATTERN.test(variable.key) ||
      variable.key.length > MAX_VARIABLE_KEY_LENGTH
    ) {
      return variableKeyMessage(variable.key);
    }
    if ((RESERVED_VARIABLES as readonly string[]).includes(variable.key)) {
      return `Invalid --var key "${variable.key}". It is a reserved name: ${RESERVED_VARIABLES.join(', ')}.`;
    }
    if (seen.has(variable.key)) {
      return `Duplicate --var key "${variable.key}".`;
    }
    seen.add(variable.key);
  }
  return null;
}

export function confidenceBand(confidence: number): ConfidenceBand {
  if (confidence >= CONFIDENCE_HIGH) {
    return 'high';
  }
  if (confidence >= CONFIDENCE_MEDIUM) {
    return 'medium';
  }
  return 'low';
}

const voiceWords = (kit: BrandKit): string => {
  const words: string[] = [];
  const casual = kit.voice.formalToCasual.value;
  const serious = kit.voice.funnyToSerious.value;
  const plain = kit.voice.enthusiasticToMatterOfFact.value;
  if (casual >= 4) {
    words.push('casual');
  } else if (casual <= 2) {
    words.push('formal');
  }
  if (serious >= 4) {
    words.push('serious');
  } else if (serious <= 2) {
    words.push('playful');
  }
  if (plain >= 4) {
    words.push('matter-of-fact');
  } else if (plain <= 2) {
    words.push('enthusiastic');
  }
  return words.length > 0 ? words.join(', ') : 'neutral';
};

export interface BrandSummaryRow {
  field: 'name' | 'primary' | 'text' | 'font' | 'logo' | 'voice';
  label: string;
  value: string;
  band: ConfidenceBand;
}

const voiceLeaf = (kit: BrandKit): Leaf<number> => kit.voice.formalToCasual;

export function brandSummaryRows(kit: BrandKit): BrandSummaryRow[] {
  const logo = kit.logo.url.value;
  const size =
    kit.logo.widthPx.value && kit.logo.heightPx.value
      ? ` (${kit.logo.widthPx.value}x${kit.logo.heightPx.value})`
      : '';
  const font = kit.typography.bodyFamily.value;
  const fallback = kit.typography.fallback.value.split(',')[0]?.trim() ?? '';
  return [
    {
      field: 'name',
      label: 'Name',
      value: kit.site.name.value || '(none)',
      band: confidenceBand(kit.site.name.confidence),
    },
    {
      field: 'primary',
      label: 'Primary',
      value: `${kit.colors.primary.value}, button text ${kit.colors.primaryText.value}`,
      band: confidenceBand(kit.colors.primary.confidence),
    },
    {
      field: 'text',
      label: 'Text',
      value: `${kit.colors.text.value} on ${kit.colors.background.value}`,
      band: confidenceBand(kit.colors.text.confidence),
    },
    {
      field: 'font',
      label: 'Font',
      value: font
        ? `${font}, fallback ${fallback}`
        : kit.typography.fallback.value,
      band: confidenceBand(kit.typography.bodyFamily.confidence),
    },
    {
      field: 'logo',
      label: 'Logo',
      value: logo
        ? `${logo}${size}`
        : `none, wordmark "${kit.logo.textFallback.value}"`,
      band: confidenceBand(kit.logo.url.confidence),
    },
    {
      field: 'voice',
      label: 'Voice',
      value: voiceWords(kit),
      band: confidenceBand(voiceLeaf(kit).confidence),
    },
  ];
}

export function lowConfidenceFields(kit: BrandKit): string[] {
  return brandSummaryRows(kit)
    .filter((row) => row.band === 'low')
    .map((row) => row.field);
}

export function formatBrandSummary(
  kit: BrandKit,
  opts: { host?: string; fromCache?: boolean; ageDays?: number } = {},
): string {
  const source = opts.host ? `from ${opts.host}` : 'with no website';
  const cache = opts.fromCache
    ? opts.ageDays === undefined
      ? ' (from cache)'
      : ` (from cache, ${opts.ageDays} ${opts.ageDays === 1 ? 'day' : 'days'} old)`
    : '';
  const rows = brandSummaryRows(kit);
  const lines = [`Brand kit ${source}${cache}`];
  for (const row of rows) {
    lines.push(`  ${row.label.padEnd(9)} ${row.value.padEnd(37)} ${row.band}`);
  }
  const low = rows.filter((row) => row.band === 'low');
  if (low.length > 0) {
    lines.push(
      `Low confidence: ${low.map((row) => row.field).join(', ')}. ${low.length === 1 ? 'Check this value.' : 'Check these values.'}`,
    );
  }
  return lines.join('\n');
}

const URL_IN_TEXT = /https?:\/\/[^\s"'<>()[\]{}]+/g;

const hostOf = (value: string): string | null => {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

export function foreignLinkHosts(
  ast: EmailAst,
  brandHost: string | null,
): string[] {
  const hosts = new Set<string>();
  const text = JSON.stringify(ast.blocks.map(({ why: _why, ...rest }) => rest));
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const host = hostOf(match[0]);
    if (
      host &&
      !(brandHost && (host === brandHost || host.endsWith(`.${brandHost}`)))
    ) {
      hosts.add(host);
    }
  }
  return Array.from(hosts).sort();
}

export interface CreateCommandInput {
  name: string;
  subject: string;
  htmlFile: string;
  textFile: string;
  variables: { key: string; type: string; fallback_value?: string | number }[];
}

const shellQuote = (value: string): string =>
  `"${value.replace(/(["\\$`])/g, '\\$1')}"`;

export function buildCreateCommand(input: CreateCommandInput): string {
  const parts = [
    'resend templates create',
    `--name ${shellQuote(input.name)}`,
    `--subject ${shellQuote(input.subject)}`,
    `--html-file ${shellQuote(input.htmlFile)}`,
    `--text-file ${shellQuote(input.textFile)}`,
  ];
  for (const variable of input.variables) {
    const spec =
      variable.fallback_value === undefined
        ? `${variable.key}:${variable.type}`
        : `${variable.key}:${variable.type}:${variable.fallback_value}`;
    parts.push(`--var ${shellQuote(spec)}`);
  }
  return parts.join(' ');
}

const PLACEHOLDER = /\{\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}\}/g;

export function usedVariableKeys(text: string): string[] {
  return Array.from(
    new Set(Array.from(text.matchAll(PLACEHOLDER), (match) => match[1])),
  );
}

export function brandHostOf(kit: BrandKit): string | null {
  return kit.site.url.value ? hostOf(kit.site.url.value) : null;
}

/**
 * Parse `--var` values like "name:string" or "count:number:42" into SDK options.
 */
export function parseVariables(
  vars: string[],
): TemplateVariableCreationOptions[] {
  return vars.map((v) => {
    const [key, type, ...rest] = v.split(':');

    if (!key) {
      throw new Error(`Invalid --var "${v}": key is required.`);
    }
    if (type !== 'string' && type !== 'number') {
      throw new Error(
        `Invalid --var "${v}": type must be "string" or "number".`,
      );
    }

    const raw = rest.length ? rest.join(':') : undefined;
    if (raw != null && raw === '') {
      throw new Error(`Invalid --var "${v}": fallback value cannot be empty.`);
    }
    const fallback = raw;

    if (type === 'number') {
      if (fallback == null) {
        return { key, type: 'number' as const };
      }
      const fallbackValue = parseFiniteNumber(fallback);
      if (fallbackValue === undefined) {
        throw new Error(
          `Invalid --var "${v}": fallback "${fallback}" is not a valid number.`,
        );
      }
      return { key, type: 'number' as const, fallbackValue };
    }
    return {
      key,
      type: 'string' as const,
      ...(fallback != null ? { fallbackValue: fallback } : {}),
    };
  });
}

export const templatePickerConfig: PickerConfig<{
  id: string;
  name: string;
}> = {
  resource: 'template',
  resourcePlural: 'templates',
  fetchItems: (resend, { limit, after }) =>
    resend.templates.list({ limit, ...(after && { after }) }),
  display: (t) => ({ label: t.name, hint: t.id }),
};

export function renderTemplatesTable(
  templates: ListTemplatesResponseSuccess['data'],
): string {
  const rows = templates.map((t) => [
    t.name,
    t.status,
    t.alias ?? '',
    t.id,
    t.created_at,
  ]);
  return renderTable(
    ['Name', 'Status', 'Alias', 'ID', 'Created'],
    rows,
    '(no templates)',
  );
}
