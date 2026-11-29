import { MAX_PATTERN_INPUT, MIN_ALPHA } from './constants';
import { splitTopLevel } from './css';

export type Rgb = [number, number, number];

export type ParsedColor =
  | { kind: 'color'; rgb: Rgb; alpha: number }
  | { kind: 'skip' };

const NAMED_SOURCE =
  'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';

export const NAMED_COLORS: ReadonlyMap<string, string> = new Map(
  NAMED_SOURCE.split(',').map((pair) => {
    const [name, hex] = pair.split(':');
    return [name, `#${hex.toUpperCase()}`] as [string, string];
  }),
);

const SKIPPED_KEYWORDS = new Set([
  'currentcolor',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'canvas',
  'canvastext',
  'linktext',
  'visitedtext',
  'activetext',
  'buttonface',
  'buttontext',
  'buttonborder',
  'field',
  'fieldtext',
  'highlight',
  'highlighttext',
  'selecteditem',
  'selecteditemtext',
  'mark',
  'marktext',
  'graytext',
  'accentcolor',
  'accentcolortext',
]);

const SKIPPED_FUNCTIONS = new Set(['hwb', 'lab', 'lch', 'color']);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const parseHex = (text: string): ParsedColor | null => {
  const hex = text.slice(1);
  if (!/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  let r: number;
  let g: number;
  let b: number;
  let a = 1;
  if (hex.length === 3 || hex.length === 4) {
    r = Number.parseInt(hex[0] + hex[0], 16);
    g = Number.parseInt(hex[1] + hex[1], 16);
    b = Number.parseInt(hex[2] + hex[2], 16);
    if (hex.length === 4) {
      a = Number.parseInt(hex[3] + hex[3], 16) / 255;
    }
  } else if (hex.length === 6 || hex.length === 8) {
    r = Number.parseInt(hex.slice(0, 2), 16);
    g = Number.parseInt(hex.slice(2, 4), 16);
    b = Number.parseInt(hex.slice(4, 6), 16);
    if (hex.length === 8) {
      a = Number.parseInt(hex.slice(6, 8), 16) / 255;
    }
  } else {
    return null;
  }
  return { kind: 'color', rgb: [r, g, b], alpha: a };
};

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

const parseNumber = (text: string): number | null =>
  NUMBER.test(text) ? Number(text) : null;

const parsePercentOrNumber = (
  text: string,
  percentScale: number,
): number | null => {
  if (text.endsWith('%')) {
    const n = parseNumber(text.slice(0, -1));
    return n === null ? null : (n / 100) * percentScale;
  }
  return parseNumber(text);
};

const parseAlpha = (text: string | undefined): number | null => {
  if (text === undefined) {
    return 1;
  }
  if (text.toLowerCase() === 'none') {
    return 0;
  }
  const value = parsePercentOrNumber(text, 1);
  return value === null ? null : clamp(value, 0, 1);
};

const parseHue = (text: string): number | null => {
  const lower = text.toLowerCase();
  if (lower === 'none') {
    return 0;
  }
  const units: [string, number][] = [
    ['deg', 1],
    ['grad', 0.9],
    ['rad', 180 / Math.PI],
    ['turn', 360],
  ];
  for (const [unit, factor] of units) {
    if (lower.endsWith(unit)) {
      const n = parseNumber(lower.slice(0, -unit.length));
      return n === null ? null : n * factor;
    }
  }
  return parseNumber(lower);
};

const functionArgs = (
  inner: string,
): { values: string[]; alpha?: string } | null => {
  const normalized = inner.replace(/,/g, ' ').trim();
  const slash = normalized.split('/');
  if (slash.length > 2) {
    return null;
  }
  const values = slash[0]
    .trim()
    .split(/\s+/)
    .filter((v) => v !== '');
  const alphaText = slash[1]?.trim();
  if (alphaText !== undefined) {
    return { values, alpha: alphaText };
  }
  if (values.length === 4) {
    return { values: values.slice(0, 3), alpha: values[3] };
  }
  return { values };
};

const hslToRgb = (h: number, s: number, l: number): Rgb => {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const a = sat * Math.min(light, 1 - light);
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
};

const parseRgbFn = (inner: string): ParsedColor | null => {
  const args = functionArgs(inner);
  if (!args || args.values.length !== 3) {
    return null;
  }
  const channels = args.values.map((v) => parsePercentOrNumber(v, 255));
  if (channels.some((c) => c === null)) {
    return null;
  }
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) {
    return null;
  }
  return {
    kind: 'color',
    rgb: channels.map((c) => clamp(c as number, 0, 255)) as Rgb,
    alpha,
  };
};

const parseHslParts = (
  values: string[],
  alphaText: string | undefined,
): ParsedColor | null => {
  if (values.length !== 3) {
    return null;
  }
  const h = parseHue(values[0]);
  const s = parsePercentOrNumber(
    values[1].endsWith('%') ? values[1] : `${values[1]}%`,
    1,
  );
  const l = parsePercentOrNumber(
    values[2].endsWith('%') ? values[2] : `${values[2]}%`,
    1,
  );
  const alpha = parseAlpha(alphaText);
  if (h === null || s === null || l === null || alpha === null) {
    return null;
  }
  return { kind: 'color', rgb: hslToRgb(h, s, l), alpha };
};

const parseHslFn = (inner: string): ParsedColor | null => {
  const args = functionArgs(inner);
  return args ? parseHslParts(args.values, args.alpha) : null;
};

const parseOklchFn = (inner: string): ParsedColor | null => {
  const args = functionArgs(inner);
  if (!args || args.values.length !== 3) {
    return null;
  }
  const l = parsePercentOrNumber(args.values[0], 1);
  const c = parsePercentOrNumber(args.values[1], 0.4);
  const h = parseHue(args.values[2]);
  const alpha = parseAlpha(args.alpha);
  if (l === null || c === null || h === null || alpha === null) {
    return null;
  }
  return {
    kind: 'color',
    rgb: oklabToRgb(fromLch({ L: clamp(l, 0, 1), C: Math.max(0, c), H: h })),
    alpha,
  };
};

const parseOklabFn = (inner: string): ParsedColor | null => {
  const args = functionArgs(inner);
  if (!args || args.values.length !== 3) {
    return null;
  }
  const l = parsePercentOrNumber(args.values[0], 1);
  const a = parsePercentOrNumber(args.values[1], 0.4);
  const b = parsePercentOrNumber(args.values[2], 0.4);
  const alpha = parseAlpha(args.alpha);
  if (l === null || a === null || b === null || alpha === null) {
    return null;
  }
  return {
    kind: 'color',
    rgb: oklabToRgb(fitGamut({ L: clamp(l, 0, 1), a, b })),
    alpha,
  };
};

const parseColorMix = (inner: string): ParsedColor | null => {
  const parts = splitTopLevel(inner, ',');
  if (parts.length !== 3) {
    return null;
  }
  if (!/^in\s+srgb$/i.test(parts[0].trim())) {
    return { kind: 'skip' };
  }
  const side = (text: string): { color: ParsedColor | null; pct?: number } => {
    const match = /^(.*?)\s+(\d+(?:\.\d+)?)%$/.exec(text.trim());
    if (match) {
      return { color: parseColor(match[1]), pct: Number(match[2]) / 100 };
    }
    const lead = /^(\d+(?:\.\d+)?)%\s+(.*)$/.exec(text.trim());
    if (lead) {
      return { color: parseColor(lead[2]), pct: Number(lead[1]) / 100 };
    }
    return { color: parseColor(text) };
  };
  const first = side(parts[1]);
  const second = side(parts[2]);
  if (first.color?.kind !== 'color' || second.color?.kind !== 'color') {
    return first.color?.kind === 'skip' || second.color?.kind === 'skip'
      ? { kind: 'skip' }
      : null;
  }
  let p1 = first.pct;
  let p2 = second.pct;
  if (p1 === undefined && p2 === undefined) {
    p1 = 0.5;
    p2 = 0.5;
  } else if (p1 === undefined) {
    p1 = 1 - (p2 as number);
  } else if (p2 === undefined) {
    p2 = 1 - p1;
  }
  const total = (p1 as number) + (p2 as number);
  if (total <= 0) {
    return null;
  }
  const w1 = (p1 as number) / total;
  const w2 = (p2 as number) / total;
  const c1 = first.color;
  const c2 = second.color;
  const alpha = c1.alpha * w1 + c2.alpha * w2;
  const rgb = [0, 1, 2].map((i) =>
    alpha === 0
      ? 0
      : (c1.rgb[i] * c1.alpha * w1 + c2.rgb[i] * c2.alpha * w2) / alpha,
  ) as Rgb;
  const scale = Math.min(1, total);
  return { kind: 'color', rgb, alpha: alpha * scale };
};

const BARE_HSL =
  /^([+-]?\d+(?:\.\d+)?)(deg)?\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%(?:\s*\/\s*(\d+(?:\.\d+)?%?))?$/;

export const parseColor = (
  input: string,
  opts: { bareHsl?: boolean } = {},
): ParsedColor | null => {
  const text = input.trim();
  if (text === '' || text.length > MAX_PATTERN_INPUT) {
    return null;
  }
  const lower = text.toLowerCase();
  if (lower.includes('var(')) {
    return { kind: 'skip' };
  }
  if (lower.startsWith('#')) {
    return parseHex(lower);
  }
  if (lower === 'transparent') {
    return { kind: 'color', rgb: [0, 0, 0], alpha: 0 };
  }
  const named = NAMED_COLORS.get(lower);
  if (named) {
    return parseHex(named);
  }
  if (SKIPPED_KEYWORDS.has(lower)) {
    return { kind: 'skip' };
  }
  if (opts.bareHsl) {
    const bare = BARE_HSL.exec(text);
    if (bare) {
      return parseHslParts([bare[1], `${bare[3]}%`, `${bare[4]}%`], bare[5]);
    }
  }
  const fn = /^([a-z-]+)\((.*)\)$/s.exec(lower);
  if (!fn) {
    return null;
  }
  const [, name, inner] = fn;
  if (/^\s*from\b/.test(inner)) {
    return { kind: 'skip' };
  }
  switch (name) {
    case 'rgb':
    case 'rgba':
      return parseRgbFn(inner);
    case 'hsl':
    case 'hsla':
      return parseHslFn(inner);
    case 'oklch':
      return parseOklchFn(inner);
    case 'oklab':
      return parseOklabFn(inner);
    case 'light-dark': {
      const parts = splitTopLevel(inner, ',');
      return parts.length === 2 ? parseColor(parts[0]) : null;
    }
    case 'color-mix':
      return parseColorMix(inner);
    default:
      return SKIPPED_FUNCTIONS.has(name) ? { kind: 'skip' } : null;
  }
};

export const toHex = (rgb: Rgb): string =>
  `#${rgb
    .map((c) =>
      Math.round(clamp(c, 0, 255))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;

export const hexToRgb = (hex: string): Rgb => {
  const parsed = parseHex(hex.toLowerCase());
  return parsed && parsed.kind === 'color' ? parsed.rgb : [0, 0, 0];
};

export type ColorResult =
  | { kind: 'hex'; hex: string }
  | { kind: 'skip' }
  | { kind: 'drop' };

export const colorToHex = (
  input: string,
  opts: { bareHsl?: boolean } = {},
): ColorResult | null => {
  const parsed = parseColor(input, opts);
  if (!parsed) {
    return null;
  }
  if (parsed.kind === 'skip') {
    return parsed;
  }
  if (parsed.alpha < MIN_ALPHA) {
    return { kind: 'drop' };
  }
  const a = parsed.alpha;
  const blended = parsed.rgb.map((c) => c * a + 255 * (1 - a)) as Rgb;
  return { kind: 'hex', hex: toHex(blended) };
};

export const colorTokens = (value: string): string[] => {
  const tokens: string[] = [];
  const text = value.slice(0, MAX_PATTERN_INPUT);
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[\s,/]/.test(ch)) {
      i += 1;
      continue;
    }
    let j = i;
    let depth = 0;
    while (j < text.length) {
      const c = text[j];
      if (c === '(') {
        depth += 1;
      } else if (c === ')') {
        depth -= 1;
        if (depth <= 0) {
          j += 1;
          break;
        }
      } else if (depth === 0 && /[\s,/]/.test(c)) {
        break;
      }
      j += 1;
    }
    tokens.push(text.slice(i, j));
    i = j;
  }
  return tokens;
};

export const GRADIENT_FUNCTION =
  /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i;

export const gradientStops = (value: string): string[] => {
  const token = colorTokens(value).find((item) => GRADIENT_FUNCTION.test(item));
  if (!token) {
    return [];
  }
  const inner = token.slice(token.indexOf('(') + 1, -1);
  return splitTopLevel(inner, ',');
};

export const firstColorIn = (
  value: string,
  opts: { bareHsl?: boolean } = {},
): ColorResult | null => {
  if (opts.bareHsl) {
    const whole = colorToHex(value, opts);
    if (whole) {
      return whole;
    }
  }
  let skipped: ColorResult | null = null;
  for (const token of colorTokens(value)) {
    if (GRADIENT_FUNCTION.test(token) || /^url\(/i.test(token)) {
      continue;
    }
    const result = colorToHex(token);
    if (result && result.kind !== 'skip') {
      return result;
    }
    if (result?.kind === 'skip') {
      skipped = result;
    }
  }
  return skipped;
};

export type Oklab = { L: number; a: number; b: number };
export type Oklch = { L: number; C: number; H: number };

const lin = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const gamma = (c: number): number =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;

export const rgbToOklab = (rgb: Rgb): Oklab => {
  const r = lin(rgb[0]);
  const g = lin(rgb[1]);
  const b = lin(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
};

const oklabToLinear = (lab: Oklab): [number, number, number] => {
  const l = (lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3;
  const m = (lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3;
  const s = (lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

const EPSILON = 1e-4;

const inGamut = (linear: [number, number, number]): boolean =>
  linear.every((c) => c >= -EPSILON && c <= 1 + EPSILON);

export const toLch = (lab: Oklab): Oklch => {
  const C = Math.hypot(lab.a, lab.b);
  let H = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  if (H < 0) {
    H += 360;
  }
  return { L: lab.L, C, H };
};

export const fromLch = (lch: Oklch): Oklab => {
  const rad = (lch.H * Math.PI) / 180;
  return fitGamut({
    L: lch.L,
    a: lch.C * Math.cos(rad),
    b: lch.C * Math.sin(rad),
  });
};

const fitGamut = (lab: Oklab): Oklab => {
  let current = lab;
  for (let i = 0; i < 200 && !inGamut(oklabToLinear(current)); i++) {
    current = { L: current.L, a: current.a * 0.95, b: current.b * 0.95 };
  }
  return current;
};

export const oklabToRgb = (lab: Oklab): Rgb =>
  oklabToLinear(lab).map((c) => gamma(clamp(c, 0, 1)) * 255) as Rgb;

export const hexToOklab = (hex: string): Oklab => rgbToOklab(hexToRgb(hex));

export const hexToOklch = (hex: string): Oklch => toLch(hexToOklab(hex));

export const oklchToHex = (lch: Oklch): string =>
  toHex(oklabToRgb(fromLch(lch)));

export const deltaE = (x: string, y: string): number => {
  const a = hexToOklab(x);
  const b = hexToOklab(y);
  return Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
};

export const luminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

export const contrast = (x: string, y: string): number => {
  const a = luminance(x);
  const b = luminance(y);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

export const mixHex = (a: string, b: string, weightB: number): string => {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return toHex(x.map((c, i) => c * (1 - weightB) + y[i] * weightB) as Rgb);
};

export const darken = (hex: string, steps: number, step: number): string => {
  const lch = hexToOklch(hex);
  return oklchToHex({ ...lch, L: Math.max(0, lch.L - steps * step) });
};

export const normalizeHex = (input: string): string | null => {
  const result = colorToHex(input);
  return result?.kind === 'hex' ? result.hex : null;
};
