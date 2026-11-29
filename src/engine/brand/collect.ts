import {
  type ColorResult,
  colorToHex,
  firstColorIn,
  GRADIENT_FUNCTION,
  gradientStops,
  hexToOklch,
} from './color';
import { DARK_SITE_MAX_LIGHTNESS, ROLE_WEIGHTS, TRUST } from './constants';
import {
  buildVarMap,
  type CssRule,
  createVarResolver,
  isDarkRule,
  parseDeclarations,
  scanCss,
  selectorParts,
  stripDarkMarkers,
  type VarMap,
} from './css';
import { isGrey } from './palette';
import type { PageSignals } from './signals';
import type {
  ColorCandidate,
  ColorFamily,
  ColorRole,
  SourcedValue,
} from './types';

export type ButtonRule = {
  selector: string;
  source: string;
  background: string | null;
  radius: number | null;
  weight: 400 | 500 | 600 | 700 | null;
  uppercase: boolean | null;
};

export type FontInfo = {
  googleFamilies: string[];
  fontFaces: { family: string; src: string }[];
  body: string | null;
  heading: string | null;
  vars: { name: string; value: string }[];
};

export type Manifest = {
  name: string | null;
  shortName: string | null;
  themeColor: string | null;
  backgroundColor: string | null;
  icons: { src: string; sizes: string; type: string }[];
};

export type CollectedStyle = {
  candidates: ColorCandidate[];
  bodyBackground: SourcedValue<string> | null;
  bodyText: SourcedValue<string> | null;
  manifestBackground: SourcedValue<string> | null;
  link: SourcedValue<string> | null;
  buttonRules: ButtonRule[];
  radiusVar: SourcedValue<number> | null;
  fonts: FontInfo;
  dark: boolean;
  darkSource: string;
  skippedColors: number;
  hasBrandVar: boolean;
  hasButtonRule: boolean;
  gradientUsed: boolean;
  frameworkVar: boolean;
  cssEvidence: boolean;
};

const STATE_PSEUDO =
  /:(?:hover|focus|focus-visible|focus-within|active|disabled)\b/i;

const BRAND_PARTS = new Set(['primary', 'brand', 'accent', 'main']);
const EXCLUDED_PARTS = new Set([
  'hover',
  'active',
  'focus',
  'disabled',
  'muted',
  'foreground',
  'text',
  'contrast',
  'rgb',
  'on',
]);
const WP_PREFIX = '--wp--preset--color--';
const WP_SLUGS = new Set([
  'primary',
  'secondary',
  'accent',
  'brand',
  'contrast',
  'base',
]);

export const isBrandVarName = (name: string): boolean => {
  if (name.startsWith(WP_PREFIX)) {
    return WP_SLUGS.has(name.slice(WP_PREFIX.length));
  }
  if (name.startsWith('--wp--')) {
    return false;
  }
  const parts = name
    .slice(2)
    .toLowerCase()
    .split('-')
    .filter((part) => part !== '');
  if (!parts.some((part) => BRAND_PARTS.has(part))) {
    return false;
  }
  if (parts.some((part) => EXCLUDED_PARTS.has(part))) {
    return false;
  }
  const last = parts[parts.length - 1];
  if (/^\d+$/.test(last) && last !== '500' && last !== '600') {
    return false;
  }
  return true;
};

const BACKGROUND_VARS = ['--background', '--bs-body-bg', '--color-background'];
const TEXT_VARS = ['--foreground', '--bs-body-color', '--color-foreground'];
const LINK_VARS = ['--bs-link-color'];
const RADIUS_VARS = ['--radius', '--bs-border-radius'];
const FONT_VARS = ['--font-sans', '--bs-body-font-family'];

const lengthPx = (text: string): number | null => {
  const match = /^(-?\d*\.?\d+)\s*(px|rem|em|%)?$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const n = Number(match[1]);
  const unit = match[2] ?? (n === 0 ? 'px' : '');
  if (unit === 'rem' || unit === 'em') {
    return n * 16;
  }
  if (unit === 'px') {
    return n;
  }
  if (unit === '%') {
    return n >= 50 ? Number.POSITIVE_INFINITY : null;
  }
  return null;
};

const calcPx = (inner: string): number | null => {
  const pieces = inner.trim().split(/\s+([+-])\s+/);
  let total = lengthPx(pieces[0] ?? '');
  if (total === null) {
    return null;
  }
  for (let i = 1; i + 1 < pieces.length; i += 2) {
    const next = lengthPx(pieces[i + 1]);
    if (next === null) {
      return null;
    }
    total = pieces[i] === '+' ? total + next : total - next;
  }
  return total;
};

export const parseRadius = (value: string): number | null => {
  const text = value.trim().toLowerCase().slice(0, 200);
  const first = text.split(/\s+(?![^(]*\))/)[0] ?? '';
  const calc = /^calc\((.*)\)$/.exec(first);
  const px = calc ? calcPx(calc[1]) : lengthPx(first);
  if (px === null || Number.isNaN(px) || px < 0) {
    return null;
  }
  return px > 24 ? 24 : Math.round(px);
};

export const parseWeight = (value: string): 400 | 500 | 600 | 700 | null => {
  const text = value.trim().toLowerCase();
  if (text === 'bold' || text === 'bolder') {
    return 700;
  }
  if (text === 'normal' || text === 'lighter') {
    return 400;
  }
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) {
    return null;
  }
  if (n < 450) {
    return 400;
  }
  if (n < 550) {
    return 500;
  }
  if (n < 650) {
    return 600;
  }
  return 700;
};

const lastCompound = (part: string): string => {
  const pieces = part.trim().split(/\s*[\s>+~]\s*/);
  return pieces[pieces.length - 1] ?? '';
};

const escapeClass = (cls: string): string =>
  cls.replace(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`);

export const isButtonSelector = (part: string, bridge: string[]): boolean => {
  if (STATE_PSEUDO.test(part)) {
    return false;
  }
  const last = lastCompound(part).toLowerCase();
  if (
    /(^|[^\w-])button(?![\w-])/.test(last) ||
    last.startsWith('button') ||
    last.includes('.btn') ||
    /\[class\*=["']?button/.test(last) ||
    /\[role=["']?button/.test(last) ||
    last.includes('cta')
  ) {
    return true;
  }
  const original = lastCompound(part);
  return bridge.some((cls) => {
    const needle = `.${escapeClass(cls)}`;
    const at = original.indexOf(needle);
    if (at < 0) {
      return false;
    }
    const after = original[at + needle.length];
    return after === undefined || !/[\w-]/.test(after);
  });
};

const elementIs = (part: string, names: string[]): boolean => {
  const last = lastCompound(part).toLowerCase();
  const tag = /^[a-z][a-z0-9]*/.exec(last)?.[0];
  return tag !== undefined && names.includes(tag);
};

const isLinkSelector = (part: string): boolean => {
  const text = part.trim().toLowerCase();
  return text === 'a' || text === 'a:link';
};

const isBodySelector = (part: string): boolean => {
  const text = stripDarkMarkers(part).toLowerCase();
  return text === 'body' || text === 'html' || text === ':root';
};

const firstFamily = (value: string): string | null => {
  const first = value.split(',')[0]?.trim();
  if (!first) {
    return null;
  }
  return first.replace(/^["']|["']$/g, '').trim() || null;
};

export const parseManifest = (text: string): Manifest | null => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const record = data as Record<string, unknown>;
  const str = (value: unknown) =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  const icons = Array.isArray(record.icons)
    ? record.icons
        .filter(
          (icon): icon is Record<string, unknown> =>
            !!icon && typeof icon === 'object',
        )
        .map((icon) => ({
          src: str(icon.src) ?? '',
          sizes: (str(icon.sizes) ?? '').toLowerCase(),
          type: (str(icon.type) ?? '').toLowerCase(),
        }))
        .filter((icon) => icon.src !== '')
    : [];
  return {
    name: str(record.name),
    shortName: str(record.short_name),
    themeColor: str(record.theme_color),
    backgroundColor: str(record.background_color),
    icons,
  };
};

export const collectStyle = (input: {
  signals: PageSignals;
  css: string[];
  manifest: Manifest | null;
}): CollectedStyle => {
  const { signals, manifest } = input;
  const rules: CssRule[] = [];
  for (const text of [...signals.inlineStyles, ...input.css]) {
    rules.push(...scanCss(text).rules);
  }
  const vars: VarMap = buildVarMap(rules);
  const lightSelectors = new Set(
    rules
      .filter((rule) => !isDarkRule(rule))
      .flatMap((rule) => selectorParts(rule.selector))
      .map((part) => stripDarkMarkers(part).toLowerCase()),
  );
  const active = rules.filter(
    (rule) =>
      !isDarkRule(rule) ||
      !selectorParts(rule.selector).some((part) =>
        lightSelectors.has(stripDarkMarkers(part).toLowerCase()),
      ),
  );

  const candidates: ColorCandidate[] = [];
  const seenPairs = new Set<string>();
  let skippedColors = 0;
  let gradientUsed = false;

  const note = (result: ColorResult | null): string | null => {
    if (!result) {
      return null;
    }
    if (result.kind === 'skip') {
      skippedColors += 1;
      return null;
    }
    return result.kind === 'hex' ? result.hex : null;
  };

  const add = (
    role: ColorRole,
    family: ColorFamily,
    trust: number,
    hex: string | null,
    source: string,
    key: string,
    scheme: 'light' | 'dark' = 'light',
  ) => {
    if (!hex) {
      return;
    }
    const pair = `${key}|${hex}`;
    if (seenPairs.has(pair)) {
      return;
    }
    seenPairs.add(pair);
    candidates.push({
      hex,
      role,
      family,
      weight: ROLE_WEIGHTS[role],
      trust,
      source: source.slice(0, 80),
      scheme,
    });
  };

  const resolve = createVarResolver(vars);

  let hasBrandVar = false;
  for (const [name, raw] of vars) {
    if (!isBrandVarName(name)) {
      continue;
    }
    const hex = note(firstColorIn(resolve(raw), { bareHsl: true }));
    if (hex) {
      hasBrandVar = true;
      add('token', 'token', TRUST.cssVar, hex, `css-var:${name}`, name);
    }
  }

  const lightTheme = signals.themeColors.filter((t) => t.scheme === 'light');
  const themeColors =
    lightTheme.length > 0 ? lightTheme : signals.themeColors.slice(0, 1);
  for (const theme of themeColors) {
    add(
      'themeColor',
      'declared',
      TRUST.themeColor,
      note(colorToHex(theme.value)),
      'meta:theme-color',
      'theme-color',
      theme.scheme,
    );
  }
  if (manifest?.themeColor) {
    add(
      'manifestTheme',
      'declared',
      TRUST.manifest,
      note(colorToHex(manifest.themeColor)),
      'manifest:theme_color',
      'manifest',
    );
  }
  for (const icon of signals.icons) {
    if (icon.rel === 'mask-icon' && icon.color) {
      add(
        'iconColor',
        'declared',
        TRUST.iconColor,
        note(colorToHex(icon.color)),
        'link:mask-icon',
        'mask-icon',
      );
    }
  }
  if (signals.tileColor) {
    add(
      'iconColor',
      'declared',
      TRUST.iconColor,
      note(colorToHex(signals.tileColor)),
      'meta:msapplication-TileColor',
      'tile-color',
    );
  }
  for (const value of signals.utilityColors) {
    add(
      'utilityClass',
      'button',
      TRUST.utilityClass,
      note(colorToHex(value)),
      'html:class',
      `utility`,
    );
  }

  const bridge = [
    ...new Set(signals.buttons.flatMap((button) => button.classes)),
  ];
  const buttonRules: ButtonRule[] = [];
  let bodyBackground: SourcedValue<string> | null = null;
  let bodyText: SourcedValue<string> | null = null;
  let link: SourcedValue<string> | null = null;
  let bodyFont: string | null = null;
  let headingFont: string | null = null;
  const fontFaces: { family: string; src: string }[] = [];
  let colorSchemeDark = false;

  const handleButton = (
    selector: string,
    source: string,
    declarations: { prop: string; value: string }[],
  ) => {
    const entry: ButtonRule = {
      selector,
      source,
      background: null,
      radius: null,
      weight: null,
      uppercase: null,
    };
    for (const decl of declarations) {
      const value = resolve(decl.value);
      if (decl.prop === 'background-color' || decl.prop === 'background') {
        if (GRADIENT_FUNCTION.test(value.trim()) || /gradient\(/i.test(value)) {
          for (const stop of gradientStops(value)) {
            const hex = note(firstColorIn(stop));
            if (hex && !isGrey(hex)) {
              gradientUsed = true;
              entry.background = hex;
              add(
                'buttonGradient',
                'button',
                TRUST.gradient,
                hex,
                source,
                selector,
              );
              break;
            }
          }
          continue;
        }
        const hex = note(firstColorIn(value));
        if (hex) {
          entry.background = hex;
          add(
            'buttonBackground',
            'button',
            TRUST.buttonRule,
            hex,
            source,
            selector,
          );
        }
      } else if (decl.prop === 'border-color' || decl.prop === 'border') {
        add(
          'border',
          'none',
          TRUST.buttonRule,
          note(firstColorIn(value)),
          source,
          `${selector}|border`,
        );
      } else if (decl.prop === 'border-radius') {
        entry.radius = parseRadius(value);
      } else if (decl.prop === 'font-weight') {
        entry.weight = parseWeight(value);
      } else if (decl.prop === 'text-transform') {
        entry.uppercase = value.trim().toLowerCase() === 'uppercase';
      }
    }
    if (
      entry.background !== null ||
      entry.radius !== null ||
      entry.weight !== null ||
      entry.uppercase !== null
    ) {
      buttonRules.push(entry);
    }
  };

  for (const rule of active) {
    if (rule.selector === '@font-face') {
      const family = rule.declarations.find((d) => d.prop === 'font-family');
      const src = rule.declarations.find((d) => d.prop === 'src');
      if (family) {
        fontFaces.push({
          family: firstFamily(family.value) ?? '',
          src: src?.value.slice(0, 2_000) ?? '',
        });
      }
      continue;
    }
    if (rule.selector.startsWith('@')) {
      continue;
    }
    const parts = selectorParts(rule.selector);
    const key = rule.selector.slice(0, 200);
    const sourceOf = (part: string) =>
      `css-rule:${part.replace(/[^A-Za-z0-9 ._:#@-]/g, '').slice(0, 71)}`;
    const buttonPart = parts.find((part) => isButtonSelector(part, bridge));
    const source = sourceOf(parts[0] ?? key);
    if (buttonPart !== undefined) {
      handleButton(key, sourceOf(buttonPart), rule.declarations);
    }
    const isBody = parts.some(isBodySelector);
    const isLink = parts.some(isLinkSelector);
    const isHeader = parts.some((part) => elementIs(part, ['header', 'nav']));
    const isHeading = parts.some((part) => elementIs(part, ['h1', 'h2']));
    for (const decl of rule.declarations) {
      if (decl.prop.startsWith('--')) {
        continue;
      }
      const value = resolve(decl.value);
      if (isBody) {
        if (decl.prop === 'background-color' || decl.prop === 'background') {
          const hex = note(firstColorIn(value));
          if (hex) {
            bodyBackground = {
              value: hex,
              source: 'css-rule:body',
              confidence: TRUST.bodyRule,
            };
          }
        } else if (decl.prop === 'color') {
          const hex = note(firstColorIn(value));
          if (hex) {
            bodyText = {
              value: hex,
              source: 'css-rule:body',
              confidence: TRUST.bodyRule,
            };
            add('bodyText', 'none', TRUST.bodyRule, hex, 'css-rule:body', key);
          }
        } else if (decl.prop === 'font-family') {
          bodyFont = value;
        } else if (
          decl.prop === 'color-scheme' &&
          value.trim().toLowerCase() === 'dark'
        ) {
          colorSchemeDark = true;
        }
      }
      if (isLink && decl.prop === 'color') {
        const hex = note(firstColorIn(value));
        if (hex) {
          link = {
            value: hex,
            source: 'css-rule:a',
            confidence: TRUST.linkRule,
          };
          add('link', 'link', TRUST.linkRule, hex, 'css-rule:a', key);
        }
      }
      if (
        isHeader &&
        (decl.prop === 'background-color' || decl.prop === 'background')
      ) {
        add(
          'headerBackground',
          'surface',
          TRUST.bodyRule,
          note(firstColorIn(value)),
          source,
          key,
        );
      }
      if (isHeading && decl.prop === 'font-family') {
        headingFont ??= value;
      }
    }
  }

  signals.buttons.forEach((button, index) => {
    if (button.style) {
      handleButton(
        `[style]#${index}`,
        'html:style',
        parseDeclarations(button.style),
      );
    }
  });
  if (signals.bodyStyle) {
    for (const decl of parseDeclarations(signals.bodyStyle)) {
      const value = resolve(decl.value);
      if (decl.prop === 'background-color' || decl.prop === 'background') {
        const hex = note(firstColorIn(value));
        if (hex) {
          bodyBackground = {
            value: hex,
            source: 'html:style',
            confidence: TRUST.bodyRule,
          };
        }
      } else if (decl.prop === 'color') {
        const hex = note(firstColorIn(value));
        if (hex) {
          bodyText = {
            value: hex,
            source: 'html:style',
            confidence: TRUST.bodyRule,
          };
        }
      }
    }
  }

  const fromVars = (names: string[], kind: 'color' | 'raw') => {
    for (const name of names) {
      const raw = vars.get(name);
      if (raw === undefined) {
        continue;
      }
      if (kind === 'raw') {
        return { name, value: resolve(raw) };
      }
      const hex = note(firstColorIn(resolve(raw), { bareHsl: true }));
      if (hex) {
        return { name, value: hex };
      }
    }
    return null;
  };
  if (!bodyBackground) {
    const found = fromVars(BACKGROUND_VARS, 'color');
    if (found) {
      bodyBackground = {
        value: found.value,
        source: `css-var:${found.name}`,
        confidence: TRUST.bodyRule,
      };
    }
  }
  if (!bodyText) {
    const found = fromVars(TEXT_VARS, 'color');
    if (found) {
      bodyText = {
        value: found.value,
        source: `css-var:${found.name}`,
        confidence: TRUST.bodyRule,
      };
    }
  }
  const linkVar = fromVars(LINK_VARS, 'color');
  if (linkVar) {
    add(
      'link',
      'link',
      TRUST.linkRule,
      linkVar.value,
      `css-var:${linkVar.name}`,
      linkVar.name,
    );
    link ??= {
      value: linkVar.value,
      source: `css-var:${linkVar.name}`,
      confidence: TRUST.linkRule,
    };
  }
  let radiusVar: SourcedValue<number> | null = null;
  const radiusRaw = fromVars(RADIUS_VARS, 'raw');
  if (radiusRaw) {
    const px = parseRadius(radiusRaw.value);
    if (px !== null) {
      radiusVar = {
        value: px,
        source: `css-var:${radiusRaw.name}`,
        confidence: TRUST.fontOther,
      };
    }
  }

  const manifestBackground = manifest?.backgroundColor
    ? (() => {
        const hex = note(colorToHex(manifest.backgroundColor));
        return hex
          ? {
              value: hex,
              source: 'manifest:background_color',
              confidence: TRUST.manifest,
            }
          : null;
      })()
    : null;

  const googleFamilies: string[] = [];
  for (const href of signals.fontLinks) {
    try {
      const url = new URL(href);
      for (const family of url.searchParams.getAll('family')) {
        for (const piece of family.split('|')) {
          const name = piece.split(':')[0]?.replace(/\+/g, ' ').trim();
          if (name) {
            googleFamilies.push(name);
          }
        }
      }
    } catch {}
  }
  const fontVars: { name: string; value: string }[] = [];
  for (const name of FONT_VARS) {
    const raw = vars.get(name);
    if (raw !== undefined) {
      fontVars.push({ name, value: resolve(raw) });
    }
  }

  const darkFrom = (): string => {
    const bodyBackgroundValue = bodyBackground as SourcedValue<string> | null;
    if (
      bodyBackgroundValue &&
      hexToOklch(bodyBackgroundValue.value).L < DARK_SITE_MAX_LIGHTNESS
    ) {
      return bodyBackgroundValue.source;
    }
    const theme = candidates.find(
      (c) => c.role === 'themeColor' && c.scheme === 'light',
    );
    if (theme && hexToOklch(theme.hex).L < DARK_SITE_MAX_LIGHTNESS) {
      return 'meta:theme-color';
    }
    if (signals.htmlClasses.some((cls) => cls.toLowerCase() === 'dark')) {
      return 'html:class';
    }
    if ((signals.htmlDataTheme ?? '').trim().toLowerCase() === 'dark') {
      return 'html:data-theme';
    }
    if (
      /color-scheme\s*:\s*dark\s*(;|$)/i.test(signals.htmlStyle) ||
      colorSchemeDark ||
      (signals.colorSchemeMeta ?? '').trim().toLowerCase() === 'dark'
    ) {
      return 'css-rule:color-scheme';
    }
    return '';
  };
  const darkSource = darkFrom();

  return {
    candidates,
    bodyBackground,
    bodyText,
    manifestBackground,
    link,
    buttonRules,
    radiusVar,
    fonts: {
      googleFamilies,
      fontFaces,
      body: bodyFont,
      heading: headingFont,
      vars: fontVars,
    },
    dark: darkSource !== '',
    darkSource,
    skippedColors,
    hasBrandVar,
    hasButtonRule: buttonRules.length > 0,
    gradientUsed,
    frameworkVar: vars.has('--bs-primary'),
    cssEvidence:
      hasBrandVar ||
      buttonRules.length > 0 ||
      bodyBackground !== null ||
      candidates.some((c) => c.weight > 0),
  };
};
