import { describe, expect, it } from 'vitest';
import { replaceExampleBrand } from '../../../src/engine/ast/example-brand';
import type { BrandKit, EmailAst } from '../../../src/engine/types';

const kit = (name: string | null, url: string | null): BrandKit =>
  ({
    site: {
      name: { value: name },
      url: { value: url },
    },
  }) as unknown as BrandKit;

const ast = (): EmailAst =>
  ({
    type: 'password_reset',
    subject: 'Reset your Acme password',
    preheader: 'Your ACME reset link',
    variables: [{ key: 'reset_url', type: 'string' }],
    blocks: [
      {
        type: 'text',
        text: 'Acme never asks for your password. Go to acme.com directly.',
        why: 'R23',
      },
      { type: 'text', text: 'Acmeville is a place.', why: 'R01' },
    ],
  }) as unknown as EmailAst;

describe('replaceExampleBrand', () => {
  it('replaces the example brand name and host with the real brand', () => {
    const result = replaceExampleBrand(
      ast(),
      kit('Aavak Invest', 'https://broker.invest.aavak.in/'),
    );
    expect(result.ast.subject).toBe('Reset your Aavak Invest password');
    expect(result.ast.preheader).toBe('Your Aavak Invest reset link');
    const blocks = result.ast.blocks as unknown as { text: string }[];
    expect(blocks[0].text).toBe(
      'Aavak Invest never asks for your password. Go to broker.invest.aavak.in directly.',
    );
    expect(blocks[1].text).toBe('Acmeville is a place.');
    expect(result.fixes.map((fix) => fix.path)).toEqual([
      '/subject',
      '/preheader',
      '/blocks/0/text',
    ]);
    expect(result.fixes.every((fix) => fix.rule === 'F14')).toBe(true);
  });

  it('leaves the email alone when the brand really is Acme', () => {
    const input = ast();
    const result = replaceExampleBrand(input, kit('Acme', 'https://acme.com'));
    expect(result.ast).toBe(input);
    expect(result.fixes).toEqual([]);
  });

  it('leaves the email alone when the brand has no name', () => {
    const input = ast();
    const result = replaceExampleBrand(input, kit(null, null));
    expect(result.ast).toBe(input);
    expect(result.fixes).toEqual([]);
  });

  it('does not change the input object', () => {
    const input = ast();
    replaceExampleBrand(input, kit('Lumen', 'https://lumen.dev'));
    expect(input.subject).toBe('Reset your Acme password');
  });
});
