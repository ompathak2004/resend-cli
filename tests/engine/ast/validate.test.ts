import { describe, expect, it } from 'vitest';
import { checkHref, checkSrc, linkPolicy } from '../../../src/engine/ast/links';
import {
  astChecks,
  schemaChecks,
  validateAst,
} from '../../../src/engine/ast/validate';
import type { EmailAst, EmailType } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';
import { block, contextFor, copyOf } from './helpers';

const errorsOf = (ast: EmailAst, type: EmailType = ast.type) =>
  validateAst(ast, contextFor(type)).filter(
    (entry) => entry.severity === 'error',
  );

const rulesOf = (ast: EmailAst, severity: 'error' | 'warn' = 'error') =>
  validateAst(ast, contextFor(ast.type))
    .filter((entry) => entry.severity === severity)
    .map((entry) => entry.rule);

describe('validateAst on the fixtures', () => {
  it('finds no error and no warning in the 19 hand-written ASTs', () => {
    for (const [type, ast] of Object.entries(FIXTURE_ASTS)) {
      const issues = validateAst(ast, contextFor(type as EmailType)).filter(
        (entry) => entry.severity !== 'info',
      );
      expect(issues, type).toEqual([]);
    }
  });
});

describe('schema checks S02 to S04', () => {
  it('S02 rejects a variant of another block type', () => {
    const ast = copyOf('otp');
    block(ast, 1).variant = 'primary';
    expect(schemaChecks(ast).map((entry) => entry.rule)).toEqual(['S02']);
  });

  it('S03 rejects an empty required field', () => {
    const ast = copyOf('password_reset');
    block(ast, 3).href = '';
    expect(schemaChecks(ast)).toEqual([
      expect.objectContaining({ rule: 'S03', path: '/blocks/3/href' }),
    ]);
  });

  it('S04 checks the item count and item fields', () => {
    const ast = copyOf('receipt');
    block(ast, 3).items = [];
    expect(schemaChecks(ast).map((entry) => entry.rule)).toEqual(['S04']);
    const rows = copyOf('receipt');
    (block(rows, 3).items as Array<Record<string, string>>)[1].title = '';
    expect(schemaChecks(rows).map((entry) => entry.path)).toEqual([
      '/blocks/3/items/1/title',
    ]);
    const cards = copyOf('newsletter');
    (block(cards, 7).items as Array<Record<string, string>>)[1].title = '';
    expect(schemaChecks(cards).map((entry) => entry.rule)).toEqual(['S04']);
  });

  it('stops after schema errors', () => {
    const ast = copyOf('otp');
    block(ast, 1).variant = 'bad';
    ast.subject = '';
    expect(
      validateAst(ast, contextFor('otp')).map((entry) => entry.rule),
    ).toEqual(['S02']);
  });
});

describe('AST checks A01 to A14', () => {
  it('A01 needs 3 to 16 blocks', () => {
    const ast = copyOf('feedback');
    ast.blocks = [ast.blocks[0], ast.blocks[4]];
    expect(rulesOf(ast)).toContain('A01');
    const long = copyOf('welcome');
    for (let index = 0; index < 12; index += 1) {
      long.blocks.splice(5, 0, { type: 'divider', why: 'R05: break' });
    }
    expect(rulesOf(long)).toContain('A01');
  });

  it('A02 needs one header first and one footer last', () => {
    const ast = copyOf('otp');
    ast.blocks.push(ast.blocks[0]);
    expect(rulesOf(ast)).toContain('A02');
  });

  it('A03 allows one hero at index 1', () => {
    const ast = copyOf('welcome');
    ast.blocks.splice(2, 0, ast.blocks[1]);
    expect(rulesOf(ast)).toContain('A03');
  });

  it('A04 checks lengths', () => {
    const ast = copyOf('otp');
    ast.subject = 'x'.repeat(71);
    block(ast, 2).text = 'y'.repeat(601);
    const issues = validateAst(ast, contextFor('otp')).filter(
      (entry) => entry.rule === 'A04',
    );
    expect(issues.map((entry) => entry.path)).toEqual([
      '/subject',
      '/blocks/2/text',
    ]);
  });

  it('A05 warns on a why with a bad format', () => {
    const ast = copyOf('otp');
    ast.blocks[2].why = 'R99: no such rule';
    expect(rulesOf(ast, 'warn')).toContain('A05');
  });

  it('A06 rejects links on other hosts, ports, users, IPs, and host variables', () => {
    const policy = linkPolicy(makeBrand(), ['partner.com']);
    expect(checkHref('{{{x}}}', policy).ok).toBe(true);
    expect(checkHref('https://acme.com/a?b={{{id}}}', policy).ok).toBe(true);
    expect(checkHref('https://www.acme.com/a', policy).ok).toBe(true);
    expect(checkHref('https://help.acme.com/a', policy).ok).toBe(true);
    expect(checkHref('mailto:support@acme.com', policy).ok).toBe(true);
    expect(checkHref('https://evil.com/a', policy).ok).toBe(false);
    expect(checkHref('https://acme.com:8443/a', policy).ok).toBe(false);
    expect(checkHref('https://user@acme.com/a', policy).ok).toBe(false);
    expect(checkHref('https://192.168.0.1/a', policy).ok).toBe(false);
    expect(checkHref('https://{{{host}}}/a', policy).ok).toBe(false);
    expect(checkHref('http://acme.com/a', policy).ok).toBe(false);
    expect(checkHref('mailto:x@evil.com', policy).ok).toBe(false);
    expect(checkHref('https://x.com/acme', policy).ok).toBe(false);
    expect(checkHref('https://x.com/acme', policy, true).ok).toBe(true);
    const partner = checkHref('https://partner.com/a', policy);
    expect(partner.ok && partner.warnings).toEqual(['domain_mismatch']);
    const ast = copyOf('receipt');
    block(ast, 4).href = 'https://evil.com/receipt';
    expect(rulesOf(ast)).toContain('A06');
  });

  it('A07 accepts only image paths on allowed hosts', () => {
    const policy = linkPolicy(makeBrand());
    expect(checkSrc('https://acme.com/a.png', policy).ok).toBe(true);
    expect(checkSrc('{{{img}}}', policy).ok).toBe(true);
    expect(checkSrc('https://acme.com/a.svg', policy).ok).toBe(false);
    expect(checkSrc('https://acme.com/a', policy).ok).toBe(false);
    expect(checkSrc('data:image/png;base64,AAAA', policy).ok).toBe(false);
    const ast = copyOf('product_update');
    block(ast, 4).src = 'https://acme.com/logo.svg';
    expect(rulesOf(ast)).toContain('A07');
  });

  it('A08 needs alt text when src is set', () => {
    const ast = copyOf('welcome');
    block(ast, 1).alt = '';
    expect(rulesOf(ast)).toContain('A08');
  });

  it('A09 rejects stray braces, reserved keys, and variables in why', () => {
    const ast = copyOf('otp');
    block(ast, 2).text = 'Hello {{{EMAIL}}} and {{ broken';
    ast.blocks[1].why = 'R01: {{{x}}} here';
    const issues = validateAst(ast, contextFor('otp')).filter(
      (entry) => entry.rule === 'A09',
    );
    expect(issues.map((entry) => entry.path)).toEqual([
      '/blocks/1/why',
      '/blocks/2/text',
      '/blocks/2/text',
    ]);
  });

  it('A10 checks inline marks and their field', () => {
    const ast = copyOf('receipt');
    block(ast, 5).text = 'See **help';
    block(ast, 1).text = '**Thanks**';
    const issues = validateAst(ast, contextFor('receipt')).filter(
      (entry) => entry.rule === 'A10',
    );
    expect(issues.map((entry) => entry.path)).toEqual([
      '/blocks/1/text',
      '/blocks/5/text',
    ]);
    const link = copyOf('receipt');
    block(link, 5).text = 'See [help](https://evil.com/x).';
    expect(rulesOf(link)).toContain('A10');
  });

  it('A11 rejects HTML, javascript:, and data URLs in text', () => {
    for (const value of [
      '<b>hi</b>',
      'go javascript:alert(1)',
      'x data:text/html;base64,AA',
      '<!-- x -->',
    ]) {
      const ast = copyOf('otp');
      block(ast, 2).text = `Hello ${value}`;
      expect(rulesOf(ast), value).toContain('A11');
    }
    const ast = copyOf('account_data');
    block(ast, 2).text = 'Your data: it is ready.';
    expect(rulesOf(ast)).not.toContain('A11');
  });

  it('A12 warns when a link is on an approved host that is not the brand', () => {
    const ast = copyOf('receipt');
    block(ast, 5).text = 'See [help](https://partner.com/help).';
    const issues = validateAst(
      ast,
      contextFor('receipt', { approvedDomains: ['https://partner.com'] }),
    );
    expect(issues).toContainEqual(
      expect.objectContaining({ rule: 'A12', severity: 'warn' }),
    );
  });

  it('A13 rejects a request for a secret, not a statement that we never ask', () => {
    const ast = copyOf('otp');
    block(ast, 2).text = 'Reply to this email with your password to continue.';
    expect(rulesOf(ast)).toContain('A13');
    const safe = copyOf('otp');
    block(safe, 2).text = 'We will never ask you to send your password.';
    expect(rulesOf(safe)).not.toContain('A13');
    const shopping = copyOf('welcome');
    block(shopping, 5).text = 'Reply to this email about your shopping list.';
    expect(rulesOf(shopping)).not.toContain('A13');
  });

  it('A14 warns about a brand colour that is not #RRGGBB', () => {
    const brand = makeBrand({ primary: 'blue' });
    const issues = astChecks(FIXTURE_ASTS.otp, contextFor('otp', { brand }));
    expect(issues).toEqual([
      expect.objectContaining({ rule: 'A14', severity: 'warn' }),
    ]);
  });

  it('marks domain errors as error severity', () => {
    const ast = copyOf('receipt');
    block(ast, 4).href = 'https://evil.com/receipt';
    expect(errorsOf(ast).length).toBeGreaterThan(0);
  });
});
