import { describe, expect, it } from 'vitest';
import { collectStyle } from '../../../src/engine/brand/collect';
import {
  colorToHex,
  contrast,
  hexToOklch,
  NAMED_COLORS,
  oklchToHex,
  toHex,
} from '../../../src/engine/brand/color';
import {
  contrastPairsPass,
  derivePalette,
} from '../../../src/engine/brand/palette';
import { extractSignals } from '../../../src/engine/brand/signals';
import { html } from './helpers';

const hex = (value: string, bareHsl = false) => {
  const result = colorToHex(value, { bareHsl });
  return result?.kind === 'hex' ? result.hex : result;
};

describe('colour syntaxes', () => {
  it.each([
    ['#abc', '#AABBCC'],
    ['#abcf', '#AABBCC'],
    ['#635bff', '#635BFF'],
    ['#635BFFFF', '#635BFF'],
    ['rgb(99, 91, 255)', '#635BFF'],
    ['rgb(99 91 255)', '#635BFF'],
    ['rgba(99,91,255,1)', '#635BFF'],
    ['rgb(100% 0% 0% / 100%)', '#FF0000'],
    ['hsl(221.2 83.2% 53.3%)', '#2563EB'],
    ['hsla(221.2, 83.2%, 53.3%, 1)', '#2563EB'],
    ['hsl(0.5turn 100% 50%)', '#00FFFF'],
    ['oklch(0.627955 0.257683 29.2339)', '#FF0000'],
    ['oklch(0.6 0.15 160)', '#029863'],
    ['oklch(62.7955% 0.257683 29.2339deg)', '#FF0000'],
    ['oklab(0.627955 0.224863 0.125846)', '#FF0000'],
    ['rebeccapurple', '#663399'],
    ['RED', '#FF0000'],
    ['light-dark(#635BFF, #000)', '#635BFF'],
    ['color-mix(in srgb, #FF0000 50%, #0000FF)', '#800080'],
    ['color-mix(in srgb, red, blue 25%)', '#BF0040'],
    ['rgb(0 0 0 / 0.5)', '#808080'],
  ])('T-C01 parses %s', (input, expected) => {
    expect(hex(input)).toBe(expected);
  });

  it('parses a bare HSL triple only in a custom property', () => {
    expect(hex('222.2 47.4% 11.2%', true)).toBe('#0F172A');
    expect(hex('222.2 47.4% 11.2%')).toBeNull();
  });

  it.each([
    'hwb(0 0% 0%)',
    'lab(50% 40 59)',
    'lch(50% 40 59)',
    'color(display-p3 1 0 0)',
    'oklch(from #f00 l c h)',
    'color-mix(in oklch, red, blue)',
    'currentColor',
    'inherit',
    'Canvas',
    'var(--x)',
  ])('T-C01 skips %s', (input) => {
    expect(colorToHex(input)).toEqual({ kind: 'skip' });
  });

  it('drops alpha below 0.5 and transparent', () => {
    expect(colorToHex('rgba(0,0,0,0.4)')).toEqual({ kind: 'drop' });
    expect(colorToHex('transparent')).toEqual({ kind: 'drop' });
    expect(colorToHex('solid')).toBeNull();
  });

  it('T-C02 converts to OKLCH', () => {
    const red = hexToOklch('#FF0000');
    expect(red.L).toBeCloseTo(0.628, 3);
    expect(red.C).toBeCloseTo(0.2577, 4);
    expect(red.H).toBeCloseTo(29.23, 2);
    expect(hexToOklch('#FFFFFF').L).toBeCloseTo(1, 6);
  });

  it('T-C03 round-trips all 148 named colours', () => {
    expect(NAMED_COLORS.size).toBe(148);
    for (const [, value] of NAMED_COLORS) {
      expect(oklchToHex(hexToOklch(value))).toBe(value);
    }
  });

  it('T-C04 computes WCAG contrast', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#2563EB', '#FFFFFF')).toBeCloseTo(5.17, 2);
    expect(contrast('#3B82F6', '#FFFFFF')).toBeCloseTo(3.68, 2);
  });
});

const paletteOf = (css: string, head = '') => {
  const style = collectStyle({
    signals: extractSignals(html('', head), new URL('https://acme.com/')),
    css: [css],
    manifest: null,
  });
  return derivePalette({
    candidates: style.candidates,
    bodyBackground: style.bodyBackground,
    manifestBackground: style.manifestBackground,
    bodyText: style.bodyText,
    link: style.link,
    fixedPrimary: null,
  });
};

const values = (colors: ReturnType<typeof derivePalette>['colors']) =>
  Object.fromEntries(
    Object.entries(colors).map(([key, leaf]) => [key, leaf.value]),
  );

describe('worked examples of 3.6.7', () => {
  it('T-C05 example 1', () => {
    const result = paletteOf(
      ':root{--brand:#635BFF}.btn-primary{background:#6259FA}a{color:#635BFF}body{color:#0A2540;background:#FFFFFF}',
    );
    expect(values(result.colors)).toEqual({
      primary: '#635BFF',
      primaryText: '#FFFFFF',
      text: '#0A2540',
      background: '#FFFFFF',
      surface: '#F5F6F7',
      link: '#635BFF',
    });
    expect(result.clusters[0].weight).toBe(14);
    expect(result.colors.primary.confidence).toBe(0.95);
    expect(result.warnings).toEqual([]);
  });

  it('T-C06 example 2 (shadcn)', () => {
    const result = paletteOf(
      ':root{--primary: 221.2 83.2% 53.3%}.btn{background-color:hsl(var(--primary))}',
    );
    expect(result.colors.primary).toMatchObject({
      value: '#2563EB',
      confidence: 0.9,
    });
    expect(result.clusters[0].weight).toBe(11);
    expect(result.colors.primaryText.value).toBe('#FFFFFF');
    expect(result.colors.link.value).toBe('#2563EB');
  });

  it('T-C07 example 3 (darkened primary)', () => {
    const result = paletteOf(
      'button{background:#3B82F6;color:#fff}',
      '<meta name="theme-color" content="#3B82F6">',
    );
    expect(result.colors.primary).toMatchObject({
      value: '#2B72E5',
      confidence: 0.9,
    });
    expect(contrast('#2B72E5', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(result.colors.primaryText.value).toBe('#FFFFFF');
    expect(result.colors.link.value).toBe('#2B72E5');
    expect(result.warnings).toEqual(['primary_darkened']);
  });

  it('T-C08 example 4 (light brand colour)', () => {
    const result = paletteOf(
      '.cta{background:#FFD400;color:#111}a{color:#111}',
    );
    expect(values(result.colors)).toMatchObject({
      primary: '#FFD400',
      primaryText: '#111111',
      link: '#111111',
      text: '#111111',
    });
    expect(result.colors.primary.confidence).toBe(0.7);
  });

  it('T-C09 example 5 (monochrome)', () => {
    const result = paletteOf(
      'button{background:#000;color:#fff}',
      '<meta name="theme-color" content="#000000">',
    );
    expect(values(result.colors)).toMatchObject({
      primary: '#000000',
      primaryText: '#FFFFFF',
      link: '#000000',
    });
    expect(result.warnings).toEqual(['monochrome_brand']);
    expect(result.colors.primary.confidence).toBe(0.7);
  });

  it('T-C10 example 6 (dark site, gradient)', () => {
    const result = paletteOf(
      'body{background:#0B0D12;color:#F7F8F8}.btn{background:linear-gradient(135deg,#7C3AED,#DB2777)}a{color:#A78BFA}',
    );
    expect(values(result.colors)).toMatchObject({
      background: '#FFFFFF',
      text: '#111111',
      primary: '#7C3AED',
      link: '#7C3AED',
    });
    expect(result.colors.primary.confidence).toBe(0.6);
    expect(result.warnings).toEqual(['many_brand_colors']);
  });

  it('uses the neutral primary when no colour exists', () => {
    const result = paletteOf('body{color:#333}');
    expect(result.colors.primary).toEqual({
      value: '#111111',
      confidence: 0.2,
      source: 'default',
    });
  });

  it('never changes a fixed primary', () => {
    const result = derivePalette({
      candidates: [],
      bodyBackground: null,
      manifestBackground: null,
      bodyText: null,
      link: null,
      fixedPrimary: { value: '#3B82F6', confidence: 1, source: 'flag' },
    });
    expect(result.colors.primary.value).toBe('#3B82F6');
    expect(result.colors.primaryText.value).toBe('#111111');
    expect(result.warnings).toEqual([]);
  });
});

describe('contrast guarantees', () => {
  it('T-C11 1,000 seeded random primaries pass every asserted pair', () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let i = 0; i < 1_000; i++) {
      const color = toHex([random() * 255, random() * 255, random() * 255]);
      const body = toHex([random() * 255, random() * 255, random() * 255]);
      const text = toHex([random() * 255, random() * 255, random() * 255]);
      for (const fixed of [false, true]) {
        const result = derivePalette({
          candidates: [
            {
              hex: color,
              role: 'token',
              family: 'token',
              weight: 6,
              trust: 0.8,
              source: 'css-var:--brand',
              scheme: 'light',
            },
          ],
          bodyBackground: {
            value: body,
            confidence: 0.5,
            source: 'css-rule:body',
          },
          manifestBackground: null,
          bodyText: { value: text, confidence: 0.5, source: 'css-rule:body' },
          link: { value: color, confidence: 0.6, source: 'css-rule:a' },
          fixedPrimary: fixed
            ? { value: color, confidence: 1, source: 'flag' }
            : null,
        });
        expect(
          contrastPairsPass(result.colors),
          `${color} ${body} ${text}`,
        ).toBe(true);
        if (fixed) {
          expect(result.colors.primary.value).toBe(color);
        }
      }
    }
  });
});
