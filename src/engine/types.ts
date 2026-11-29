import type {
  BlockReport,
  CheckStatus,
  RubricResult,
  RuleResult,
} from './design/rubric';
import type { ModelClient } from './model/client';

export type EngineErrorCode =
  | 'missing_prompt'
  | 'prompt_too_long'
  | 'invalid_url'
  | 'missing_ai_key'
  | 'ai_auth_error'
  | 'ai_quota_error'
  | 'ai_rate_limited'
  | 'ai_unavailable'
  | 'ai_invalid_output'
  | 'ai_timeout'
  | 'url_blocked'
  | 'url_fetch_error'
  | 'robots_disallowed'
  | 'bot_wall'
  | 'brand_low_confidence'
  | 'react_email_render_error'
  | 'session_not_found'
  | 'session_conflict';

export type EngineErrorDetails = Record<string, string | number | boolean>;

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly retryable: boolean;
  readonly details?: EngineErrorDetails;

  constructor(
    code: EngineErrorCode,
    message: string,
    opts?: {
      retryable?: boolean;
      details?: EngineErrorDetails;
      cause?: unknown;
    },
  ) {
    super(
      message,
      opts?.cause === undefined ? undefined : { cause: opts.cause },
    );
    this.name = 'EngineError';
    this.code = code;
    this.retryable = opts?.retryable ?? false;
    if (opts?.details) {
      this.details = opts.details;
    }
  }
}

export class NotImplementedError extends Error {
  readonly code = 'not_implemented';
  readonly feature: string;

  constructor(feature: string) {
    super(`${feature} is not implemented yet.`);
    this.name = 'NotImplementedError';
    this.feature = feature;
  }
}

export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface Store {
  read(path: string): Promise<string | undefined>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  withLock<T>(path: string, fn: () => Promise<T>): Promise<T>;
}

export type DnsResolver = (
  host: string,
) => Promise<{ address: string; family: 4 | 6 }[]>;

export type HttpTransport = (req: {
  url: URL;
  address: string;
  family: 4 | 6;
  headers: Record<string, string>;
  signal: AbortSignal;
}) => Promise<{
  status: number;
  headers: Record<string, string>;
  body: AsyncIterable<Uint8Array>;
}>;

export interface EngineDeps {
  fetch: typeof globalThis.fetch;
  transport: HttpTransport;
  resolveDns: DnsResolver;
  model: ModelClient;
  store: Store;
  clock: Clock;
  signal?: AbortSignal;
  onEvent?: (event: EngineEvent) => void;
}

export type ModelStep = 'plan' | 'write' | 'repair' | 'refine';

export interface StepUsage {
  step: ModelStep;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface Usage {
  model: string;
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
  steps: StepUsage[];
}

export const EMAIL_TYPES = [
  'verification',
  'otp',
  'password_reset',
  'welcome',
  'invitation',
  'receipt',
  'order_shipped',
  'payment_failed',
  'trial_ending',
  'renewal',
  'security_alert',
  'product_update',
  'newsletter',
  'promotion',
  'abandoned_cart',
  'feedback',
  'winback',
  'event',
  'account_data',
] as const;

export type EmailType = (typeof EMAIL_TYPES)[number];

export type ModelWaitEvent = {
  type: 'model:wait';
  reason: 'rate_limit' | 'retry';
  waitMs: number;
  bucket?: string;
};

export type EngineEvent =
  | { type: 'brand:start'; url: string }
  | { type: 'brand:done'; cache: 'hit' | 'miss'; warnings: string[] }
  | {
      type: 'plan:done';
      emailType: EmailType;
      variables: number;
      cache: 'hit' | 'miss';
    }
  | { type: 'write:done'; blocks: number; cache: 'hit' | 'miss' }
  | {
      type: 'validate:done';
      round: 0 | 1 | 2;
      errors: number;
      warnings: number;
      autoFixes: number;
    }
  | { type: 'repair:start'; round: 1 | 2; errors: number }
  | {
      type: 'repair:done';
      round: 1 | 2;
      mode: 'patch' | 'rewrite';
      applied: boolean;
    }
  | { type: 'render:done'; htmlBytes: number }
  | { type: 'done'; status: 'ok' | 'validation_failed'; usage: Usage }
  | { type: 'error'; code: EngineErrorCode; message: string }
  | ModelWaitEvent;

export const AST_SCHEMA_VERSION = 1;

export type Align = 'left' | 'center';

export interface Item {
  title: string;
  text: string;
  href: string;
  src: string;
  alt: string;
}

interface Base {
  why: string;
}

export interface HeaderBlock extends Base {
  type: 'header';
  align: Align;
}
export interface HeroBlock extends Base {
  type: 'hero';
  align: Align;
  title: string;
  text: string;
  src: string;
  alt: string;
}
export interface HeadingBlock extends Base {
  type: 'heading';
  variant: 'h1' | 'h2' | 'h3';
  align: Align;
  text: string;
}
export interface TextBlock extends Base {
  type: 'text';
  variant: 'body' | 'lead' | 'muted';
  align: Align;
  text: string;
}
export interface ButtonBlock extends Base {
  type: 'button';
  variant: 'primary' | 'secondary';
  align: Align;
  text: string;
  href: string;
  note: string;
}
export interface ImageBlock extends Base {
  type: 'image';
  align: Align;
  src: string;
  alt: string;
  href: string;
  note: string;
}
export interface DividerBlock extends Base {
  type: 'divider';
}
export interface ColumnsBlock extends Base {
  type: 'columns';
  items: Item[];
}
export interface CodeBlock extends Base {
  type: 'code';
  align: Align;
  title: string;
  text: string;
  note: string;
}
export interface ListBlock extends Base {
  type: 'list';
  variant: 'bullet' | 'number' | 'rows';
  items: Item[];
}
export interface CalloutBlock extends Base {
  type: 'callout';
  variant: 'info' | 'success' | 'warning' | 'danger';
  title: string;
  text: string;
}
export interface FooterBlock extends Base {
  type: 'footer';
  variant: 'transactional' | 'marketing';
  align: Align;
  text: string;
  items: Item[];
}

export type Block =
  | HeaderBlock
  | HeroBlock
  | HeadingBlock
  | TextBlock
  | ButtonBlock
  | ImageBlock
  | DividerBlock
  | ColumnsBlock
  | CodeBlock
  | ListBlock
  | CalloutBlock
  | FooterBlock;

export type BlockType = Block['type'];

export type WireVariant =
  | 'none'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'body'
  | 'lead'
  | 'muted'
  | 'primary'
  | 'secondary'
  | 'bullet'
  | 'number'
  | 'rows'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'transactional'
  | 'marketing';

export interface WireBlock {
  type: BlockType;
  why: string;
  variant: WireVariant;
  align: Align;
  title: string;
  text: string;
  note: string;
  href: string;
  src: string;
  alt: string;
  items: Item[];
}

export interface WireAst {
  rationale: string;
  subject: string;
  preheader: string;
  blocks: WireBlock[];
}

export interface TemplateVariable {
  key: string;
  type: 'string' | 'number';
  fallbackValue?: string | number;
}

export interface EmailAst {
  schemaVersion: 1;
  type: EmailType;
  subject: string;
  preheader: string;
  rationale: string;
  blocks: Block[];
  variables: TemplateVariable[];
}

export interface Plan {
  job: string;
  type: EmailType;
  legalClass: 'transactional' | 'marketing';
  language: string;
  tone: 'neutral' | 'friendly' | 'formal' | 'playful' | 'serious';
  variables: { key: string; type: 'string' | 'number'; fallback: string }[];
}

export interface Issue {
  path: string;
  rule: string;
  message: string;
  severity: 'error' | 'warn' | 'info';
}

export interface AutoFix {
  path: string;
  rule: string;
  message: string;
}

export interface ReportLintEntry {
  id: string;
  severity: 'error' | 'warn' | 'manual';
  status: CheckStatus;
  fixedByCode: boolean;
  detail: string;
}

export interface Report {
  status: 'ok' | 'validation_failed';
  issues: Issue[];
  autoFixes: AutoFix[];
  warnings: string[];
  cache: {
    brandKit: 'hit' | 'miss' | 'none';
    response: 'hit' | 'miss' | 'skipped' | 'inflight';
  };
  repairRounds: number;
  usage: Usage;
  message?: string;
  blocks?: BlockReport[];
  rules?: RuleResult[];
  rubric?: RubricResult[];
  lint?: ReportLintEntry[];
  manualReview?: string[];
}

export interface PatchOp {
  op: 'replace' | 'add' | 'remove' | 'move';
  path: string;
  from: string;
  value: string;
  blocks: WireBlock[];
}

export interface AstPatch {
  message: string;
  ops: PatchOp[];
}

export interface SessionLogEntry {
  turn: number;
  at: string;
  request: string;
  mode: 'patch' | 'rewrite' | 'render';
  changed: string[];
}

export interface SessionBrandOverrides {
  brandColor?: string;
  logoUrl?: string;
  font?: string;
}

export interface Session {
  schemaVersion: 1;
  templateId: string;
  createdAt: string;
  updatedAt: string;
  originKey: string | null;
  brandKitHash: string;
  promptVersion: number;
  model: string;
  promptSha256: string;
  plan: Plan;
  ast: EmailAst;
  approvedDomains: string[];
  log: SessionLogEntry[];
  outDir?: string;
  name?: string;
  url?: string;
  remoteUpdatedAt?: string;
  brandOverrides?: SessionBrandOverrides;
}

export type Leaf<T> = { value: T; confidence: number; source: string };

export type VoiceExcerpt = {
  slot: 'title' | 'description' | 'h1' | 'h2' | 'cta' | 'tagline';
  text: string;
};

export type SocialLink = { platform: string; url: string };

export type BrandWarning =
  | 'asset_robots_disallowed'
  | 'ai_input_no'
  | 'ai_agents_disallowed'
  | 'many_brand_colors'
  | 'monochrome_brand'
  | 'primary_darkened'
  | 'dark_site_light_email'
  | 'gradient_flattened'
  | 'framework_default_color'
  | 'logo_svg_only'
  | 'logo_webp'
  | 'logo_large'
  | 'logo_other_host'
  | 'logo_hashed_url'
  | 'logo_maybe_light'
  | 'no_logo'
  | 'font_not_in_allowlist'
  | 'suspicious_text_dropped'
  | 'js_only_page'
  | 'content_truncated'
  | 'redirected_cross_domain'
  | 'thin_page'
  | 'deep_url_root_used'
  | 'multi_brand_parent'
  | 'name_low_confidence'
  | 'high_risk_brand'
  | 'request_budget_reached'
  | 'neutral_theme_used'
  | 'source_blocked';

type Scale = 1 | 2 | 3 | 4 | 5;

export type BrandKit = {
  site: {
    url: Leaf<string>;
    name: Leaf<string>;
    lang: Leaf<string>;
    dir: Leaf<'ltr' | 'rtl'>;
    colorScheme: Leaf<'light' | 'dark'>;
  };
  colors: {
    primary: Leaf<string>;
    primaryText: Leaf<string>;
    text: Leaf<string>;
    background: Leaf<string>;
    surface: Leaf<string>;
    link: Leaf<string>;
  };
  typography: {
    headingFamily: Leaf<string | null>;
    bodyFamily: Leaf<string | null>;
    headingFallback: Leaf<string>;
    fallback: Leaf<string>;
  };
  shape: {
    buttonRadiusPx: Leaf<number>;
    buttonFontWeight: Leaf<400 | 500 | 600 | 700>;
    buttonUppercase: Leaf<boolean>;
  };
  logo: {
    url: Leaf<string | null>;
    widthPx: Leaf<number | null>;
    heightPx: Leaf<number | null>;
    format: Leaf<'png' | 'jpeg' | 'gif' | 'webp' | null>;
    textFallback: Leaf<string>;
  };
  voice: {
    funnyToSerious: Leaf<Scale>;
    formalToCasual: Leaf<Scale>;
    respectfulToIrreverent: Leaf<Scale>;
    enthusiasticToMatterOfFact: Leaf<Scale>;
    excerpts: Leaf<VoiceExcerpt[]>;
  };
  legal: {
    legalName: Leaf<string | null>;
    address: Leaf<string | null>;
    copyright: Leaf<string | null>;
  };
  social: { links: Leaf<SocialLink[]> };
  warnings: Leaf<BrandWarning[]>;
};

export type BrandInput = {
  url?: string;
  overrides: { brandColor?: string; logoUrl?: string; font?: string };
  noCache: boolean;
  refreshBrand: boolean;
};

export type BrandDeps = {
  transport: HttpTransport;
  resolveDns: DnsResolver;
  store: Store;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  signal: AbortSignal;
  emit: (event: EngineEvent) => void;
};

export type BrandResult = {
  kit: BrandKit;
  level: 'high' | 'low' | 'none';
  blocked: null | {
    code: 'robots_disallowed' | 'bot_wall' | 'url_fetch_error';
    reason: string;
  };
  fromCache: boolean;
  requests: number;
};

export type ReasoningEffort = 'low' | 'medium';

export interface GenerateInput {
  prompt: string;
  url?: string;
  brandKit?: BrandKit;
  type?: EmailType;
  variables?: TemplateVariable[];
  reasoningEffort?: ReasoningEffort;
  noCache?: boolean;
  refreshBrand?: boolean;
  approvedDomains?: string[];
}

export interface GenerateResult {
  status: 'ok' | 'validation_failed';
  ast: EmailAst;
  plan: Plan;
  brandKit: BrandKit;
  html: string;
  text: string;
  tsx: string;
  report: Report;
  usage: Usage;
  session: Session;
}

export interface RefineInput {
  templateId: string;
  request?: string;
  brandKit?: Partial<BrandKit>;
  refreshBrand?: boolean;
  reasoningEffort?: ReasoningEffort;
  approvedDomains?: string[];
}
