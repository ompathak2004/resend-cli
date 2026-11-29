export const DARK_PALETTE = {
  bg: '#121212',
  surface: '#1E1E1E',
  text: '#F2F2F2',
  muted: '#B3B3B3',
  border: '#3A3A3A',
  logo: '#FFFFFF',
} as const;

export const ENHANCEMENT_CSS = [
  ':root { color-scheme: light dark; supported-color-schemes: light dark; }',
  '@media only screen and (max-width: 480px) {',
  '  .em-pad { padding-left: 16px !important; padding-right: 16px !important; }',
  '  .em-btn, .em-col { max-width: 100% !important; }',
  '}',
  '@media (prefers-color-scheme: dark) {',
  `  body, .em-bg { background-color: ${DARK_PALETTE.bg} !important; }`,
  `  .em-surface { background-color: ${DARK_PALETTE.surface} !important; }`,
  `  .em-text, .em-link { color: ${DARK_PALETTE.text} !important; }`,
  `  .em-muted { color: ${DARK_PALETTE.muted} !important; }`,
  `  .em-border { border-color: ${DARK_PALETTE.border} !important; }`,
  `  .em-logo { background-color: ${DARK_PALETTE.logo} !important; }`,
  `  .em-ring { border: 1px solid ${DARK_PALETTE.text} !important; }`,
  '}',
  `[data-ogsb] .em-bg { background-color: ${DARK_PALETTE.bg} !important; }`,
  `[data-ogsb] .em-surface { background-color: ${DARK_PALETTE.surface} !important; }`,
  `[data-ogsc] .em-text, [data-ogsc] .em-link { color: ${DARK_PALETTE.text} !important; }`,
  `[data-ogsc] .em-muted { color: ${DARK_PALETTE.muted} !important; }`,
].join('\n');

export const CLASS_PROPERTIES: Record<string, string[]> = {
  'em-bg': ['background-color'],
  'em-surface': ['background-color'],
  'em-text': ['color'],
  'em-link': ['color'],
  'em-muted': ['color'],
  'em-border': ['border'],
  'em-logo': ['background-color'],
  'em-ring': ['border'],
  'em-pad': ['padding'],
  'em-btn': ['max-width'],
  'em-col': ['max-width'],
};

export const STYLE_TAG_LIMIT = 16384;
export const STYLE_TAG_BUDGET = 8192;
