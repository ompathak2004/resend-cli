import type { EmailAst, Session } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';

export const makeSession = (overrides: Partial<Session> = {}): Session => ({
  schemaVersion: 1,
  templateId: '',
  createdAt: '2025-11-29T00:00:00.000Z',
  updatedAt: '2025-11-29T00:00:00.000Z',
  originKey: 'acme.com',
  brandKitHash: 'hash',
  promptVersion: 1,
  model: 'cerebras:gpt-oss-120b',
  promptSha256: 'sha',
  plan: {
    job: 'Reset the password.',
    type: 'password_reset',
    legalClass: 'transactional',
    language: 'en',
    tone: 'neutral',
    variables: [],
  },
  ast: JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset)) as EmailAst,
  approvedDomains: [],
  log: [],
  ...overrides,
});
