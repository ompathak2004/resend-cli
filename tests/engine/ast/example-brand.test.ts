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

  it('uses the company name placeholder when the brand has no name', () => {
    const result = replaceExampleBrand(ast(), kit(null, null));
    expect(result.ast.subject).toBe('Reset your {{{company_name}}} password');
    const blocks = result.ast.blocks as unknown as { text: string }[];
    expect(blocks[0].text).toBe(
      '{{{company_name}}} never asks for your password. Go to acme.com directly.',
    );
  });

  it('never rewrites links, image sources, variables or why notes', () => {
    const input = {
      ...ast(),
      variables: [
        { key: 'team', type: 'string', fallbackValue: 'The Acme team' },
      ],
      blocks: [
        {
          type: 'button',
          text: 'Open Acme',
          href: 'https://app.acme.io/start',
          why: 'R07: Acme style',
        },
        {
          type: 'image',
          src: 'https://cdn.example.com/acme-logo.png',
          alt: 'Acme logo',
          why: 'R01',
        },
        {
          type: 'text',
          text: 'Sign in at [Acme](https://app.acme.io/login) or acme.com.',
          why: 'R01',
        },
      ],
    } as unknown as EmailAst;
    const result = replaceExampleBrand(input, kit(null, null));
    const blocks = result.ast.blocks as unknown as Record<string, string>[];
    expect(blocks[0].text).toBe('Open {{{company_name}}}');
    expect(blocks[0].href).toBe('https://app.acme.io/start');
    expect(blocks[0].why).toBe('R07: Acme style');
    expect(blocks[1].src).toBe('https://cdn.example.com/acme-logo.png');
    expect(blocks[1].alt).toBe('{{{company_name}}} logo');
    expect(blocks[2].text).toBe(
      'Sign in at [{{{company_name}}}](https://app.acme.io/login) or acme.com.',
    );
    expect(result.ast.variables).toEqual(input.variables);
  });

  it('prefers the logo text fallback when the site has no name', () => {
    const withFallback = {
      site: { name: { value: '' }, url: { value: null } },
      logo: { textFallback: { value: 'Kettle & Crumb' } },
    } as unknown as BrandKit;
    const result = replaceExampleBrand(ast(), withFallback);
    expect(result.ast.subject).toBe('Reset your Kettle & Crumb password');
  });

  it('does not change the input object', () => {
    const input = ast();
    replaceExampleBrand(input, kit('Lumen', 'https://lumen.dev'));
    expect(input.subject).toBe('Reset your Acme password');
  });
});
