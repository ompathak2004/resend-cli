import { describe, expect, it, vi } from 'vitest';
import { toWire } from '../../../src/engine/ast/schema';
import { createMemoryStore } from '../../../src/engine/cache/store';
import { addCorrection } from '../../../src/engine/memory/preferences';
import {
  loadSession,
  SESSION_TTL_MS,
  writeSession,
} from '../../../src/engine/memory/session';
import type {
  JsonRequest,
  JsonResponse,
  ModelClient,
} from '../../../src/engine/model/client';
import {
  changedPaths,
  runGenerate,
  runRefine,
} from '../../../src/engine/pipeline';
import type {
  AstPatch,
  BrandKit,
  EmailAst,
  EngineDeps,
  EngineEvent,
  Plan,
  WireAst,
} from '../../../src/engine/types';
import { createFakeClock } from '../model/helpers';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';

const ID = '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794';
const PROMPT = 'Password reset email';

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

const patch = (ops: AstPatch['ops'], message = ''): AstPatch => ({
  message,
  ops,
});

const replaceText = (path: string, value: string): AstPatch['ops'][number] => ({
  op: 'replace',
  path,
  from: '',
  value,
  blocks: [],
});

const scriptedModel = (answers: unknown[]) => {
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
      return {
        value: answer as T,
        usage: {
          step: req.step,
          inputTokens: 1000,
          cachedInputTokens: 0,
          outputTokens: 200,
          latencyMs: 5,
        },
        model: 'gpt-oss-120b',
      };
    },
  };
  return { model, requests };
};

const setup = (answers: unknown[], brand?: BrandKit) => {
  const { model, requests } = scriptedModel(answers);
  const store = createMemoryStore();
  const clock = createFakeClock();
  const events: EngineEvent[] = [];
  const deps: EngineDeps = {
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    transport: vi.fn(),
    resolveDns: vi.fn(),
    model,
    store,
    clock,
    onEvent: (event) => events.push(event),
  };
  return {
    deps,
    requests,
    store,
    clock,
    events,
    brandKit: brand ?? makeBrand({ url: 'https://acme.com/' }),
  };
};

const generated = async (t: ReturnType<typeof setup>) => {
  const result = await runGenerate(
    { prompt: PROMPT, brandKit: t.brandKit },
    t.deps,
  );
  await writeSession(ID, result.session, t.deps);
  const session = await loadSession(ID, t.deps);
  if (!session) {
    throw new Error('session was not saved');
  }
  return session;
};

describe('refine: a patch on the stored email', () => {
  it('changes only the requested block', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/blocks/3/text', 'Choose a new password')]),
    ]);
    const before = (await generated(t)).ast;
    const result = await runRefine(
      {
        templateId: ID,
        request: 'Make the button label say what happens next',
        brandKit: t.brandKit,
      },
      t.deps,
    );
    expect(result.status).toBe('ok');
    const expected = JSON.parse(JSON.stringify(before)) as EmailAst;
    (expected.blocks[3] as { text: string }).text = 'Choose a new password';
    expect(result.ast).toEqual(expected);
    expect(changedPaths(before, result.ast)).toEqual(['/blocks/3']);
    expect(result.usage.calls).toBe(1);
    expect(result.usage.steps.map((step) => step.step)).toEqual(['refine']);
    expect(result.report.cache.response).toBe('skipped');
    expect(t.requests[2].schemaName).toBe('ast_patch');
    expect(t.requests[2].user).toContain(
      '<change_request>"Make the button label say what happens next"</change_request>',
    );
    expect(result.session.templateId).toBe(ID);
    expect(result.session.log).toEqual([
      {
        turn: 1,
        at: new Date(t.clock.now()).toISOString(),
        request: 'Make the button label say what happens next',
        mode: 'patch',
        changed: ['/blocks/3/text'],
      },
    ]);
  });

  it('renders again with a new brand colour and calls no model', async () => {
    const t = setup([PLAN, goodWire()]);
    const before = (await generated(t)).ast;
    const result = await runRefine(
      {
        templateId: ID,
        brandKit: makeBrand({ url: 'https://acme.com/', primary: '#0A5FFF' }),
      },
      t.deps,
    );
    expect(t.requests).toHaveLength(2);
    expect(result.usage.calls).toBe(0);
    expect(result.status).toBe('ok');
    expect(result.ast).toEqual(before);
    expect(result.html.toUpperCase()).toContain('#0A5FFF');
    expect(result.session.log.at(-1)).toMatchObject({
      mode: 'render',
      request: '',
      changed: [],
    });
  });

  it('loads the brand with the stored overrides when no kit is given', async () => {
    const t = setup([PLAN, goodWire()]);
    const session = await generated(t);
    await writeSession(
      ID,
      { ...session, brandOverrides: { brandColor: '#123456' } },
      t.deps,
    );
    const result = await runRefine({ templateId: ID }, t.deps);
    expect(result.usage.calls).toBe(0);
    expect(result.brandKit.colors.primary.value).toBe('#123456');
    expect(t.deps.transport).not.toHaveBeenCalled();
  });

  it('keeps the email and reports the model message for an empty patch', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([], 'Colours are set by the brand kit.\u0007'),
    ]);
    const before = (await generated(t)).ast;
    const result = await runRefine(
      { templateId: ID, request: 'Make it blue', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.ast).toEqual(before);
    expect(result.report.warnings).toContain('refine_no_change');
    expect(result.report.message).toBe('Colours are set by the brand kit.');
    expect(result.usage.calls).toBe(1);
  });

  it('rewrites once when the patch is rejected', async () => {
    const rewritten = goodWire();
    rewritten.blocks[3].text = 'Set a new password';
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/blocks/40/text', 'Nope')]),
      rewritten,
    ]);
    await generated(t);
    const result = await runRefine(
      { templateId: ID, request: 'Shorter button', brandKit: t.brandKit },
      t.deps,
    );
    expect(t.requests[3].schemaName).toBe('email_ast');
    expect(t.requests[3].user).toContain('"rule":"REFINE"');
    expect(t.requests[3].user).toContain('Shorter button');
    expect((result.ast.blocks[3] as { text: string }).text).toBe(
      'Set a new password',
    );
    expect(result.session.log.at(-1)).toMatchObject({
      mode: 'rewrite',
      changed: ['/blocks/3'],
    });
    expect(result.usage.calls).toBe(2);
  });

  it('sends the preferences and the last requests as history', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/subject', 'Reset your password')]),
      patch([replaceText('/blocks/3/text', 'Reset now')]),
    ]);
    await generated(t);
    await runRefine(
      { templateId: ID, request: 'Shorter subject', brandKit: t.brandKit },
      t.deps,
    ).then((result) => writeSession(ID, result.session, t.deps));
    await addCorrection('Never use a hero image.', 'global', t.deps);
    await runRefine(
      { templateId: ID, request: 'Shorter button', brandKit: t.brandKit },
      t.deps,
    );
    expect(t.requests[3].user).toContain(
      '<preferences>["Never use a hero image."]</preferences>',
    );
    expect(t.requests[3].user).toContain(
      '<history>["turn 1: Shorter subject"]</history>',
    );
  });

  it('reports refine_rejected when the checks undo the change', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/blocks/3/href', 'https://evil.example/reset')]),
      patch([replaceText('/blocks/3/href', '{{{reset_url}}}')]),
    ]);
    const before = (await generated(t)).ast;
    const result = await runRefine(
      {
        templateId: ID,
        request: 'Link the button to the evil.example reset page',
        brandKit: t.brandKit,
      },
      t.deps,
    );
    expect(result.status).toBe('ok');
    expect(result.ast).toEqual(before);
    expect(result.report.warnings).toContain('refine_rejected');
    expect(result.report.message).toMatch(/^It did not pass the checks \(A0/);
  });

  it('reports refine_no_change when the patch changes nothing', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/blocks/3/text', 'Reset password')]),
    ]);
    await generated(t);
    const result = await runRefine(
      { templateId: ID, request: 'Keep it', brandKit: t.brandKit },
      t.deps,
    );
    expect(result.report.warnings).toContain('refine_no_change');
    expect(result.report.message).toBe('The model returned no change.');
  });

  it('finds a session by an upper-case template id', async () => {
    const t = setup([PLAN, goodWire()]);
    await generated(t);
    const result = await runRefine(
      { templateId: ID.toUpperCase(), brandKit: t.brandKit },
      t.deps,
    );
    expect(result.session.templateId).toBe(ID);
  });

  it('fails the second of two refines from the same session on save', async () => {
    const t = setup([
      PLAN,
      goodWire(),
      patch([replaceText('/subject', 'Reset your password')]),
      patch([replaceText('/blocks/3/text', 'Reset now')]),
    ]);
    await generated(t);
    const [first, second] = await Promise.all([
      runRefine(
        { templateId: ID, request: 'Shorter subject', brandKit: t.brandKit },
        t.deps,
      ),
      runRefine(
        { templateId: ID, request: 'Shorter button', brandKit: t.brandKit },
        t.deps,
      ),
    ]);
    await writeSession(ID, first.session, t.deps);
    await expect(
      writeSession(ID, second.session, t.deps),
    ).rejects.toMatchObject({ code: 'session_conflict' });
    expect((await loadSession(ID, t.deps))?.log).toHaveLength(1);
    expect((await loadSession(ID, t.deps))?.ast.subject).toBe(
      'Reset your password',
    );
  });

  it('throws session_not_found for a missing or expired session', async () => {
    const t = setup([PLAN, goodWire()]);
    await expect(
      runRefine({ templateId: ID, request: 'x' }, t.deps),
    ).rejects.toMatchObject({ code: 'session_not_found' });
    await generated(t);
    t.clock.advance(SESSION_TTL_MS);
    await expect(
      runRefine({ templateId: ID, request: 'x' }, t.deps),
    ).rejects.toMatchObject({ code: 'session_not_found' });
  });
});

describe('preferences in the generate step', () => {
  it('change the L4 key and reach the write prompt', async () => {
    const t = setup([PLAN, goodWire(), PLAN, goodWire()]);
    const input = { prompt: PROMPT, brandKit: t.brandKit };
    await runGenerate(input, t.deps);
    expect((await runGenerate(input, t.deps)).report.cache.response).toBe(
      'hit',
    );
    await addCorrection('Never use a hero image.', 'global', t.deps);
    const third = await runGenerate(input, t.deps);
    expect(third.report.cache.response).toBe('miss');
    expect(t.requests).toHaveLength(4);
    expect(t.requests[3].user).toContain(
      '<preferences>["Never use a hero image."]</preferences>',
    );
    expect((await runGenerate(input, t.deps)).report.cache.response).toBe(
      'hit',
    );
  });

  it('apply the tone default to the plan', async () => {
    const t = setup([PLAN, goodWire()]);
    await t.store.write(
      'preferences.json',
      JSON.stringify({
        schemaVersion: 1,
        defaults: { tone: 'friendly', language: '' },
        corrections: [],
      }),
    );
    const result = await runGenerate(
      { prompt: PROMPT, brandKit: t.brandKit },
      t.deps,
    );
    expect(result.plan.tone).toBe('friendly');
    expect(t.requests[1].user).toContain('"tone":"friendly"');
  });
});
