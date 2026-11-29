import type { JsonRequest } from '../../../src/engine/model/client';
import type { Clock, Plan } from '../../../src/engine/types';

export const TEST_API_KEY = 'csk-test-0123456789abcdef0123456789abcdef';

export const PLAN_TEST_SCHEMA = {
  type: 'object',
  properties: {
    job: { type: 'string' },
    type: { type: 'string', enum: ['password_reset', 'welcome'] },
    legalClass: { type: 'string', enum: ['transactional', 'marketing'] },
    language: { type: 'string' },
    tone: {
      type: 'string',
      enum: ['neutral', 'friendly', 'formal', 'playful', 'serious'],
    },
    variables: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          type: { type: 'string', enum: ['string', 'number'] },
          fallback: { type: 'string' },
        },
        required: ['key', 'type', 'fallback'],
        additionalProperties: false,
      },
    },
  },
  required: ['job', 'type', 'legalClass', 'language', 'tone', 'variables'],
  additionalProperties: false,
};

export const PLAN_FIXTURE_REQUEST: JsonRequest = {
  step: 'plan',
  system:
    'You plan one email for a brand. You do not write the email.\nReturn one JSON object that matches the response schema. Write no other text. You have no tools.',
  user: '<brand>{"language":"en","name":"Northwind Coffee"}</brand>\n<fixed_type>""</fixed_type>\n<declared_variables>[]</declared_variables>\n<request>"password reset email"</request>',
  schemaName: 'email_plan',
  schema: PLAN_TEST_SCHEMA,
  maxCompletionTokens: 800,
  reasoningEffort: 'low',
  temperature: 0,
  timeoutMs: 20_000,
};

export const PLAN_FIXTURE_VALUE: Plan = {
  job: 'Let the reader set a new password with one secure link.',
  type: 'password_reset',
  legalClass: 'transactional',
  language: 'en',
  tone: 'neutral',
  variables: [{ key: 'reset_url', type: 'string', fallback: '' }],
};

export const PLAN_FIXTURE_USAGE = {
  prompt_tokens: 412,
  completion_tokens: 96,
  total_tokens: 508,
  prompt_tokens_details: { cached_tokens: 0 },
};

export const chatCompletion = (
  content: string | null,
  opts: {
    finishReason?: string;
    usage?: unknown;
    toolCalls?: unknown[];
    model?: string;
  } = {},
) => ({
  id: 'chatcmpl-test',
  object: 'chat.completion',
  model: opts.model ?? 'gpt-oss-120b',
  choices: [
    {
      index: 0,
      finish_reason: opts.finishReason ?? 'stop',
      message: {
        role: 'assistant',
        content,
        ...(opts.toolCalls ? { tool_calls: opts.toolCalls } : {}),
      },
    },
  ],
  usage: opts.usage ?? PLAN_FIXTURE_USAGE,
});

export const jsonResponse = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

export type FakeClock = Clock & { sleeps: number[]; advance(ms: number): void };

export const createFakeClock = (start = 1_764_400_000_000): FakeClock => {
  let now = start;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    advance(ms) {
      now += ms;
    },
    async sleep(ms, signal) {
      signal?.throwIfAborted();
      sleeps.push(ms);
      now += ms;
    },
  };
};
