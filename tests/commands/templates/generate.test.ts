import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { createProgress } from '../../../src/commands/templates/generate';
import { mergeVariables } from '../../../src/engine/ast/variables';
import { createMemoryStore } from '../../../src/engine/cache/store';
import {
  loadSession,
  sessionPath,
  withLogEntry,
  writeSession,
} from '../../../src/engine/memory/session';
import {
  type BrandInput,
  type BrandKit,
  type BrandResult,
  type EmailAst,
  EngineError,
  type GenerateInput,
  type GenerateResult,
  type RefineInput,
  type Session,
  type Store,
} from '../../../src/engine/types';
import * as files from '../../../src/lib/files';
import { makeSession } from '../../engine/memory/helpers';
import { FIXTURE_ASTS } from '../../engine/render/asts';
import { makeBrand } from '../../engine/render/brand';
import {
  captureTestEnv,
  ExitError,
  expectExit1,
  expectExitCode,
  mockExitThrow,
} from '../../helpers';
import { parseGenerate } from './generate-fixtures';

const TEMPLATE_ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';
const CREATED_AT = '2026-11-30T10:00:00.000Z';
const UPDATED_AT = '2026-11-30T10:05:00.000Z';
const HTML =
  '<!DOCTYPE html><html><body>Hi {{{first_name}}}, {{{account_email}}} <a href="{{{reset_url}}}">Reset</a> {{{expiry_minutes}}}</body></html>';

const mocks = vi.hoisted(() => ({
  extractBrandKit: vi.fn(),
  generateTemplate: vi.fn(),
  refineTemplate: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
  publish: vi.fn(),
  open: vi.fn(),
  store: undefined as unknown as Store,
  text: vi.fn(),
  select: vi.fn(),
  confirm: vi.fn(),
  isCancel: vi.fn(() => false),
  sigint: undefined as undefined | (() => void),
  spinnerStops: [] as string[],
}));

vi.mock('resend', () => ({
  Resend: class MockResend {
    constructor(public key: string) {}
    templates = {
      create: mocks.create,
      update: mocks.update,
      get: mocks.get,
      publish: mocks.publish,
    };
  },
}));

vi.mock('../../../src/engine/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/engine/index')>()),
  extractBrandKit: mocks.extractBrandKit,
  generateTemplate: mocks.generateTemplate,
  refineTemplate: mocks.refineTemplate,
  toBrandDeps: (deps: unknown) => deps,
}));

vi.mock('../../../src/lib/browser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/lib/browser')>()),
  openInBrowserOrLog: mocks.open,
}));

vi.mock('../../../src/lib/ai-runtime', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/lib/ai-runtime')>();
  return {
    ...actual,
    createAiRuntime: (opts: { signal?: AbortSignal } = {}) => ({
      store: mocks.store,
      clock: { now: () => Date.now(), sleep: async () => {} },
      model: { id: 'test' },
      signal: opts.signal,
    }),
  };
});

vi.mock('@clack/prompts', () => ({
  text: mocks.text,
  select: mocks.select,
  confirm: mocks.confirm,
  isCancel: mocks.isCancel,
  cancel: vi.fn(),
}));

vi.mock('../../../src/lib/cli-exit', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/lib/cli-exit')>();
  return {
    ...actual,
    setSigintHandler: (handler: () => void) => {
      mocks.sigint = handler;
    },
  };
});

vi.mock('../../../src/lib/spinner', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/lib/spinner')>();
  return {
    ...actual,
    createSpinner: () => ({
      update() {},
      stop(text?: string) {
        if (text) {
          mocks.spinnerStops.push(text);
        }
      },
      clear() {},
      warn() {},
      fail() {},
    }),
  };
});

const brandResult = (
  overrides: Partial<BrandResult> = {},
  kit: BrandKit = makeBrand(),
): BrandResult => ({
  kit,
  level: 'high',
  blocked: null,
  fromCache: false,
  requests: 3,
  ...overrides,
});

const generateResult = (
  kit: BrandKit,
  change: (ast: EmailAst) => void = () => {},
): GenerateResult => {
  const ast = JSON.parse(
    JSON.stringify(FIXTURE_ASTS.password_reset),
  ) as EmailAst;
  change(ast);
  const usage = {
    model: 'cerebras:gpt-oss-120b',
    calls: 2,
    inputTokens: 3900,
    cachedInputTokens: 0,
    outputTokens: 1450,
    costUsd: 0.0025,
    steps: [],
  };
  return {
    status: 'ok',
    ast,
    plan: {
      job: 'Reset the password.',
      type: 'password_reset',
      legalClass: 'transactional',
      language: 'en',
      tone: 'neutral',
      variables: [],
    },
    brandKit: kit,
    html: HTML,
    text: 'Reset your password',
    tsx: "import { Html } from 'react-email';",
    report: {
      status: 'ok',
      issues: [],
      autoFixes: [],
      warnings: [],
      cache: { brandKit: 'hit', response: 'miss' },
      repairRounds: 0,
      usage,
    },
    usage,
    session: makeSession({ ast }),
  };
};

const refineResult = (
  kit: BrandKit,
  calls: number,
  change: (ast: EmailAst) => void = () => {},
): GenerateResult => {
  const result = generateResult(kit, change);
  result.usage = { ...result.usage, calls, costUsd: calls === 0 ? 0 : 0.001 };
  result.report = { ...result.report, usage: result.usage };
  result.session = withLogEntry(
    result.session,
    { request: '', mode: calls === 0 ? 'render' : 'patch', changed: [] },
    new Date().toISOString(),
  );
  return result;
};

const sdkOk = <T>(data: T) => ({ data, error: null, headers: null });

const remoteTemplate = (updatedAt: string, status = 'draft') => ({
  object: 'template',
  id: TEMPLATE_ID,
  name: 'Reset your Acme password',
  status,
  created_at: CREATED_AT,
  updated_at: updatedAt,
});

const storeDeps = () => ({
  store: mocks.store,
  clock: { now: () => Date.now(), sleep: async () => {} },
});

const refineInput = (): RefineInput =>
  mocks.refineTemplate.mock.calls[0][0] as RefineInput;

const brandInput = (): BrandInput =>
  mocks.extractBrandKit.mock.calls[0][0] as BrandInput;
const generateInput = (): GenerateInput =>
  mocks.generateTemplate.mock.calls[0][0] as GenerateInput;

describe('templates generate command', () => {
  const restoreEnv = captureTestEnv();
  let tmp: string;
  let errorSpy: MockInstance;
  let logSpy: MockInstance;
  let exitSpy: MockInstance;
  let cwdSpy: MockInstance;

  const setTty = (value: boolean | undefined) => {
    for (const stream of [process.stdin, process.stdout]) {
      Object.defineProperty(stream, 'isTTY', { value, writable: true });
    }
  };

  const errorText = (): string =>
    errorSpy.mock.calls.map((call) => String(call[0])).join('\n');
  const errorCode = (): string => JSON.parse(errorText()).error.code as string;
  const output = () =>
    JSON.parse(logSpy.mock.calls.map((call) => call[0]).join('\n'));

  const fails = async (args: string[]): Promise<string> => {
    await expectExit1(() => parseGenerate(args));
    return errorCode();
  };

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'resend-generate-cmd-'));
    setTty(undefined);
    process.env.XDG_CONFIG_HOME = join(tmp, 'config');
    process.env.CEREBRAS_API_KEY = 'test-cerebras-key';
    process.env.RESEND_API_KEY = 're_test_key';
    delete process.env.RESEND_AI_FIXTURES;
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    exitSpy = mockExitThrow();
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
    mocks.store = createMemoryStore();
    mocks.create.mockResolvedValue(
      sdkOk({ object: 'template', id: TEMPLATE_ID }),
    );
    mocks.get.mockResolvedValue(sdkOk(remoteTemplate(CREATED_AT)));
    mocks.update.mockResolvedValue(
      sdkOk({ object: 'template', id: TEMPLATE_ID }),
    );
    mocks.refineTemplate.mockImplementation(async (input: RefineInput) =>
      refineResult(input.brandKit as BrandKit, input.request ? 1 : 0),
    );
    mocks.extractBrandKit.mockImplementation(async (input: BrandInput) =>
      brandResult(
        {},
        makeBrand({
          url: input.url ?? '',
          primary: input.overrides.brandColor ?? '#4F46E5',
        }),
      ),
    );
    mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
      generateResult(input.brandKit as BrandKit),
    );
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    exitSpy.mockRestore();
    restoreEnv();
    rmSync(tmp, { recursive: true, force: true });
  });

  describe('Input', () => {
    it('gives missing_prompt with no prompt in non-interactive mode', async () => {
      expect(await fails(['--no-create'])).toBe('missing_prompt');
      expect(mocks.extractBrandKit).not.toHaveBeenCalled();
    });

    it('gives missing_prompt for an empty prompt', async () => {
      expect(await fails(['   ', '--no-create'])).toBe('missing_prompt');
    });

    it('gives prompt_too_long above 4000 characters', async () => {
      expect(await fails(['x'.repeat(4001), '--no-create'])).toBe(
        'prompt_too_long',
      );
      expect(errorText()).toContain('Prompt is 4001 characters');
    });

    it('accepts exactly 4000 characters', async () => {
      await parseGenerate(['x'.repeat(4000), '--no-create']);
      expect(generateInput().prompt).toHaveLength(4000);
    });

    it('reads the prompt from stdin with "-"', async () => {
      const spy = vi
        .spyOn(files, 'readFile')
        .mockReturnValue('  Welcome email for new users \n');
      await parseGenerate(['-', '--no-create']);
      expect(spy).toHaveBeenCalledWith('-', expect.anything());
      expect(generateInput().prompt).toBe('Welcome email for new users');
    });

    it.each([
      ['--type', 'welcome_email'],
      ['--font', 'Comic Sans'],
      ['--brand-color', '#12345'],
      ['--brand-color', '#0A5FFF80'],
      ['--reasoning-effort', 'high'],
      ['--name', '   '],
      ['--var', '1x:string'],
      ['--var', `${'a'.repeat(51)}:string`],
      ['--var', 'EMAIL:string'],
      ['--var', 'order_id:date'],
    ])('%s %s gives invalid_options', async (flag, value) => {
      expect(await fails(['Welcome email', '--no-create', flag, value])).toBe(
        'invalid_options',
      );
      expect(mocks.extractBrandKit).not.toHaveBeenCalled();
    });

    it('lists the valid types in the --type message', async () => {
      await fails(['Welcome email', '--no-create', '--type', 'nope']);
      expect(errorText()).toContain(
        'Invalid --type \\"nope\\". Valid types: verification, otp, password_reset',
      );
    });

    it('accepts lower and upper case --var keys', async () => {
      await parseGenerate([
        'Order email',
        '--no-create',
        '--var',
        'order_id:string',
        'ORDER_TOTAL:number:0',
      ]);
      expect(generateInput().variables).toEqual([
        { key: 'order_id', type: 'string' },
        { key: 'ORDER_TOTAL', type: 'number', fallbackValue: 0 },
      ]);
    });

    it('normalises --brand-color and matches --font without regard to case', async () => {
      await parseGenerate([
        'Welcome email',
        '--no-create',
        '--brand-color',
        'abc',
        '--font',
        'inter',
      ]);
      expect(brandInput().overrides).toEqual({
        brandColor: '#AABBCC',
        font: 'Inter',
      });
    });

    it('adds https:// to --url acme.com', async () => {
      await parseGenerate([
        'Welcome email',
        '--no-create',
        '--url',
        'acme.com',
      ]);
      expect(brandInput().url).toBe('https://acme.com/');
      expect(generateInput().url).toBe('https://acme.com/');
    });

    it.each([
      ['--url', 'https://user:secret@acme.com'],
      ['--url', 'https://user@acme.com'],
      ['--url', 'http://'],
      ['--logo-url', 'http://acme.com/logo.png'],
      ['--logo-url', 'not a url'],
    ])('%s %s gives invalid_url', async (flag, value) => {
      expect(await fails(['Welcome email', '--no-create', flag, value])).toBe(
        'invalid_url',
      );
    });

    it.each([
      [['--no-create', '--open'], 'Cannot use --no-create with --open.'],
      [
        [
          '--refine',
          '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
          '--url',
          'acme.com',
        ],
        'Cannot use --refine with --url.',
      ],
      [
        ['--refine', '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794', '--type', 'otp'],
        'Cannot use --refine with --type.',
      ],
      [
        [
          '--refine',
          '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
          '--var',
          'order_id:string',
        ],
        'Cannot use --refine with --var.',
      ],
    ])('conflict %j gives invalid_options', async (args, message) => {
      expect(await fails(['Change the button', ...args])).toBe(
        'invalid_options',
      );
      expect(errorText()).toContain(message);
    });

    it('rejects a --refine value that is not a UUID', async () => {
      expect(await fails(['Change it', '--refine', 'my-alias'])).toBe(
        'invalid_options',
      );
    });

    it('rejects --out when it is a file', async () => {
      const file = join(tmp, 'file.txt');
      const { writeFileSync } = await import('node:fs');
      writeFileSync(file, 'x');
      expect(await fails(['Welcome email', '--no-create', '--out', file])).toBe(
        'invalid_options',
      );
    });

    it('needs --url or --refine for --refresh-brand', async () => {
      expect(
        await fails(['Welcome email', '--no-create', '--refresh-brand']),
      ).toBe('invalid_options');
    });
  });

  describe('Keys', () => {
    it('gives missing_ai_key with no CEREBRAS_API_KEY and calls no engine', async () => {
      delete process.env.CEREBRAS_API_KEY;
      expect(await fails(['Welcome email', '--no-create'])).toBe(
        'missing_ai_key',
      );
      expect(errorText()).toContain('CEREBRAS_API_KEY is not set.');
      expect(mocks.extractBrandKit).not.toHaveBeenCalled();
      expect(mocks.generateTemplate).not.toHaveBeenCalled();
    });

    it('needs no key with RESEND_AI_FIXTURES=replay', async () => {
      delete process.env.CEREBRAS_API_KEY;
      process.env.RESEND_AI_FIXTURES = 'replay';
      await parseGenerate(['Welcome email', '--no-create']);
      expect(mocks.generateTemplate).toHaveBeenCalledTimes(1);
    });

    it('rejects an unknown RESEND_AI_FIXTURES value', async () => {
      process.env.RESEND_AI_FIXTURES = 'yes';
      expect(await fails(['Welcome email', '--no-create'])).toBe(
        'invalid_options',
      );
    });

    it('gives auth_error with no Resend key before the engine call', async () => {
      delete process.env.RESEND_API_KEY;
      expect(await fails(['Welcome email'])).toBe('auth_error');
      expect(mocks.extractBrandKit).not.toHaveBeenCalled();
      expect(mocks.generateTemplate).not.toHaveBeenCalled();
    });

    it('needs no Resend key with --no-create', async () => {
      delete process.env.RESEND_API_KEY;
      await parseGenerate(['Welcome email', '--no-create']);
      expect(mocks.generateTemplate).toHaveBeenCalledTimes(1);
      expect(output()).toMatchObject({ id: null, created: false });
    });
  });

  describe('Brand', () => {
    it.each([
      ['robots_disallowed', 'robots.txt on acme.com does not allow this fetch'],
      ['bot_wall', 'acme.com returned a bot check page'],
      ['url_fetch_error', 'Could not read https://acme.com/ (timeout)'],
    ] as const)('a blocked brand step without --yes gives %s', async (code, message) => {
      mocks.extractBrandKit.mockResolvedValue(
        brandResult({ level: 'none', blocked: { code, reason: 'timeout' } }),
      );
      expect(
        await fails(['Welcome email', '--no-create', '--url', 'acme.com']),
      ).toBe(code);
      expect(errorText()).toContain(message);
      expect(errorText()).toContain('--brand-color');
      expect(errorText()).toContain('--yes');
      expect(mocks.generateTemplate).not.toHaveBeenCalled();
    });

    it('gives brand_low_confidence for a low brand without --yes', async () => {
      const kit = makeBrand({ url: 'https://acme.com/' });
      kit.colors.primary.confidence = 0.35;
      mocks.extractBrandKit.mockResolvedValue(
        brandResult({ level: 'low' }, kit),
      );
      expect(
        await fails(['Welcome email', '--no-create', '--url', 'acme.com']),
      ).toBe('brand_low_confidence');
      expect(errorText()).toContain('low confidence: primary');
    });

    it('continues with --yes and a warning when the brand step failed', async () => {
      mocks.extractBrandKit.mockResolvedValue(
        brandResult({
          level: 'none',
          blocked: { code: 'robots_disallowed', reason: 'disallowed' },
        }),
      );
      await parseGenerate([
        'Welcome email',
        '--no-create',
        '--url',
        'acme.com',
        '--yes',
      ]);
      expect(mocks.generateTemplate).toHaveBeenCalledTimes(1);
      expect(
        output().warnings.map((entry: { code: string }) => entry.code),
      ).toContain('source_blocked');
    });

    it('passes the --brand-color override to the brand step and its kit to the engine', async () => {
      mocks.extractBrandKit.mockImplementation(async (input: BrandInput) =>
        brandResult(
          { level: 'high', blocked: { code: 'bot_wall', reason: 'challenge' } },
          makeBrand({
            url: 'https://acme.com/',
            primary: input.overrides.brandColor,
          }),
        ),
      );
      await parseGenerate([
        'Welcome email',
        '--no-create',
        '--url',
        'acme.com',
        '--brand-color',
        '#0a5fff',
      ]);
      expect(brandInput().overrides.brandColor).toBe('#0A5FFF');
      expect(generateInput().brandKit?.colors.primary.value).toBe('#0A5FFF');
      expect(output().brand.primary).toBe('#0A5FFF');
    });

    it('uses a neutral theme with the warning no_brand_source when no --url is given', async () => {
      await parseGenerate(['Welcome email', '--no-create']);
      expect(brandInput().url).toBeUndefined();
      expect(
        output().warnings.map((entry: { code: string }) => entry.code),
      ).toContain('no_brand_source');
    });

    it('asks no question with --json in a terminal', async () => {
      setTty(true);
      await parseGenerate(['Welcome email', '--no-create', '--json']);
      expect(mocks.text).not.toHaveBeenCalled();
      expect(mocks.select).not.toHaveBeenCalled();
      expect(mocks.confirm).not.toHaveBeenCalled();
      expect(mocks.generateTemplate).toHaveBeenCalledTimes(1);
    });

    it('passes no-cache and refresh-brand to the brand step', async () => {
      await parseGenerate([
        'Welcome email',
        '--no-create',
        '--url',
        'acme.com',
        '--no-cache',
        '--refresh-brand',
      ]);
      expect(brandInput()).toMatchObject({ noCache: true, refreshBrand: true });
      expect(generateInput()).toMatchObject({
        noCache: true,
        refreshBrand: true,
      });
    });
  });

  describe('Progress', () => {
    it('prints the plan line with the variable count', () => {
      mocks.spinnerStops.length = 0;
      const progress = createProgress({}, {});
      progress.start('Planning the email...');
      progress.onEvent({
        type: 'plan:done',
        emailType: 'password_reset',
        variables: 3,
        cache: 'miss',
      });
      expect(mocks.spinnerStops).toEqual([
        'Plan ready: password_reset, 3 variables',
      ]);
    });
  });

  describe('Cancel', () => {
    it('exits with 130 when the prompt question is cancelled', async () => {
      setTty(true);
      mocks.text.mockResolvedValue(Symbol('cancel'));
      mocks.isCancel.mockReturnValueOnce(true);
      await expectExitCode(130, () => parseGenerate(['--no-create']));
      expect(mocks.extractBrandKit).not.toHaveBeenCalled();
    });

    it('passes the abort signal to the engine and exits with 130 on Ctrl+C', async () => {
      let seen: AbortSignal | undefined;
      mocks.generateTemplate.mockImplementation(
        async (_input: GenerateInput, deps: { signal?: AbortSignal }) => {
          seen = deps.signal;
          try {
            mocks.sigint?.();
          } catch (err) {
            expect(err).toBeInstanceOf(ExitError);
            expect((err as ExitError).code).toBe(130);
          }
          throw deps.signal?.reason;
        },
      );
      await expectExitCode(130, () =>
        parseGenerate(['Welcome email', '--no-create']),
      );
      expect(seen).toBeInstanceOf(AbortSignal);
      expect(seen?.aborted).toBe(true);
      expect(mocks.extractBrandKit.mock.calls[0][1]).toMatchObject({
        signal: seen,
      });
    });
  });

  describe('Save', () => {
    const outDir = () => join(tmp, 'emails', 'reset-your-acme-password');
    const created = () => mocks.create.mock.calls[0][0];

    it('writes the files before create is called', async () => {
      let seen: string[] = [];
      mocks.create.mockImplementation(async () => {
        seen = readdirSync(outDir()).sort();
        return sdkOk({ object: 'template', id: TEMPLATE_ID });
      });
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      expect(seen).toEqual(
        [
          'ast.json',
          'brand-kit.json',
          'report.json',
          'template.html',
          'template.tsx',
          'template.txt',
        ].sort(),
      );
    });

    it('sends name, html, text, subject, and variables, and no from', async () => {
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      expect(created()).toEqual({
        name: 'Reset your Acme password',
        html: HTML,
        text: 'Reset your password',
        subject: 'Reset your Acme password',
        variables: [
          { key: 'first_name', type: 'string' },
          { key: 'account_email', type: 'string' },
          { key: 'reset_url', type: 'string' },
          { key: 'expiry_minutes', type: 'number', fallbackValue: 60 },
        ],
      });
      expect(created()).not.toHaveProperty('from');
      expect(created()).not.toHaveProperty('replyTo');
      expect(mocks.publish).not.toHaveBeenCalled();
    });

    it('lets --var replace the type and the fallback', async () => {
      mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
        generateResult(input.brandKit as BrandKit, (ast) => {
          ast.variables = mergeVariables(
            [{ key: 'expiry_minutes', type: 'number', fallback: '30' }],
            input.variables,
          );
        }),
      );
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--var',
        'expiry_minutes:string:half an hour',
      ]);
      expect(created().variables).toEqual([
        {
          key: 'expiry_minutes',
          type: 'string',
          fallbackValue: 'half an hour',
        },
      ]);
    });

    it('removes an unused --var with the warning unused_variable', async () => {
      mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
        generateResult(input.brandKit as BrandKit, (ast) => {
          ast.variables.push({ key: 'coupon_code', type: 'string' });
        }),
      );
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--var',
        'coupon_code:string',
      ]);
      expect(
        created().variables.map((entry: { key: string }) => entry.key),
      ).not.toContain('coupon_code');
      expect(
        output().warnings.map((entry: { code: string }) => entry.code),
      ).toContain('unused_variable');
      expect(
        output().variables.map((entry: { key: string }) => entry.key),
      ).not.toContain('coupon_code');
    });

    it('accepts --var order_id:string and --var ORDER_ID:string', async () => {
      await parseGenerate([
        'Order email',
        '--url',
        'acme.com',
        '--var',
        'order_id:string',
        'ORDER_ID:string',
      ]);
      expect(generateInput().variables).toEqual([
        { key: 'order_id', type: 'string' },
        { key: 'ORDER_ID', type: 'string' },
      ]);
    });

    it('takes the name and the folder from a subject with a variable', async () => {
      mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
        generateResult(input.brandKit as BrandKit, (ast) => {
          ast.subject = 'Reset your {{{first_name}}} password';
        }),
      );
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      expect(created().name).toBe('Reset your password');
      expect(created().subject).toBe('Reset your {{{first_name}}} password');
      expect(output().out_dir).toBe(join(tmp, 'emails', 'reset-your-password'));
    });

    it('uses <slug>-2 on the second run', async () => {
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      logSpy.mockClear();
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      expect(output().out_dir).toBe(`${outDir()}-2`);
    });

    it('uses <slug>-2 when a regular file has the default folder name', async () => {
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync(join(tmp, 'emails'), { recursive: true });
      writeFileSync(outDir(), 'x');
      await parseGenerate(['Password reset email', '--no-create']);
      expect(output().out_dir).toBe(`${outDir()}-2`);
    });

    it('keeps the files when create fails with create_error', async () => {
      mocks.create.mockResolvedValue({
        data: null,
        error: { message: 'Invalid template', name: 'validation_error' },
        headers: null,
      });
      await expectExit1(() =>
        parseGenerate(['Password reset email', '--url', 'acme.com']),
      );
      expect(JSON.parse(String(errorSpy.mock.calls[0][0])).error.code).toBe(
        'create_error',
      );
      expect(existsSync(join(outDir(), 'template.html'))).toBe(true);
      expect(existsSync(join(outDir(), 'report.json'))).toBe(true);
      expect(await mocks.store.read(sessionPath(TEMPLATE_ID))).toBeUndefined();
    });

    it('saves a session with the remote updated_at after the create', async () => {
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--brand-color',
        '0A5FFF',
      ]);
      expect(mocks.get).toHaveBeenCalledTimes(1);
      expect(await loadSession(TEMPLATE_ID, storeDeps())).toMatchObject({
        templateId: TEMPLATE_ID,
        outDir: outDir(),
        name: 'Reset your Acme password',
        url: 'https://acme.com/',
        remoteUpdatedAt: CREATED_AT,
        brandOverrides: { brandColor: '#0A5FFF' },
      });
    });

    it('saves no session with --no-create', async () => {
      await parseGenerate(['Password reset email', '--no-create']);
      expect(await mocks.store.list('sessions')).toEqual([]);
    });

    it('opens the created template with --open', async () => {
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--open',
      ]);
      expect(mocks.open).toHaveBeenCalledWith(
        `https://resend.com/templates/${TEMPLATE_ID}`,
        expect.anything(),
      );
    });
  });

  describe('Output', () => {
    it('has all keys of the success object and the created draft', async () => {
      await parseGenerate(['Password reset email', '--url', 'acme.com']);
      const result = output();
      expect(Object.keys(result).sort()).toEqual(
        [
          'brand',
          'cache',
          'checks',
          'cost_estimate',
          'created',
          'files',
          'id',
          'name',
          'object',
          'out_dir',
          'preheader',
          'status',
          'subject',
          'type',
          'url',
          'usage',
          'variables',
          'warnings',
        ].sort(),
      );
      expect(result).toMatchObject({
        object: 'template',
        id: TEMPLATE_ID,
        created: true,
        status: 'draft',
        name: 'Reset your Acme password',
        url: `https://resend.com/templates/${TEMPLATE_ID}`,
        out_dir: join(tmp, 'emails', 'reset-your-acme-password'),
      });
      expect(result.cost_estimate).toEqual({
        currency: 'USD',
        amount: 0.0025,
        basis: 'list price, estimate',
      });
    });

    it('gives id null with --no-create', async () => {
      await parseGenerate(['Password reset email', '--no-create']);
      expect(output()).toMatchObject({
        id: null,
        created: false,
        status: null,
        url: null,
      });
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('gives confirmation_required for a link to another host, with no create', async () => {
      mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
        generateResult(input.brandKit as BrandKit, (ast) => {
          (ast.blocks[3] as { href: string }).href =
            'https://evil.example/reset';
        }),
      );
      expect(await fails(['Password reset email', '--url', 'acme.com'])).toBe(
        'confirmation_required',
      );
      expect(errorText()).toContain('evil.example');
      expect(mocks.create).not.toHaveBeenCalled();
      expect(
        existsSync(
          join(tmp, 'emails', 'reset-your-acme-password', 'template.html'),
        ),
      ).toBe(true);
    });

    it('creates with --yes and the warning link_domain_mismatch', async () => {
      mocks.generateTemplate.mockImplementation(async (input: GenerateInput) =>
        generateResult(input.brandKit as BrandKit, (ast) => {
          (ast.blocks[3] as { href: string }).href =
            'https://evil.example/reset';
        }),
      );
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--yes',
      ]);
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(
        output().warnings.map((entry: { code: string }) => entry.code),
      ).toContain('link_domain_mismatch');
    });

    it('writes report.json and exits 1 with validation_failed', async () => {
      mocks.generateTemplate.mockImplementation(
        async (input: GenerateInput) => {
          const result = generateResult(input.brandKit as BrandKit);
          result.status = 'validation_failed';
          result.report.issues = [
            {
              path: '/blocks/3/href',
              rule: 'A06',
              message: 'bad link',
              severity: 'error',
            },
          ];
          return result;
        },
      );
      expect(await fails(['Password reset email', '--url', 'acme.com'])).toBe(
        'validation_failed',
      );
      const report = join(
        tmp,
        'emails',
        'reset-your-acme-password',
        'report.json',
      );
      expect(errorText()).toContain('(A06)');
      expect(JSON.parse(readFileSync(report, 'utf-8')).issues).toHaveLength(1);
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('prints the next steps after an interactive create', async () => {
      setTty(true);
      await parseGenerate([
        'Password reset email',
        '--url',
        'acme.com',
        '--yes',
      ]);
      const printed = logSpy.mock.calls
        .map((call) => String(call[0]))
        .join('\n');
      expect(printed).toContain(
        `Template created: ${TEMPLATE_ID} (draft, not published)`,
      );
      expect(printed).toContain(`resend templates open ${TEMPLATE_ID}`);
      expect(printed).toContain(`resend templates publish ${TEMPLATE_ID}`);
      expect(printed).toContain(
        `resend templates generate "<change>" --refine ${TEMPLATE_ID}`,
      );
    });
  });

  describe('Refine', () => {
    const refineDir = () => join(tmp, 'emails', 'reset-your-acme-password');

    const seed = async (fields: Partial<Session> = {}) => {
      await writeSession(
        TEMPLATE_ID,
        makeSession({
          outDir: refineDir(),
          name: 'Reset your Acme password',
          url: 'https://acme.com/',
          remoteUpdatedAt: CREATED_AT,
          ...fields,
        }),
        storeDeps(),
      );
    };

    it('rejects a template id that is not a UUID with invalid_options', async () => {
      expect(await fails(['Change it', '--refine', 'my-alias'])).toBe(
        'invalid_options',
      );
      expect(mocks.refineTemplate).not.toHaveBeenCalled();
    });

    it('gives session_not_found when no session exists', async () => {
      expect(await fails(['Shorter button', '--refine', TEMPLATE_ID])).toBe(
        'session_not_found',
      );
      expect(errorText()).toContain(
        `No generation session for template ${TEMPLATE_ID} on this machine.`,
      );
      expect(errorText()).toContain('--no-create');
      expect(mocks.refineTemplate).not.toHaveBeenCalled();
      expect(mocks.get).not.toHaveBeenCalled();
    });

    it('gives confirmation_required when updated_at changed, without --yes', async () => {
      await seed();
      mocks.get.mockResolvedValue(sdkOk(remoteTemplate(UPDATED_AT)));
      expect(await fails(['Shorter button', '--refine', TEMPLATE_ID])).toBe(
        'confirmation_required',
      );
      expect(errorText()).toContain('changed outside this command');
      expect(mocks.refineTemplate).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it('continues with --yes when updated_at changed', async () => {
      await seed();
      mocks.get.mockResolvedValue(sdkOk(remoteTemplate(UPDATED_AT)));
      await parseGenerate(['Shorter button', '--refine', TEMPLATE_ID, '--yes']);
      expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('updates the template, never publishes, and saves the session', async () => {
      await seed();
      mocks.get
        .mockResolvedValueOnce(sdkOk(remoteTemplate(CREATED_AT)))
        .mockResolvedValueOnce(sdkOk(remoteTemplate(UPDATED_AT)));
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync(refineDir(), { recursive: true });
      writeFileSync(join(refineDir(), 'template.tsx'), '// hand edit');
      await parseGenerate(['Shorter button', '--refine', TEMPLATE_ID]);

      expect(refineInput()).toMatchObject({
        templateId: TEMPLATE_ID,
        request: 'Shorter button',
      });
      expect(mocks.update).toHaveBeenCalledTimes(1);
      const [id, payload] = mocks.update.mock.calls[0];
      expect(id).toBe(TEMPLATE_ID);
      expect(Object.keys(payload).sort()).toEqual([
        'html',
        'subject',
        'text',
        'variables',
      ]);
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.publish).not.toHaveBeenCalled();
      expect(
        readFileSync(join(refineDir(), 'template.prev.tsx'), 'utf-8'),
      ).toBe('// hand edit');
      expect(
        (await loadSession(TEMPLATE_ID, storeDeps()))?.remoteUpdatedAt,
      ).toBe(UPDATED_AT);
      expect(output()).toMatchObject({
        id: TEMPLATE_ID,
        created: false,
        status: 'draft',
        out_dir: refineDir(),
      });
    });

    it('sends the name only when --name is given', async () => {
      await seed();
      await parseGenerate([
        'Shorter button',
        '--refine',
        TEMPLATE_ID,
        '--name',
        'Reset v2',
      ]);
      expect(mocks.update.mock.calls[0][1].name).toBe('Reset v2');
      expect((await loadSession(TEMPLATE_ID, storeDeps()))?.name).toBe(
        'Reset v2',
      );
    });

    it('calls no model with --brand-color alone', async () => {
      await seed({ brandOverrides: { font: 'Inter' } });
      await parseGenerate(['--refine', TEMPLATE_ID, '--brand-color', '0A5FFF']);
      expect(refineInput().request).toBeUndefined();
      expect(refineInput().brandKit?.colors?.primary.value).toBe('#0A5FFF');
      expect(brandInput()).toMatchObject({
        url: 'https://acme.com/',
        overrides: { brandColor: '#0A5FFF', font: 'Inter' },
      });
      expect(output().usage.model_calls).toBe(0);
      expect(
        (await loadSession(TEMPLATE_ID, storeDeps()))?.brandOverrides,
      ).toEqual({ brandColor: '#0A5FFF', font: 'Inter' });
    });

    it('gives missing_prompt with no prompt and no theme flag', async () => {
      await seed();
      expect(await fails(['--refine', TEMPLATE_ID])).toBe('missing_prompt');
      expect(mocks.refineTemplate).not.toHaveBeenCalled();
    });

    it('writes files only with --no-create and needs no Resend key', async () => {
      await seed();
      delete process.env.RESEND_API_KEY;
      await parseGenerate([
        'Shorter button',
        '--refine',
        TEMPLATE_ID,
        '--no-create',
      ]);
      expect(mocks.get).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
      expect(existsSync(join(refineDir(), 'ast.json'))).toBe(true);
      expect(output()).toMatchObject({ id: TEMPLATE_ID, status: null });
    });

    it('prints the model message when it made no change', async () => {
      await seed();
      mocks.refineTemplate.mockImplementation(async (input: RefineInput) => {
        const result = refineResult(input.brandKit as BrandKit, 1);
        result.report.warnings = ['refine_no_change'];
        result.report.message = 'Colours come from the brand kit.';
        return result;
      });
      await parseGenerate(['Make it blue', '--refine', TEMPLATE_ID]);
      const warning = output().warnings.find(
        (entry: { code: string }) => entry.code === 'refine_no_change',
      );
      expect(warning.message).toContain('Colours come from the brand kit.');
      expect(warning.message).toContain('--brand-color');
    });

    it('offers to save a standing rule in an interactive refine', async () => {
      await seed();
      setTty(true);
      mocks.confirm.mockResolvedValue(true);
      await parseGenerate(['Never use a hero image', '--refine', TEMPLATE_ID]);
      expect(mocks.confirm).toHaveBeenCalledWith({
        message: 'Save this as a rule for later emails?',
      });
      const prefs = JSON.parse(
        (await mocks.store.read('preferences.json')) ?? '{}',
      );
      expect(prefs.corrections).toMatchObject([
        { scope: 'global', text: 'Never use a hero image' },
      ]);
    });

    it('falls back to a neutral kit when the stored site is now blocked', async () => {
      await seed();
      mocks.extractBrandKit.mockImplementation(async (input: BrandInput) => {
        if (input.url) {
          throw new EngineError(
            'url_blocked',
            'acme.com resolves to a private address.',
          );
        }
        return brandResult(
          { level: 'none' },
          makeBrand({ url: '', primary: input.overrides.brandColor }),
        );
      });
      await parseGenerate(['--refine', TEMPLATE_ID, '--brand-color', '0A5FFF']);
      expect(mocks.extractBrandKit).toHaveBeenCalledTimes(2);
      expect(mocks.extractBrandKit.mock.calls[1][0].url).toBeUndefined();
      expect(refineInput().brandKit?.colors?.primary.value).toBe('#0A5FFF');
      expect(
        output().warnings.map((entry: { code: string }) => entry.code),
      ).toContain('source_blocked');
      expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('still exits with 130 when the brand step is cancelled', async () => {
      await seed();
      mocks.extractBrandKit.mockImplementation(
        async (_input: BrandInput, deps: { signal?: AbortSignal }) => {
          try {
            mocks.sigint?.();
          } catch {}
          throw deps.signal?.reason;
        },
      );
      await expectExitCode(130, () =>
        parseGenerate(['--refine', TEMPLATE_ID, '--brand-color', '0A5FFF']),
      );
      expect(mocks.refineTemplate).not.toHaveBeenCalled();
    });

    it('says the template was not updated when a refine fails the checks', async () => {
      await seed();
      mocks.refineTemplate.mockImplementation(async (input: RefineInput) => {
        const result = refineResult(input.brandKit as BrandKit, 2);
        result.status = 'validation_failed';
        result.report.repairRounds = 1;
        result.report.issues = [
          {
            path: '/blocks/3/href',
            rule: 'A06',
            message: 'bad link',
            severity: 'error',
          },
        ];
        return result;
      });
      expect(await fails(['Shorter button', '--refine', TEMPLATE_ID])).toBe(
        'validation_failed',
      );
      expect(errorText()).toContain('after 1 repair round (A06)');
      expect(errorText()).toContain('The template was not updated.');
      expect(errorText()).not.toContain('No template was created');
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it('fails with session_conflict when another run saved the session meanwhile', async () => {
      await seed();
      mocks.refineTemplate.mockImplementation(async (input: RefineInput) => {
        const base = await loadSession(TEMPLATE_ID, storeDeps());
        if (!base) {
          throw new Error('missing');
        }
        const other = withLogEntry(
          base,
          { request: 'other run', mode: 'patch', changed: [] },
          new Date().toISOString(),
        );
        await writeSession(TEMPLATE_ID, other, storeDeps());
        const result = refineResult(input.brandKit as BrandKit, 1);
        result.session = withLogEntry(
          base,
          { request: 'Shorter button', mode: 'patch', changed: [] },
          new Date().toISOString(),
        );
        return result;
      });
      expect(await fails(['Shorter button', '--refine', TEMPLATE_ID])).toBe(
        'session_conflict',
      );
      expect(mocks.update).not.toHaveBeenCalled();
      expect(
        (await loadSession(TEMPLATE_ID, storeDeps()))?.log.map(
          (entry) => entry.request,
        ),
      ).toEqual(['other run']);
    });

    it('finds the session for an upper-case template id', async () => {
      await seed();
      await parseGenerate([
        'Shorter button',
        '--refine',
        TEMPLATE_ID.toUpperCase(),
      ]);
      expect(refineInput().templateId).toBe(TEMPLATE_ID);
      expect(mocks.get).toHaveBeenCalledWith(TEMPLATE_ID);
      expect(output().id).toBe(TEMPLATE_ID);
    });

    it('explains a change that the checks rejected', async () => {
      await seed();
      mocks.refineTemplate.mockImplementation(async (input: RefineInput) => {
        const result = refineResult(input.brandKit as BrandKit, 2);
        result.report.warnings = ['refine_rejected'];
        result.report.message =
          'It did not pass the checks (A06: the link host is not allowed).';
        return result;
      });
      await parseGenerate(['Link to evil.example', '--refine', TEMPLATE_ID]);
      const warning = output().warnings.find(
        (entry: { code: string }) => entry.code === 'refine_rejected',
      );
      expect(warning.message).toBe(
        'The change was not applied. It did not pass the checks (A06: the link host is not allowed).',
      );
    });

    it('does not offer a rule in non-interactive mode', async () => {
      await seed();
      await parseGenerate(['Never use a hero image', '--refine', TEMPLATE_ID]);
      expect(mocks.confirm).not.toHaveBeenCalled();
      expect(await mocks.store.read('preferences.json')).toBeUndefined();
    });
  });
});
