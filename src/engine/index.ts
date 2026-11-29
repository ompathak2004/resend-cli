import { extractBrandKit as runBrandExtraction } from './brand/extract';
import { runGenerate } from './pipeline';
import {
  type BrandDeps,
  type BrandInput,
  type BrandResult,
  type EngineDeps,
  type GenerateInput,
  type GenerateResult,
  NotImplementedError,
  type RefineInput,
  type Session,
} from './types';

export {
  applyPatch,
  MAX_PATCH_OPS,
  type PatchResult,
} from './ast/patch';
export {
  AST_PATCH_SCHEMA,
  AST_PATCH_SCHEMA_NAME,
  EMAIL_AST_SCHEMA,
  EMAIL_AST_SCHEMA_NAME,
  EMAIL_PLAN_SCHEMA,
  EMAIL_PLAN_SCHEMA_NAME,
  fromWire,
  toWire,
} from './ast/schema';
export {
  BRAND_STEP_TIMEOUT_MS,
  brandKitHash,
  CONNECT_TIMEOUT_MS,
  EXTRACTOR_VERSION,
  REQUEST_TIMEOUT_MS,
  saveBrandOverrides,
  USER_AGENT,
} from './brand/extract';
export { pruneHttpCache } from './brand/http-cache';
export {
  canonicalAddress,
  displayHost,
  isBlockedAddress,
  normalizeUrl,
  originKey,
  registrableDomain,
} from './brand/ssrf';
export type { BrandKitFile, BrandOverrides } from './brand/types';
export {
  brandViewHash,
  createInflight,
  createMemoryStore,
  type Inflight,
  l4Key,
  normalisePrompt,
  preferencesHash,
  RESPONSE_MAX_FILES,
  RESPONSE_TTL_MS,
  RESPONSES_DIR,
  readResponse,
  responsePath,
  sweepResponses,
  writeResponse,
} from './cache/index';
export { toBrandDeps } from './deps';
export { canonicalJson, sha256Hex } from './hash';
export {
  CEREBRAS_BASE_URL,
  CEREBRAS_CLIENT_ID,
  CEREBRAS_MODEL,
  type CerebrasClientOptions,
  checkBaseUrl,
  createCerebrasClient,
  FREE_TIER_CONTEXT_TOKENS,
} from './model/cerebras';
export {
  estimateRequestTokens,
  estimateTokens,
  type JsonRequest,
  type JsonResponse,
  type ModelClient,
} from './model/client';
export { FIXTURE_MISS_MESSAGE } from './model/errors';
export {
  createFixtureClient,
  DEFAULT_FIXTURES_DIR,
  type FixtureFiles,
  type FixtureMode,
  type ModelFixture,
} from './model/fixtures';
export {
  CACHED_INPUT_USD_PER_MTOK,
  estimateCostUsd,
  INPUT_USD_PER_MTOK,
  OUTPUT_USD_PER_MTOK,
  PRICE,
} from './model/pricing';
export {
  DEVELOPER_LIMITS,
  FREE_TRIAL_LIMITS,
  type RateLimits,
  TOTAL_DEADLINE_MS,
} from './model/rate-limiter';
export {
  checkPrompt,
  MAX_MODEL_CALLS,
  MAX_REPAIR_ROUNDS,
  PROMPT_MAX_CHARS,
  redactSecrets,
  STEP_BUDGETS,
} from './pipeline';
export {
  brandPromptView,
  buildPlanUser,
  buildRefineUser,
  buildRepairUser,
  buildWriteUser,
  PATCH_RULES,
  PLAN_SYSTEM,
  SYSTEM_CORE,
  SYSTEM_FULL,
  wireJson,
} from './prompts/index';
export { PROMPT_VERSION } from './prompts/version';
export * from './types';

export function generateTemplate(
  input: GenerateInput,
  deps: EngineDeps,
): Promise<GenerateResult> {
  return runGenerate(input, deps);
}

export function refineTemplate(
  _input: RefineInput,
  _deps: EngineDeps,
): Promise<GenerateResult> {
  return Promise.reject(new NotImplementedError('refineTemplate'));
}

export function extractBrandKit(
  input: BrandInput,
  deps: BrandDeps,
): Promise<BrandResult> {
  return runBrandExtraction(input, deps);
}

export function saveSession(
  _templateId: string,
  _session: Session,
  _deps: Pick<EngineDeps, 'store' | 'clock'>,
): Promise<void> {
  return Promise.reject(new NotImplementedError('saveSession'));
}

export function addCorrection(
  _text: string,
  _scope: string,
  _deps: Pick<EngineDeps, 'store' | 'clock'>,
): Promise<void> {
  return Promise.reject(new NotImplementedError('addCorrection'));
}
