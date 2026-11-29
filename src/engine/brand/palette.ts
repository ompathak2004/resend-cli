import type { BrandKit, BrandWarning, Leaf } from '../types';
import { contrast, darken, deltaE, hexToOklch, mixHex } from './color';
import {
  AGREEMENT_STEP,
  BACKGROUND_MAX_CHROMA,
  BACKGROUND_MIN_LIGHTNESS,
  CLUSTER_DELTA_E,
  DARKEN_MAX_STEPS,
  DARKEN_MIN_CONTRAST,
  DARKEN_STEP,
  GREY_MAX_LIGHTNESS,
  GREY_MIN_CHROMA,
  GREY_MIN_LIGHTNESS,
  MANY_COLORS_CAP,
  MANY_COLORS_DELTA_E,
  MANY_COLORS_RATIO,
  MAX_CONFIDENCE,
  MIN_TEXT_CONTRAST,
  MONOCHROME_BASE_CONFIDENCE,
  MONOCHROME_MAX_LIGHTNESS,
  NEUTRAL_COLORS,
  PRIMARY_TIE_RATIO,
  SURFACE_TEXT_MIX,
  TRUST,
} from './constants';
import type { ColorCandidate, ColorCluster, SourcedValue } from './types';

export type PaletteInput = {
  candidates: ColorCandidate[];
  bodyBackground: SourcedValue<string> | null;
  manifestBackground: SourcedValue<string> | null;
  bodyText: SourcedValue<string> | null;
  link: SourcedValue<string> | null;
  fixedPrimary: SourcedValue<string> | null;
};

export type PaletteResult = {
  colors: BrandKit['colors'];
  warnings: BrandWarning[];
  clusters: ColorCluster[];
  primaryFamilies: ColorCluster['families'];
  primaryFromCluster: boolean;
  originalPrimary: string;
};

const round = (value: number): number => Math.round(value * 1_000) / 1_000;

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence: round(Math.min(1, Math.max(0, confidence))),
  source,
});

export const isGrey = (hex: string): boolean => {
  const { L, C } = hexToOklch(hex);
  return (
    C < GREY_MIN_CHROMA || L < GREY_MIN_LIGHTNESS || L > GREY_MAX_LIGHTNESS
  );
};

export const clusterCandidates = (
  candidates: ColorCandidate[],
): ColorCluster[] => {
  const sorted = [...candidates].sort((a, b) => b.weight - a.weight);
  const clusters: ColorCluster[] = [];
  for (const candidate of sorted) {
    const home = clusters.find(
      (cluster) => deltaE(cluster.hex, candidate.hex) < CLUSTER_DELTA_E,
    );
    if (home) {
      home.weight += candidate.weight;
      home.members.push(candidate);
      if (!home.families.includes(candidate.family)) {
        home.families.push(candidate.family);
      }
    } else {
      clusters.push({
        hex: candidate.hex,
        weight: candidate.weight,
        families: [candidate.family],
        members: [candidate],
      });
    }
  }
  return clusters.sort((a, b) => b.weight - a.weight);
};

const agreementFamilies = (families: ColorCluster['families']): number =>
  families.filter((family) => family !== 'none').length;

const clusterConfidence = (cluster: ColorCluster): number => {
  const base = Math.max(...cluster.members.map((member) => member.trust));
  const extra = Math.max(0, agreementFamilies(cluster.families) - 1);
  return Math.min(MAX_CONFIDENCE, base + extra * AGREEMENT_STEP);
};

const strongest = (cluster: ColorCluster): ColorCandidate =>
  [...cluster.members].sort(
    (a, b) => b.trust - a.trust || b.weight - a.weight,
  )[0];

type Primary = {
  hex: string;
  confidence: number;
  source: string;
  families: ColorCluster['families'];
  fromCluster: boolean;
  flag: boolean;
};

const pickPrimary = (
  candidates: ColorCandidate[],
  warnings: BrandWarning[],
): { primary: Primary; clusters: ColorCluster[] } => {
  const weighted = candidates.filter((candidate) => candidate.weight > 0);
  const colored = weighted.filter((candidate) => !isGrey(candidate.hex));
  const greys = weighted.filter((candidate) => isGrey(candidate.hex));
  const clusters = clusterCandidates(colored);
  if (clusters.length > 0) {
    let top = clusters[0];
    const second = clusters[1];
    if (
      second &&
      (top.weight - second.weight) / top.weight < PRIMARY_TIE_RATIO &&
      hexToOklch(second.hex).C > hexToOklch(top.hex).C
    ) {
      top = second;
    }
    const other = clusters.find((cluster) => cluster !== top);
    let confidence = clusterConfidence(top);
    if (
      other &&
      other.weight >= MANY_COLORS_RATIO * top.weight &&
      deltaE(other.hex, top.hex) > MANY_COLORS_DELTA_E
    ) {
      warnings.push('many_brand_colors');
      confidence = Math.min(confidence, MANY_COLORS_CAP);
    }
    const ordered = [top, ...clusters.filter((cluster) => cluster !== top)];
    return {
      primary: {
        hex: top.hex,
        confidence,
        source: strongest(top).source,
        families: top.families,
        fromCluster: true,
        flag: false,
      },
      clusters: ordered,
    };
  }
  const dark = greys
    .filter(
      (candidate) =>
        (candidate.role === 'buttonBackground' ||
          candidate.role === 'token' ||
          candidate.role === 'themeColor') &&
        hexToOklch(candidate.hex).L < MONOCHROME_MAX_LIGHTNESS,
    )
    .sort((a, b) => b.weight - a.weight);
  if (dark.length > 0) {
    const chosen = dark[0];
    const near = greys.filter(
      (candidate) => deltaE(candidate.hex, chosen.hex) < CLUSTER_DELTA_E,
    );
    const families = [...new Set(near.map((candidate) => candidate.family))];
    warnings.push('monochrome_brand');
    return {
      primary: {
        hex: chosen.hex,
        confidence: Math.min(
          MAX_CONFIDENCE,
          MONOCHROME_BASE_CONFIDENCE +
            Math.max(0, agreementFamilies(families) - 1) * AGREEMENT_STEP,
        ),
        source: chosen.source,
        families,
        fromCluster: false,
        flag: false,
      },
      clusters: clusterCandidates(greys),
    };
  }
  return {
    primary: {
      hex: NEUTRAL_COLORS.primary,
      confidence: TRUST.defaultValue,
      source: 'default',
      families: [],
      fromCluster: false,
      flag: false,
    },
    clusters: [],
  };
};

export const darkenUntil = (hex: string, against: string): string | null => {
  for (let step = 1; step <= DARKEN_MAX_STEPS; step++) {
    const next = darken(hex, step, DARKEN_STEP);
    if (contrast(next, against) >= MIN_TEXT_CONTRAST) {
      return next;
    }
  }
  return null;
};

const WHITE = '#FFFFFF';
const NEAR_BLACK = '#111111';
const BLACK = '#000000';

export const textOn = (primary: string): string => {
  if (contrast(primary, WHITE) >= MIN_TEXT_CONTRAST) {
    return WHITE;
  }
  if (contrast(primary, NEAR_BLACK) >= MIN_TEXT_CONTRAST) {
    return NEAR_BLACK;
  }
  return BLACK;
};

export const derivePalette = (input: PaletteInput): PaletteResult => {
  const warnings: BrandWarning[] = [];
  const picked = input.fixedPrimary
    ? {
        primary: {
          hex: input.fixedPrimary.value,
          confidence: input.fixedPrimary.confidence,
          source: input.fixedPrimary.source,
          families: [] as ColorCluster['families'],
          fromCluster: false,
          flag: true,
        },
        clusters: clusterCandidates(
          input.candidates.filter(
            (candidate) => candidate.weight > 0 && !isGrey(candidate.hex),
          ),
        ),
      }
    : pickPrimary(input.candidates, warnings);
  const { primary, clusters } = picked;

  const backgroundSource = [
    input.bodyBackground,
    input.manifestBackground,
  ].find((item) => item !== null);
  let background: Leaf<string>;
  const okBackground = [input.bodyBackground, input.manifestBackground].find(
    (item) => {
      if (!item) {
        return false;
      }
      const { L, C } = hexToOklch(item.value);
      return L >= BACKGROUND_MIN_LIGHTNESS && C <= BACKGROUND_MAX_CHROMA;
    },
  );
  if (okBackground) {
    background = leaf(
      okBackground.value,
      okBackground.confidence,
      okBackground.source,
    );
  } else if (backgroundSource) {
    background = leaf(WHITE, TRUST.derived, 'derived:light-email');
  } else {
    background = leaf(WHITE, TRUST.defaultValue, 'default');
  }

  let text: Leaf<string>;
  if (
    input.bodyText &&
    contrast(input.bodyText.value, background.value) >= MIN_TEXT_CONTRAST
  ) {
    text = leaf(
      input.bodyText.value,
      input.bodyText.confidence,
      input.bodyText.source,
    );
  } else if (input.bodyText) {
    text = leaf(NEAR_BLACK, TRUST.derived, 'derived:contrast');
  } else {
    text = leaf(NEAR_BLACK, TRUST.defaultValue, 'default');
  }

  let primaryHex = primary.hex;
  let primaryText: string;
  const whiteContrast = contrast(primaryHex, WHITE);
  if (whiteContrast >= MIN_TEXT_CONTRAST) {
    primaryText = WHITE;
  } else if (!primary.flag && whiteContrast >= DARKEN_MIN_CONTRAST) {
    const darker = darkenUntil(primaryHex, WHITE);
    if (darker) {
      primaryHex = darker;
      primaryText = WHITE;
      warnings.push('primary_darkened');
    } else {
      primaryText = textOn(primaryHex);
    }
  } else {
    primaryText = textOn(primaryHex);
  }

  let link: Leaf<string>;
  const siteLink = input.link;
  if (
    siteLink &&
    !primary.flag &&
    hexToOklch(siteLink.value).C >= GREY_MIN_CHROMA &&
    contrast(siteLink.value, background.value) >= MIN_TEXT_CONTRAST
  ) {
    link = leaf(siteLink.value, siteLink.confidence, siteLink.source);
  } else if (contrast(primaryHex, background.value) >= MIN_TEXT_CONTRAST) {
    link = leaf(primaryHex, TRUST.derived, 'derived:primary');
  } else {
    const fixed = darkenUntil(primaryHex, background.value);
    link = fixed
      ? leaf(fixed, TRUST.derived, 'derived:contrast')
      : leaf(text.value, TRUST.derived, 'derived:text');
  }

  const surface = leaf(
    mixHex(background.value, text.value, SURFACE_TEXT_MIX),
    TRUST.derived,
    'derived:mix',
  );

  const colors: BrandKit['colors'] = {
    primary: leaf(primaryHex, primary.confidence, primary.source),
    primaryText: leaf(primaryText, TRUST.derived, 'derived:contrast'),
    text,
    background,
    surface,
    link,
  };
  enforceContrast(colors);
  return {
    colors,
    warnings,
    clusters,
    primaryFamilies: primary.families,
    primaryFromCluster: primary.fromCluster,
    originalPrimary: primary.hex,
  };
};

export const enforceContrast = (colors: BrandKit['colors']): void => {
  const neutral = (key: keyof typeof NEUTRAL_COLORS) =>
    leaf(NEUTRAL_COLORS[key], TRUST.defaultValue, 'default');
  if (
    contrast(colors.text.value, colors.background.value) < MIN_TEXT_CONTRAST
  ) {
    colors.text = neutral('text');
    colors.background = neutral('background');
  }
  if (contrast(colors.text.value, colors.surface.value) < MIN_TEXT_CONTRAST) {
    colors.surface = leaf(
      mixHex(colors.background.value, colors.text.value, SURFACE_TEXT_MIX),
      TRUST.derived,
      'derived:mix',
    );
    if (contrast(colors.text.value, colors.surface.value) < MIN_TEXT_CONTRAST) {
      colors.text = neutral('text');
      colors.surface = neutral('surface');
    }
  }
  if (
    contrast(colors.primaryText.value, colors.primary.value) < MIN_TEXT_CONTRAST
  ) {
    colors.primaryText = leaf(
      textOn(colors.primary.value),
      TRUST.derived,
      'derived:contrast',
    );
  }
  if (
    contrast(colors.link.value, colors.background.value) < MIN_TEXT_CONTRAST
  ) {
    colors.link = leaf(colors.text.value, TRUST.derived, 'derived:text');
  }
};

export const contrastPairsPass = (colors: BrandKit['colors']): boolean =>
  contrast(colors.text.value, colors.background.value) >= MIN_TEXT_CONTRAST &&
  contrast(colors.text.value, colors.surface.value) >= MIN_TEXT_CONTRAST &&
  contrast(colors.primaryText.value, colors.primary.value) >=
    MIN_TEXT_CONTRAST &&
  contrast(colors.link.value, colors.background.value) >= MIN_TEXT_CONTRAST;
