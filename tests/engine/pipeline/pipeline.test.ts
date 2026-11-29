import { describe, expect, it, vi } from 'vitest';
import { toWire, toWireBlock } from '../../../src/engine/ast/schema';
import { responsePath } from '../../../src/engine/cache/responses';
import { createMemoryStore } from '../../../src/engine/cache/store';
import type {
  JsonRequest,
  JsonResponse,
  ModelClient,
} from '../../../src/engine/model/client';
import {
  MAX_MODEL_CALLS,
  passesLuhn,
  RETRY_LINES,
  redactSecrets,
  runGenerate,
} from '../../../src/engine/pipeline';
import {
  type AstPatch,
  type BrandKit,
  type EmailAst,
  type EngineDeps,
  EngineError,
  type EngineEvent,
  type Plan,
  type WireAst,
} from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';

const PLAN: Plan = {
  job: 'Let the reader set a new password.',
  type: 'password_reset',
  legalClass: 'transactional',
  language: 'en',
  tone: 'neutral',
  variables: [
    { key: 'first_name', type: 'string', fallback: 'there' },
    { key: 'account_email', type: 'string', fallback: '' },
    { key: 'reset_url', type: 'string', fallback: '' },
    { key: 'expiry_minutes', type: 'number', fallback: '30' },
  ],
};

const goodWire = (): WireAst =>
  toWire(JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset)) as EmailAst);

const badWire = (): WireAst => {
  const wire = goodWire();
  wire.blocks[3].href = 'https://evil.example/reset';
  return wire;
};

type Answer = unknown | ((req: JsonRequest) => unknown);

const scriptedModel = (answers: Answer[]) => {
  const requests: JsonRequest[] = [];
  let index = 0;
  const model: ModelClient = {
    id: 'cerebras:gpt-oss-120b',
    async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
      requests.push(req);
      const answer = answers[index++];
      if (answer === undefined) {
        throw new Error(`No scripted answer for call ${index}`);
      }
      const value = typeof answer === 'function' ? answer(req) : answer;
      if (value instanceof Error) {
        throw value;
      }
      return {
        value: value as T,
        usage: {
          step: req.step,
          inputTokens: 1000,
          cachedInputTokens: 100,
          outputTokens: 500,
          latencyMs: 5,
        },
        model: 'gpt-oss-120b',
      };
    },
  };
  return { model, requests };
};

const setup = (answers: Answer[], opts: { brand?: BrandKit } = {}) => {
  const { model, requests } = scriptedModel(answers);
  const store = createMemoryStore();
  const events: EngineEvent[] = [];
  const deps: EngineDeps = {
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    transport: vi.fn(),
    resolveDns: vi.fn(),
    model,
    store,
    clock: createFakeClock(),
    onEvent: (event) => events.push(event),
  };
  return {
    deps,
    requests,
    store,
    events,
    brandKit: opts.brand ?? makeBrand({ url: 'https://acme.com/' }),
  };
};

const invalid = (reason: string) =>
  new EngineError('ai_invalid_output', 'bad', {
    retryable: true,
    details: {
      step: 'write',
      reason,
      counted: true,
      inputTokens: 900,
      cachedInputTokens: 0,
      outputTokens: 40,
    },
  });

describe('pipeline: happy path and L4 cache', () => {
  it('runs plan and write, renders, writes L4, and emits the events in order', async () => {
    const t = setup([PLAN, goodWire()]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.html.startsWith('<!DOCTYPE html')).toBe(true);
    expect(result.text).toContain('Reset your password');
    expect(result.tsx).toContain("from 'react-email'");
    expect(result.usage.calls).toBe(2);
    expect(result.usage.inputTokens).toBe(2000);
    expect(result.usage.costUsd).toBeCloseTo(
      (2000 * 0.35 + 1000 * 0.75) / 1_000_000,
      10,
    );
    expect(result.report.cache).toEqual({ brandKit: 'hit', response: 'miss' });
    expect(result.report.blocks?.length).toBe(result.ast.blocks.length);
    expect(result.report.lint?.length).toBeGreaterThan(0);
    expect(result.session.templateId).toBe('');
    expect(result.session.originKey).toBe('acme.com');
    expect(t.events.map((event) => event.type)).toEqual([
      'plan:done',
      'write:done',
      'validate:done',
      'render:done',
      'done',
    ]);
    expect(t.requests.map((req) => [req.step, req.schemaName])).toEqual([
      ['plan', 'email_plan'],
      ['write', 'email_ast'],
    ]);
    expect(t.requests[0].maxCompletionTokens).toBe(800);
    expect(t.requests[0].temperature).toBe(0);
    expect(t.requests[1].maxCompletionTokens).toBe(4000);
    expect(t.requests[1].temperature).toBe(0.3);
    expect(t.requests[1].user).toContain('<recipe type="password_reset">');
    const files = await t.store.list('cache/responses');
    expect(files).toHaveLength(1);
  });

  it('serves a repeated request from L4 with 0 model calls', async () => {
    const t = setup([PLAN, goodWire()]);
    const input = { prompt: 'Password reset email', brandKit: t.brandKit };
    const first = await runGenerate(input, t.deps);
    t.events.length = 0;
    const second = await runGenerate(
      { ...input, prompt: ' Password  reset email ' },
      t.deps,
    );
    expect(t.requests).toHaveLength(2);
    expect(second.usage.calls).toBe(0);
    expect(second.usage.costUsd).toBe(0);
    expect(second.report.cache.response).toBe('hit');
    expect(second.html).toBe(first.html);
    expect(t.events.slice(0, 2)).toEqual([
      {
        type: 'plan:done',
        emailType: 'password_reset',
        variables: 4,
        cache: 'hit',
      },
      { type: 'write:done', blocks: first.ast.blocks.length, cache: 'hit' },
    ]);
  });

  it('renders a cached AST again with a new brand colour', async () => {
    const t = setup([PLAN, goodWire()]);
    await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    const red = makeBrand({ url: 'https://acme.com/', primary: '#B91C1C' });
    const second = await runGenerate(
      { prompt: 'Password reset email', brandKit: red },
      t.deps,
    );
    expect(second.usage.calls).toBe(0);
    expect(second.html.toUpperCase()).toContain('#B91C1C');
  });

  it('skips the L4 read with noCache but still writes it', async () => {
    const t = setup([PLAN, goodWire(), PLAN, goodWire()]);
    const input = { prompt: 'Password reset email', brandKit: t.brandKit };
    await runGenerate(input, t.deps);
    const second = await runGenerate({ ...input, noCache: true }, t.deps);
    expect(second.usage.calls).toBe(2);
    expect(second.report.cache.response).toBe('skipped');
    expect(await t.store.list('cache/responses')).toHaveLength(1);
  });

  it('deletes an L4 entry that no longer validates and continues as a miss', async () => {
    const t = setup([PLAN, goodWire(), PLAN, goodWire()]);
    const input = { prompt: 'Password reset email', brandKit: t.brandKit };
    await runGenerate(input, t.deps);
    const [name] = await t.store.list('cache/responses');
    const path = `cache/responses/${name}`;
    const entry = JSON.parse((await t.store.read(path)) as string);
    entry.ast.blocks[3].href = 'https://evil.example/x';
    await t.store.write(path, JSON.stringify(entry));
    const second = await runGenerate(input, t.deps);
    expect(second.usage.calls).toBe(2);
    expect(second.report.cache.response).toBe('miss');
    expect(responsePath(name.replace('.json', ''))).toBe(path);
  });

  it('uses the --type flag over the plan type', async () => {
    const t = setup([{ ...PLAN, type: 'welcome' }, goodWire()]);
    const result = await runGenerate(
      {
        prompt: 'Password reset email',
        brandKit: t.brandKit,
        type: 'password_reset',
      },
      t.deps,
    );
    expect(result.plan.type).toBe('password_reset');
    expect(t.requests[0].user).toContain(
      '<fixed_type>"password_reset"</fixed_type>',
    );
  });
});

describe('pipeline: invalid output and repair', () => {
  it('retries the write once after a tool call and counts both calls', async () => {
    const t = setup([PLAN, invalid('tool_call'), goodWire()]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.usage.calls).toBe(3);
    expect(result.usage.steps[1]).toMatchObject({
      step: 'write',
      inputTokens: 900,
      outputTokens: 40,
    });
    expect(t.requests[2].user.endsWith(RETRY_LINES.tool_call)).toBe(true);
  });

  it('sets low effort and asks for brevity after a length failure', async () => {
    const t = setup([PLAN, invalid('length'), goodWire()]);
    await runGenerate(
      {
        prompt: 'Password reset email',
        brandKit: t.brandKit,
        reasoningEffort: 'medium',
      },
      t.deps,
    );
    expect(t.requests[1].reasoningEffort).toBe('medium');
    expect(t.requests[1].maxCompletionTokens).toBe(5500);
    expect(t.requests[2].reasoningEffort).toBe('low');
    expect(t.requests[2].user.endsWith(RETRY_LINES.length)).toBe(true);
  });

  it('throws ai_invalid_output when the retry fails too', async () => {
    const t = setup([PLAN, invalid('parse'), invalid('parse')]);
    const events: string[] = [];
    t.deps.onEvent = (event) => events.push(event.type);
    await expect(
      runGenerate(
        { prompt: 'Password reset email', brandKit: t.brandKit },
        t.deps,
      ),
    ).rejects.toMatchObject({ code: 'ai_invalid_output' });
    expect(events.at(-1)).toBe('error');
    expect(await t.store.list('cache/responses')).toEqual([]);
  });

  it('treats a write result with the wrong shape as a parse failure', async () => {
    const t = setup([PLAN, { blocks: 'nope' }, goodWire()]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.usage.calls).toBe(3);
    expect(t.requests[2].user.endsWith(RETRY_LINES.parse)).toBe(true);
  });

  it('fixes an error with a round-1 patch', async () => {
    const patch: AstPatch = {
      message: '',
      ops: [
        {
          op: 'replace',
          path: '/blocks/3/href',
          from: '',
          value: '{{{reset_url}}}',
          blocks: [],
        },
      ],
    };
    const t = setup([PLAN, badWire(), patch]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.usage.calls).toBe(3);
    expect(result.report.repairRounds).toBe(1);
    expect(t.requests[2]).toMatchObject({
      step: 'repair',
      schemaName: 'ast_patch',
      maxCompletionTokens: 1500,
    });
    expect(t.requests[2].user).toContain('"rule":"A06"');
    expect(t.requests[2].user).toContain('<allowed_urls>');
    expect(t.events.map((event) => event.type)).toEqual([
      'plan:done',
      'write:done',
      'validate:done',
      'repair:start',
      'repair:done',
      'validate:done',
      'render:done',
      'done',
    ]);
  });

  it('rejects a patch that touches a path with no error, then rewrites in round 2', async () => {
    const patch: AstPatch = {
      message: '',
      ops: [
        {
          op: 'replace',
          path: '/subject',
          from: '',
          value: 'Other',
          blocks: [],
        },
      ],
    };
    const t = setup([PLAN, badWire(), patch, goodWire()]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.usage.calls).toBe(MAX_MODEL_CALLS);
    expect(result.report.repairRounds).toBe(2);
    expect(result.ast.subject).toBe(goodWire().subject);
    expect(t.requests[3]).toMatchObject({
      schemaName: 'email_ast',
      maxCompletionTokens: 4000,
    });
    expect(t.requests[3].user).not.toContain('# Patch format');
    const done = t.events.filter((event) => event.type === 'repair:done');
    expect(done).toEqual([
      { type: 'repair:done', round: 1, mode: 'patch', applied: false },
      { type: 'repair:done', round: 2, mode: 'rewrite', applied: true },
    ]);
  });

  it('returns validation_failed after two rounds and caches nothing', async () => {
    const t = setup([PLAN, badWire(), { message: 'no', ops: [] }, badWire()]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('validation_failed');
    expect(result.report.status).toBe('validation_failed');
    expect(result.report.issues.some((entry) => entry.rule === 'A06')).toBe(
      true,
    );
    expect(result.html).toBe('');
    expect(result.usage.calls).toBe(4);
    expect(await t.store.list('cache/responses')).toEqual([]);
    expect(t.events.at(-1)).toMatchObject({
      type: 'done',
      status: 'validation_failed',
    });
  });

  it('never makes more than 4 model calls', async () => {
    const t = setup([
      PLAN,
      invalid('parse'),
      badWire(),
      invalid('parse'),
      badWire(),
      badWire(),
    ]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(t.requests).toHaveLength(4);
    expect(result.usage.calls).toBe(4);
    expect(result.status).toBe('validation_failed');
  });

  it('adds an inserted block through a patch for an error on /blocks', async () => {
    const wire = goodWire();
    wire.blocks.splice(3, 1);
    const patch: AstPatch = {
      message: '',
      ops: [
        {
          op: 'add',
          path: '/blocks/3',
          from: '',
          value: '',
          blocks: [goodWire().blocks[3]],
        },
      ],
    };
    const t = setup([PLAN, wire, patch]);
    const result = await runGenerate(
      { prompt: 'Password reset email', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.ast.blocks[3]).toEqual(
      expect.objectContaining({ type: 'button', href: '{{{reset_url}}}' }),
    );
    expect(toWireBlock(result.ast.blocks[3]).type).toBe('button');
  });
});

describe('pipeline: input, brand, and abort', () => {
  it('rejects a missing or long prompt before any work', async () => {
    const t = setup([]);
    await expect(runGenerate({ prompt: '  ' }, t.deps)).rejects.toMatchObject({
      code: 'missing_prompt',
    });
    await expect(
      runGenerate({ prompt: 'x'.repeat(4001) }, t.deps),
    ).rejects.toMatchObject({ code: 'prompt_too_long' });
    expect(t.requests).toEqual([]);
  });

  it('extracts the neutral kit itself when no brand kit and no URL are given', async () => {
    const wire = goodWire();
    wire.blocks[wire.blocks.length - 1].items = [];
    const t = setup([PLAN, wire]);
    const result = await runGenerate(
      { prompt: 'Password reset email' },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.report.cache.brandKit).toBe('none');
    expect(result.brandKit.colors.primary.value).toBe('#111111');
    expect(t.events[0]).toEqual({ type: 'brand:start', url: '' });
    expect(t.deps.transport).not.toHaveBeenCalled();
  });

  it('redacts secrets in the prompt before the model call', async () => {
    const t = setup([PLAN, goodWire()]);
    const result = await runGenerate(
      {
        prompt:
          'Password reset email, key re_abcdefghijklmnop1234 card 4111 1111 1111 1111',
        brandKit: t.brandKit,
      },
      t.deps,
    );
    for (const req of t.requests) {
      expect(req.user).not.toContain('re_abcdefghijklmnop1234');
      expect(req.user).not.toContain('4111 1111 1111 1111');
      expect(req.user).toContain('[REDACTED]');
    }
    expect(result.report.warnings).toContain('prompt_secret_redacted');
  });

  it('stops with the abort reason and writes nothing', async () => {
    const controller = new AbortController();
    const t = setup([
      PLAN,
      () => {
        controller.abort(new DOMException('Aborted', 'AbortError'));
        return goodWire();
      },
    ]);
    t.deps.signal = controller.signal;
    await expect(
      runGenerate(
        { prompt: 'Password reset email', brandKit: t.brandKit },
        t.deps,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(t.store.files.size).toBe(0);
    expect(t.events.some((event) => event.type === 'error')).toBe(false);
  });

  it('throws ai_timeout when the total deadline has passed', async () => {
    const clock = createFakeClock();
    const t = setup([
      PLAN,
      () => {
        clock.advance(121_000);
        return badWire();
      },
    ]);
    t.deps.clock = clock;
    await expect(
      runGenerate(
        { prompt: 'Password reset email', brandKit: t.brandKit },
        t.deps,
      ),
    ).rejects.toMatchObject({ code: 'ai_timeout' });
  });
});

describe('redactSecrets', () => {
  it('replaces keys, tokens, and Luhn-valid card numbers', () => {
    const { text, warnings } = redactSecrets(
      'a re_1234567890abcdefgh b AKIAABCDEFGHIJKLMNOP c 4242-4242-4242-4242 d 1234 5678 9012 3456',
    );
    expect(text).toBe(
      'a [REDACTED] b [REDACTED] c [REDACTED] d 1234 5678 9012 3456',
    );
    expect(warnings).toEqual(['prompt_secret_redacted']);
    expect(passesLuhn('4242424242424242')).toBe(true);
  });

  it('warns about many email addresses but keeps them', () => {
    const { text, warnings } = redactSecrets('a@x.com b@x.com c@x.com d@x.com');
    expect(text).toContain('a@x.com');
    expect(warnings).toEqual(['prompt_recipient_data']);
  });
});
