import type { BrandKit, EmailAst, Plan, TemplateVariable } from '../types';

export const VARIABLE_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const MAX_VARIABLE_KEY_LENGTH = 50;
export const MAX_VARIABLES = 50;
export const PLAN_MAX_VARIABLES = 12;

export const RESERVED_VARIABLES = [
  'FIRST_NAME',
  'LAST_NAME',
  'EMAIL',
  'RESEND_UNSUBSCRIBE_URL',
  'UNSUBSCRIBE_URL',
  'contact',
  'this',
] as const;

export const RENAMED_RESERVED: Record<string, string> = {
  FIRST_NAME: 'first_name',
  LAST_NAME: 'last_name',
  EMAIL: 'email',
};

export const UNSUBSCRIBE_VARIABLE = 'RESEND_UNSUBSCRIBE_URL';

export const PLACEHOLDER_PATTERN = /\{\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}\}/g;

const LOOSE_PLACEHOLDER = /\{{2,3}([^{}]*)\}{2,3}/g;

export const isValidKey = (key: string): boolean =>
  key.length <= MAX_VARIABLE_KEY_LENGTH && VARIABLE_KEY_PATTERN.test(key);

export const isReserved = (key: string): boolean =>
  (RESERVED_VARIABLES as readonly string[]).includes(key);

export const placeholder = (key: string): string => `{{{${key}}}}`;

export const findPlaceholders = (text: string): string[] =>
  Array.from(text.matchAll(PLACEHOLDER_PATTERN), (match) => match[1]);

export const isWholeVariable = (text: string): boolean =>
  /^\{\{\{[A-Za-z_][A-Za-z0-9_]*\}\}\}$/.test(text);

export const replacePlaceholders = (text: string, value: string): string =>
  text.replace(PLACEHOLDER_PATTERN, value);

export interface NormalizedText {
  text: string;
  rules: Array<'F03' | 'F04' | 'F05'>;
}

export const normalizePlaceholders = (text: string): NormalizedText => {
  const rules = new Set<'F03' | 'F04' | 'F05'>();
  const result = text.replace(LOOSE_PLACEHOLDER, (match, inner: string) => {
    const trimmed = inner.trim();
    const replaced = trimmed.replace(/[\s.-]+/g, '_');
    if (!VARIABLE_KEY_PATTERN.test(replaced)) {
      return match;
    }
    const key = RENAMED_RESERVED[replaced] ?? replaced;
    const next = placeholder(key);
    if (next === match) {
      return match;
    }
    if (replaced !== trimmed) {
      rules.add('F04');
    }
    if (key !== replaced) {
      rules.add('F05');
    }
    if (match !== placeholder(inner)) {
      rules.add('F03');
    }
    return next;
  });
  return { text: result, rules: Array.from(rules) };
};

export const hasStrayBraces = (text: string): boolean =>
  /\{\{|\}\}/.test(text.replace(PLACEHOLDER_PATTERN, ''));

export const VARIABLE_FIELDS = [
  'title',
  'text',
  'note',
  'href',
  'src',
  'alt',
] as const;

export const collectStrings = (
  ast: EmailAst,
): Array<{ path: string; value: string; variables: boolean }> => {
  const out: Array<{ path: string; value: string; variables: boolean }> = [
    { path: '/subject', value: ast.subject, variables: true },
    { path: '/preheader', value: ast.preheader, variables: true },
    { path: '/rationale', value: ast.rationale, variables: false },
  ];
  ast.blocks.forEach((block, index) => {
    const record = block as unknown as Record<string, unknown>;
    out.push({
      path: `/blocks/${index}/why`,
      value: block.why,
      variables: false,
    });
    for (const field of VARIABLE_FIELDS) {
      const value = record[field];
      if (typeof value === 'string') {
        out.push({
          path: `/blocks/${index}/${field}`,
          value,
          variables: true,
        });
      }
    }
    const items = record.items;
    if (Array.isArray(items)) {
      items.forEach((item: Record<string, unknown>, itemIndex: number) => {
        for (const field of ['title', 'text', 'href', 'src', 'alt']) {
          const value = item[field];
          if (typeof value === 'string') {
            out.push({
              path: `/blocks/${index}/items/${itemIndex}/${field}`,
              value,
              variables: true,
            });
          }
        }
      });
    }
  });
  return out;
};

export const collectUsedKeys = (ast: EmailAst): string[] => {
  const seen: string[] = [];
  for (const entry of collectStrings(ast)) {
    if (!entry.variables) {
      continue;
    }
    for (const key of findPlaceholders(entry.value)) {
      if (!seen.includes(key)) {
        seen.push(key);
      }
    }
  }
  return seen;
};

export const toTemplateVariable = (
  entry: Plan['variables'][number],
): TemplateVariable => {
  const variable: TemplateVariable = { key: entry.key, type: entry.type };
  if (entry.type === 'number') {
    const parsed =
      entry.fallback.trim() === '' ? Number.NaN : Number(entry.fallback);
    if (Number.isFinite(parsed)) {
      variable.fallbackValue = parsed;
    }
  } else if (entry.fallback !== '') {
    variable.fallbackValue = entry.fallback;
  }
  return variable;
};

export const mergeVariables = (
  planVariables: Plan['variables'],
  flagVariables: TemplateVariable[] = [],
): TemplateVariable[] => {
  const merged: TemplateVariable[] = planVariables.map(toTemplateVariable);
  for (const flag of flagVariables) {
    const index = merged.findIndex((entry) => entry.key === flag.key);
    const copy: TemplateVariable = { key: flag.key, type: flag.type };
    if (flag.fallbackValue !== undefined) {
      copy.fallbackValue = flag.fallbackValue;
    }
    if (index === -1) {
      merged.push(copy);
    } else {
      merged[index] = copy;
    }
  }
  return merged;
};

export const COMPANY_ADDRESS_VARIABLE = 'company_address';
export const COMPANY_NAME_VARIABLE = 'company_name';

export const implicitVariableKeys = (
  brand: BrandKit | undefined,
  legalClass: 'transactional' | 'marketing',
): string[] => {
  const keys: string[] = [];
  const name =
    brand?.site.name.value.trim() ||
    brand?.logo.textFallback.value.trim() ||
    '';
  if (name === '') {
    keys.push(COMPANY_NAME_VARIABLE);
  }
  const address = brand?.legal.address.value?.trim() ?? '';
  if (legalClass === 'marketing' && address === '') {
    keys.push(COMPANY_ADDRESS_VARIABLE);
  }
  return keys;
};
