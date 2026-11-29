import { brandHostname } from '../ast/links';
import { COMPANY_NAME_VARIABLE, placeholder } from '../ast/variables';
import {
  bestOf,
  contrastRatio,
  mix,
  TEXT_CONTRAST,
  UI_CONTRAST,
} from '../lint/contrast';
import type { BrandKit } from '../types';
import { DARK_PALETTE } from './css';

export const SPACE = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const WIDTH = {
  container: 600,
  pad: 24,
  content: 552,
  button: 320,
  card: 270,
} as const;
export const IMAGE_BOX = { width: 552, height: 276, card: 258 } as const;

export const TYPE = {
  h1: { fontSize: 28, lineHeight: '34px', fontWeight: 700 },
  h2: { fontSize: 22, lineHeight: '28px', fontWeight: 700 },
  h3: { fontSize: 18, lineHeight: '24px', fontWeight: 600 },
  body: { fontSize: 16, lineHeight: '24px', fontWeight: 400 },
  lead: { fontSize: 18, lineHeight: '28px', fontWeight: 400 },
  small: { fontSize: 14, lineHeight: '24px', fontWeight: 400 },
  code: {
    fontSize: 32,
    lineHeight: '40px',
    fontWeight: 700,
    letterSpacing: '4px',
  },
} as const;

export const FONT_MONO =
  "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";
export const GENERIC_FAMILIES = ['sans-serif', 'serif', 'monospace'];
export const DEFAULT_FALLBACK = 'Helvetica, Arial, sans-serif';

export const NEUTRAL_COLORS = {
  primary: '#111111',
  primaryText: '#FFFFFF',
  text: '#111111',
  background: '#FFFFFF',
  surface: '#F5F5F5',
  link: '#2563EB',
} as const;

export const TONES = {
  success: '#15803D',
  warning: '#B45309',
  danger: '#B91C1C',
} as const;

export const DEFAULT_RADIUS = 6;
export const DEFAULT_BUTTON_WEIGHT = 600;
export const WIDE_LOGO_RATIO = 1.5;

export interface Theme {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  primary: string;
  primaryText: string;
  link: string;
  toneInfo: string;
  toneSuccess: string;
  toneWarning: string;
  toneDanger: string;
  radius: number;
  fontBody: string;
  fontHeading: string;
  fontMono: string;
  buttonWeight: number;
  buttonUppercase: boolean;
  buttonBorder: boolean;
  ring: boolean;
  name: string;
  legalName: string;
  hostname: string;
  address: string;
  lang: string;
  dir: 'ltr' | 'rtl';
  logoMode: 'wide' | 'icon' | 'text';
  logoUrl: string;
  logoWidth: number;
  logoHeight: number;
  logoAlt: string;
}

export type ThemeKey = keyof Theme;

export interface ThemeFix {
  id: 'L47' | 'A14' | 'L27';
  field: string;
  from: string;
  to: string;
  message: string;
}

export interface ResolvedTheme {
  theme: Theme;
  fixes: ThemeFix[];
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

const cleanFamily = (value: string): string =>
  value.replace(/[<>;{}\\'"]/g, '').trim();

const cleanStack = (value: string): string =>
  value.replace(/[<>;{}\\]/g, '').trim();

export const endsWithGeneric = (stack: string): boolean => {
  const parts = stack.split(',');
  const last =
    parts[parts.length - 1]
      ?.trim()
      .replace(/^['"]|['"]$/g, '')
      .toLowerCase() ?? '';
  return GENERIC_FAMILIES.includes(last);
};

export const fontStack = (family: string | null, fallback: string): string => {
  let base = cleanStack(fallback) || DEFAULT_FALLBACK;
  if (!endsWithGeneric(base)) {
    base = `${base}, sans-serif`;
  }
  const name = family ? cleanFamily(family) : '';
  return name === '' ? base : `'${name}', ${base}`;
};

export const readableOn = (preferred: string[], against: string[]): string =>
  preferred.find((candidate) =>
    against.every((other) => contrastRatio(candidate, other) >= TEXT_CONTRAST),
  ) ?? bestOf(['#000000', '#FFFFFF'], against);

export const resolveTheme = (brand?: BrandKit): ResolvedTheme => {
  const fixes: ThemeFix[] = [];
  const color = (field: keyof typeof NEUTRAL_COLORS): string => {
    const value = brand?.colors[field].value ?? NEUTRAL_COLORS[field];
    if (HEX.test(value)) {
      return value.toUpperCase();
    }
    fixes.push({
      id: 'A14',
      field,
      from: value,
      to: NEUTRAL_COLORS[field],
      message: `The brand colour "${field}" is not #RRGGBB; the neutral colour is used.`,
    });
    return NEUTRAL_COLORS[field];
  };
  const record = (field: string, from: string, to: string, message: string) => {
    fixes.push({ id: 'L47', field, from, to, message });
  };

  const bg = color('background');
  const surface = color('surface');
  let text = color('text');
  const primary = color('primary');
  let primaryText = color('primaryText');
  let link = color('link');

  if (
    contrastRatio(text, bg) < TEXT_CONTRAST ||
    contrastRatio(text, surface) < TEXT_CONTRAST
  ) {
    const next = readableOn(['#111111', '#FFFFFF'], [bg, surface]);
    record(
      'text',
      text,
      next,
      'Text colour had too little contrast on the background.',
    );
    text = next;
  }
  let muted = mix(text, bg, 0.35);
  if (
    contrastRatio(muted, bg) < TEXT_CONTRAST ||
    contrastRatio(muted, surface) < TEXT_CONTRAST
  ) {
    record(
      'muted',
      muted,
      text,
      'Muted colour had too little contrast; the text colour is used.',
    );
    muted = text;
  }
  const border = mix(text, bg, 0.85);
  if (contrastRatio(primaryText, primary) < TEXT_CONTRAST) {
    const next = readableOn(['#FFFFFF', '#111111'], [primary]);
    record(
      'primaryText',
      primaryText,
      next,
      'Button label had too little contrast on the button.',
    );
    primaryText = next;
  }
  if (contrastRatio(link, bg) < TEXT_CONTRAST) {
    record(
      'link',
      link,
      text,
      'Link colour had too little contrast; the text colour is used.',
    );
    link = text;
  }
  const buttonBorder = contrastRatio(primary, bg) < UI_CONTRAST;
  if (buttonBorder) {
    record(
      'primary',
      primary,
      primary,
      'The button fill has less than 3:1 on the background; a border is added.',
    );
  }
  const tone = (field: string, value: string): string => {
    if (contrastRatio(value, surface) < UI_CONTRAST) {
      record(
        field,
        value,
        text,
        'Callout tone had too little contrast; the text colour is used.',
      );
      return text;
    }
    return value;
  };
  const ring = contrastRatio(primary, DARK_PALETTE.bg) < UI_CONTRAST;

  const host = brandHostname(brand) ?? '';
  const rawName =
    brand?.site.name.value.trim() ||
    brand?.logo.textFallback.value.trim() ||
    '';
  const name = rawName === '' ? placeholder(COMPANY_NAME_VARIABLE) : rawName;
  const radiusValue = brand?.shape.buttonRadiusPx.value ?? DEFAULT_RADIUS;
  const radius = Math.min(
    24,
    Math.max(
      0,
      Math.round(Number.isFinite(radiusValue) ? radiusValue : DEFAULT_RADIUS),
    ),
  );
  const weight = brand?.shape.buttonFontWeight.value ?? DEFAULT_BUTTON_WEIGHT;
  const typography = brand?.typography;

  const logoUrl = brand?.logo.url.value ?? null;
  const logoWidth = brand?.logo.widthPx.value ?? null;
  const logoHeight = brand?.logo.heightPx.value ?? null;
  let logoMode: Theme['logoMode'] = 'text';
  if (logoUrl && logoWidth && logoHeight && logoWidth > 0 && logoHeight > 0) {
    let path = '';
    try {
      path = new URL(logoUrl).pathname.toLowerCase();
    } catch {
      path = '';
    }
    if (!/^https:\/\//i.test(logoUrl) || path === '') {
      logoMode = 'text';
    } else if (path.endsWith('.svg')) {
      fixes.push({
        id: 'L27',
        field: 'logo',
        from: logoUrl,
        to: '',
        message:
          'An SVG logo is not shown by many clients; the header uses the text wordmark.',
      });
    } else {
      logoMode = logoWidth / logoHeight >= WIDE_LOGO_RATIO ? 'wide' : 'icon';
    }
  }

  const theme: Theme = {
    bg,
    surface,
    text,
    muted,
    border,
    primary,
    primaryText,
    link,
    toneInfo: tone('toneInfo', primary),
    toneSuccess: tone('toneSuccess', TONES.success),
    toneWarning: tone('toneWarning', TONES.warning),
    toneDanger: tone('toneDanger', TONES.danger),
    radius,
    fontBody: fontStack(
      typography?.bodyFamily.value ?? null,
      typography?.fallback.value ?? DEFAULT_FALLBACK,
    ),
    fontHeading: fontStack(
      typography?.headingFamily.value ?? null,
      typography?.headingFallback.value ??
        typography?.fallback.value ??
        DEFAULT_FALLBACK,
    ),
    fontMono: FONT_MONO,
    buttonWeight: weight,
    buttonUppercase: brand?.shape.buttonUppercase.value ?? false,
    buttonBorder,
    ring,
    name,
    legalName: brand?.legal.legalName.value?.trim() || name,
    hostname: host,
    address: brand?.legal.address.value?.trim() ?? '',
    lang: brand?.site.lang.value || 'en',
    dir: brand?.site.dir.value ?? 'ltr',
    logoMode,
    logoUrl: logoMode === 'text' ? '' : (logoUrl ?? ''),
    logoWidth: logoMode === 'text' ? 0 : Math.round(logoWidth ?? 0),
    logoHeight: logoMode === 'text' ? 0 : Math.round(logoHeight ?? 0),
    logoAlt: brand?.logo.textFallback.value.trim() || name,
  };
  return { theme, fixes };
};

export const THEME_PAIRS: Array<{
  name: string;
  fg: ThemeKey;
  bg: ThemeKey;
  min: number;
}> = [
  { name: 'text on bg', fg: 'text', bg: 'bg', min: TEXT_CONTRAST },
  { name: 'text on surface', fg: 'text', bg: 'surface', min: TEXT_CONTRAST },
  { name: 'muted on bg', fg: 'muted', bg: 'bg', min: TEXT_CONTRAST },
  { name: 'muted on surface', fg: 'muted', bg: 'surface', min: TEXT_CONTRAST },
  {
    name: 'primaryText on primary',
    fg: 'primaryText',
    bg: 'primary',
    min: TEXT_CONTRAST,
  },
  { name: 'link on bg', fg: 'link', bg: 'bg', min: TEXT_CONTRAST },
  {
    name: 'toneInfo on surface',
    fg: 'toneInfo',
    bg: 'surface',
    min: UI_CONTRAST,
  },
  {
    name: 'toneSuccess on surface',
    fg: 'toneSuccess',
    bg: 'surface',
    min: UI_CONTRAST,
  },
  {
    name: 'toneWarning on surface',
    fg: 'toneWarning',
    bg: 'surface',
    min: UI_CONTRAST,
  },
  {
    name: 'toneDanger on surface',
    fg: 'toneDanger',
    bg: 'surface',
    min: UI_CONTRAST,
  },
];

export const DARK_PAIRS: Array<{
  name: string;
  fg: string;
  bg: string;
  min: number;
}> = [
  {
    name: 'dark text on dark bg',
    fg: DARK_PALETTE.text,
    bg: DARK_PALETTE.bg,
    min: TEXT_CONTRAST,
  },
  {
    name: 'dark text on dark surface',
    fg: DARK_PALETTE.text,
    bg: DARK_PALETTE.surface,
    min: TEXT_CONTRAST,
  },
  {
    name: 'dark muted on dark bg',
    fg: DARK_PALETTE.muted,
    bg: DARK_PALETTE.bg,
    min: TEXT_CONTRAST,
  },
  {
    name: 'dark muted on dark surface',
    fg: DARK_PALETTE.muted,
    bg: DARK_PALETTE.surface,
    min: TEXT_CONTRAST,
  },
];
