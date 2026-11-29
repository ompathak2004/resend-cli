import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../../src/engine/lint/contrast';
import { lintErrors, runLint } from '../../../src/engine/lint/run';
import { renderEmail } from '../../../src/engine/render/index';
import { resolveTheme } from '../../../src/engine/render/theme';
import { FIXTURE_ASTS } from './asts';
import { makeBrand } from './brand';

const randomHexes = (count: number, seed: number): string[] => {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state;
  };
  return Array.from(
    { length: count },
    () => `#${(next() % 16777216).toString(16).padStart(6, '0').toUpperCase()}`,
  );
};

describe('button label contrast', () => {
  const primaries = [
    '#7A7A7A',
    '#767676',
    '#808080',
    '#777777',
    ...randomHexes(300, 7),
  ];

  it.each(primaries)('label on %s reaches 4.5:1', (primary) => {
    const { theme } = resolveTheme(
      makeBrand({ primary, primaryText: '#FFFFFF' }),
    );
    expect(
      contrastRatio(theme.primaryText, theme.primary),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('a mid-grey primary leaves no L47 error', async () => {
    const brand = makeBrand({ primary: '#7A7A7A', primaryText: '#FFFFFF' });
    const result = await renderEmail(FIXTURE_ASTS.receipt, brand);
    const l47 = runLint(
      result.html,
      FIXTURE_ASTS.receipt,
      brand,
      result.resolved,
    ).find((entry) => entry.id === 'L47');
    expect(l47?.status).toBe('pass');
  });

  it('body text on a mid-grey surface reaches 4.5:1', () => {
    for (const surface of ['#7A7A7A', ...randomHexes(100, 11)]) {
      const { theme } = resolveTheme(
        makeBrand({ surface, background: surface, text: '#FFFFFF' }),
      );
      expect(contrastRatio(theme.text, theme.surface)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(theme.text, theme.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('plain text', () => {
  const wide = makeBrand({
    logo: { url: 'https://acme.com/logo.png', width: 120, height: 40 },
  });

  it('starts with the brand name when the header is a wide logo', async () => {
    const result = await renderEmail(FIXTURE_ASTS.otp, wide);
    expect(result.text.split('\n')[0]).toBe('Acme');
  });

  it('prints [alt] for images', async () => {
    const result = await renderEmail(FIXTURE_ASTS.product_update, wide);
    expect(result.text).toContain('[A report exported as a PDF]');
    const hero = await renderEmail(FIXTURE_ASTS.welcome, wide);
    expect(hero.text).toContain('[The Acme dashboard on a laptop]');
  });

  it('prints the button URL once', async () => {
    const result = await renderEmail(FIXTURE_ASTS.password_reset, wide);
    expect(result.text.split('{{{reset_url}}}')).toHaveLength(2);
    expect(
      lintErrors(
        runLint(
          result.html,
          FIXTURE_ASTS.password_reset,
          wide,
          result.resolved,
        ),
      ),
    ).toEqual([]);
  });

  it('does not print the empty alt of a decorative icon', async () => {
    const icon = makeBrand({
      logo: { url: 'https://acme.com/icon.png', width: 40, height: 40 },
    });
    const result = await renderEmail(FIXTURE_ASTS.otp, icon);
    expect(result.text).not.toContain('[]');
    expect(result.text.split('\n')[0]).toBe('Acme');
  });
});
