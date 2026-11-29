import { mkdtempSync, rmSync } from 'node:fs';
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
import type {
  BrandInput,
  BrandKit,
  BrandResult,
  GenerateInput,
  GenerateResult,
} from '../../../src/engine/types';
import * as files from '../../../src/lib/files';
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

const mocks = vi.hoisted(() => ({
  extractBrandKit: vi.fn(),
  generateTemplate: vi.fn(),
  refineTemplate: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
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
    templates = { create: mocks.create, update: mocks.update, get: mocks.get };
  },
}));

vi.mock('../../../src/engine/index', () => ({
  extractBrandKit: mocks.extractBrandKit,
  generateTemplate: mocks.generateTemplate,
  refineTemplate: mocks.refineTemplate,
  toBrandDeps: (deps: unknown) => deps,
}));

vi.mock('../../../src/lib/ai-runtime', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/lib/ai-runtime')>();
  return {
    ...actual,
    createAiRuntime: (opts: { signal?: AbortSignal } = {}) => ({
      store: {},
      clock: {},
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

const generateResult = (kit: BrandKit): GenerateResult => {
  const ast = JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset));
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
    html: '<!DOCTYPE html><html><body>{{{reset_url}}}</body></html>',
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
    session: {} as GenerateResult['session'],
  };
};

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

    it('does not create a Resend template in M4', async () => {
      await parseGenerate(['Welcome email', '--url', 'acme.com']);
      expect(mocks.create).not.toHaveBeenCalled();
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

  describe('Files', () => {
    it('skips the link confirmation while draft creation is off', async () => {
      await parseGenerate(['Welcome email']);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
      expect(output()).toMatchObject({ id: null, created: false });
    });

    it('uses <slug>-2 when a regular file has the default folder name', async () => {
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync(join(tmp, 'emails'), { recursive: true });
      writeFileSync(join(tmp, 'emails', 'reset-your-acme-password'), 'x');
      await parseGenerate(['Password reset email', '--no-create']);
      expect(output().out_dir).toBe(
        join(tmp, 'emails', 'reset-your-acme-password-2'),
      );
    });

    it('writes the six files and reports the JSON keys of 2.4.4', async () => {
      await parseGenerate(['Password reset email', '--no-create']);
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
      expect(result.name).toBe('Reset your Acme password');
      expect(result.out_dir).toBe(
        join(tmp, 'emails', 'reset-your-acme-password'),
      );
      expect(result.cost_estimate).toEqual({
        currency: 'USD',
        amount: 0.0025,
        basis: 'list price, estimate',
      });
    });
  });
});
