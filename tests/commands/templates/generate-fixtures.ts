import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plan, WireAst } from '../../../src/engine/types';
import {
  createDns,
  createFixtureTransport,
  HTML_HEADERS,
  TEXT_HEADERS,
} from '../../engine/brand/helpers';

export const REPO_ROOT = join(__dirname, '..', '..', '..');
export const AI_FIXTURES_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'ai');
export const EXAMPLE_SITE_DIR = join(AI_FIXTURES_DIR, 'sites', 'example-com');
export const EXAMPLE_URL = 'https://example.com';
export const EXAMPLE_PROMPT = 'Password reset email';
export const SYNTHETIC_MODEL = 'synthetic:gpt-oss-120b';

export const exampleSite = () => {
  const fixture = createFixtureTransport({
    'https://example.com/robots.txt': {
      status: 404,
      headers: TEXT_HEADERS,
      body: 'Not found',
    },
    'https://example.com/apple-touch-icon.png': {
      status: 404,
      headers: TEXT_HEADERS,
      body: 'Not found',
    },
    'https://example.com/': {
      status: 200,
      headers: HTML_HEADERS,
      body: readFileSync(join(EXAMPLE_SITE_DIR, 'index.html'), 'utf-8'),
    },
  });
  return { ...fixture, resolveDns: createDns() };
};

export const SYNTHETIC_PLAN: Plan = {
  job: 'Let the reader set a new password with one secure link before it expires.',
  type: 'password_reset',
  legalClass: 'transactional',
  language: 'en',
  tone: 'neutral',
  variables: [
    { key: 'first_name', type: 'string', fallback: 'there' },
    { key: 'reset_url', type: 'string', fallback: '' },
    { key: 'expiry_minutes', type: 'number', fallback: '30' },
  ],
};

const block = (fields: Partial<WireAst['blocks'][number]>) => ({
  type: 'text' as const,
  why: '',
  variant: 'none' as const,
  align: 'left' as const,
  title: '',
  text: '',
  note: '',
  href: '',
  src: '',
  alt: '',
  items: [],
  ...fields,
});

export const SYNTHETIC_WIRE: WireAst = {
  rationale:
    'Password reset: say who asked, give one button with a raw link, state the expiry, then tell the reader how to stay safe.',
  subject: 'Reset your Example Cloud password',
  preheader:
    'Use the link in this email to choose a new password. It expires in 30 minutes.',
  blocks: [
    block({
      type: 'header',
      why: 'R29: same logo and name on every email builds recognition',
    }),
    block({
      type: 'heading',
      why: 'R04: the reader sees the action in the first line',
      variant: 'h1',
      text: 'Reset your password',
    }),
    block({
      type: 'text',
      why: 'R23: say who asked, so the reader can judge the request',
      variant: 'body',
      text: 'Hi {{{first_name}}}, we received a request to reset the password for your Example Cloud account.',
    }),
    block({
      type: 'button',
      why: 'R07: one primary action directly after the reason',
      variant: 'primary',
      text: 'Reset password',
      href: '{{{reset_url}}}',
      note: 'If the button does not work, copy this link into your browser:',
    }),
    block({
      type: 'text',
      why: 'R22: a stated expiry removes doubt and limits risk',
      variant: 'body',
      text: 'This link expires in {{{expiry_minutes}}} minutes. You can use it one time.',
    }),
    block({
      type: 'callout',
      why: 'R24: tell the reader what to do if the request is not theirs',
      variant: 'info',
      title: 'Did you not ask for this?',
      text: 'Ignore this email. Your password stays the same. Example Cloud never asks for your password by email.',
    }),
    block({
      type: 'footer',
      why: 'R33: a transactional footer with no promotion',
      variant: 'transactional',
      text: 'You receive this email because a password reset was requested for your Example Cloud account.',
      items: [
        {
          title: 'Help center',
          text: '',
          href: 'https://example.com/help',
          src: '',
          alt: '',
        },
      ],
    }),
  ],
};

export const OFFLINE_EXAMPLE_ARGS = [
  EXAMPLE_PROMPT,
  '--brand-color',
  '0A5FFF',
  '--no-create',
  '--json',
];

export const SYNTHETIC_WIRE_NEUTRAL: WireAst = {
  ...SYNTHETIC_WIRE,
  subject: 'Reset your password',
  blocks: SYNTHETIC_WIRE.blocks.map((entry) => {
    if (entry.type === 'text' && entry.text.startsWith('Hi ')) {
      return {
        ...entry,
        text: 'Hi {{{first_name}}}, we received a request to reset the password for your account.',
      };
    }
    if (entry.type === 'callout') {
      return {
        ...entry,
        text: 'Ignore this email. Your password stays the same. We never ask for your password by email.',
      };
    }
    if (entry.type === 'footer') {
      return {
        ...entry,
        text: 'You receive this email because a password reset was requested for your account.',
        items: [],
      };
    }
    return entry;
  }),
};

export const SYNTHETIC_USAGE = {
  email_plan: { prompt_tokens: 760, completion_tokens: 180 },
  email_ast: { prompt_tokens: 3900, completion_tokens: 1270 },
  ast_patch: { prompt_tokens: 1800, completion_tokens: 220 },
} as const;

type SchemaName = keyof typeof SYNTHETIC_USAGE;

export const syntheticCerebrasFetch = (
  values: Partial<Record<SchemaName, unknown>> = {},
) => {
  const calls: SchemaName[] = [];
  const fetch = async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as {
      response_format: { json_schema: { name: SchemaName } };
    };
    const name = body.response_format.json_schema.name;
    calls.push(name);
    const value =
      values[name] ?? (name === 'email_plan' ? SYNTHETIC_PLAN : SYNTHETIC_WIRE);
    const usage = SYNTHETIC_USAGE[name];
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-synthetic',
        object: 'chat.completion',
        model: SYNTHETIC_MODEL,
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(value) },
          },
        ],
        usage: {
          ...usage,
          total_tokens: usage.prompt_tokens + usage.completion_tokens,
          prompt_tokens_details: { cached_tokens: 0 },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
};

export const runtimeHooks: {
  fetch?: typeof globalThis.fetch;
  site?: ReturnType<typeof exampleSite>;
} = {};

export const parseGenerate = async (args: string[]): Promise<void> => {
  const { Command } = await import('@commander-js/extra-typings');
  const { generateTemplateCommand } = await import(
    '../../../src/commands/templates/generate'
  );
  const program = new Command()
    .option('--profile <name>')
    .option('--json')
    .option('--api-key <key>')
    .option('-q, --quiet')
    .addCommand(generateTemplateCommand);
  try {
    await program.parseAsync(['generate', ...args], { from: 'user' });
  } finally {
    (generateTemplateCommand as unknown as { parent: unknown }).parent = null;
  }
};
