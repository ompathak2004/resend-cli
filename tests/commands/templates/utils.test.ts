import { describe, expect, it } from 'vitest';
import {
  buildCreateCommand,
  checkGenerateVariables,
  confidenceBand,
  deriveTemplateName,
  foreignLinkHosts,
  formatBrandSummary,
  lowConfidenceFields,
  matchFont,
  normalizeHexColor,
  normalizeUrlFlag,
  slugify,
} from '../../../src/commands/templates/utils';
import { FIXTURE_ASTS } from '../../engine/render/asts';
import { makeBrand } from '../../engine/render/brand';

describe('buildCreateCommand', () => {
  it('declares every variable, the subject, and both bodies', () => {
    expect(
      buildCreateCommand({
        name: 'Reset your Aavak Invest password',
        subject: 'Reset your Aavak Invest password',
        htmlFile: 'emails/reset/template.html',
        textFile: 'emails/reset/template.txt',
        variables: [
          { key: 'expiry_minutes', type: 'string' },
          { key: 'reset_url', type: 'string' },
          { key: 'count', type: 'number', fallback_value: 3 },
        ],
      }),
    ).toBe(
      'resend templates create --name "Reset your Aavak Invest password" --subject "Reset your Aavak Invest password" --html-file "emails/reset/template.html" --text-file "emails/reset/template.txt" --var "expiry_minutes:string" --var "reset_url:string" --var "count:number:3"',
    );
  });

  it('escapes double quotes in values', () => {
    expect(
      buildCreateCommand({
        name: 'Say "hi"',
        subject: 's',
        htmlFile: 'a.html',
        textFile: 'a.txt',
        variables: [],
      }),
    ).toContain('--name "Say \\"hi\\""');
  });
});

describe('deriveTemplateName', () => {
  it('uses --name first', () => {
    expect(deriveTemplateName('Subject', 'welcome', '  My name ')).toBe(
      'My name',
    );
  });

  it('removes placeholders and collapses white space', () => {
    expect(
      deriveTemplateName('Welcome,  {{{first_name}}}  to Acme', 'welcome'),
    ).toBe('Welcome, to Acme');
  });

  it('cuts at 80 characters on a word boundary', () => {
    const name = deriveTemplateName(`${'word '.repeat(30)}end`, 'welcome');
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith('word')).toBe(true);
  });

  it('falls back to the type when fewer than 3 characters remain', () => {
    expect(deriveTemplateName('{{{code}}}', 'password_reset')).toBe(
      'Password reset email',
    );
    expect(deriveTemplateName('Hi', 'otp')).toBe('Otp email');
  });
});

describe('slugify', () => {
  it('builds a lower-case slug without marks', () => {
    expect(slugify('Réinitialisez votre mot de passe', 'password_reset')).toBe(
      'reinitialisez-votre-mot-de-passe',
    );
    expect(slugify('Reset your Acme password!', 'password_reset')).toBe(
      'reset-your-acme-password',
    );
  });

  it('cuts at 48 characters and trims hyphens', () => {
    const slug = slugify(`${'abc '.repeat(20)}`, 'welcome');
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('uses the type id when nothing is left', () => {
    expect(slugify('!!!', 'order_shipped')).toBe('order-shipped');
    expect(slugify('日本語', 'welcome')).toBe('welcome');
  });
});

describe('normalizeHexColor', () => {
  it.each([
    ['0a5fff', '#0A5FFF'],
    ['#0a5fff', '#0A5FFF'],
    ['abc', '#AABBCC'],
    ['#ABC', '#AABBCC'],
  ])('%s becomes %s', (input, expected) => {
    expect(normalizeHexColor(input)).toBe(expected);
  });

  it.each([
    '#0A5FFF80',
    'abcd',
    'red',
    '',
    '#GGGGGG',
  ])('rejects %s', (input) => {
    expect(normalizeHexColor(input)).toBeNull();
  });
});

describe('normalizeUrlFlag', () => {
  it('adds https:// to a bare host', () => {
    expect(normalizeUrlFlag('acme.com')).toBe('https://acme.com/');
  });

  it('rejects user names, passwords, and garbage', () => {
    expect(normalizeUrlFlag('https://a:b@acme.com')).toBeNull();
    expect(normalizeUrlFlag('https://a@acme.com')).toBeNull();
    expect(normalizeUrlFlag('not a url')).toBeNull();
    expect(normalizeUrlFlag('')).toBeNull();
  });
});

describe('matchFont', () => {
  it('matches the allowlist without regard to case', () => {
    expect(matchFont('inter')).toBe('Inter');
    expect(matchFont('  GEORGIA ')).toBe('Georgia');
    expect(matchFont('Comic Sans')).toBeNull();
  });
});

describe('checkGenerateVariables', () => {
  it('accepts lower and upper case keys', () => {
    expect(
      checkGenerateVariables([
        { key: 'order_id', type: 'string' },
        { key: 'ORDER_ID', type: 'string' },
      ]),
    ).toBeNull();
  });

  it.each(['1x', 'a'.repeat(51), 'order-id'])('rejects the key %s', (key) => {
    expect(checkGenerateVariables([{ key, type: 'string' }])).toContain(
      'Use letters, digits, and underscores',
    );
  });

  it('rejects reserved names with exact spelling and duplicates', () => {
    expect(
      checkGenerateVariables([{ key: 'EMAIL', type: 'string' }]),
    ).toContain('reserved');
    expect(
      checkGenerateVariables([{ key: 'email', type: 'string' }]),
    ).toBeNull();
    expect(
      checkGenerateVariables([
        { key: 'a', type: 'string' },
        { key: 'a', type: 'number' },
      ]),
    ).toContain('Duplicate');
  });

  it('rejects more than 50 variables', () => {
    const many = Array.from({ length: 51 }, (_, index) => ({
      key: `v${index}`,
      type: 'string' as const,
    }));
    expect(checkGenerateVariables(many)).toContain('maximum is 50');
  });
});

describe('formatBrandSummary', () => {
  it('prints the six rows with bands and the low-confidence line', () => {
    const kit = makeBrand({
      url: 'https://acme.com/',
      logo: { url: 'https://acme.com/logo.png', width: 240, height: 60 },
      bodyFamily: 'Inter',
    });
    kit.logo.url.confidence = 0.3;
    kit.typography.bodyFamily.confidence = 0.6;
    const text = formatBrandSummary(kit, {
      host: 'acme.com',
      fromCache: true,
      ageDays: 3,
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('Brand kit from acme.com (from cache, 3 days old)');
    expect(lines[1]).toMatch(/^ {2}Name {6}Acme +high$/);
    expect(lines[2]).toContain('Primary   #4F46E5, button text #FFFFFF');
    expect(lines[4]).toMatch(/Font {6}Inter, fallback .* medium$/);
    expect(lines[5]).toContain('https://acme.com/logo.png (240x60)');
    expect(lines[5]).toMatch(/low$/);
    expect(lines.at(-1)).toBe('Low confidence: logo. Check this value.');
    expect(lowConfidenceFields(kit)).toEqual(['logo']);
  });

  it('maps confidence to bands', () => {
    expect(confidenceBand(0.95)).toBe('high');
    expect(confidenceBand(0.7)).toBe('high');
    expect(confidenceBand(0.5)).toBe('medium');
    expect(confidenceBand(0.49)).toBe('low');
  });
});

describe('foreignLinkHosts', () => {
  it('lists link hosts that are not the brand host', () => {
    const ast = JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset));
    expect(foreignLinkHosts(ast, 'acme.com')).toEqual([]);
    expect(foreignLinkHosts(ast, 'other.com')).toEqual(['acme.com']);
    expect(foreignLinkHosts(ast, null)).toEqual(['acme.com']);
  });
});
