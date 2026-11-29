import { describe, expect, it } from 'vitest';
import { autofix, cutAtWord } from '../../../src/engine/ast/autofix';
import { validateAst } from '../../../src/engine/ast/validate';
import { EXTRA_BLOCK_WHY, RECIPES } from '../../../src/engine/design/recipes';
import type { Block, EmailAst, EmailType } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';
import { block, contextFor, copyOf } from './helpers';

const rules = (ast: EmailAst, type: EmailType = ast.type) =>
  autofix(ast, contextFor(type)).fixes.map((fix) => fix.rule);

describe('autofix (4.7.2)', () => {
  it('changes nothing on the hand-written fixtures', () => {
    for (const [type, ast] of Object.entries(FIXTURE_ASTS)) {
      const result = autofix(ast, contextFor(type as EmailType));
      expect(result.fixes, type).toEqual([]);
      expect(result.value).toEqual(ast);
    }
  });

  it('F01 trims and removes line breaks and control characters', () => {
    const ast = copyOf('otp');
    ast.subject = '  Your Acme\nsign-in\tcode\u0007 ';
    const result = autofix(ast, contextFor('otp'));
    expect(result.value.subject).toBe('Your Acme sign-in code');
    expect(result.fixes[0]).toMatchObject({ path: '/subject', rule: 'F01' });
  });

  it('F02 cuts preheader, rationale, and why at a word boundary', () => {
    expect(cutAtWord('one two three', 8)).toBe('one two');
    const ast = copyOf('otp');
    ast.preheader = `${'word '.repeat(30)}end`;
    ast.rationale = 'x '.repeat(200).trim();
    const result = autofix(ast, contextFor('otp'));
    expect(result.value.preheader.length).toBeLessThanOrEqual(90);
    expect(result.value.rationale.length).toBeLessThanOrEqual(240);
    expect(result.fixes.filter((fix) => fix.rule === 'F02')).toHaveLength(2);
  });

  it('F03, F04, F05 rewrite variables and F06 declares used keys', () => {
    const ast = copyOf('otp');
    block(ast, 2).text = 'Hi {{ first-name }}, {{{FIRST_NAME}}} {{new_key}}.';
    const result = autofix(ast, contextFor('otp'));
    expect(block(result.value, 2).text).toBe(
      'Hi {{{first_name}}}, {{{first_name}}} {{{new_key}}}.',
    );
    const ids = result.fixes.map((fix) => fix.rule);
    expect(ids).toEqual(expect.arrayContaining(['F03', 'F04', 'F05', 'F06']));
    expect(result.value.variables.map((variable) => variable.key)).toEqual(
      expect.arrayContaining(['first_name', 'new_key']),
    );
    expect(
      result.issues.some(
        (entry) => entry.rule === 'F06' && entry.severity === 'warn',
      ),
    ).toBe(true);
  });

  it('F05 renames a declared reserved key', () => {
    const ast = copyOf('password_reset');
    ast.variables[0] = { key: 'FIRST_NAME', type: 'string' };
    const result = autofix(ast, contextFor('password_reset'));
    expect(result.value.variables[0].key).toBe('first_name');
  });

  it('F07 removes unused declarations but keeps a --var flag with a warning', () => {
    const ast = copyOf('otp');
    ast.variables.push(
      { key: 'unused', type: 'string' },
      { key: 'from_flag', type: 'string' },
    );
    const result = autofix(
      ast,
      contextFor('otp', {
        flagVariables: [{ key: 'from_flag', type: 'string' }],
      }),
    );
    const keys = result.value.variables.map((variable) => variable.key);
    expect(keys).not.toContain('unused');
    expect(keys).toContain('from_flag');
    expect(result.fixes.some((fix) => fix.rule === 'F07')).toBe(true);
    expect(result.issues.some((entry) => entry.rule === 'F07')).toBe(true);
  });

  it('declares company_address with a warning when a marketing kit has no address', () => {
    const result = autofix(
      FIXTURE_ASTS.newsletter,
      contextFor('newsletter', { brand: makeBrand({ address: null }) }),
    );
    expect(result.value.variables.map((variable) => variable.key)).toContain(
      'company_address',
    );
    expect(result.issues).toEqual([
      expect.objectContaining({ rule: 'R30', severity: 'warn' }),
    ]);
  });

  it('F08 removes fields that the block type does not use', () => {
    const ast = copyOf('otp');
    block(ast, 1).title = 'stray';
    block(ast, 0).variant = 'none';
    const result = autofix(ast, contextFor('otp'));
    expect('title' in block(result.value, 1)).toBe(false);
    expect('variant' in block(result.value, 0)).toBe(false);
    expect(result.fixes.filter((fix) => fix.rule === 'F08')).toHaveLength(1);
  });

  it('F08 clears item fields that the variant does not use', () => {
    const ast = copyOf('receipt');
    (block(ast, 3).items as Array<Record<string, string>>)[0].href =
      'https://acme.com/x';
    expect(rules(ast)).toEqual(['F08']);
  });

  it('F09 inserts the raw-link caption for secure actions', () => {
    const ast = copyOf('verification');
    block(ast, 3).note = '';
    const result = autofix(ast, contextFor('verification'));
    expect(block(result.value, 3).note).toBe(
      'If the button does not work, copy this link into your browser:',
    );
    expect(result.fixes.map((fix) => fix.rule)).toEqual(['F09']);
  });

  it('F10 moves header and footer and removes duplicates', () => {
    const ast = copyOf('otp');
    const [header, ...rest] = ast.blocks;
    const footer = rest.pop() as Block;
    ast.blocks = [rest[0], header, ...rest.slice(1), header, footer, rest[1]];
    const result = autofix(ast, contextFor('otp'));
    expect(result.value.blocks[0].type).toBe('header');
    expect(result.value.blocks.at(-1)?.type).toBe('footer');
    expect(
      result.value.blocks.filter((entry) => entry.type === 'header'),
    ).toHaveLength(1);
    expect(result.fixes.some((fix) => fix.rule === 'F10')).toBe(true);
  });

  it('F11 sets the footer variant to the legal class', () => {
    const ast = copyOf('newsletter');
    block(ast, ast.blocks.length - 1).variant = 'transactional';
    expect(rules(ast)).toEqual(['F11']);
  });

  it('F12 deletes empty text, empty lists, and misplaced dividers', () => {
    const ast = copyOf('newsletter');
    ast.blocks.splice(5, 0, { type: 'divider', why: 'R05: a second rule' });
    ast.blocks.splice(3, 0, {
      type: 'text',
      why: 'R47: empty',
      variant: 'body',
      align: 'left',
      text: '',
    });
    const result = autofix(ast, contextFor('newsletter'));
    expect(result.value.blocks).toEqual(FIXTURE_ASTS.newsletter.blocks);
    expect(result.fixes.filter((fix) => fix.rule === 'F12')).toHaveLength(2);
  });

  it('F13 upgrades http:// on an allowed host only', () => {
    const ast = copyOf('receipt');
    block(ast, 5).text =
      'See [help](http://acme.com/help) or [other](http://evil.example/x).';
    const result = autofix(ast, contextFor('receipt'));
    expect(block(result.value, 5).text).toBe(
      'See [help](https://acme.com/help) or [other](http://evil.example/x).',
    );
    expect(result.fixes.map((fix) => fix.rule)).toEqual(['F13']);
  });

  it('A05 replaces an invalid why with the reason of the recipe slot', () => {
    const ast = copyOf('password_reset');
    ast.blocks[3].why = 'because';
    ast.blocks[1].why = 'R31: unsubscribe is for marketing only';
    const result = autofix(ast, contextFor('password_reset'));
    expect(result.value.blocks[3].why).toBe(
      RECIPES.password_reset.slots[3].defaultWhy,
    );
    expect(result.value.blocks[1].why).toBe(
      RECIPES.password_reset.slots[1].defaultWhy,
    );
    expect(result.fixes.map((fix) => fix.rule)).toEqual(['A05', 'A05']);
    const extra = copyOf('welcome');
    extra.blocks.splice(6, 0, { type: 'divider', why: 'nope' });
    expect(autofix(extra, contextFor('welcome')).value.blocks[6].why).toBe(
      EXTRA_BLOCK_WHY,
    );
  });

  it('R42 keeps one level-1 heading and no jump', () => {
    const ast = copyOf('product_update');
    block(ast, 5).variant = 'h3';
    const result = autofix(ast, contextFor('product_update'));
    expect(block(result.value, 5).variant).toBe('h2');
    const noHero = copyOf('verification');
    block(noHero, 1).variant = 'h3';
    expect(
      block(autofix(noHero, contextFor('verification')).value, 1).variant,
    ).toBe('h1');
  });

  it('leaves no validation error after a fixable mess', () => {
    const ast = copyOf('password_reset');
    ast.subject = ' Reset your Acme password\n';
    block(ast, 3).href = '{{ reset_url }}';
    const result = autofix(ast, contextFor('password_reset'));
    expect(
      validateAst(result.value, contextFor('password_reset')).filter(
        (entry) => entry.severity === 'error',
      ),
    ).toEqual([]);
  });
});
