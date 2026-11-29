import { canonicalJson, sha256Hex } from '../hash';
import type { BrandPromptView, PageText } from '../prompts/write';
import type { EmailType, ReasoningEffort, TemplateVariable } from '../types';

export const L4_LAYER = 'l4';
export const L4_KEY_VERSION = 1;

export const normalisePrompt = (prompt: string): string =>
  prompt.normalize('NFC').trim().replace(/\s+/g, ' ');

export const brandViewHash = (
  view: BrandPromptView,
  siteAllowedUrls: string[],
  excerpts: PageText,
): string => sha256Hex(canonicalJson([view, siteAllowedUrls, excerpts]));

export const preferencesHash = (preferences: string[]): string =>
  sha256Hex(canonicalJson(preferences));

export const sortedVarFlags = (
  variables: TemplateVariable[],
): [string, string, string | number | null][] =>
  [...variables]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((entry) => [entry.key, entry.type, entry.fallbackValue ?? null]);

export interface L4KeyInput {
  modelId: string;
  promptVersion: number;
  astSchemaVersion: number;
  brandKitHash: string;
  prompt: string;
  typeOverride?: EmailType;
  reasoningEffort: ReasoningEffort;
  variables: TemplateVariable[];
  preferencesHash: string;
}

export const l4Key = (input: L4KeyInput): string =>
  sha256Hex(
    canonicalJson([
      L4_LAYER,
      L4_KEY_VERSION,
      input.modelId,
      input.promptVersion,
      input.astSchemaVersion,
      input.brandKitHash,
      normalisePrompt(input.prompt),
      input.typeOverride ?? '',
      input.reasoningEffort,
      sortedVarFlags(input.variables),
      input.preferencesHash,
    ]),
  );
