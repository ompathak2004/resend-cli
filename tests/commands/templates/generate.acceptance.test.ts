import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
import { captureTestEnv, setupOutputSpies } from '../../helpers';
import {
  AI_FIXTURES_DIR,
  EXAMPLE_PROMPT,
  EXAMPLE_URL,
  exampleSite,
  OFFLINE_EXAMPLE_ARGS,
  parseGenerate,
  runtimeHooks,
  SYNTHETIC_WIRE_NEUTRAL,
  syntheticCerebrasFetch,
} from './generate-fixtures';

vi.mock('../../../src/lib/ai-runtime', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../src/lib/ai-runtime')>();
  const hooks = (await import('./generate-fixtures')).runtimeHooks;
  return {
    ...actual,
    createAiRuntime: (
      opts: Parameters<typeof actual.createAiRuntime>[0] = {},
    ) => {
      const deps = actual.createAiRuntime({
        ...opts,
        ...(hooks.fetch ? { fetch: hooks.fetch } : {}),
      });
      const site = hooks.site;
      return site
        ? { ...deps, transport: site.transport, resolveDns: site.resolveDns }
        : deps;
    },
  };
});

const OUTPUT_FILES = [
  'ast.json',
  'brand-kit.json',
  'report.json',
  'template.html',
  'template.tsx',
  'template.txt',
];

const EXAMPLE_10_ARGS = [
  EXAMPLE_PROMPT,
  '--url',
  EXAMPLE_URL,
  '--no-create',
  '--json',
];

describe('M4 acceptance: example 10 of 2.4.8 with replay fixtures', () => {
  const restoreEnv = captureTestEnv();
  let tmp: string;
  let cwdSpy: MockInstance | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'resend-generate-'));
    process.env.XDG_CONFIG_HOME = join(tmp, 'config');
    process.env.RESEND_AI_FIXTURES = 'replay';
    process.env.RESEND_AI_FIXTURES_DIR = AI_FIXTURES_DIR;
    delete process.env.CEREBRAS_API_KEY;
    delete process.env.RESEND_API_KEY;
    runtimeHooks.site = exampleSite();
    runtimeHooks.fetch = vi.fn(async () => {
      throw new Error('The model must not be called in replay mode.');
    }) as unknown as typeof globalThis.fetch;
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(join(tmp, 'project'));
  });

  afterEach(() => {
    cwdSpy?.mockRestore();
    restoreEnv();
    runtimeHooks.site = undefined;
    runtimeHooks.fetch = undefined;
    rmSync(tmp, { recursive: true, force: true });
  });

  const run = async (args = EXAMPLE_10_ARGS) => {
    const spies = setupOutputSpies();
    await parseGenerate(args);
    const output = spies.logSpy.mock.calls.map((call) => call[0]).join('\n');
    spies.logSpy.mockRestore();
    spies.stderrSpy.mockRestore();
    return JSON.parse(output);
  };

  it('writes the six files with no key, no network, and no model call', async () => {
    const first = await run();

    expect(first.object).toBe('template');
    expect(first.id).toBeNull();
    expect(first.created).toBe(false);
    expect(first.type).toBe('password_reset');
    expect(first.out_dir).toBe(
      join(tmp, 'project', 'emails', 'reset-your-example-cloud-password'),
    );
    expect(readdirSync(first.out_dir).sort()).toEqual(OUTPUT_FILES);
    expect(Object.keys(first.files).sort()).toEqual([
      'ast',
      'brand_kit',
      'html',
      'report',
      'text',
      'tsx',
    ]);
    const html = readFileSync(join(first.out_dir, 'template.html'), 'utf-8');
    expect(html.startsWith('<!DOCTYPE html')).toBe(true);
    expect(html).toContain('{{{reset_url}}}');
    expect(first.checks.errors).toBe(0);
    expect(first.usage.model_calls).toBe(2);
    expect(first.cache).toMatchObject({ plan: 'miss', write: 'miss' });
    expect(runtimeHooks.fetch).not.toHaveBeenCalled();
    expect(runtimeHooks.site?.unplanned).toEqual([]);

    const second = await run();
    expect(second.usage.model_calls).toBe(0);
    expect(second.cost_estimate.amount).toBe(0);
    expect(second.cache).toMatchObject({
      brand_kit: 'hit',
      plan: 'hit',
      write: 'hit',
      fetch: 'hit',
    });
    expect(second.out_dir).toBe(`${first.out_dir}-2`);
    expect(readFileSync(join(second.out_dir, 'template.html'), 'utf-8')).toBe(
      html,
    );
  });

  it('runs the offline help example with no URL, no key, and no network', async () => {
    const first = await run(OFFLINE_EXAMPLE_ARGS);
    expect(readdirSync(first.out_dir).sort()).toEqual(OUTPUT_FILES);
    expect(first.brand.primary).toBe('#0A5FFF');
    expect(first.checks.errors).toBe(0);
    expect(first.usage.model_calls).toBe(2);
    expect(runtimeHooks.site?.calls).toEqual([]);
    expect(runtimeHooks.fetch).not.toHaveBeenCalled();
    const second = await run(OFFLINE_EXAMPLE_ARGS);
    expect(second.usage.model_calls).toBe(0);
    expect(second.cache).toMatchObject({ plan: 'hit', write: 'hit' });
  });
});

describe.runIf(process.env.RECORD_AI_FIXTURES === '1')(
  'record the synthetic fixtures for example 10',
  () => {
    const restoreEnv = captureTestEnv();

    it.each([
      ['example 10', EXAMPLE_10_ARGS, {}],
      [
        'the offline example',
        OFFLINE_EXAMPLE_ARGS,
        { email_ast: SYNTHETIC_WIRE_NEUTRAL },
      ],
    ] as const)('records %s through the record path over a stubbed fetch', async (_name, args, values) => {
      const tmp = mkdtempSync(join(tmpdir(), 'resend-record-'));
      const stub = syntheticCerebrasFetch(values);
      process.env.XDG_CONFIG_HOME = join(tmp, 'config');
      process.env.RESEND_AI_FIXTURES = 'record';
      process.env.RESEND_AI_FIXTURES_DIR = AI_FIXTURES_DIR;
      process.env.CEREBRAS_API_KEY = 'synthetic-key-not-real';
      process.env.RESEND_AI_BASE_URL = 'http://localhost:9/v1';
      runtimeHooks.site = exampleSite();
      runtimeHooks.fetch = stub.fetch;
      const cwdSpy = vi
        .spyOn(process, 'cwd')
        .mockReturnValue(join(tmp, 'project'));
      try {
        const spies = setupOutputSpies();
        await parseGenerate([...args]);
        spies.logSpy.mockRestore();
        spies.stderrSpy.mockRestore();
        expect(stub.calls).toEqual(['email_plan', 'email_ast']);
      } finally {
        cwdSpy.mockRestore();
        restoreEnv();
        runtimeHooks.site = undefined;
        runtimeHooks.fetch = undefined;
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  },
);
