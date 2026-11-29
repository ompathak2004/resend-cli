import { canonicalJson, sha256Hex } from '../hash';
import { PROMPT_VERSION } from '../prompts/version';
import type { Clock, ModelStep, ReasoningEffort, StepUsage } from '../types';
import { CEREBRAS_CLIENT_ID } from './cerebras';
import type { JsonRequest, JsonResponse, ModelClient } from './client';
import { fixtureMissError } from './errors';

export const FIXTURE_SCHEMA_VERSION = 1;
export const DEFAULT_FIXTURES_DIR = 'tests/fixtures/ai';
export const FIXTURE_HASH_PREFIX_LENGTH = 16;

export type FixtureMode = 'record' | 'replay';

export interface FixtureFiles {
  read(path: string): Promise<string | undefined>;
  write(path: string, data: string): Promise<void>;
}

export interface ModelFixture {
  schemaVersion: 1;
  hash: string;
  step: ModelStep;
  model: string;
  promptVersion: number;
  request: {
    systemSha256: string;
    user: string;
    schemaName: JsonRequest['schemaName'];
    maxCompletionTokens: number;
    reasoningEffort: ReasoningEffort;
    temperature: number;
  };
  response: { value: unknown; usage: StepUsage };
  recordedAt: string;
}

export const fixtureHash = (modelId: string, req: JsonRequest): string =>
  sha256Hex(
    canonicalJson({
      model: modelId,
      system: req.system,
      user: req.user,
      schemaName: req.schemaName,
      schema: req.schema,
      maxCompletionTokens: req.maxCompletionTokens,
      reasoningEffort: req.reasoningEffort,
      temperature: req.temperature,
    }),
  );

export const fixturePath = (dir: string, step: ModelStep, hash: string) =>
  `${dir.replace(/[\\/]+$/, '')}/${step}-${hash.slice(0, FIXTURE_HASH_PREFIX_LENGTH)}.json`;

const parseFixture = (
  text: string | undefined,
  hash: string,
): ModelFixture | undefined => {
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text) as ModelFixture;
    if (
      parsed?.schemaVersion !== FIXTURE_SCHEMA_VERSION ||
      parsed.hash !== hash ||
      parsed.response === undefined
    ) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
};

export const createFixtureClient = (opts: {
  mode: FixtureMode;
  dir: string;
  inner?: ModelClient;
  files: FixtureFiles;
  clock: Clock;
  modelId?: string;
}): ModelClient => {
  const { mode, dir, inner, files, clock } = opts;
  if (mode === 'record' && !inner) {
    throw new Error('Record mode needs an inner model client.');
  }
  const id = inner?.id ?? opts.modelId ?? CEREBRAS_CLIENT_ID;

  return {
    id,
    async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
      req.signal?.throwIfAborted();
      const hash = fixtureHash(id, req);
      const path = fixturePath(dir, req.step, hash);
      if (mode === 'replay') {
        const fixture = parseFixture(await files.read(path), hash);
        if (!fixture) {
          throw fixtureMissError(req.step, hash);
        }
        return {
          value: fixture.response.value as T,
          usage: { ...fixture.response.usage, step: req.step, latencyMs: 0 },
          model: fixture.model,
        };
      }
      const response = await (inner as ModelClient).generateJson<T>(req);
      const fixture: ModelFixture = {
        schemaVersion: FIXTURE_SCHEMA_VERSION,
        hash,
        step: req.step,
        model: response.model,
        promptVersion: PROMPT_VERSION,
        request: {
          systemSha256: sha256Hex(req.system),
          user: req.user,
          schemaName: req.schemaName,
          maxCompletionTokens: req.maxCompletionTokens,
          reasoningEffort: req.reasoningEffort,
          temperature: req.temperature,
        },
        response: { value: response.value, usage: response.usage },
        recordedAt: new Date(clock.now()).toISOString(),
      };
      await files.write(path, `${JSON.stringify(fixture, null, 2)}\n`);
      return response;
    },
  };
};
