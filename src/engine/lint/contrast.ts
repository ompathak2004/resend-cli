export type Rgb = [number, number, number];

export const parseHex = (hex: string): Rgb | null => {
  const match = /^#([0-9A-Fa-f]{6})$/.exec(hex);
  if (!match) {
    return null;
  }
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

export const toHex = (rgb: Rgb): string =>
  `#${rgb
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;

const linear = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const luminance = (hex: string): number => {
  const rgb = parseHex(hex);
  if (!rgb) {
    return 0;
  }
  return (
    0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
  );
};

export const contrastRatio = (a: string, b: string): number => {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

export const mix = (a: string, b: string, weight: number): string => {
  const ra = parseHex(a) ?? [0, 0, 0];
  const rb = parseHex(b) ?? [0, 0, 0];
  return toHex(
    [0, 1, 2].map((index) =>
      Math.round(ra[index] * (1 - weight) + rb[index] * weight),
    ) as Rgb,
  );
};

export const bestOf = (candidates: string[], against: string[]): string => {
  let best = candidates[0];
  let bestScore = -1;
  for (const candidate of candidates) {
    const score = Math.min(
      ...against.map((other) => contrastRatio(candidate, other)),
    );
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
};

export const TEXT_CONTRAST = 4.5;
export const UI_CONTRAST = 3;
