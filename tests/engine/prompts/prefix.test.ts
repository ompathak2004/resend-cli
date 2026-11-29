import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../../../src/engine/hash';
import { PLAN_SYSTEM } from '../../../src/engine/prompts/plan';
import { PATCH_RULES } from '../../../src/engine/prompts/repair';
import { SYSTEM_CORE, SYSTEM_FULL } from '../../../src/engine/prompts/system';
import { PROMPT_VERSION } from '../../../src/engine/prompts/version';
import {
  brandPromptView,
  buildWriteUser,
  pageExcerpts,
} from '../../../src/engine/prompts/write';
import { makeBrand } from '../render/brand';

const LOCK = JSON.parse(
  readFileSync(join(__dirname, 'prefix.lock.json'), 'utf-8'),
) as { promptVersion: number; sha256: Record<string, string> };

const STATIC = { SYSTEM_CORE, SYSTEM_FULL, PLAN_SYSTEM, PATCH_RULES };

describe('prompt prefix hygiene (4.5.9)', () => {
  it('builds SYSTEM_FULL with the same bytes each time', async () => {
    const again = (await import('../../../src/engine/prompts/system'))
      .SYSTEM_FULL;
    vi.resetModules();
    const fresh = (await import('../../../src/engine/prompts/system'))
      .SYSTEM_FULL;
    expect(again === SYSTEM_FULL).toBe(true);
    expect(fresh === SYSTEM_FULL).toBe(true);
  });

  it('matches the hashes recorded for the current PROMPT_VERSION', () => {
    const hashes = Object.fromEntries(
      Object.entries(STATIC).map(([name, text]) => [name, sha256Hex(text)]),
    );
    const message = 'bump PROMPT_VERSION and record the fixtures again';
    expect(LOCK.promptVersion, message).toBe(PROMPT_VERSION);
    expect(hashes, message).toEqual(LOCK.sha256);
  });

  it.each(
    Object.entries(STATIC),
  )('%s has no CR, date, or trailing space', (_name, text) => {
    expect(text).not.toContain('\r');
    expect(text).not.toMatch(/20\d\d-\d\d-\d\d/);
    expect(text).not.toMatch(/[ \t]+$/m);
  });

  it('keeps SYSTEM_CORE as the prefix of SYSTEM_FULL and inside the size limits', () => {
    expect(SYSTEM_FULL.startsWith(SYSTEM_CORE)).toBe(true);
    expect(SYSTEM_CORE.length).toBeLessThanOrEqual(4000);
    expect(SYSTEM_FULL.length).toBeLessThanOrEqual(12000);
  });

  it('keeps the write user message identical up to the recipe for one brand', () => {
    const brand = makeBrand({ url: 'https://acme.com/' });
    const base = {
      brand: brandPromptView(brand),
      allowedUrls: ['https://acme.com'],
      pageText: pageExcerpts(brand),
      preferences: [],
      type: 'welcome' as const,
      plan: {
        job: 'Welcome the reader.',
        type: 'welcome' as const,
        legalClass: 'transactional' as const,
        language: 'en',
        tone: 'friendly' as const,
        variables: [],
      },
    };
    const a = buildWriteUser({ ...base, request: 'welcome email' });
    const b = buildWriteUser({ ...base, request: 'onboarding email' });
    const cut = a.indexOf('<recipe');
    expect(cut).toBeGreaterThan(0);
    expect(b.slice(0, cut)).toBe(a.slice(0, cut));
    expect(a).not.toBe(b);
  });
});
