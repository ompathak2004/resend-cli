import { describe, expect, it } from 'vitest';
import { autofix } from '../../../src/engine/ast/autofix';
import { checkHref, linkPolicy } from '../../../src/engine/ast/links';
import { validateAst } from '../../../src/engine/ast/validate';
import { checkDesign } from '../../../src/engine/design/rubric';
import type { EmailAst } from '../../../src/engine/types';
import { makeBrand } from '../render/brand';
import { block, contextFor, copyOf } from './helpers';

const rulesOf = (ast: EmailAst): string[] =>
  validateAst(ast, contextFor(ast.type))
    .filter((entry) => entry.severity === 'error')
    .map((entry) => entry.rule);

const designErrors = (ast: EmailAst): string[] =>
  checkDesign(ast, contextFor(ast.type))
    .filter((entry) => entry.severity === 'error')
    .map((entry) => entry.rule);

describe('mailto with more than one recipient', () => {
  const policy = linkPolicy(makeBrand());

  it.each([
    'mailto:x@evil.com,help@acme.com',
    'mailto:x@evil.com;help@acme.com',
    'mailto:x@evil.com%2Chelp@acme.com',
    'mailto:x@evil.com%3bhelp@acme.com',
    'mailto:help@acme.com?bcc=x@evil.com',
    'mailto:help@acme.com?CC=x@evil.com',
    'mailto:help@acme.com?subject=Hi&to=x@evil.com',
    'mailto:help@acme.com?%62cc=x@evil.com',
    'mailto:help@acme.com?%2562cc=x@evil.com',
  ])('rejects %s', (href) => {
    expect(checkHref(href, policy).ok).toBe(false);
  });

  it('accepts one address with a subject and body', () => {
    expect(
      checkHref('mailto:help@acme.com?subject=Hi&body=Thanks', policy).ok,
    ).toBe(true);
  });

  it('flags a mailto with bcc in a footer link (A06)', () => {
    const ast = copyOf('receipt');
    const footer = block(ast, ast.blocks.length - 1);
    (footer.items as Array<Record<string, string>>)[0].href =
      'mailto:help@acme.com?bcc=x@evil.com';
    expect(rulesOf(ast)).toContain('A06');
  });
});

describe('secret requests (A13, R24)', () => {
  const withText = (value: string): EmailAst => {
    const ast = copyOf('welcome');
    block(ast, 5).text = value;
    return ast;
  };

  it.each([
    'Do not forget to send us your password.',
    "Don't hesitate to send your PIN.",
    'Confirm your card numbers below.',
    'Please reply with your passwords.',
  ])('A13 rejects "%s"', (value) => {
    expect(rulesOf(withText(value))).toContain('A13');
  });

  it.each([
    'We will never ask for your password.',
    'Never share your PIN with anyone.',
    'Acme does not request card numbers by email.',
  ])('A13 accepts "%s"', (value) => {
    expect(rulesOf(withText(value))).not.toContain('A13');
  });

  it('R24 rejects a password request after an unrelated negation', () => {
    expect(
      designErrors(withText('Do not forget to send us your password.')),
    ).toContain('R24');
    expect(
      designErrors(withText('Please confirm your passwords here.')),
    ).toContain('R24');
    expect(
      designErrors(withText('We will never ask you to send your password.')),
    ).not.toContain('R24');
  });
});

describe('R10 counts inline links in every inline field', () => {
  it('counts links in list item text', () => {
    const ast = copyOf('welcome');
    block(ast, 4).items = [
      {
        title: '',
        text: 'See [a](https://acme.com/a) and [b](https://acme.com/b).',
        href: '',
        src: '',
        alt: '',
      },
      {
        title: '',
        text: 'See [c](https://acme.com/c) and [d](https://acme.com/d).',
        href: '',
        src: '',
        alt: '',
      },
    ];
    expect(designErrors(ast)).toContain('R10');
  });

  it('counts links in footer text', () => {
    const ast = copyOf('receipt');
    const footer = block(ast, ast.blocks.length - 1);
    footer.text =
      'See [a](https://acme.com/a), [b](https://acme.com/b), [c](https://acme.com/c).';
    expect(designErrors(ast)).toContain('R10');
  });
});

describe('social hosts are allowed for footer items only', () => {
  it('rejects a social host inside footer.text', () => {
    const ast = copyOf('receipt');
    const footer = block(ast, ast.blocks.length - 1);
    footer.text = 'Follow us on [X](https://x.com/acme).';
    expect(rulesOf(ast)).toContain('A10');
  });

  it('accepts a social host as a footer item', () => {
    const ast = copyOf('receipt');
    const footer = block(ast, ast.blocks.length - 1);
    (footer.items as Array<Record<string, string>>)[0] = {
      title: 'Acme on X',
      text: '',
      href: 'https://x.com/acme',
      src: '',
      alt: '',
    };
    expect(rulesOf(ast)).toEqual([]);
  });

  it('does not upgrade http:// to a social host inside footer.text', () => {
    const ast = copyOf('receipt');
    const footer = block(ast, ast.blocks.length - 1);
    footer.text = 'Follow us on [X](http://x.com/acme).';
    const result = autofix(ast, contextFor('receipt'));
    expect(result.fixes.some((fix) => fix.rule === 'F13')).toBe(false);
  });
});
