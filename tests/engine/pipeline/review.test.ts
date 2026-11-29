import { describe, expect, it, vi } from 'vitest';
import { applyPatch } from '../../../src/engine/ast/patch';
import { toWire } from '../../../src/engine/ast/schema';
import { createMemoryStore } from '../../../src/engine/cache/store';
import type {
  JsonRequest,
  JsonResponse,
  ModelClient,
} from '../../../src/engine/model/client';
import { estimateTokens } from '../../../src/engine/model/client';
import {
  redactSecrets,
  runGenerate,
  STEP_BUDGETS,
} from '../../../src/engine/pipeline';
import type {
  EmailAst,
  EngineDeps,
  EngineEvent,
  Plan,
  WireAst,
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

const model = (answers: unknown[], gate?: Promise<void>) => {
  const requests: JsonRequest[] = [];
  let index = 0;
  const client: ModelClient = {
    id: 'cerebras:gpt-oss-120b',
    async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
      requests.push(req);
      const value = answers[index++];
      if (gate) {
        await gate;
      }
      if (value === undefined) {
        throw new Error(`No scripted answer for call ${index}`);
      }
      return {
        value: value as T,
        usage: {
          step: req.step,
          inputTokens: 10,
          cachedInputTokens: 0,
          outputTokens: 5,
          latencyMs: 0,
        },
        model: 'x',
      };
    },
  };
  return { client, requests };
};

const depsFor = (client: ModelClient, store = createMemoryStore()) => {
  const events: EngineEvent[] = [];
  const deps: EngineDeps = {
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    transport: vi.fn(),
    resolveDns: vi.fn(),
    model: client,
    store,
    clock: createFakeClock(),
    onEvent: (event) => events.push(event),
  };
  return { deps, events, store };
};

const brandKit = makeBrand({ url: 'https://acme.com/' });
const INPUT = { prompt: 'Password reset email', brandKit };

type Entry = Record<string, unknown> & { ast: EmailAst; plan: Plan };

describe('review 1: private keys are redacted completely', () => {
  const body =
    'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun\nVTLw7onLRnrq0/IzW7yWR7QkrmBL7jTKEn5u';

  it('removes the block from BEGIN through END', () => {
    const { text, warnings } = redactSecrets(
      `Email about rotation. -----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY----- Thanks.`,
    );
    expect(text).toBe('Email about rotation. [REDACTED] Thanks.');
    expect(warnings).toContain('prompt_secret_redacted');
  });

  it('removes everything after BEGIN when END is missing', () => {
    const { text } = redactSecrets(`Key: -----BEGIN PRIVATE KEY-----\n${body}`);
    expect(text).toBe('Key: [REDACTED]');
  });

  it('removes two keys separately', () => {
    const one = `-----BEGIN EC PRIVATE KEY-----\n${body}\n-----END EC PRIVATE KEY-----`;
    const { text } = redactSecrets(`a ${one} b ${one} c`);
    expect(text).toBe('a [REDACTED] b [REDACTED] c');
  });
});

describe('review 2: a malformed L4 entry is a miss, never a crash', () => {
  const poison = async (mutate: (entry: Entry) => void) => {
    const m = model([PLAN, goodWire(), PLAN, goodWire()]);
    const t = depsFor(m.client);
    await runGenerate(INPUT, t.deps);
    const [name] = await t.store.list('cache/responses');
    const path = `cache/responses/${name}`;
    const entry = JSON.parse((await t.store.read(path)) as string) as Entry;
    mutate(entry);
    await t.store.write(path, JSON.stringify(entry));
    const result = await runGenerate(INPUT, t.deps);
    return { result, m };
  };

  it.each<[string, (entry: Entry) => void]>([
    [
      'ast is {}',
      (entry) => {
        entry.ast = {} as EmailAst;
      },
    ],
    [
      'ast.blocks is null',
      (entry) => {
        entry.ast.blocks = null as never;
      },
    ],
    [
      'plan.type is unknown',
      (entry) => {
        entry.plan.type = 'bogus' as never;
      },
    ],
    [
      'plan is {}',
      (entry) => {
        entry.plan = {} as Plan;
      },
    ],
    [
      'plan is null',
      (entry) => {
        entry.plan = null as never;
      },
    ],
  ])('%s', async (_name, mutate) => {
    const { result, m } = await poison(mutate);
    expect(result.status).toBe('ok');
    expect(result.report.cache.response).toBe('miss');
    expect(result.usage.calls).toBe(2);
    expect(result.plan.type).toBe('password_reset');
    expect(m.requests).toHaveLength(4);
  });

  it('re-normalizes the cached plan (the fixed legal class wins)', async () => {
    const { result } = await poison((entry) => {
      entry.plan.legalClass = 'marketing';
    });
    expect(result.report.cache.response).toBe('hit');
    expect(result.plan.legalClass).toBe('transactional');
  });

  it('never fails the run when the store read throws', async () => {
    const m = model([PLAN, goodWire()]);
    const t = depsFor(m.client);
    t.store.read = async () => {
      throw new Error('disk error');
    };
    const result = await runGenerate(INPUT, t.deps);
    expect(result.status).toBe('ok');
    expect(result.report.cache.response).toBe('miss');
  });
});

describe('review 4: malformed patches are invalid output, never a TypeError', () => {
  it.each<[string, unknown]>([
    [
      'op without blocks',
      {
        message: '',
        ops: [
          { op: 'replace', path: '/blocks/3/href', value: '{{{reset_url}}}' },
        ],
      },
    ],
    [
      'href value is a number',
      {
        message: '',
        ops: [
          {
            op: 'replace',
            path: '/blocks/3/href',
            from: '',
            value: 5,
            blocks: [],
          },
        ],
      },
    ],
    ['an op is null', { message: '', ops: [null] }],
    ['ops is not a list', { message: '', ops: 'x' }],
    [
      'unknown op',
      {
        message: '',
        ops: [
          { op: 'drop', path: '/blocks/3', from: '', value: '', blocks: [] },
        ],
      },
    ],
  ])('%s: round 1 fails, round 2 rewrites', async (_name, patch) => {
    const m = model([PLAN, badWire(), patch, goodWire()]);
    const t = depsFor(m.client);
    const result = await runGenerate(INPUT, t.deps);
    expect(result.status).toBe('ok');
    expect(result.usage.calls).toBe(4);
    expect(result.report.repairRounds).toBe(2);
    expect(t.events.filter((event) => event.type === 'repair:done')).toEqual([
      { type: 'repair:done', round: 1, mode: 'patch', applied: false },
      { type: 'repair:done', round: 2, mode: 'rewrite', applied: true },
    ]);
  });

  it('applyPatch rejects a non-string value for a string field', () => {
    const ast = JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset));
    const result = applyPatch(ast, {
      message: '',
      ops: [
        {
          op: 'replace',
          path: '/subject',
          from: '',
          value: 5 as never,
          blocks: [],
        },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('applyPatch rejects a malformed op object', () => {
    const ast = JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset));
    expect(applyPatch(ast, { message: '', ops: [null as never] }).ok).toBe(
      false,
    );
    expect(
      applyPatch(ast, {
        message: '',
        ops: [{ op: 'remove', path: '/blocks/1' } as never],
      }).ok,
    ).toBe(false);
  });
});

describe('review 5: input caps hold after escaping', () => {
  it('cuts the request in plan and write so each call fits its cap', async () => {
    const m = model([PLAN, goodWire()]);
    const t = depsFor(m.client);
    await runGenerate(
      { prompt: `Reset email ${'<>'.repeat(1990)}`, brandKit },
      t.deps,
    );
    const [plan, write] = m.requests;
    expect(estimateTokens(plan.system + plan.user)).toBeLessThanOrEqual(
      STEP_BUDGETS.plan.inputCap,
    );
    expect(estimateTokens(write.system + write.user)).toBeLessThanOrEqual(
      STEP_BUDGETS.write.inputCap,
    );
    expect(plan.user).toContain('<request>"Reset email');
    expect(write.user).toContain('<request>"Reset email');
  });
});

describe('review 6: in-flight de-duplication per caller', () => {
  const gated = () => {
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    return { gate, release: () => release() };
  };

  it('gives the second caller its own usage and events', async () => {
    const { gate, release } = gated();
    const m = model([PLAN, goodWire()], gate);
    const store = createMemoryStore();
    const a = depsFor(m.client, store);
    const b = depsFor(m.client, store);
    const first = runGenerate(INPUT, a.deps);
    const second = runGenerate(INPUT, b.deps);
    release();
    const [ra, rb] = await Promise.all([first, second]);
    expect(m.requests).toHaveLength(2);
    expect(ra.usage.calls).toBe(2);
    expect(rb.usage.calls).toBe(0);
    expect(rb.usage.costUsd).toBe(0);
    expect(rb.report.cache.response).toBe('inflight');
    expect(rb.html).toBe(ra.html);
    expect(b.events.map((event) => event.type)).toEqual([
      'plan:done',
      'write:done',
      'validate:done',
      'render:done',
      'done',
    ]);
  });

  it('does not reject the second caller when the first aborts', async () => {
    const { gate, release } = gated();
    const m = model([PLAN, goodWire()], gate);
    const store = createMemoryStore();
    const controller = new AbortController();
    const a = depsFor(m.client, store);
    a.deps.signal = controller.signal;
    const b = depsFor(m.client, store);
    const first = runGenerate(INPUT, a.deps);
    const second = runGenerate(INPUT, b.deps);
    await new Promise((done) => setTimeout(done, 0));
    controller.abort(new DOMException('Aborted', 'AbortError'));
    release();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const rb = await second;
    expect(rb.status).toBe('ok');
  });
});

describe('review 7: plan:done carries the variable count', () => {
  it('on a miss and on a hit', async () => {
    const m = model([PLAN, goodWire()]);
    const t = depsFor(m.client);
    await runGenerate(INPUT, t.deps);
    await runGenerate(INPUT, t.deps);
    const plans = t.events.filter((event) => event.type === 'plan:done');
    expect(plans).toEqual([
      {
        type: 'plan:done',
        emailType: 'password_reset',
        variables: 4,
        cache: 'miss',
      },
      {
        type: 'plan:done',
        emailType: 'password_reset',
        variables: 4,
        cache: 'hit',
      },
    ]);
  });
});
