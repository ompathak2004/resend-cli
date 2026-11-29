import { PLAN_TONES } from '../ast/schema';
import { preferencesHash } from '../cache/keys';
import { canonicalJson } from '../hash';
import { LANGUAGE_PATTERN } from '../prompts/plan';
import { capPreferences } from '../prompts/write';
import { redactForStorage } from '../redact';
import type { EngineDeps, Plan, Store } from '../types';

export const PREFERENCES_PATH = 'preferences.json';
export const PREFERENCES_SCHEMA_VERSION = 1;
export const MAX_CORRECTIONS = 20;
export const CORRECTION_MAX_CHARS = 200;
export const PROMPT_PREFERENCES_MAX = 10;
export const GLOBAL_SCOPE = 'global';
export const SCOPE_MAX_CHARS = 256;
export const STANDING_RULE_PATTERN =
  /\b(always|never|from now on|every time)\b/i;

export interface Correction {
  id: string;
  scope: string;
  text: string;
  createdAt: string;
}

export interface PreferencesDefaults {
  tone: string;
  language: string;
}

export interface Preferences {
  schemaVersion: 1;
  defaults: PreferencesDefaults;
  corrections: Correction[];
}

export const emptyPreferences = (): Preferences => ({
  schemaVersion: PREFERENCES_SCHEMA_VERSION,
  defaults: { tone: '', language: '' },
  corrections: [],
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isCorrection = (value: unknown): value is Correction =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  typeof value.scope === 'string' &&
  typeof value.text === 'string' &&
  typeof value.createdAt === 'string';

export const parsePreferences = (text: string | undefined): Preferences => {
  if (text === undefined) {
    return emptyPreferences();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyPreferences();
  }
  if (!isRecord(raw) || raw.schemaVersion !== PREFERENCES_SCHEMA_VERSION) {
    return emptyPreferences();
  }
  const defaults = isRecord(raw.defaults) ? raw.defaults : {};
  return {
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    defaults: {
      tone: typeof defaults.tone === 'string' ? defaults.tone : '',
      language: typeof defaults.language === 'string' ? defaults.language : '',
    },
    corrections: Array.isArray(raw.corrections)
      ? raw.corrections
          .filter(isCorrection)
          .map((entry) => ({
            ...entry,
            text: redactForStorage(entry.text, CORRECTION_MAX_CHARS),
          }))
          .filter((entry) => entry.text !== '')
          .slice(-MAX_CORRECTIONS)
      : [],
  };
};

export const readPreferences = async (store: Store): Promise<Preferences> => {
  try {
    return parsePreferences(await store.read(PREFERENCES_PATH));
  } catch {
    return emptyPreferences();
  }
};

const writePreferences = (store: Store, prefs: Preferences): Promise<void> =>
  store.write(PREFERENCES_PATH, `${JSON.stringify(prefs, null, 2)}\n`);

const nextId = (corrections: Correction[]): string => {
  let max = 0;
  for (const entry of corrections) {
    const match = /^c(\d+)$/.exec(entry.id);
    if (match) {
      max = Math.max(max, Number(match[1]));
    }
  }
  return `c${max + 1}`;
};

export const normalizeScope = (scope: string): string => {
  const trimmed = scope.trim().toLowerCase();
  if (trimmed === '' || trimmed.length > SCOPE_MAX_CHARS) {
    throw new RangeError(
      `A correction scope is "global" or a brand key of at most ${SCOPE_MAX_CHARS} characters.`,
    );
  }
  return trimmed;
};

export const addCorrection = async (
  text: string,
  scope: string,
  deps: Pick<EngineDeps, 'store' | 'clock'>,
): Promise<Correction> => {
  const clean = redactForStorage(text, CORRECTION_MAX_CHARS);
  if (clean === '') {
    throw new RangeError('A correction needs some text.');
  }
  const normalizedScope = normalizeScope(scope);
  return deps.store.withLock(PREFERENCES_PATH, async () => {
    const prefs = await readPreferences(deps.store);
    const correction: Correction = {
      id: nextId(prefs.corrections),
      scope: normalizedScope,
      text: clean,
      createdAt: new Date(deps.clock.now()).toISOString(),
    };
    const corrections = [...prefs.corrections, correction].slice(
      -MAX_CORRECTIONS,
    );
    await writePreferences(deps.store, { ...prefs, corrections });
    return correction;
  });
};

export const listCorrections = async (
  deps: Pick<EngineDeps, 'store'>,
): Promise<Correction[]> => (await readPreferences(deps.store)).corrections;

export const removeCorrection = (
  id: string,
  deps: Pick<EngineDeps, 'store'>,
): Promise<boolean> =>
  deps.store.withLock(PREFERENCES_PATH, async () => {
    const prefs = await readPreferences(deps.store);
    const corrections = prefs.corrections.filter((entry) => entry.id !== id);
    if (corrections.length === prefs.corrections.length) {
      return false;
    }
    await writePreferences(deps.store, { ...prefs, corrections });
    return true;
  });

export const preferencesFor = (
  prefs: Preferences,
  originKey: string | null,
): string[] =>
  capPreferences(
    prefs.corrections
      .filter(
        (entry) =>
          entry.scope === GLOBAL_SCOPE ||
          (originKey !== null && entry.scope === originKey),
      )
      .reverse()
      .slice(0, PROMPT_PREFERENCES_MAX)
      .map((entry) => entry.text),
  );

export const usableDefaults = (
  defaults: PreferencesDefaults,
): Partial<Pick<Plan, 'tone' | 'language'>> => {
  const out: Partial<Pick<Plan, 'tone' | 'language'>> = {};
  if ((PLAN_TONES as readonly string[]).includes(defaults.tone)) {
    out.tone = defaults.tone as Plan['tone'];
  }
  if (LANGUAGE_PATTERN.test(defaults.language)) {
    out.language = defaults.language;
  }
  return out;
};

export const applyDefaults = (
  plan: Plan,
  defaults: PreferencesDefaults,
): Plan => ({ ...plan, ...usableDefaults(defaults) });

export const preferencesKey = (
  preferences: string[],
  defaults: PreferencesDefaults,
): string => {
  const used = usableDefaults(defaults);
  return Object.keys(used).length === 0
    ? preferencesHash(preferences)
    : preferencesHash([...preferences, canonicalJson({ defaults: used })]);
};
