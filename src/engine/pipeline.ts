import { autofix } from './ast/autofix';
import { replaceExampleBrand } from './ast/example-brand';
import { applyPatch, isAstPatch } from './ast/patch';
import {
  AST_PATCH_SCHEMA,
  AST_PATCH_SCHEMA_NAME,
  EMAIL_AST_SCHEMA,
  EMAIL_AST_SCHEMA_NAME,
  EMAIL_PLAN_SCHEMA,
  EMAIL_PLAN_SCHEMA_NAME,
  fromWire,
  toWire,
} from './ast/schema';
import type { AstContext } from './ast/types';
import { checkShape, errorCount, validateAst } from './ast/validate';
import { collectUsedKeys } from './ast/variables';
import { extractBrandKit } from './brand/extract';
import { originKey } from './brand/ssrf';
import { inflight } from './cache/inflight';
import { brandViewHash, l4Key } from './cache/keys';
import {
  readResponse,
  removeResponse,
  sweepResponses,
  writeResponse,
} from './cache/responses';
import { toBrandDeps } from './deps';
import { designReport } from './design/rubric';
import { canonicalJson, sha256Hex } from './hash';
import { type LintResult, runLint } from './lint/run';
import {
  applyDefaults,
  type PreferencesDefaults,
  preferencesFor,
  preferencesKey,
  readPreferences,
} from './memory/preferences';
import { readSession, sessionNotFound, withLogEntry } from './memory/session';
import type { JsonRequest } from './model/client';
import { estimateTokens } from './model/client';
import { estimateCostUsd } from './model/pricing';
import { TOTAL_DEADLINE_MS } from './model/rate-limiter';
import { buildPlanUser, normalizePlan, PLAN_SYSTEM } from './prompts/plan';
import { buildRefineUser } from './prompts/refine';
import { buildRepairUser, repairIssues } from './prompts/repair';
import { SYSTEM_CORE, SYSTEM_FULL } from './prompts/system';
import { PROMPT_VERSION } from './prompts/version';
import {
  allowedUrls,
  brandPromptView,
  buildWriteUser,
  pageExcerpts,
  promptUrls,
  siteAllowedUrls,
} from './prompts/write';
import { redactSecrets } from './redact';
import { type RenderResult, renderEmail } from './render/index';
import {
  AST_SCHEMA_VERSION,
  type AstPatch,
  type BrandKit,
  EMAIL_TYPES,
  type EmailAst,
  type EngineDeps,
  EngineError,
  type EngineEvent,
  type GenerateInput,
  type GenerateResult,
  type Issue,
  type ModelStep,
  type Plan,
  type ReasoningEffort,
  type RefineInput,
  type Report,
  type ReportLintEntry,
  type Session,
  type StepUsage,
  type TemplateVariable,
  type Usage,
  type WireAst,
} from './types';

export {
  MANY_EMAILS_WARNING_AT,
  passesLuhn,
  REDACTED,
  redactSecrets,
} from './redact';

export const PROMPT_MAX_CHARS = 4000;
export const MAX_MODEL_CALLS = 4;
export const MAX_REPAIR_ROUNDS = 2;

export interface StepBudget {
  inputCap: number;
  maxCompletionTokens: number;
  temperature: number;
  timeoutMs: number;
}

export const STEP_BUDGETS = {
  plan: {
    inputCap: 2000,
    maxCompletionTokens: 800,
    temperature: 0,
    timeoutMs: 20_000,
  },
  write: {
    inputCap: 8000,
    maxCompletionTokens: 4000,
    temperature: 0.3,
    timeoutMs: 60_000,
  },
  writeMedium: {
    inputCap: 8000,
    maxCompletionTokens: 5500,
    temperature: 0.3,
    timeoutMs: 60_000,
  },
  repairPatch: {
    inputCap: 4000,
    maxCompletionTokens: 1500,
    temperature: 0,
    timeoutMs: 30_000,
  },
  repairRewrite: {
    inputCap: 4000,
    maxCompletionTokens: 4000,
    temperature: 0,
    timeoutMs: 45_000,
  },
  refine: {
    inputCap: 4000,
    maxCompletionTokens: 1500,
    temperature: 0,
    timeoutMs: 30_000,
  },
} as const satisfies Record<string, StepBudget>;

export const REFINE_RULE = 'REFINE';
export const REFINE_MESSAGE_MAX = 300;
export const REFINE_NO_CHANGE_MESSAGE = 'The model returned no change.';

export const RETRY_LINES = {
  tool_call:
    'You are hallucinating a tool call. There are no tools. Return only the JSON object.',
  length: 'Be brief. Use at most 9 blocks.',
  parse: 'Return only one JSON object that matches the schema.',
} as const;

export const checkPrompt = (prompt: string): string => {
  const trimmed = typeof prompt === 'string' ? prompt.trim() : '';
  if (trimmed === '') {
    throw new EngineError(
      'missing_prompt',
      'Missing prompt. Pass it as the first argument, or pass "-" to read it from stdin.',
    );
  }
  if (trimmed.length > PROMPT_MAX_CHARS) {
    throw new EngineError(
      'prompt_too_long',
      `Prompt is ${trimmed.length} characters. The maximum is ${PROMPT_MAX_CHARS}.`,
      { details: { length: trimmed.length } },
    );
  }
  return trimmed;
};

interface RunState {
  deps: EngineDeps;
  steps: StepUsage[];
  deadline: number | undefined;
}

const emit = (deps: EngineDeps, event: EngineEvent): void => {
  deps.onEvent?.(event);
};

const throwIfAborted = (deps: EngineDeps): void => {
  if (deps.signal?.aborted) {
    throw deps.signal.reason;
  }
};

const invalidUsage = (
  step: ModelStep,
  error: EngineError,
): StepUsage | undefined => {
  if (error.details?.counted !== true) {
    return undefined;
  }
  const number = (key: string): number => {
    const value = error.details?.[key];
    return typeof value === 'number' ? value : 0;
  };
  return {
    step,
    inputTokens: number('inputTokens'),
    cachedInputTokens: number('cachedInputTokens'),
    outputTokens: number('outputTokens'),
    latencyMs: 0,
  };
};

const limitReached = (): EngineError =>
  new EngineError(
    'ai_invalid_output',
    `The model output did not match the email schema within ${MAX_MODEL_CALLS} model calls.`,
    { details: { reason: 'call_limit' } },
  );

interface CallSpec<T> {
  step: ModelStep;
  system: string;
  user: string;
  schemaName: JsonRequest['schemaName'];
  schema: object;
  budget: StepBudget;
  reasoningEffort: ReasoningEffort;
  retryInvalid: boolean;
  check?: (value: T) => boolean;
}

const callModel = async <T>(state: RunState, spec: CallSpec<T>): Promise<T> => {
  const { deps } = state;
  let user = spec.user;
  let reasoningEffort = spec.reasoningEffort;
  let retried = false;
  for (;;) {
    throwIfAborted(deps);
    if (state.steps.length >= MAX_MODEL_CALLS) {
      throw limitReached();
    }
    const now = deps.clock.now();
    state.deadline ??= now + TOTAL_DEADLINE_MS;
    const remaining = state.deadline - now;
    if (remaining <= 0) {
      throw new EngineError(
        'ai_timeout',
        `The model steps did not finish in ${Math.round(TOTAL_DEADLINE_MS / 1000)} s.`,
        {
          retryable: true,
          details: { timeoutSeconds: Math.round(TOTAL_DEADLINE_MS / 1000) },
        },
      );
    }
    let failure: EngineError;
    try {
      const response = await deps.model.generateJson<T>({
        step: spec.step,
        system: spec.system,
        user,
        schemaName: spec.schemaName,
        schema: spec.schema,
        maxCompletionTokens: spec.budget.maxCompletionTokens,
        reasoningEffort,
        temperature: spec.budget.temperature,
        timeoutMs: Math.min(spec.budget.timeoutMs, remaining),
        ...(deps.signal ? { signal: deps.signal } : {}),
      });
      state.steps.push({ ...response.usage, step: spec.step });
      if (!spec.check || spec.check(response.value)) {
        return response.value;
      }
      failure = new EngineError(
        'ai_invalid_output',
        `Cerebras returned output that is not usable in step ${spec.step} (parse).`,
        { retryable: true, details: { step: spec.step, reason: 'parse' } },
      );
    } catch (err) {
      if (!(err instanceof EngineError) || err.code !== 'ai_invalid_output') {
        throw err;
      }
      const usage = invalidUsage(spec.step, err);
      if (usage) {
        state.steps.push(usage);
      }
      failure = err;
    }
    if (
      !spec.retryInvalid ||
      retried ||
      state.steps.length >= MAX_MODEL_CALLS
    ) {
      throw failure;
    }
    retried = true;
    const reason = failure.details?.reason;
    const line =
      reason === 'tool_call' || reason === 'length'
        ? RETRY_LINES[reason]
        : RETRY_LINES.parse;
    if (reason === 'length') {
      reasoningEffort = 'low';
    }
    user = `${user}\n${line}`;
  }
};

const fitsCap = (system: string, user: string, cap: number): boolean =>
  estimateTokens(system + user) <= cap;

export const inputTooLargeError = (step: ModelStep): EngineError =>
  new EngineError(
    'prompt_too_long',
    `The prompt does not fit the input limit of step ${step}. Shorten the prompt.`,
    { details: { step } },
  );

export const fitRequest = (
  step: ModelStep,
  system: string,
  cap: number,
  request: string,
  build: (request: string) => string,
): string => {
  const full = build(request);
  if (fitsCap(system, full, cap)) {
    return full;
  }
  let low = 0;
  let high = request.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fitsCap(system, build(request.slice(0, middle).trimEnd()), cap)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const cut = request.slice(0, low).trimEnd();
  const user = build(cut);
  if (cut === '' || !fitsCap(system, user, cap)) {
    throw inputTooLargeError(step);
  }
  return user;
};

const isPlanShape = (value: unknown): boolean =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isWireShape = (value: unknown): boolean =>
  checkShape(value, 'wire').length === 0;

const isPatchShape = (value: unknown): boolean => isAstPatch(value);

const PHASE_ONE_TWO = /^[SA]\d{2}$/;

interface Evaluation {
  ast: EmailAst;
  fixes: Report['autoFixes'];
  issues: Issue[];
  repairable: Issue[];
  render?: RenderResult;
  lint?: LintResult[];
}

const lintToIssues = (
  lint: LintResult[],
): { issues: Issue[]; repairable: Issue[] } => {
  const issues: Issue[] = [];
  const repairable: Issue[] = [];
  for (const result of lint) {
    for (const entry of result.issues) {
      if (entry.severity !== 'error' && entry.severity !== 'warn') {
        continue;
      }
      const issue: Issue = {
        path:
          entry.blockIndex === undefined ? '' : `/blocks/${entry.blockIndex}`,
        rule: result.id,
        message: entry.detail,
        severity: entry.severity,
      };
      issues.push(issue);
      if (result.fix === 'model') {
        repairable.push(issue);
      }
    }
  }
  return { issues, repairable };
};

const evaluate = async (
  candidate: EmailAst,
  ctx: AstContext,
): Promise<Evaluation> => {
  const branded = replaceExampleBrand(candidate, ctx.brand);
  const fixed = autofix(branded.ast, ctx);
  fixed.fixes.unshift(...branded.fixes);
  const checks = [...fixed.issues, ...validateAst(fixed.value, ctx)];
  const blocking = checks.some(
    (entry) => entry.severity === 'error' && PHASE_ONE_TWO.test(entry.rule),
  );
  if (blocking) {
    return {
      ast: fixed.value,
      fixes: fixed.fixes,
      issues: checks,
      repairable: [...checks],
    };
  }
  const render = await renderEmail(fixed.value, ctx.brand);
  const lint = runLint(render.html, fixed.value, ctx.brand, render.resolved, {
    markedHtml: render.markedHtml,
    text: render.text,
    legalClass: ctx.legalClass,
  });
  const fromLint = lintToIssues(lint);
  return {
    ast: fixed.value,
    fixes: fixed.fixes,
    issues: [...checks, ...fromLint.issues],
    repairable: [...checks, ...fromLint.repairable],
    render,
    lint,
  };
};

const warningCount = (issues: Issue[]): number =>
  issues.filter((entry) => entry.severity === 'warn').length;

const better = (next: Evaluation, best: Evaluation): boolean => {
  const a = errorCount(next.issues);
  const b = errorCount(best.issues);
  if (a !== b) {
    return a < b;
  }
  return warningCount(next.issues) <= warningCount(best.issues);
};

const repairableErrors = (evaluation: Evaluation): Issue[] =>
  evaluation.repairable.filter((entry) => entry.severity === 'error');

const WHOLE_PATHS = new Set(['', '/blocks']);

const covers = (errorPath: string, path: string): boolean =>
  path === errorPath ||
  path.startsWith(`${errorPath}/`) ||
  errorPath.startsWith(`${path}/`);

export const patchAllowed = (patch: AstPatch, issues: Issue[]): boolean => {
  const paths = issues.map((entry) => entry.path);
  const whole = paths.some((path) => WHOLE_PATHS.has(path));
  return patch.ops.every((op) => {
    if (op.op !== 'replace' && whole) {
      return true;
    }
    const targets = op.op === 'move' ? [op.from, op.path] : [op.path];
    return targets.every((target) =>
      paths.some((path) => !WHOLE_PATHS.has(path) && covers(path, target)),
    );
  });
};

const astContext = (
  plan: Plan,
  brandKit: BrandKit,
  approvedDomains: string[],
  flagVariables: TemplateVariable[],
): AstContext => ({
  type: plan.type,
  legalClass: plan.legalClass,
  language: plan.language,
  brand: brandKit,
  approvedDomains,
  flagVariables,
});

const emitValidate = (
  deps: EngineDeps,
  round: 0 | 1 | 2,
  evaluation: Evaluation,
): void => {
  emit(deps, {
    type: 'validate:done',
    round,
    errors: errorCount(evaluation.issues),
    warnings: warningCount(evaluation.issues),
    autoFixes: evaluation.fixes.length,
  });
};

const buildUsage = (modelId: string, steps: StepUsage[]): Usage => ({
  model: modelId,
  calls: steps.length,
  inputTokens: steps.reduce((sum, step) => sum + step.inputTokens, 0),
  cachedInputTokens: steps.reduce(
    (sum, step) => sum + step.cachedInputTokens,
    0,
  ),
  outputTokens: steps.reduce((sum, step) => sum + step.outputTokens, 0),
  costUsd: estimateCostUsd(steps),
  steps,
});

const lintEntries = (lint: LintResult[] | undefined): ReportLintEntry[] =>
  (lint ?? []).map((entry) => ({
    id: entry.id,
    severity: entry.severity,
    status: entry.status,
    fixedByCode: entry.fixedByCode,
    detail: entry.detail,
  }));

const originKeyOf = (brandKit: BrandKit): string | null => {
  const url = brandKit.site.url.value;
  if (!url) {
    return null;
  }
  try {
    return originKey(new URL(url));
  } catch {
    return null;
  }
};

interface ModelRun {
  plan: Plan;
  best: Evaluation;
  rounds: number;
}

interface RepairContext {
  ctx: AstContext;
  plan: Plan;
  flagVariables: TemplateVariable[];
  urls: string[];
}

const repairLoop = async (
  state: RunState,
  start: Evaluation,
  repair: RepairContext,
): Promise<{ best: Evaluation; rounds: number }> => {
  const { deps } = state;
  const { ctx, plan, flagVariables, urls } = repair;
  let best = start;
  let rounds = 0;
  while (
    repairableErrors(best).length > 0 &&
    rounds < MAX_REPAIR_ROUNDS &&
    state.steps.length < MAX_MODEL_CALLS
  ) {
    rounds += 1;
    const round = rounds as 1 | 2;
    emit(deps, {
      type: 'repair:start',
      round,
      errors: errorCount(best.issues),
    });
    const sent = repairIssues([
      ...repairableErrors(best),
      ...best.issues.filter((entry) => entry.severity === 'warn'),
    ]);
    const repairInput = {
      ast: best.ast,
      issues: sent,
      allowedUrls: urls,
      variables: collectUsedKeys(best.ast),
      round,
    };
    const budget =
      round === 1 ? STEP_BUDGETS.repairPatch : STEP_BUDGETS.repairRewrite;
    let repairUser = buildRepairUser(repairInput);
    if (!fitsCap(SYSTEM_CORE, repairUser, budget.inputCap)) {
      repairUser = buildRepairUser({
        ...repairInput,
        issues: sent.filter((entry) => entry.severity === 'error'),
      });
    }
    let next: Evaluation | undefined;
    let applied = false;
    try {
      if (round === 1) {
        const patch = await callModel<AstPatch>(state, {
          step: 'repair',
          system: SYSTEM_CORE,
          user: repairUser,
          schemaName: AST_PATCH_SCHEMA_NAME,
          schema: AST_PATCH_SCHEMA,
          budget,
          reasoningEffort: 'low',
          retryInvalid: false,
          check: isPatchShape,
        });
        if (patchAllowed(patch, sent)) {
          const patched = applyPatch(best.ast, patch);
          if (patched.ok) {
            next = await evaluate(patched.ast, ctx);
            applied = true;
          }
        }
      } else {
        const rewrite = await callModel<WireAst>(state, {
          step: 'repair',
          system: SYSTEM_CORE,
          user: repairUser,
          schemaName: EMAIL_AST_SCHEMA_NAME,
          schema: EMAIL_AST_SCHEMA,
          budget,
          reasoningEffort: 'low',
          retryInvalid: false,
          check: isWireShape,
        });
        next = await evaluate(fromWire(rewrite, plan, flagVariables), ctx);
        applied = true;
      }
    } catch (err) {
      if (!(err instanceof EngineError) || err.code !== 'ai_invalid_output') {
        throw err;
      }
    }
    emit(deps, {
      type: 'repair:done',
      round,
      mode: round === 1 ? 'patch' : 'rewrite',
      applied,
    });
    if (next && better(next, best)) {
      best = { ...next, fixes: [...best.fixes, ...next.fixes] };
    }
    throwIfAborted(deps);
    emitValidate(deps, round, best);
  }
  return { best, rounds };
};

const runModelSteps = async (
  state: RunState,
  ctxBase: {
    input: GenerateInput;
    prompt: string;
    brandKit: BrandKit;
    approvedDomains: string[];
    preferences: string[];
    defaults: PreferencesDefaults;
    reasoningEffort: ReasoningEffort;
  },
): Promise<ModelRun> => {
  const { deps } = state;
  const { input, prompt, brandKit, approvedDomains } = ctxBase;
  const flagVariables = input.variables ?? [];
  const view = brandPromptView(brandKit);

  const planUser = fitRequest(
    'plan',
    PLAN_SYSTEM,
    STEP_BUDGETS.plan.inputCap,
    prompt,
    (request) =>
      buildPlanUser({
        brandName: view.name,
        brandLanguage: view.language,
        fixedType: input.type,
        declaredVariables: flagVariables,
        request,
      }),
  );
  const rawPlan = await callModel<Plan>(state, {
    step: 'plan',
    system: PLAN_SYSTEM,
    user: planUser,
    schemaName: EMAIL_PLAN_SCHEMA_NAME,
    schema: EMAIL_PLAN_SCHEMA,
    budget: STEP_BUDGETS.plan,
    reasoningEffort: 'low',
    retryInvalid: true,
    check: isPlanShape,
  });
  const plan = applyDefaults(
    normalizePlan(rawPlan, {
      typeOverride: input.type,
      brandLanguage: view.language,
      flagVariables,
    }),
    ctxBase.defaults,
  );
  emit(deps, {
    type: 'plan:done',
    emailType: plan.type,
    variables: plan.variables.length,
    cache: 'miss',
  });

  const urls = allowedUrls(brandKit, prompt);
  const writeInput = {
    brand: view,
    allowedUrls: urls,
    pageText: pageExcerpts(brandKit),
    preferences: ctxBase.preferences,
    type: plan.type,
    plan,
    request: prompt,
  };
  const writeBudget =
    ctxBase.reasoningEffort === 'medium'
      ? STEP_BUDGETS.writeMedium
      : STEP_BUDGETS.write;
  let writeUser = buildWriteUser(writeInput);
  if (!fitsCap(SYSTEM_FULL, writeUser, writeBudget.inputCap)) {
    writeUser = buildWriteUser({ ...writeInput, includePageText: false });
  }
  if (!fitsCap(SYSTEM_FULL, writeUser, writeBudget.inputCap)) {
    writeUser = fitRequest(
      'write',
      SYSTEM_FULL,
      writeBudget.inputCap,
      prompt,
      (request) =>
        buildWriteUser({
          ...writeInput,
          request,
          includePageText: false,
          maxPreferences: 0,
        }),
    );
  }
  const wire = await callModel<WireAst>(state, {
    step: 'write',
    system: SYSTEM_FULL,
    user: writeUser,
    schemaName: EMAIL_AST_SCHEMA_NAME,
    schema: EMAIL_AST_SCHEMA,
    budget: writeBudget,
    reasoningEffort: ctxBase.reasoningEffort,
    retryInvalid: true,
    check: isWireShape,
  });
  const ctx = astContext(plan, brandKit, approvedDomains, flagVariables);
  const fromWireFixes: Report['autoFixes'] = [];
  let best = await evaluate(
    fromWire(wire, plan, flagVariables, fromWireFixes),
    ctx,
  );
  best = { ...best, fixes: [...fromWireFixes, ...best.fixes] };
  emit(deps, {
    type: 'write:done',
    blocks: best.ast.blocks.length,
    cache: 'miss',
  });
  throwIfAborted(deps);
  emitValidate(deps, 0, best);

  const repaired = await repairLoop(state, best, {
    ctx,
    plan,
    flagVariables,
    urls,
  });
  return { plan, best: repaired.best, rounds: repaired.rounds };
};

const isEmailType = (value: unknown): value is Plan['type'] =>
  (EMAIL_TYPES as readonly unknown[]).includes(value);

const readCachedResponse = async (
  deps: EngineDeps,
  key: string,
  ctx: {
    input: GenerateInput;
    brandKit: BrandKit;
    approvedDomains: string[];
    brandLanguage: string;
    defaults: PreferencesDefaults;
  },
): Promise<{ plan: Plan; best: Evaluation } | undefined> => {
  try {
    const entry = await readResponse(deps.store, key, deps.clock.now());
    if (!entry) {
      return undefined;
    }
    const raw = entry.plan as unknown;
    const usable =
      raw !== null &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      isEmailType((raw as Plan).type) &&
      checkShape(entry.ast, 'stored').length === 0 &&
      entry.ast.type === (raw as Plan).type;
    if (usable) {
      const plan = applyDefaults(
        normalizePlan(raw as Plan, {
          typeOverride: ctx.input.type,
          brandLanguage: ctx.brandLanguage,
          flagVariables: ctx.input.variables ?? [],
        }),
        ctx.defaults,
      );
      if (plan.type === entry.ast.type) {
        const best = await evaluate(
          entry.ast,
          astContext(
            plan,
            ctx.brandKit,
            ctx.approvedDomains,
            ctx.input.variables ?? [],
          ),
        );
        if (errorCount(best.issues) === 0) {
          return { plan, best };
        }
      }
    }
  } catch {
    if (deps.signal?.aborted) {
      throw deps.signal.reason;
    }
  }
  await removeResponse(deps.store, key);
  return undefined;
};

const reportError = (deps: EngineDeps, err: unknown): void => {
  if (err instanceof EngineError && !deps.signal?.aborted) {
    emit(deps, { type: 'error', code: err.code, message: err.message });
  }
};

export const runGenerate = async (
  input: GenerateInput,
  deps: EngineDeps,
): Promise<GenerateResult> => {
  try {
    return await generate(input, deps);
  } catch (err) {
    reportError(deps, err);
    throw err;
  }
};

export const runRefine = async (
  input: RefineInput,
  deps: EngineDeps,
): Promise<GenerateResult> => {
  try {
    return await refine(input, deps);
  } catch (err) {
    reportError(deps, err);
    throw err;
  }
};

interface FinishInput {
  deps: EngineDeps;
  plan: Plan;
  best: Evaluation;
  brandKit: BrandKit;
  approvedDomains: string[];
  flagVariables: TemplateVariable[];
  warnings: string[];
  cache: Report['cache'];
  rounds: number;
  usage: Usage;
  message?: string;
}

const finishReport = (
  input: FinishInput,
): { status: Report['status']; report: Report; render?: RenderResult } => {
  const { deps, plan, best, brandKit } = input;
  const status = errorCount(best.issues) === 0 ? 'ok' : 'validation_failed';
  const render = best.render;
  if (render) {
    emit(deps, {
      type: 'render:done',
      htmlBytes: new TextEncoder().encode(render.html).length,
    });
  }
  const ctx = astContext(
    plan,
    brandKit,
    input.approvedDomains,
    input.flagVariables,
  );
  const lint = lintEntries(best.lint);
  const design = designReport(
    best.ast,
    ctx,
    best.fixes,
    best.issues,
    lint.map((entry) => ({ id: entry.id, status: entry.status })),
  );
  const report: Report = {
    status,
    issues: best.issues,
    autoFixes: best.fixes,
    warnings: Array.from(new Set(input.warnings)),
    cache: input.cache,
    repairRounds: input.rounds,
    usage: input.usage,
    ...(input.message ? { message: input.message } : {}),
    blocks: design.blocks,
    rules: design.rules,
    rubric: design.rubric,
    lint,
    manualReview: design.manualReview,
  };
  return { status, report, ...(render ? { render } : {}) };
};

const unique = (values: string[]): string[] => Array.from(new Set(values));

const urlHosts = (text: string): string[] =>
  promptUrls(text).map((url) => new URL(url).hostname);

const generate = async (
  input: GenerateInput,
  deps: EngineDeps,
): Promise<GenerateResult> => {
  const checked = checkPrompt(input.prompt);
  const redaction = redactSecrets(checked);
  const prompt = redaction.text;
  const warnings: string[] = [...redaction.warnings];
  const reasoningEffort: ReasoningEffort = input.reasoningEffort ?? 'low';
  throwIfAborted(deps);

  let brandKit: BrandKit;
  let brandCache: Report['cache']['brandKit'];
  if (input.brandKit) {
    brandKit = input.brandKit;
    brandCache = brandKit.site.url.value ? 'hit' : 'none';
  } else {
    const result = await extractBrandKit(
      {
        ...(input.url ? { url: input.url } : {}),
        overrides: {},
        noCache: input.noCache ?? false,
        refreshBrand: input.refreshBrand ?? false,
      },
      toBrandDeps(deps),
    );
    brandKit = result.kit;
    brandCache = input.url ? (result.fromCache ? 'hit' : 'miss') : 'none';
    if (result.blocked) {
      warnings.push(result.blocked.code);
    }
    if (input.url && result.level !== 'high') {
      warnings.push(`brand_level_${result.level}`);
    }
  }
  throwIfAborted(deps);

  const approvedDomains = unique([
    ...(input.approvedDomains ?? []),
    ...urlHosts(prompt),
  ]);
  const prefs = await readPreferences(deps.store);
  const preferences = preferencesFor(prefs, originKeyOf(brandKit));
  const view = brandPromptView(brandKit);
  const viewHash = brandViewHash(
    view,
    siteAllowedUrls(brandKit),
    pageExcerpts(brandKit),
  );
  const key = l4Key({
    modelId: deps.model.id,
    promptVersion: PROMPT_VERSION,
    astSchemaVersion: AST_SCHEMA_VERSION,
    brandKitHash: viewHash,
    prompt,
    typeOverride: input.type,
    reasoningEffort,
    variables: input.variables ?? [],
    preferencesHash: preferencesKey(preferences, prefs.defaults),
  });

  const state: RunState = { deps, steps: [], deadline: undefined };
  let responseCache: Report['cache']['response'] = 'skipped';
  let plan: Plan | undefined;
  let best: Evaluation | undefined;
  let rounds = 0;

  const emitCached = (cached: { plan: Plan; best: Evaluation }) => {
    emit(deps, {
      type: 'plan:done',
      emailType: cached.plan.type,
      variables: cached.plan.variables.length,
      cache: 'hit',
    });
    emit(deps, {
      type: 'write:done',
      blocks: cached.best.ast.blocks.length,
      cache: 'hit',
    });
    emitValidate(deps, 0, cached.best);
  };

  if (!input.noCache) {
    const cached = await readCachedResponse(deps, key, {
      input,
      brandKit,
      approvedDomains,
      brandLanguage: view.language,
      defaults: prefs.defaults,
    });
    throwIfAborted(deps);
    if (cached) {
      plan = cached.plan;
      best = cached.best;
      responseCache = 'hit';
      emitCached(cached);
    }
  }

  if (!plan || !best) {
    responseCache = input.noCache ? 'skipped' : 'miss';
    const leaderEvents = (event: EngineEvent) => {
      if (!deps.signal?.aborted) {
        deps.onEvent?.(event);
      }
    };
    const joined = inflight.join(
      key,
      (signal) =>
        runModelSteps(
          {
            ...state,
            deps: { ...deps, signal, onEvent: leaderEvents },
          },
          {
            input,
            prompt,
            brandKit,
            approvedDomains,
            preferences,
            defaults: prefs.defaults,
            reasoningEffort,
          },
        ),
      deps.signal,
    );
    const run = await joined.promise;
    plan = run.plan;
    best = run.best;
    if (joined.leader) {
      rounds = run.rounds;
    } else {
      responseCache = 'inflight';
      emitCached(run);
    }
  }
  throwIfAborted(deps);

  const usage = buildUsage(deps.model.id, state.steps);
  const { status, report, render } = finishReport({
    deps,
    plan,
    best,
    brandKit,
    approvedDomains,
    flagVariables: input.variables ?? [],
    warnings,
    cache: { brandKit: brandCache, response: responseCache },
    rounds,
    usage,
  });

  const now = deps.clock.now();
  if (
    status === 'ok' &&
    (responseCache === 'miss' || responseCache === 'skipped')
  ) {
    throwIfAborted(deps);
    await writeResponse(
      deps.store,
      {
        key,
        promptVersion: PROMPT_VERSION,
        model: deps.model.id,
        plan,
        ast: best.ast,
        usage,
      },
      now,
    );
    await sweepResponses(deps.store, now);
  }

  const iso = new Date(now).toISOString();
  const session: Session = {
    schemaVersion: 1,
    templateId: '',
    createdAt: iso,
    updatedAt: iso,
    originKey: originKeyOf(brandKit),
    brandKitHash: viewHash,
    promptVersion: PROMPT_VERSION,
    model: deps.model.id,
    promptSha256: sha256Hex(canonicalJson(prompt)),
    plan,
    ast: best.ast,
    approvedDomains,
    log: [],
  };

  emit(deps, { type: 'done', status, usage });
  return {
    status,
    ast: best.ast,
    plan,
    brandKit,
    html: render?.html ?? '',
    text: render?.text ?? '',
    tsx: render?.tsx ?? '',
    report,
    usage,
    session,
  };
};

const BRAND_GROUPS = [
  'site',
  'colors',
  'typography',
  'shape',
  'logo',
  'voice',
  'legal',
  'social',
  'warnings',
] as const;

export const isFullBrandKit = (value: Partial<BrandKit>): value is BrandKit =>
  BRAND_GROUPS.every(
    (group) => value[group] !== null && typeof value[group] === 'object',
  );

export const mergeBrandKit = (
  base: BrandKit,
  partial: Partial<BrandKit>,
): BrandKit => {
  const merged = { ...base } as Record<string, unknown>;
  for (const group of BRAND_GROUPS) {
    const value = partial[group];
    if (value !== null && typeof value === 'object') {
      merged[group] = { ...(base[group] as object), ...value };
    }
  }
  return merged as BrandKit;
};

const refineBrandKit = async (
  session: Session,
  input: RefineInput,
  deps: EngineDeps,
  warnings: string[],
): Promise<{ brandKit: BrandKit; cache: Report['cache']['brandKit'] }> => {
  if (input.brandKit && isFullBrandKit(input.brandKit)) {
    return {
      brandKit: input.brandKit,
      cache: input.brandKit.site.url.value ? 'hit' : 'none',
    };
  }
  const overrides = session.brandOverrides ?? {};
  const brandDeps = toBrandDeps(deps);
  let kit: BrandKit;
  let cache: Report['cache']['brandKit'] = 'none';
  try {
    const result = await extractBrandKit(
      {
        ...(session.url ? { url: session.url } : {}),
        overrides,
        noCache: false,
        refreshBrand: input.refreshBrand ?? false,
      },
      brandDeps,
    );
    kit = result.kit;
    if (session.url) {
      cache = result.fromCache ? 'hit' : 'miss';
    }
    if (result.blocked) {
      warnings.push('source_blocked');
    }
  } catch (err) {
    if (deps.signal?.aborted || !(err instanceof EngineError)) {
      throw err;
    }
    const neutral = await extractBrandKit(
      { overrides, noCache: false, refreshBrand: false },
      brandDeps,
    );
    kit = neutral.kit;
    warnings.push('source_blocked');
  }
  return {
    brandKit: input.brandKit ? mergeBrandKit(kit, input.brandKit) : kit,
    cache,
  };
};

const astUrls = (ast: EmailAst): string[] => {
  const urls: string[] = [];
  for (const block of toWire(ast).blocks) {
    for (const href of [block.href, ...block.items.map((item) => item.href)]) {
      if (href.startsWith('https://')) {
        urls.push(href);
      }
    }
  }
  return urls;
};

export const changedPaths = (before: EmailAst, after: EmailAst): string[] => {
  const paths: string[] = [];
  if (before.subject !== after.subject) {
    paths.push('/subject');
  }
  if (before.preheader !== after.preheader) {
    paths.push('/preheader');
  }
  const length = Math.max(before.blocks.length, after.blocks.length);
  for (let index = 0; index < length; index += 1) {
    const a = before.blocks[index];
    const b = after.blocks[index];
    if (!a || !b || canonicalJson(a) !== canonicalJson(b)) {
      paths.push(`/blocks/${index}`);
    }
  }
  return paths;
};

const isPrintable = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code > 0x1f && code !== 0x7f && !(code >= 0x80 && code <= 0x9f);
};

export const cleanModelMessage = (message: string): string =>
  Array.from(message.normalize('NFC'))
    .filter(isPrintable)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, REFINE_MESSAGE_MAX);

const refine = async (
  input: RefineInput,
  deps: EngineDeps,
): Promise<GenerateResult> => {
  throwIfAborted(deps);
  const session = await readSession(
    deps.store,
    input.templateId,
    deps.clock.now(),
  );
  if (!session) {
    throw sessionNotFound(input.templateId);
  }
  const warnings: string[] = [];
  let request: string | undefined;
  if (input.request !== undefined) {
    const redaction = redactSecrets(checkPrompt(input.request));
    request = redaction.text;
    warnings.push(...redaction.warnings);
  }
  const brand = await refineBrandKit(session, input, deps, warnings);
  const { brandKit } = brand;
  throwIfAborted(deps);

  const plan = session.plan;
  const flagVariables: TemplateVariable[] = [];
  const approvedDomains = unique([
    ...session.approvedDomains,
    ...(input.approvedDomains ?? []),
    ...(request ? urlHosts(request) : []),
  ]);
  const ctx = astContext(plan, brandKit, approvedDomains, flagVariables);
  const state: RunState = { deps, steps: [], deadline: undefined };
  let best: Evaluation;
  let rounds = 0;
  let mode: Session['log'][number]['mode'] = 'render';
  let changed: string[] = [];
  let message: string | undefined;

  if (request === undefined) {
    best = await evaluate(session.ast, ctx);
    emitValidate(deps, 0, best);
  } else {
    const change = request;
    const prefs = await readPreferences(deps.store);
    const preferences = preferencesFor(
      prefs,
      originKeyOf(brandKit) ?? session.originKey,
    );
    const urls = unique([
      ...allowedUrls(brandKit, change),
      ...astUrls(session.ast),
    ]);
    const variables = collectUsedKeys(session.ast);
    const history = session.log
      .filter((entry) => entry.request !== '')
      .map((entry) => `turn ${entry.turn}: ${entry.request}`);
    const refineUser = fitRequest(
      'refine',
      SYSTEM_CORE,
      STEP_BUDGETS.refine.inputCap,
      change,
      (text) =>
        buildRefineUser({
          brand: brandPromptView(brandKit),
          allowedUrls: urls,
          preferences,
          ast: session.ast,
          variables,
          history,
          request: text,
        }),
    );
    const patch = await callModel<AstPatch>(state, {
      step: 'refine',
      system: SYSTEM_CORE,
      user: refineUser,
      schemaName: AST_PATCH_SCHEMA_NAME,
      schema: AST_PATCH_SCHEMA,
      budget: STEP_BUDGETS.refine,
      reasoningEffort: input.reasoningEffort ?? 'low',
      retryInvalid: true,
      check: isPatchShape,
    });
    const patched =
      patch.ops.length > 0 ? applyPatch(session.ast, patch) : null;
    if (!patched) {
      message = cleanModelMessage(patch.message) || REFINE_NO_CHANGE_MESSAGE;
      warnings.push('refine_no_change');
      mode = 'patch';
      best = await evaluate(session.ast, ctx);
    } else if (patched.ok) {
      mode = 'patch';
      changed = patched.changed;
      best = await evaluate(patched.ast, ctx);
    } else {
      mode = 'rewrite';
      const rewriteUser = fitRequest(
        'refine',
        SYSTEM_CORE,
        STEP_BUDGETS.repairRewrite.inputCap,
        change,
        (text) =>
          buildRepairUser({
            ast: session.ast,
            issues: [
              {
                path: '',
                rule: REFINE_RULE,
                message: text,
                severity: 'error',
              },
            ],
            allowedUrls: urls,
            variables,
            round: 2,
          }),
      );
      const wire = await callModel<WireAst>(state, {
        step: 'refine',
        system: SYSTEM_CORE,
        user: rewriteUser,
        schemaName: EMAIL_AST_SCHEMA_NAME,
        schema: EMAIL_AST_SCHEMA,
        budget: STEP_BUDGETS.repairRewrite,
        reasoningEffort: 'low',
        retryInvalid: false,
        check: isWireShape,
      });
      best = await evaluate(fromWire(wire, plan, flagVariables), ctx);
    }
    throwIfAborted(deps);
    emitValidate(deps, 0, best);
    const candidateErrors = best.issues.filter(
      (entry) => entry.severity === 'error',
    );
    const repaired = await repairLoop(state, best, {
      ctx,
      plan,
      flagVariables,
      urls,
    });
    best = repaired.best;
    rounds = repaired.rounds;
    if (mode === 'rewrite' || rounds > 0) {
      changed = changedPaths(session.ast, best.ast);
    }
    if (
      !warnings.includes('refine_no_change') &&
      changedPaths(session.ast, best.ast).length === 0
    ) {
      changed = [];
      const first = candidateErrors[0];
      if (first) {
        warnings.push('refine_rejected');
        message = cleanModelMessage(
          `It did not pass the checks (${first.rule}: ${first.message}).`,
        );
      } else {
        warnings.push('refine_no_change');
        message = cleanModelMessage(patch.message) || REFINE_NO_CHANGE_MESSAGE;
      }
    }
  }
  throwIfAborted(deps);

  const usage = buildUsage(deps.model.id, state.steps);
  const { status, report, render } = finishReport({
    deps,
    plan,
    best,
    brandKit,
    approvedDomains,
    flagVariables,
    warnings,
    cache: { brandKit: brand.cache, response: 'skipped' },
    rounds,
    usage,
    ...(message ? { message } : {}),
  });

  const view = brandPromptView(brandKit);
  const next = withLogEntry(
    {
      ...session,
      originKey: originKeyOf(brandKit) ?? session.originKey,
      brandKitHash: brandViewHash(
        view,
        siteAllowedUrls(brandKit),
        pageExcerpts(brandKit),
      ),
      ast: best.ast,
      approvedDomains,
    },
    { request: request ?? '', mode, changed },
    new Date(deps.clock.now()).toISOString(),
  );

  emit(deps, { type: 'done', status, usage });
  return {
    status,
    ast: best.ast,
    plan,
    brandKit,
    html: render?.html ?? '',
    text: render?.text ?? '',
    tsx: render?.tsx ?? '',
    report,
    usage,
    session: next,
  };
};
