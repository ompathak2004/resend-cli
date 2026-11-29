import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as p from '@clack/prompts';
import { Command } from '@commander-js/extra-typings';
import type { Resend } from 'resend';
import {
  type BrandInput,
  type BrandResult,
  EMAIL_TYPES,
  type EmailType,
  type EngineDeps,
  EngineError,
  type EngineEvent,
  type GenerateResult,
  type Session,
  type SessionBrandOverrides,
  type TemplateVariable,
} from '../../engine/types';
import { openInBrowserOrLog, RESEND_URLS } from '../../lib/browser';
import { getCancelExitCode, setSigintHandler } from '../../lib/cli-exit';
import { type GlobalOpts, requireClient } from '../../lib/client';
import { readFile } from '../../lib/files';
import { buildHelpText } from '../../lib/help-text';
import { errorMessage, outputError, outputResult } from '../../lib/output';
import { cancelAndExit } from '../../lib/prompts';
import { createSpinner, withSpinner } from '../../lib/spinner';
import { isInteractive } from '../../lib/tty';
import { writeFileAtomic } from '../../lib/write-file-atomic';
import {
  ALLOWED_FONTS,
  brandHostOf,
  buildCreateCommand,
  checkGenerateVariables,
  deriveTemplateName,
  foreignLinkHosts,
  formatBrandSummary,
  lowConfidenceFields,
  matchFont,
  normalizeHexColor,
  normalizeUrlFlag,
  parseVariables,
  slugify,
  TEMPLATE_ID_PATTERN,
  usedVariableKeys,
} from './utils';

type Engine = typeof import('../../engine/index');
type AiRuntime = typeof import('../../lib/ai-runtime');
type Spinner = ReturnType<typeof createSpinner>;

export const PROMPT_MAX_LENGTH = 4000;
export const OUTPUT_FILE_MODE = 0o644;
export const MAX_SLUG_SUFFIX = 99;
export const COST_DECIMALS = 4;
export const PREVIOUS_TSX_FILE = 'template.prev.tsx';

export const OUTPUT_FILES = {
  tsx: 'template.tsx',
  html: 'template.html',
  text: 'template.txt',
  ast: 'ast.json',
  brand_kit: 'brand-kit.json',
  report: 'report.json',
} as const;

type FileKey = keyof typeof OUTPUT_FILES;

const ERROR_CODES = [
  'missing_prompt',
  'prompt_too_long',
  'invalid_url',
  'invalid_options',
  'stdin_read_error',
  'missing_ai_key',
  'auth_error',
  'url_blocked',
  'url_fetch_error',
  'robots_disallowed',
  'bot_wall',
  'brand_low_confidence',
  'ai_auth_error',
  'ai_quota_error',
  'ai_rate_limited',
  'ai_unavailable',
  'ai_timeout',
  'ai_invalid_output',
  'validation_failed',
  'confirmation_required',
  'session_not_found',
  'session_conflict',
  'file_write_error',
  'react_email_build_error',
  'react_email_render_error',
  'create_error',
  'update_error',
];

const BRAND_FLAG_HINT =
  'Pass --brand-color to set the brand by hand, or pass --yes to use a neutral theme.';

const WARNING_MESSAGES: Record<string, string> = {
  no_brand_source: 'No --url was given. The email uses a neutral theme.',
  source_blocked:
    'The website could not be read. The email uses a neutral theme and the flags you gave.',
  neutral_theme_used:
    'The brand could not be read reliably. The email uses a neutral theme.',
  brand_low_confidence:
    'The brand was read with low confidence. Check the brand kit.',
  logo_low_confidence:
    'The logo was found with low confidence. A text wordmark is the fallback.',
  link_domain_mismatch:
    'The email links to a host that is not the brand host. Check each link.',
  prompt_secret_redacted:
    'The prompt contained something that looks like a secret. It was replaced with [REDACTED] before the model call.',
  prompt_recipient_data:
    'The prompt contains several email addresses. Use variables for recipient data.',
  unused_variable:
    'A --var key is not used in the email. It was not sent to Resend.',
  session_not_saved:
    'The generation session could not be saved. --refine does not work for this template.',
  rule_not_saved: 'The rule could not be saved.',
  store_schema_newer:
    'The local AI data was written by a newer CLI version. Caches and sessions were not read or written.',
};

const REFINE_NO_CHANGE_HINT =
  'To change colours, fonts, or the logo, pass --brand-color, --logo-url, or --font.';

export interface GenerateFlags {
  url?: string;
  type?: string;
  name?: string;
  out?: string;
  create: boolean;
  open?: boolean;
  refine?: string;
  brandColor?: string;
  logoUrl?: string;
  font?: string;
  var?: string[];
  cache: boolean;
  refreshBrand?: boolean;
  reasoningEffort?: string;
  yes?: boolean;
}

interface CheckedFlags {
  url?: string;
  type?: EmailType;
  name?: string;
  out?: string;
  brandColor?: string;
  logoUrl?: string;
  font?: string;
  variables: TemplateVariable[];
  reasoningEffort: 'low' | 'medium';
}

const fail = (
  globalOpts: GlobalOpts,
  code: string,
  message: string,
  exitCode?: number,
): never =>
  outputError(
    { message, code },
    { json: globalOpts.json, ...(exitCode === undefined ? {} : { exitCode }) },
  );

const invalidUrl = (globalOpts: GlobalOpts, value: string): never =>
  fail(
    globalOpts,
    'invalid_url',
    `Invalid URL: ${value}. Use a full address such as https://acme.com.`,
  );

const conflict = (globalOpts: GlobalOpts, a: string, b: string): never =>
  fail(globalOpts, 'invalid_options', `Cannot use ${a} with ${b}.`);

export function checkFlags(
  opts: GenerateFlags,
  globalOpts: GlobalOpts,
): CheckedFlags {
  if (!opts.create && opts.open) {
    conflict(globalOpts, '--no-create', '--open');
  }
  if (opts.refine !== undefined) {
    if (opts.url !== undefined) {
      conflict(globalOpts, '--refine', '--url');
    }
    if (opts.type !== undefined) {
      conflict(globalOpts, '--refine', '--type');
    }
    if (opts.var !== undefined) {
      conflict(globalOpts, '--refine', '--var');
    }
    if (!TEMPLATE_ID_PATTERN.test(opts.refine)) {
      fail(
        globalOpts,
        'invalid_options',
        `Invalid --refine "${opts.refine}". Pass a template id (UUID), not an alias.`,
      );
    }
  }
  if (
    opts.refreshBrand &&
    opts.url === undefined &&
    opts.refine === undefined
  ) {
    fail(
      globalOpts,
      'invalid_options',
      '--refresh-brand needs --url or --refine.',
    );
  }
  const checked: CheckedFlags = { variables: [], reasoningEffort: 'low' };
  if (opts.url !== undefined) {
    const url = normalizeUrlFlag(opts.url);
    if (!url) {
      invalidUrl(globalOpts, opts.url);
    }
    checked.url = url as string;
  }
  if (opts.type !== undefined) {
    if (!(EMAIL_TYPES as readonly string[]).includes(opts.type)) {
      fail(
        globalOpts,
        'invalid_options',
        `Invalid --type "${opts.type}". Valid types: ${EMAIL_TYPES.join(', ')}.`,
      );
    }
    checked.type = opts.type as EmailType;
  }
  if (opts.name !== undefined) {
    const name = opts.name.trim();
    if (name === '') {
      fail(globalOpts, 'invalid_options', '--name must not be empty.');
    }
    checked.name = name;
  }
  if (opts.out !== undefined) {
    const out = resolve(opts.out);
    if (existsSync(out) && !statSync(out).isDirectory()) {
      fail(
        globalOpts,
        'invalid_options',
        `--out ${opts.out} is a file. Pass a folder.`,
      );
    }
    checked.out = out;
  }
  if (opts.brandColor !== undefined) {
    const color = normalizeHexColor(opts.brandColor);
    if (!color) {
      fail(
        globalOpts,
        'invalid_options',
        `Invalid --brand-color "${opts.brandColor}". Use a hex colour such as 0A5FFF or #0A5FFF, with no alpha value.`,
      );
    }
    checked.brandColor = color as string;
  }
  if (opts.logoUrl !== undefined) {
    const logo = normalizeUrlFlag(opts.logoUrl);
    if (!logo || !opts.logoUrl.trim().toLowerCase().startsWith('https://')) {
      invalidUrl(globalOpts, opts.logoUrl);
    }
    checked.logoUrl = logo as string;
  }
  if (opts.font !== undefined) {
    const font = matchFont(opts.font);
    if (!font) {
      fail(
        globalOpts,
        'invalid_options',
        `Invalid --font "${opts.font}". Allowed fonts: ${ALLOWED_FONTS.join(', ')}.`,
      );
    }
    checked.font = font as string;
  }
  if (opts.var !== undefined) {
    let variables: TemplateVariable[] = [];
    try {
      variables = parseVariables(opts.var) as TemplateVariable[];
    } catch (err) {
      fail(globalOpts, 'invalid_options', errorMessage(err, 'Invalid --var.'));
    }
    const problem = checkGenerateVariables(variables);
    if (problem) {
      fail(globalOpts, 'invalid_options', problem);
    }
    checked.variables = variables;
  }
  if (opts.reasoningEffort !== undefined) {
    if (opts.reasoningEffort !== 'low' && opts.reasoningEffort !== 'medium') {
      fail(
        globalOpts,
        'invalid_options',
        `Invalid --reasoning-effort "${opts.reasoningEffort}". Use low or medium.`,
      );
    }
    checked.reasoningEffort = opts.reasoningEffort as 'low' | 'medium';
  }
  return checked;
}

const checkPromptText = (prompt: string, globalOpts: GlobalOpts): string => {
  const trimmed = prompt.trim();
  if (trimmed === '') {
    fail(
      globalOpts,
      'missing_prompt',
      'Missing prompt. Pass it as the first argument, or pass "-" to read it from stdin.',
    );
  }
  if (trimmed.length > PROMPT_MAX_LENGTH) {
    fail(
      globalOpts,
      'prompt_too_long',
      `Prompt is ${trimmed.length} characters. The maximum is ${PROMPT_MAX_LENGTH}.`,
    );
  }
  return trimmed;
};

const askText = async (opts: {
  message: string;
  placeholder?: string;
  validate?: (value: string) => string | undefined;
}): Promise<string> => {
  const result = await p.text({
    message: opts.message,
    ...(opts.placeholder ? { placeholder: opts.placeholder } : {}),
    ...(opts.validate
      ? { validate: (value) => opts.validate?.(value ?? '') }
      : {}),
  });
  if (p.isCancel(result)) {
    cancelAndExit('Cancelled.');
  }
  return (result as string) ?? '';
};

const hostLabel = (url?: string): string => {
  if (!url) {
    return '';
  }
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const detailText = (err: EngineError, key: string): string | undefined => {
  const value = err.details?.[key];
  return value === undefined ? undefined : String(value);
};

export function engineErrorMessage(
  err: EngineError,
  ctx: { url?: string; out?: string } = {},
): string {
  switch (err.code) {
    case 'invalid_url':
      return `Invalid URL: ${ctx.url ?? detailText(err, 'url') ?? ''}. Use a full address such as https://acme.com.`;
    case 'url_blocked':
      return `Blocked URL: ${detailText(err, 'url') ?? ctx.url ?? ''} (${detailText(err, 'reason') ?? err.message}). Only public https addresses are allowed.`;
    case 'ai_auth_error':
      return `Cerebras rejected CEREBRAS_API_KEY (HTTP ${detailText(err, 'status') ?? 'unknown'}). Check the key at https://cloud.cerebras.ai.`;
    case 'ai_quota_error':
      return `Your Cerebras account has no credits (HTTP ${detailText(err, 'status') ?? 'unknown'}). Add credits at https://cloud.cerebras.ai and run the command again.`;
    case 'ai_rate_limited':
      return `Cerebras rate limit reached (${detailText(err, 'bucket') ?? 'unknown'}). Wait one minute and run the command again. Completed steps are in the cache.`;
    case 'ai_unavailable':
      if (err.details?.fixtureMiss === true) {
        return err.message;
      }
      return `Cerebras is not available (${detailText(err, 'reason') ?? (detailText(err, 'status') ? `HTTP ${detailText(err, 'status')}` : 'unknown')}). Try again in some minutes.`;
    case 'ai_timeout':
      return `The model did not answer in ${detailText(err, 'timeoutSeconds') ?? '120'} seconds. Run the command again.`;
    case 'ai_invalid_output':
      return 'The model output did not match the email schema. Run the command again. If it fails again, shorten the prompt or pass --type.';
    case 'react_email_render_error':
      return `Could not render the email (${err.cause instanceof Error ? err.cause.message : err.message}).${ctx.out ? ` See ${ctx.out}/report.json.` : ''}`;
    default:
      return err.message;
  }
}

const blockedMessage = (
  code: 'robots_disallowed' | 'bot_wall' | 'url_fetch_error',
  url: string,
  reason: string,
): string => {
  const host = hostLabel(url);
  if (code === 'robots_disallowed') {
    return `robots.txt on ${host} does not allow this fetch. The site was not read. ${BRAND_FLAG_HINT}`;
  }
  if (code === 'bot_wall') {
    return `${host} returned a bot check page. The brand could not be read. ${BRAND_FLAG_HINT}`;
  }
  return `Could not read ${url} (${reason}). Check the address. Or ${BRAND_FLAG_HINT.charAt(0).toLowerCase()}${BRAND_FLAG_HINT.slice(1)}`;
};

const lowConfidenceMessage = (url: string, fields: string[]): string =>
  `The brand from ${hostLabel(url)} is not reliable (low confidence: ${fields.join(', ') || 'primary'}). Pass --brand-color to set it, or pass --yes to use a neutral theme. --logo-url and --font set the other values.`;

const isAbort = (err: unknown, signal: AbortSignal): boolean =>
  signal.aborted ||
  (err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError') &&
    signal.aborted);

interface Progress {
  onEvent(event: EngineEvent): void;
  start(text: string): void;
  stop(text?: string): void;
  fail(): void;
  clear(): void;
}

export const createProgress = (
  globalOpts: GlobalOpts,
  state: { url?: string },
): Progress => {
  let spinner: Spinner | undefined;
  let current = '';
  const start = (text: string) => {
    spinner?.clear();
    current = text;
    spinner = createSpinner(text, globalOpts.quiet);
  };
  const stop = (text?: string) => {
    spinner?.stop(text);
    spinner = undefined;
  };
  return {
    start,
    stop,
    clear() {
      spinner?.clear();
      spinner = undefined;
    },
    fail() {
      spinner?.fail(`${current.replace(/\.+$/, '')} failed`);
      spinner = undefined;
    },
    onEvent(event) {
      switch (event.type) {
        case 'brand:start':
          if (event.url) {
            start(`Reading ${hostLabel(event.url)}...`);
          }
          break;
        case 'brand:done':
          if (state.url) {
            stop(
              `Brand kit ready (${hostLabel(state.url)}${event.cache === 'hit' ? ', from cache' : ''})`,
            );
          } else {
            stop('No website given. Using a neutral theme.');
          }
          break;
        case 'plan:done':
          stop(`Plan ready: ${event.emailType}, ${event.variables} variables`);
          start('Writing the email...');
          break;
        case 'write:done':
          stop(`Draft written (${event.blocks} blocks)`);
          start('Checking design rules and mail-client rules...');
          break;
        case 'validate:done':
          if (event.errors === 0) {
            stop(`Checks passed (${event.warnings} warnings)`);
            start('Rendering...');
          } else {
            spinner?.warn(`${event.errors} problems found`);
            spinner = undefined;
          }
          break;
        case 'repair:start':
          start(
            `Fixing ${event.errors} problems (round ${event.round} of 2)...`,
          );
          break;
        case 'repair:done':
          stop(`Repair round ${event.round} done`);
          start('Checking again...');
          break;
        case 'render:done':
          stop(
            `Rendered HTML (${Math.max(1, Math.round(event.htmlBytes / 1024))} KB), plain text, and template.tsx`,
          );
          break;
        case 'model:wait':
          spinner?.update(
            `Rate limited by Cerebras, retrying in ${Math.ceil(event.waitMs / 1000)}s...`,
          );
          break;
        default:
          break;
      }
    },
  };
};

const isUsableDir = (dir: string): boolean => {
  try {
    if (!existsSync(dir)) {
      return true;
    }
    return statSync(dir).isDirectory() && readdirSync(dir).length === 0;
  } catch {
    return false;
  }
};

export function chooseOutDir(slug: string, out?: string): string {
  if (out) {
    return out;
  }
  const base = resolve('emails', slug);
  if (isUsableDir(base)) {
    return base;
  }
  for (let suffix = 2; suffix <= MAX_SLUG_SUFFIX; suffix++) {
    const candidate = resolve('emails', `${slug}-${suffix}`);
    if (isUsableDir(candidate)) {
      return candidate;
    }
  }
  return resolve('emails', `${slug}-${MAX_SLUG_SUFFIX}`);
}

export function writeOutputFiles(
  dir: string,
  contents: Partial<Record<FileKey, string>>,
  globalOpts: GlobalOpts,
): Partial<Record<FileKey, string>> {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    fail(
      globalOpts,
      'file_write_error',
      `Could not write ${dir} (${errorMessage(err, 'unknown error')}).`,
    );
  }
  const written: Partial<Record<FileKey, string>> = {};
  for (const key of Object.keys(OUTPUT_FILES) as FileKey[]) {
    const data = contents[key];
    if (data === undefined) {
      continue;
    }
    const path = join(dir, OUTPUT_FILES[key]);
    try {
      writeFileAtomic(path, data, OUTPUT_FILE_MODE);
    } catch (err) {
      fail(
        globalOpts,
        'file_write_error',
        `Could not write ${path} (${errorMessage(err, 'unknown error')}).`,
      );
    }
    written[key] = path;
  }
  return written;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const warningEntry = (code: string) => ({
  code,
  message: WARNING_MESSAGES[code] ?? code.replace(/_/g, ' '),
});

const roundCost = (usd: number): number =>
  Math.round(usd * 10 ** COST_DECIMALS) / 10 ** COST_DECIMALS;

const modelName = (id: string): string => id.replace(/^[a-z]+:/, '');

export interface GenerateOutputInput {
  result: GenerateResult;
  brand: BrandResult;
  url?: string;
  name: string;
  outDir: string;
  files: Partial<Record<FileKey, string>>;
  warnings: string[];
  durationMs: number;
  template: { id: string; status: string | null; created: boolean } | null;
  variables?: TemplateVariable[];
}

export function buildGenerateOutput(input: GenerateOutputInput) {
  const { result, brand } = input;
  const usage = result.usage;
  const cacheHit =
    result.report.cache.response === 'hit' ||
    result.report.cache.response === 'inflight';
  const warnings = Array.from(
    new Set([...input.warnings, ...result.report.warnings]),
  );
  const template = input.template;
  return {
    object: 'template' as const,
    id: template?.id ?? null,
    created: template?.created ?? false,
    status: template?.status ?? null,
    name: input.name,
    type: result.ast.type,
    subject: result.ast.subject,
    preheader: result.ast.preheader,
    url: template ? RESEND_URLS.template(template.id) : null,
    out_dir: input.outDir,
    files: input.files,
    variables: (input.variables ?? result.ast.variables).map((entry) => ({
      key: entry.key,
      type: entry.type,
      ...(entry.fallbackValue === undefined
        ? {}
        : { fallback_value: entry.fallbackValue }),
    })),
    brand: {
      source: input.url ?? null,
      name: brand.kit.site.name.value,
      primary: brand.kit.colors.primary.value,
      font: brand.kit.typography.bodyFamily.value,
      logo_url: brand.kit.logo.url.value,
      low_confidence_fields: input.url ? lowConfidenceFields(brand.kit) : [],
    },
    checks: {
      errors: result.report.issues.filter((entry) => entry.severity === 'error')
        .length,
      warnings: result.report.issues.filter(
        (entry) => entry.severity === 'warn',
      ).length,
    },
    warnings: warnings.map((code) =>
      code === 'refine_rejected'
        ? {
            code,
            message: `The change was not applied.${result.report.message ? ` ${result.report.message}` : ''}`,
          }
        : code === 'refine_no_change'
          ? {
              code,
              message: `The model made no change${result.report.message ? `: ${result.report.message}` : '.'} ${REFINE_NO_CHANGE_HINT}`,
            }
          : warningEntry(code),
    ),
    usage: {
      model: modelName(usage.model),
      model_calls: usage.calls,
      repair_rounds: result.report.repairRounds,
      input_tokens: usage.inputTokens,
      cached_input_tokens: usage.cachedInputTokens,
      output_tokens: usage.outputTokens,
      duration_ms: input.durationMs,
    },
    cost_estimate: {
      currency: 'USD',
      amount: roundCost(usage.costUsd),
      basis: 'list price, estimate',
    },
    cache: {
      fetch: input.url ? (brand.requests === 0 ? 'hit' : 'miss') : 'miss',
      brand_kit: brand.fromCache ? 'hit' : 'miss',
      plan: cacheHit ? 'hit' : 'miss',
      write: cacheHit ? 'hit' : 'miss',
    },
  };
}

const displayPath = (dir: string): string => {
  const rel = relative(process.cwd(), dir);
  return rel && !rel.startsWith('..') ? `./${rel.replace(/\\/g, '/')}/` : dir;
};

const printInteractive = (
  output: ReturnType<typeof buildGenerateOutput>,
): void => {
  const plural = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? '' : 's'}`;
  const head = !output.id
    ? 'Template files written (no template created in Resend)'
    : output.created
      ? `Template created: ${output.id} (draft, not published)`
      : output.status
        ? `Template updated: ${output.id} (${output.status}, changes not published)`
        : `Template files updated: ${output.id} (the Resend template was not changed)`;
  const lines = [
    head,
    `  Name     ${output.name}`,
    `  Type     ${output.type}`,
    `  Files    ${displayPath(output.out_dir)}`,
    `  Checks   ${plural(output.checks.errors, 'error')}, ${plural(output.checks.warnings, 'warning')} (see report.json)`,
    output.usage.model_calls === 0
      ? `  Cost     about $${output.cost_estimate.amount.toFixed(COST_DECIMALS)} (cached result, 0 model calls)`
      : `  Cost     about $${output.cost_estimate.amount.toFixed(COST_DECIMALS)} (${plural(output.usage.model_calls, 'model call')}, ${output.usage.input_tokens} input and ${output.usage.output_tokens} output tokens)`,
    ...output.warnings
      .filter(
        (entry) =>
          entry.code === 'refine_no_change' || entry.code === 'refine_rejected',
      )
      .map((entry) => `  Note     ${entry.message}`),
    '',
    'Next steps:',
  ];
  if (output.id) {
    lines.push(
      `  resend templates open ${output.id}`,
      `  resend templates publish ${output.id}`,
      `  resend templates generate "<change>" --refine ${output.id}`,
    );
  } else {
    lines.push(
      `  ${buildCreateCommand({
        name: output.name,
        subject: output.subject,
        htmlFile: join(output.out_dir, OUTPUT_FILES.html),
        textFile: join(output.out_dir, OUTPUT_FILES.text),
        variables: output.variables,
      })}`,
    );
  }
  console.log(lines.join('\n'));
};

interface BrandChoice {
  input: BrandInput;
  result: BrandResult;
  warnings: string[];
}

const runBrand = async (
  engine: Engine,
  deps: ReturnType<AiRuntime['createAiRuntime']>,
  input: BrandInput,
): Promise<BrandResult> =>
  engine.extractBrandKit(input, engine.toBrandDeps(deps));

const resolveBrand = async (
  ctx: {
    engine: Engine;
    deps: ReturnType<AiRuntime['createAiRuntime']>;
    flags: CheckedFlags;
    opts: GenerateFlags;
    globalOpts: GlobalOpts;
    interactive: boolean;
    progress: Progress;
  },
  url: string | undefined,
): Promise<BrandChoice> => {
  const { engine, deps, flags, opts, globalOpts, interactive, progress } = ctx;
  let input: BrandInput = {
    ...(url ? { url } : {}),
    overrides: {
      ...(flags.brandColor ? { brandColor: flags.brandColor } : {}),
      ...(flags.logoUrl ? { logoUrl: flags.logoUrl } : {}),
      ...(flags.font ? { font: flags.font } : {}),
    },
    noCache: !opts.cache,
    refreshBrand: Boolean(opts.refreshBrand),
  };
  const warnings: string[] = [];
  if (!url) {
    warnings.push('no_brand_source');
  }
  let result = await runBrand(engine, deps, input);

  const weak = () =>
    Boolean(input.url) &&
    !input.overrides.brandColor &&
    (result.blocked !== null || result.level !== 'high');

  if (!interactive) {
    if (weak()) {
      if (!opts.yes) {
        progress.clear();
        if (result.blocked) {
          fail(
            globalOpts,
            result.blocked.code,
            blockedMessage(
              result.blocked.code,
              input.url as string,
              result.blocked.reason,
            ),
          );
        }
        fail(
          globalOpts,
          'brand_low_confidence',
          lowConfidenceMessage(
            input.url as string,
            lowConfidenceFields(result.kit),
          ),
        );
      }
      warnings.push(
        result.blocked
          ? 'source_blocked'
          : result.level === 'none'
            ? 'neutral_theme_used'
            : 'brand_low_confidence',
      );
    }
    return { input, result, warnings };
  }

  const rerun = async (next: BrandInput) => {
    input = next;
    result = await runBrand(engine, deps, input);
  };

  if (weak()) {
    progress.clear();
    const reason = result.blocked
      ? result.blocked.reason
      : `low confidence: ${lowConfidenceFields(result.kit).join(', ') || 'primary'}`;
    const choice = await p.select({
      message: `The brand could not be read from ${hostLabel(input.url)} (${reason}). What do you want to do?`,
      options: [
        { value: 'color' as const, label: 'Enter the brand colour by hand' },
        { value: 'neutral' as const, label: 'Continue with a neutral theme' },
        { value: 'cancel' as const, label: 'Cancel' },
      ],
    });
    if (p.isCancel(choice) || choice === 'cancel') {
      cancelAndExit('Cancelled.');
    }
    if (choice === 'color') {
      const color = await askColor();
      await rerun({
        ...input,
        overrides: { ...input.overrides, brandColor: color },
      });
    } else {
      const { url: _dropped, ...rest } = input;
      await rerun(rest);
      warnings.push(result.blocked ? 'source_blocked' : 'neutral_theme_used');
    }
  }

  if (!opts.yes) {
    for (;;) {
      console.log(
        formatBrandSummary(result.kit, {
          host: hostLabel(input.url) || undefined,
          fromCache: result.fromCache,
        }),
      );
      const primaryLow = lowConfidenceFields(result.kit).includes('primary');
      const changeColor = {
        value: 'color' as const,
        label: 'Change the primary colour',
      };
      const options = [
        ...(primaryLow ? [changeColor] : []),
        { value: 'yes' as const, label: 'Yes, use it' },
        ...(primaryLow ? [] : [changeColor]),
        { value: 'logo' as const, label: 'Change the logo URL' },
        { value: 'font' as const, label: 'Change the font' },
        { value: 'neutral' as const, label: 'Use a neutral theme' },
        { value: 'cancel' as const, label: 'Cancel' },
      ];
      const choice = await p.select({
        message: 'Use this brand kit?',
        options,
      });
      if (p.isCancel(choice) || choice === 'cancel') {
        cancelAndExit('Cancelled.');
      }
      if (choice === 'yes') {
        break;
      }
      if (choice === 'color') {
        const color = await askColor();
        await rerun({
          ...input,
          overrides: { ...input.overrides, brandColor: color },
        });
      } else if (choice === 'logo') {
        const logo = await askText({
          message: 'Logo URL',
          placeholder: 'https://acme.com/logo.png',
          validate: (value) =>
            normalizeUrlFlag(value) && value.trim().startsWith('https://')
              ? undefined
              : 'Use a full https address',
        });
        await rerun({
          ...input,
          overrides: {
            ...input.overrides,
            logoUrl: normalizeUrlFlag(logo) as string,
          },
        });
      } else if (choice === 'font') {
        const font = await askText({
          message: 'Font name',
          placeholder: 'Inter',
          validate: (value) =>
            matchFont(value)
              ? undefined
              : `Allowed fonts: ${ALLOWED_FONTS.join(', ')}`,
        });
        await rerun({
          ...input,
          overrides: { ...input.overrides, font: matchFont(font) as string },
        });
      } else {
        const { url: _dropped, ...rest } = input;
        await rerun(rest);
        if (!warnings.includes('neutral_theme_used')) {
          warnings.push('neutral_theme_used');
        }
      }
    }
  } else {
    console.log(
      formatBrandSummary(result.kit, {
        host: hostLabel(input.url) || undefined,
        fromCache: result.fromCache,
      }),
    );
  }
  return { input, result, warnings };
};

const askColor = async (): Promise<string> => {
  const value = await askText({
    message: 'Brand colour (hex)',
    placeholder: '#0A5FFF',
    validate: (entry) =>
      normalizeHexColor(entry) ? undefined : 'Use a hex colour such as #0A5FFF',
  });
  return normalizeHexColor(value) as string;
};

const toSdkVariables = (variables: TemplateVariable[]) =>
  variables.map((entry) =>
    entry.type === 'number'
      ? {
          key: entry.key,
          type: 'number' as const,
          ...(typeof entry.fallbackValue === 'number'
            ? { fallbackValue: entry.fallbackValue }
            : {}),
        }
      : {
          key: entry.key,
          type: 'string' as const,
          ...(entry.fallbackValue === undefined
            ? {}
            : { fallbackValue: String(entry.fallbackValue) }),
        },
  );

export function sentVariables(
  result: Pick<GenerateResult, 'ast' | 'html' | 'text'>,
  flagVariables: TemplateVariable[],
): { variables: TemplateVariable[]; unused: string[] } {
  const used = new Set(
    usedVariableKeys(`${result.ast.subject}\n${result.html}\n${result.text}`),
  );
  const variables = result.ast.variables.filter((entry) => used.has(entry.key));
  const unused = flagVariables
    .map((entry) => entry.key)
    .filter((key) => !used.has(key));
  return { variables, unused };
}

const createDraft = async (
  resend: Resend,
  payload: {
    name: string;
    html: string;
    text: string;
    subject: string;
    variables: TemplateVariable[];
  },
  globalOpts: GlobalOpts,
): Promise<{ id: string }> => {
  const data = await withSpinner(
    'Creating draft template...',
    () =>
      Promise.resolve(
        resend.templates.create({
          name: payload.name,
          html: payload.html,
          text: payload.text,
          subject: payload.subject,
          variables: toSdkVariables(payload.variables),
        }),
      ),
    'create_error',
    globalOpts,
  );
  return { id: data.id };
};

interface RemoteTemplate {
  status: string;
  updatedAt: string;
}

const readRemote = async (
  resend: Resend,
  id: string,
): Promise<RemoteTemplate | undefined> => {
  try {
    const { data } = await resend.templates.get(id);
    return data
      ? { status: data.status, updatedAt: data.updated_at }
      : undefined;
  } catch {
    return undefined;
  }
};

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

const lastTurn = (session: Pick<Session, 'log'>): number =>
  session.log[session.log.length - 1]?.turn ?? 0;

const failValidation = (
  result: GenerateResult,
  outDir: string,
  globalOpts: GlobalOpts,
  outcome: string,
): never => {
  const errors = result.report.issues.filter(
    (entry) => entry.severity === 'error',
  );
  const rules = Array.from(new Set(errors.map((entry) => entry.rule)));
  return fail(
    globalOpts,
    'validation_failed',
    `The email did not pass ${plural(errors.length, 'check')} after ${plural(result.report.repairRounds, 'repair round')} (${rules.slice(0, 3).join(', ')}). ${outcome} See ${join(outDir, OUTPUT_FILES.report)}.`,
  );
};

const confirmLinks = async (
  ctx: {
    result: GenerateResult;
    outDir: string;
    opts: GenerateFlags;
    globalOpts: GlobalOpts;
    interactive: boolean;
    fallbackHost?: string | null;
  },
  warnings: string[],
): Promise<void> => {
  const { result, outDir, opts, globalOpts, interactive } = ctx;
  const brandHost = brandHostOf(result.brandKit) ?? ctx.fallbackHost ?? null;
  const foreign = foreignLinkHosts(result.ast, brandHost);
  if (foreign.length === 0) {
    return;
  }
  if (opts.yes) {
    warnings.push('link_domain_mismatch');
    return;
  }
  if (interactive) {
    for (const host of foreign) {
      const keep = await p.confirm({
        message: `This email links to ${host}. The brand is ${brandHost ?? 'not set'}. Keep this link?`,
      });
      if (p.isCancel(keep) || !keep) {
        cancelAndExit('Cancelled.');
      }
    }
    return;
  }
  fail(
    globalOpts,
    'confirmation_required',
    `This email links to ${foreign.join(', ')}, which is not ${brandHost ?? 'the brand host'}. Files are in ${outDir}. Pass --yes to accept the link and create the template.`,
  );
};

const resultFiles = (result: GenerateResult) => ({
  ...(result.html !== ''
    ? { tsx: result.tsx, html: result.html, text: result.text }
    : {}),
  ast: json(result.ast),
  brand_kit: json(result.brandKit),
  report: json(result.report),
});

const saveSessionQuietly = async (
  engine: Engine,
  deps: EngineDeps,
  id: string,
  session: Session,
  warnings: string[],
  globalOpts: GlobalOpts,
): Promise<void> => {
  try {
    await engine.saveSession(id, session, deps);
  } catch (err) {
    if (err instanceof EngineError && err.code === 'session_conflict') {
      fail(globalOpts, err.code, err.message);
    }
    warnings.push('session_not_saved');
  }
};

const backupTsx = (outDir: string, globalOpts: GlobalOpts): void => {
  const current = join(outDir, OUTPUT_FILES.tsx);
  if (!existsSync(current)) {
    return;
  }
  const backup = join(outDir, PREVIOUS_TSX_FILE);
  try {
    copyFileSync(current, backup);
  } catch (err) {
    fail(
      globalOpts,
      'file_write_error',
      `Could not write ${backup} (${errorMessage(err, 'unknown error')}).`,
    );
  }
};

export const sessionNotFoundMessage = (id: string): string =>
  `No generation session for template ${id} on this machine. --refine works only for templates that "resend templates generate" created with this config directory. To change another template, use "resend templates update <id>" or the dashboard editor. A run with --no-create creates no template and saves no session.`;

interface RunContext {
  engine: Engine;
  deps: EngineDeps;
  flags: CheckedFlags;
  opts: GenerateFlags;
  globalOpts: GlobalOpts;
  interactive: boolean;
  progress: Progress;
  progressState: { url?: string };
  resend: Resend | undefined;
  storeWarnings: string[];
  started: number;
  handleError: (err: unknown, out?: string) => never;
}

const runRefine = async (
  ctx: RunContext,
  templateId: string,
  prompt: string | undefined,
): Promise<void> => {
  const { engine, deps, flags, opts, globalOpts, interactive, progress } = ctx;
  let session: Session | undefined;
  try {
    session = await engine.loadSession(templateId, deps);
  } catch {
    session = undefined;
  }
  if (!session) {
    return fail(
      globalOpts,
      'session_not_found',
      sessionNotFoundMessage(templateId),
    );
  }

  let remote: RemoteTemplate | undefined;
  if (ctx.resend) {
    const resend = ctx.resend;
    const data = await withSpinner(
      'Reading the template from Resend...',
      () => resend.templates.get(templateId),
      'update_error',
      globalOpts,
    );
    remote = { status: data.status, updatedAt: data.updated_at };
    if (remote.updatedAt !== session.remoteUpdatedAt && !opts.yes) {
      if (interactive) {
        const proceed = await p.confirm({
          message:
            'This template was changed in the dashboard after the last generation. The refine replaces those changes. Continue?',
        });
        if (p.isCancel(proceed) || !proceed) {
          cancelAndExit('Cancelled.');
        }
      } else {
        fail(
          globalOpts,
          'confirmation_required',
          `Template ${templateId} was changed outside this command after the last generation. The refine replaces those changes. Pass --yes to continue.`,
        );
      }
    }
  }

  const overrides: SessionBrandOverrides = {
    ...(session.brandOverrides ?? {}),
    ...(flags.brandColor ? { brandColor: flags.brandColor } : {}),
    ...(flags.logoUrl ? { logoUrl: flags.logoUrl } : {}),
    ...(flags.font ? { font: flags.font } : {}),
  };
  const warnings = [...ctx.storeWarnings];
  ctx.progressState.url = session.url;
  let brand: BrandResult;
  try {
    brand = await runBrand(engine, deps, {
      ...(session.url ? { url: session.url } : {}),
      overrides,
      noCache: !opts.cache,
      refreshBrand: Boolean(opts.refreshBrand),
    });
  } catch (err) {
    if (deps.signal?.aborted || !(err instanceof EngineError)) {
      return ctx.handleError(err);
    }
    progress.clear();
    try {
      brand = await runBrand(engine, deps, {
        overrides,
        noCache: !opts.cache,
        refreshBrand: false,
      });
    } catch (inner) {
      return ctx.handleError(inner);
    }
    warnings.push('source_blocked');
  }
  if (brand.blocked) {
    warnings.push('source_blocked');
  }

  progress.start(prompt ? 'Applying the change...' : 'Checking the email...');
  let result: GenerateResult;
  try {
    result = await engine.refineTemplate(
      {
        templateId,
        ...(prompt ? { request: prompt } : {}),
        brandKit: brand.kit,
        refreshBrand: Boolean(opts.refreshBrand),
        reasoningEffort: flags.reasoningEffort,
        approvedDomains: flags.logoUrl ? [hostLabel(flags.logoUrl)] : [],
      },
      deps,
    );
  } catch (err) {
    return ctx.handleError(err);
  }
  progress.clear();

  let current: Session | undefined;
  try {
    current = await engine.loadSession(templateId, deps);
  } catch {
    current = undefined;
  }
  if (
    !current ||
    lastTurn(current) !== lastTurn(session) ||
    lastTurn(result.session) !== lastTurn(session) + 1
  ) {
    return fail(
      globalOpts,
      'session_conflict',
      engine.sessionConflict(templateId).message,
    );
  }

  const name =
    flags.name ??
    session.name ??
    deriveTemplateName(result.ast.subject, result.ast.type);
  const outDir =
    flags.out ?? session.outDir ?? chooseOutDir(slugify(name, result.ast.type));
  progress.start('Writing files...');
  backupTsx(outDir, globalOpts);
  const files = writeOutputFiles(outDir, resultFiles(result), globalOpts);
  progress.stop(`Files written to ${displayPath(outDir)}`);

  if (result.status === 'validation_failed') {
    failValidation(result, outDir, globalOpts, 'The template was not updated.');
  }

  const { variables } = sentVariables(result, []);
  let remoteUpdatedAt = session.remoteUpdatedAt;
  if (ctx.resend) {
    const resend = ctx.resend;
    await confirmLinks(
      {
        result,
        outDir,
        opts,
        globalOpts,
        interactive,
        fallbackHost: session.url ? hostLabel(session.url) : null,
      },
      warnings,
    );
    await withSpinner(
      'Updating the template...',
      () =>
        resend.templates.update(templateId, {
          html: result.html,
          text: result.text,
          subject: result.ast.subject,
          variables: toSdkVariables(variables),
          ...(flags.name ? { name: flags.name } : {}),
        }),
      'update_error',
      globalOpts,
    );
    remoteUpdatedAt = (await readRemote(resend, templateId))?.updatedAt;
  }

  await saveSessionQuietly(
    engine,
    deps,
    templateId,
    {
      ...result.session,
      outDir,
      name: flags.name ?? session.name ?? name,
      ...(remoteUpdatedAt ? { remoteUpdatedAt } : {}),
      brandOverrides: overrides,
    },
    warnings,
    globalOpts,
  );

  if (interactive && prompt && engine.STANDING_RULE_PATTERN.test(prompt)) {
    const save = await p.confirm({
      message: 'Save this as a rule for later emails?',
    });
    if (!p.isCancel(save) && save) {
      try {
        await engine.addCorrection(prompt, engine.GLOBAL_SCOPE, deps);
      } catch {
        warnings.push('rule_not_saved');
      }
    }
  }

  if (opts.open && ctx.resend) {
    await openInBrowserOrLog(RESEND_URLS.template(templateId), globalOpts);
  }

  const output = buildGenerateOutput({
    result,
    brand,
    ...(session.url ? { url: session.url } : {}),
    name,
    outDir,
    files,
    warnings,
    durationMs: Date.now() - ctx.started,
    variables,
    template: {
      id: templateId,
      status: remote?.status ?? null,
      created: false,
    },
  });
  if (interactive) {
    printInteractive(output);
  } else {
    outputResult(output, { json: globalOpts.json });
  }
};

export const generateTemplateCommand = new Command('generate')
  .description(
    'Generate an email template from a prompt with AI and create it as a draft',
  )
  .argument(
    '[prompt]',
    'What the email is for, up to 4000 characters (use "-" to read stdin)',
  )
  .option('--url <url>', 'Website to read the brand kit from')
  .option('--type <type>', `Email type: ${EMAIL_TYPES.join(', ')}`)
  .option('--name <name>', 'Template name (default: from the subject)')
  .option('--out <dir>', 'Folder for the six files (default: ./emails/<slug>/)')
  .option('--no-create', 'Write files only; do not create a Resend template')
  .option('--open', 'Open the created template in the dashboard')
  .option(
    '--refine <template-id>',
    'Change a template that this command created on this machine',
  )
  .option('--brand-color <hex>', 'Primary brand colour, e.g. 0A5FFF')
  .option('--logo-url <url>', 'Logo image URL (https)')
  .option('--font <name>', 'Font name from the allowlist, e.g. Inter')
  .option(
    '--var <var...>',
    'Template variable: KEY:type or KEY:type:fallback (repeatable)',
  )
  .option('--no-cache', 'Skip cached brand kits and cached model results')
  .option('--refresh-brand', 'Read the website again (skip the brand cache)')
  .option('--reasoning-effort <level>', 'Model reasoning effort: low or medium')
  .option(
    '--yes',
    'Skip confirmations; continue with a neutral theme if needed',
  )
  .addHelpText(
    'after',
    buildHelpText({
      context: `Generates an email template from a prompt with AI (Cerebras gpt-oss-120b) and creates it as a draft.
The command never publishes and never sends. Publish with "resend templates publish <id>".

Requires CEREBRAS_API_KEY in the environment (your own Cerebras key; model use is billed to you).
Requires a Resend API key unless --no-create is set.

--url reads the public home page of a website and builds a brand kit: colours, font, logo, voice.
Override single values with --brand-color, --logo-url, and --font.

Files written to --out (default ./emails/<slug>/):
  template.tsx  template.html  template.txt  ast.json  brand-kit.json  report.json

--refine <template-id> changes a template that this command created on this machine.

Non-interactive: the prompt is required. No questions are asked. If the brand cannot be read, the
command fails unless --brand-color or --yes is set.`,
      output:
        '  {"object":"template","id":"<template-id>","created":true,"name":"<name>","type":"<email-type>","out_dir":"<dir>","files":{...},"variables":[...],"brand":{...},"warnings":[...],"usage":{...},"cost_estimate":{...},"cache":{...}}',
      errorCodes: ERROR_CODES,
      examples: [
        'resend templates generate "Password reset email with a link that expires in 30 minutes" --url https://acme.com',
        'resend templates generate "Welcome email for new users" --url acme.com --open',
        'resend templates generate "Order shipped email with a tracking link" --url https://acme.com --type order_shipped --var order_id:string --var tracking_url:string',
        'resend templates generate "Monthly product update" --brand-color 0A5FFF --font Inter --no-create --out ./emails/update',
        'resend templates generate "Receipt for a subscription payment" --url https://acme.com --yes --json',
        'resend templates generate "Make the button text shorter" --refine 49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
        'RESEND_AI_FIXTURES=replay RESEND_AI_FIXTURES_DIR=tests/fixtures/ai resend templates generate "Password reset email" --brand-color 0A5FFF --no-create --json',
      ],
    }),
  )
  .action(async (promptArg, opts, cmd) => {
    const globalOpts = cmd.optsWithGlobals() as GlobalOpts;
    const interactive = isInteractive() && !globalOpts.json;
    const flags = checkFlags(opts as GenerateFlags, globalOpts);
    const refineOnlyTheme =
      opts.refine !== undefined &&
      Boolean(
        flags.brandColor || flags.logoUrl || flags.font || opts.refreshBrand,
      );

    let prompt: string | undefined;
    if (promptArg === '-') {
      prompt = checkPromptText(readFile('-', globalOpts), globalOpts);
    } else if (promptArg !== undefined) {
      prompt = checkPromptText(promptArg, globalOpts);
    } else if (interactive && opts.refine === undefined) {
      const asked = await askText({
        message: 'What email do you want to make?',
        placeholder:
          'e.g. Password reset email with a link that expires in 30 minutes',
        validate: (value) =>
          value.trim() === ''
            ? 'Required'
            : value.trim().length > PROMPT_MAX_LENGTH
              ? `Maximum ${PROMPT_MAX_LENGTH} characters`
              : undefined,
      });
      prompt = checkPromptText(asked, globalOpts);
    } else if (!refineOnlyTheme) {
      checkPromptText('', globalOpts);
    }

    const runtime: AiRuntime = await import('../../lib/ai-runtime');
    let fixtureMode: string | undefined;
    try {
      fixtureMode = runtime.readFixtureMode(process.env);
    } catch (err) {
      fail(
        globalOpts,
        'invalid_options',
        errorMessage(err, 'Invalid RESEND_AI_FIXTURES.'),
      );
    }
    if (fixtureMode !== 'replay' && !runtime.hasAiKey(process.env)) {
      fail(globalOpts, 'missing_ai_key', runtime.MISSING_AI_KEY_MESSAGE);
    }

    const resend = opts.create ? await requireClient(globalOpts) : undefined;

    const engine: Engine = await import('../../engine/index');
    const controller = new AbortController();
    const started = Date.now();
    const progressState: { url?: string } = {};
    const progress = createProgress(globalOpts, progressState);
    setSigintHandler(() => {
      controller.abort();
      progress.clear();
      console.error('Cancelled.');
      process.exit(getCancelExitCode());
    });

    let deps: EngineDeps;
    try {
      deps = runtime.createAiRuntime({
        signal: controller.signal,
        onEvent: (event) => progress.onEvent(event),
      });
    } catch (err) {
      if (err instanceof EngineError) {
        fail(globalOpts, err.code, engineErrorMessage(err));
      }
      throw err;
    }
    const prepared = await engine.prepareStore(deps.store);
    deps = { ...deps, store: prepared.store };

    const handleError = (err: unknown, out?: string): never => {
      if (isAbort(err, controller.signal)) {
        progress.clear();
        return fail(globalOpts, 'cancelled', 'Cancelled.', getCancelExitCode());
      }
      progress.fail();
      if (err instanceof EngineError) {
        return fail(
          globalOpts,
          err.code,
          err.code === 'session_not_found' && opts.refine
            ? sessionNotFoundMessage(opts.refine)
            : engineErrorMessage(err, { url: flags.url, out }),
        );
      }
      throw err;
    };

    const ctx: RunContext = {
      engine,
      deps,
      flags,
      opts: opts as GenerateFlags,
      globalOpts,
      interactive,
      progress,
      progressState,
      resend,
      storeWarnings: prepared.warnings,
      started,
      handleError,
    };

    if (opts.refine !== undefined) {
      await runRefine(ctx, opts.refine.toLowerCase(), prompt);
      return;
    }

    let url = flags.url;
    if (
      interactive &&
      url === undefined &&
      !flags.brandColor &&
      !flags.logoUrl &&
      !flags.font
    ) {
      const answer = await askText({
        message: 'Website to take the brand from (press Enter to skip)',
        placeholder: 'https://acme.com',
        validate: (value) =>
          value.trim() === '' || normalizeUrlFlag(value)
            ? undefined
            : 'Use a full address such as https://acme.com',
      });
      url =
        answer.trim() === ''
          ? undefined
          : (normalizeUrlFlag(answer) ?? undefined);
    }
    progressState.url = url;

    let brand: BrandChoice;
    try {
      brand = await resolveBrand(
        {
          engine,
          deps,
          flags,
          opts: opts as GenerateFlags,
          globalOpts,
          interactive,
          progress,
        },
        url,
      );
    } catch (err) {
      return handleError(err);
    }
    progressState.url = brand.input.url;

    progress.start('Planning the email...');
    let result: GenerateResult;
    try {
      result = await engine.generateTemplate(
        {
          prompt: prompt as string,
          ...(brand.input.url ? { url: brand.input.url } : {}),
          brandKit: brand.result.kit,
          ...(flags.type ? { type: flags.type } : {}),
          variables: flags.variables,
          reasoningEffort: flags.reasoningEffort,
          noCache: !opts.cache,
          refreshBrand: Boolean(opts.refreshBrand),
          approvedDomains: flags.logoUrl ? [hostLabel(flags.logoUrl)] : [],
        },
        deps,
      );
    } catch (err) {
      return handleError(err);
    }
    progress.clear();

    const name = deriveTemplateName(
      result.ast.subject,
      result.ast.type,
      flags.name,
    );
    const outDir = chooseOutDir(slugify(name, result.ast.type), flags.out);
    progress.start('Writing files...');
    const files = writeOutputFiles(outDir, resultFiles(result), globalOpts);
    progress.stop(`Files written to ${displayPath(outDir)}`);

    if (result.status === 'validation_failed') {
      failValidation(result, outDir, globalOpts, 'No template was created.');
    }

    const warnings = [...prepared.warnings, ...brand.warnings];
    const sent = sentVariables(result, flags.variables);
    if (sent.unused.length > 0) {
      warnings.push('unused_variable');
    }
    let template: GenerateOutputInput['template'] = null;
    if (resend) {
      await confirmLinks(
        {
          result,
          outDir,
          opts: opts as GenerateFlags,
          globalOpts,
          interactive,
        },
        warnings,
      );
      const created = await createDraft(
        resend,
        {
          name,
          html: result.html,
          text: result.text,
          subject: result.ast.subject,
          variables: sent.variables,
        },
        globalOpts,
      );
      template = { id: created.id, status: 'draft', created: true };
      const remote = await readRemote(resend, created.id);
      await saveSessionQuietly(
        engine,
        deps,
        created.id,
        {
          ...result.session,
          outDir,
          name,
          ...(brand.input.url ? { url: brand.input.url } : {}),
          ...(remote ? { remoteUpdatedAt: remote.updatedAt } : {}),
          brandOverrides: brand.input.overrides,
        },
        warnings,
        globalOpts,
      );
      if (opts.open) {
        await openInBrowserOrLog(RESEND_URLS.template(created.id), globalOpts);
      }
    }

    const output = buildGenerateOutput({
      result,
      brand: brand.result,
      ...(brand.input.url ? { url: brand.input.url } : {}),
      name,
      outDir,
      files,
      warnings,
      durationMs: Date.now() - started,
      template,
      variables: sent.variables,
    });
    if (interactive) {
      printInteractive(output);
    } else {
      outputResult(output, { json: globalOpts.json });
    }
  });
