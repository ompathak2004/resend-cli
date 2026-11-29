import { describe, expect, it } from 'vitest';
import { parseInline } from '../../../src/engine/ast/inline';
import {
  collectUsedKeys,
  hasStrayBraces,
  implicitVariableKeys,
  isReserved,
  isValidKey,
  mergeVariables,
  normalizePlaceholders,
  toTemplateVariable,
} from '../../../src/engine/ast/variables';
import { makeBrand } from '../render/brand';
import { copyOf } from './helpers';

describe('variable rules (4.4.5)', () => {
  it('accepts lower and upper case keys up to 50 characters', () => {
    expect(isValidKey('order_id')).toBe(true);
    expect(isValidKey('ORDER_ID')).toBe(true);
    expect(isValidKey('_x')).toBe(true);
    expect(isValidKey('1x')).toBe(false);
    expect(isValidKey('a'.repeat(50))).toBe(true);
    expect(isValidKey('a'.repeat(51))).toBe(false);
  });

  it('compares reserved names with exact spelling', () => {
    expect(isReserved('FIRST_NAME')).toBe(true);
    expect(isReserved('first_name')).toBe(false);
    expect(isReserved('contact')).toBe(true);
    expect(isReserved('Contact')).toBe(false);
  });

  it('normalizes braces, invalid characters, and reserved names', () => {
    expect(normalizePlaceholders('Hi {{name}}')).toEqual({
      text: 'Hi {{{name}}}',
      rules: ['F03'],
    });
    expect(normalizePlaceholders('{{ name }}').text).toBe('{{{name}}}');
    expect(normalizePlaceholders('{{{ name }}}').text).toBe('{{{name}}}');
    expect(normalizePlaceholders('{{{reset-url}}}')).toEqual({
      text: '{{{reset_url}}}',
      rules: ['F04'],
    });
    expect(normalizePlaceholders('{{{Reset.Url}}}').text).toBe(
      '{{{Reset_Url}}}',
    );
    expect(normalizePlaceholders('{{{FIRST_NAME}}}')).toEqual({
      text: '{{{first_name}}}',
      rules: ['F05'],
    });
    expect(normalizePlaceholders('{{{ok}}}')).toEqual({
      text: '{{{ok}}}',
      rules: [],
    });
    expect(normalizePlaceholders('{{{1x}}}').text).toBe('{{{1x}}}');
  });

  it('finds stray braces', () => {
    expect(hasStrayBraces('{{{a}}} and {{{b}}}')).toBe(false);
    expect(hasStrayBraces('{{{a}} b')).toBe(true);
  });

  it('collects used keys in order of first use, never from why or rationale', () => {
    const ast = copyOf('password_reset');
    ast.blocks[1].why = 'R04: {{{ignored}}}';
    expect(collectUsedKeys(ast)).toEqual([
      'first_name',
      'account_email',
      'reset_url',
      'expiry_minutes',
    ]);
  });

  it('parses number fallbacks and lets flags win', () => {
    expect(
      toTemplateVariable({ key: 'n', type: 'number', fallback: '60' }),
    ).toEqual({ key: 'n', type: 'number', fallbackValue: 60 });
    expect(
      toTemplateVariable({ key: 'n', type: 'number', fallback: 'x' }),
    ).toEqual({ key: 'n', type: 'number' });
    expect(
      toTemplateVariable({ key: 'n', type: 'number', fallback: '' }),
    ).toEqual({ key: 'n', type: 'number' });
    expect(
      toTemplateVariable({ key: 's', type: 'string', fallback: '' }),
    ).toEqual({ key: 's', type: 'string' });
    expect(
      mergeVariables(
        [{ key: 'a', type: 'string', fallback: 'x' }],
        [
          { key: 'a', type: 'number', fallbackValue: 2 },
          { key: 'b', type: 'string' },
        ],
      ),
    ).toEqual([
      { key: 'a', type: 'number', fallbackValue: 2 },
      { key: 'b', type: 'string' },
    ]);
  });

  it('names the variables that the footer adds from a missing brand value', () => {
    expect(implicitVariableKeys(makeBrand(), 'marketing')).toEqual([]);
    expect(
      implicitVariableKeys(makeBrand({ address: null }), 'marketing'),
    ).toEqual(['company_address']);
    expect(
      implicitVariableKeys(makeBrand({ address: null }), 'transactional'),
    ).toEqual([]);
    expect(
      implicitVariableKeys(makeBrand({ name: '' }), 'transactional'),
    ).toEqual(['company_name']);
    expect(implicitVariableKeys(undefined, 'marketing')).toEqual([
      'company_name',
      'company_address',
    ]);
  });
});

describe('parseInline', () => {
  it('parses bold and links', () => {
    expect(parseInline('a **b** [c](https://acme.com/x) d')).toEqual({
      segments: [
        { kind: 'text', text: 'a ' },
        { kind: 'bold', text: 'b' },
        { kind: 'text', text: ' ' },
        { kind: 'link', label: 'c', href: 'https://acme.com/x' },
        { kind: 'text', text: ' d' },
      ],
      errors: [],
    });
  });

  it('reports malformed marks', () => {
    expect(parseInline('a **b').errors).toHaveLength(1);
    expect(parseInline('**[x](https://a.com)**').errors).toHaveLength(1);
    expect(parseInline('[x](https://a.com/ y)').errors).toHaveLength(1);
    expect(parseInline('[Action required] now').errors).toEqual([]);
  });
});
