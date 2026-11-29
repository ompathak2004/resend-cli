export const EXTRACTOR_VERSION = 1;

export const ROBOTS_PRODUCT_TOKEN = 'ResendCLI-BrandReader';
export const USER_AGENT = `${ROBOTS_PRODUCT_TOKEN}/1.0 (+https://resend.com/docs/cli; user-requested brand read)`;

export const MAX_URL_LENGTH = 2_048;
export const MAX_HOST_LENGTH = 253;
export const MAX_LABEL_LENGTH = 63;

export const MAX_REQUESTS_PER_RUN = 16;
export const MAX_ROBOTS_HOSTS = 3;
export const MAX_CSS_FILES = 4;
export const MAX_MANIFESTS = 1;
export const MAX_LOGO_FETCHES = 3;
export const MAX_REDIRECTS = 5;
export const MAX_ROBOTS_REDIRECTS = 5;

export const CONNECT_TIMEOUT_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 10_000;
export const BRAND_STEP_TIMEOUT_MS = 20_000;

export const MAX_HTML_BYTES = 2_000_000;
export const MAX_CSS_FILE_BYTES = 1_000_000;
export const MAX_CSS_TOTAL_BYTES = 1_500_000;
export const MAX_ROBOTS_BYTES = 512_000;
export const MAX_MANIFEST_BYTES = 256_000;
export const MAX_IMAGE_BYTES = 1_000_000;
export const META_CHARSET_SNIFF_BYTES = 1_024;

export const HOST_GAP_MS = 250;
export const MAX_CRAWL_DELAY_MS = 2_000;
export const PAGE_RETRIES = 1;
export const PAGE_RETRY_DELAY_MS = 1_000;

export const ROBOTS_429_DISALLOW = true;
export const ROBOTS_AI_AGENT_TOKENS = [
  'ChatGPT-User',
  'Claude-User',
  'Perplexity-User',
] as const;

export const BLOCKED_HOST_SUFFIXES = [
  '.local',
  '.localhost',
  '.internal',
  '.test',
  '.invalid',
  '.home.arpa',
  '.onion',
] as const;

export const SHARED_HOSTS = [
  'medium.com',
  'github.com',
  'gitlab.com',
  'sites.google.com',
  'linktr.ee',
  'facebook.com',
  'instagram.com',
  'x.com',
  'linkedin.com',
  'youtube.com',
] as const;

export const MAX_ORIGIN_KEY_LENGTH = 200;
export const ORIGIN_KEY_HEAD = 150;

export const TWO_LEVEL_SUFFIXES = [
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.nz',
  'org.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'com.br',
  'net.br',
  'org.br',
  'co.in',
  'net.in',
  'org.in',
  'co.za',
  'org.za',
  'com.mx',
  'com.ar',
  'com.cn',
  'com.hk',
  'com.sg',
  'com.tw',
  'com.tr',
  'co.kr',
  'or.kr',
  'co.il',
  'com.my',
  'com.ph',
  'co.id',
  'com.vn',
  'com.ua',
  'com.co',
] as const;

export const HIGH_RISK_LABELS = [
  'paypal',
  'stripe',
  'chase',
  'wellsfargo',
  'bankofamerica',
  'citi',
  'citibank',
  'hsbc',
  'barclays',
  'santander',
  'americanexpress',
  'amex',
  'visa',
  'mastercard',
  'venmo',
  'revolut',
  'wise',
  'coinbase',
  'binance',
  'google',
  'apple',
  'microsoft',
  'amazon',
  'meta',
  'facebook',
  'instagram',
  'netflix',
  'icloud',
  'outlook',
  'dropbox',
  'docusign',
] as const;
export const HIGH_RISK_SUFFIXES = ['gov', 'mil', 'bank'] as const;

export const MAX_HTML_TAGS = 50_000;
export const MAX_CSS_RULES = 20_000;
export const MAX_CSS_NESTING = 32;
export const MAX_JSONLD_CHARS = 100_000;
export const JSONLD_MAX_DEPTH = 6;
export const MAX_PATTERN_INPUT = 2_000;
export const VAR_MAX_DEPTH = 8;
export const MAX_VAR_VALUE_CHARS = 1_000;
export const MAX_VAR_RESOLUTION_WORK = 200_000;
export const MAX_SELECTOR_CHARS = 2_000;
export const MAX_ROBOTS_PATH_CHARS = 2_048;
export const MAX_BRIDGE_BUTTONS = 10;

export const JSONLD_TYPES = [
  'Organization',
  'Corporation',
  'LocalBusiness',
  'OnlineStore',
  'Brand',
  'WebSite',
] as const;

export const SOCIAL_HOSTS: Record<string, string> = {
  'x.com': 'x',
  'twitter.com': 'x',
  'linkedin.com': 'linkedin',
  'instagram.com': 'instagram',
  'facebook.com': 'facebook',
  'youtube.com': 'youtube',
  'github.com': 'github',
  'tiktok.com': 'tiktok',
};
export const MAX_SOCIAL_LINKS = 6;
export const MAX_COPYRIGHT_CHARS = 120;
export const MAX_ADDRESS_CHARS = 200;
export const MAX_NAME_CHARS = 80;
export const MAX_WORDMARK_CHARS = 40;

export const GREY_MIN_CHROMA = 0.04;
export const GREY_MIN_LIGHTNESS = 0.15;
export const GREY_MAX_LIGHTNESS = 0.97;
export const CLUSTER_DELTA_E = 0.05;
export const PRIMARY_TIE_RATIO = 0.1;
export const MANY_COLORS_RATIO = 0.6;
export const MANY_COLORS_DELTA_E = 0.15;
export const MANY_COLORS_CAP = 0.6;
export const MONOCHROME_MAX_LIGHTNESS = 0.35;
export const MONOCHROME_BASE_CONFIDENCE = 0.6;
export const MIN_TEXT_CONTRAST = 4.5;
export const DARKEN_MIN_CONTRAST = 3;
export const DARKEN_STEP = 0.01;
export const DARKEN_MAX_STEPS = 12;
export const BACKGROUND_MIN_LIGHTNESS = 0.95;
export const BACKGROUND_MAX_CHROMA = 0.03;
export const DARK_SITE_MAX_LIGHTNESS = 0.3;
export const MIN_ALPHA = 0.5;
export const SURFACE_TEXT_MIX = 0.04;
export const MAX_EVIDENCE_CLUSTERS = 8;
export const FRAMEWORK_DEFAULT_COLORS = ['#0D6EFD'] as const;

export const ROLE_WEIGHTS = {
  token: 6,
  themeColor: 6,
  manifestTheme: 5,
  buttonBackground: 5,
  buttonGradient: 4,
  link: 3,
  headerBackground: 3,
  iconColor: 3,
  utilityClass: 2,
  border: 0.5,
  bodyText: 0,
} as const;

export const TRUST = {
  jsonLdName: 0.85,
  jsonLdLogo: 0.7,
  manifest: 0.8,
  themeColor: 0.8,
  ogSiteName: 0.85,
  iconColor: 0.6,
  applicationName: 0.75,
  title: 0.5,
  hostLabel: 0.3,
  cssVar: 0.8,
  utilityClass: 0.5,
  buttonRule: 0.7,
  gradient: 0.6,
  linkRule: 0.6,
  bodyRule: 0.5,
  fontLink: 0.8,
  fontOther: 0.6,
  headerLogo: 0.9,
  footerAddress: 0.6,
  footerCopyright: 0.6,
  footerSocial: 0.6,
  htmlLang: 1,
  derived: 0.9,
  flag: 1,
  memory: 1,
  defaultValue: 0.2,
} as const;

export const AGREEMENT_STEP = 0.1;
export const MAX_CONFIDENCE = 0.95;
export const COVERAGE_MIN = 3;
export const COVERAGE_FACTOR = 0.7;
export const CAP_UNTRUSTED_SOURCE = 0.45;
export const CAP_FRAMEWORK_DEFAULT = 0.5;
export const LEVEL_HIGH_MIN = 0.5;
export const LEVEL_LOW_MIN = 0.3;
export const LEAF_NEUTRAL_BELOW = 0.3;

export const LOGO_MAX_URL_LENGTH = 1_000;
export const LOGO_LARGE_BYTES = 200_000;
export const LOGO_MIN_WIDTH = 96;
export const LOGO_MAX_WIDTH = 4_000;
export const LOGO_MIN_HEIGHT = 24;
export const LOGO_MAX_HEIGHT = 4_000;
export const LOGO_MIN_RATIO = 0.8;
export const LOGO_MAX_RATIO = 8;
export const LOGO_MAX_DISPLAY_HEIGHT = 48;
export const LOGO_MAX_DISPLAY_WIDTH = 200;
export const LOGO_MIN_MANIFEST_ICON = 192;
export const LOGO_WEBP_PENALTY = 0.2;
export const LOGO_CONFIDENCE = {
  flag: 1,
  header: 0.9,
  jsonLd: 0.7,
  appleTouchIcon: 0.7,
  manifest: 0.6,
  wellKnown: 0.5,
} as const;

export const FONT_CLASS_STACKS = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Courier New", Courier, monospace',
} as const;

export const FONT_ALLOWLIST = {
  sans: [
    'Arial',
    'Helvetica',
    'Verdana',
    'Tahoma',
    'Trebuchet MS',
    'Inter',
    'Roboto',
    'Open Sans',
    'Lato',
    'Montserrat',
    'Poppins',
    'Nunito',
    'Source Sans 3',
    'Work Sans',
    'DM Sans',
    'Manrope',
    'Plus Jakarta Sans',
    'Figtree',
    'Geist',
    'IBM Plex Sans',
    'Noto Sans',
    'Raleway',
    'Rubik',
    'Outfit',
    'Space Grotesk',
  ],
  serif: [
    'Georgia',
    'Times New Roman',
    'Merriweather',
    'Playfair Display',
    'Lora',
    'PT Serif',
    'Source Serif 4',
    'Libre Baskerville',
    'EB Garamond',
    'Fraunces',
    'Noto Serif',
    'Roboto Slab',
  ],
  mono: [
    'Courier New',
    'Roboto Mono',
    'JetBrains Mono',
    'IBM Plex Mono',
    'Fira Code',
    'Geist Mono',
  ],
} as const;

export const MAX_EXCERPT_CHARS = 200;
export const MAX_EXCERPTS = 8;
export const MAX_EXCERPT_TOTAL_CHARS = 1_000;
export const MAX_CTA_CHARS = 40;
export const MAX_CTA_EXCERPTS = 3;
export const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore (all |any )?(previous|prior|above)/i,
  /disregard/i,
  /system prompt/i,
  /you are (now )?an? /i,
  /as an ai/i,
  /^\s*(system|assistant|user|developer)\s*:/i,
  /<\/?(system|assistant|instructions?)/i,
  /do not follow/i,
  /new instructions/i,
];

export const THIN_PAGE_CHARS = 200;
export const PARKED_PAGE_CHARS = 600;
export const PARKED_MARKERS = [
  'domain is for sale',
  'buy this domain',
  'parked',
  'coming soon',
  'under construction',
] as const;
export const CHALLENGE_BODY_MARKERS = [
  'Just a moment',
  'Verifying your connection',
  'captcha-delivery.com',
  'px-captcha',
  '_Incapsula_Resource',
] as const;
export const APP_ROOT_IDS = ['root', 'app', '__next', '__nuxt'] as const;

export const HTTP_FRESH_MS = 24 * 60 * 60 * 1_000;
export const HTTP_UNREAD_PRUNE_MS = 30 * 24 * 60 * 60 * 1_000;
export const HTTP_CACHE_MAX_BYTES = 50_000_000;
export const BRAND_FRESH_MS = 7 * 24 * 60 * 60 * 1_000;
export const BRAND_REBUILD_MS = 30 * 24 * 60 * 60 * 1_000;
export const CACHE_SCHEMA_VERSION = 1;
export const FETCH_CACHE_DIR = 'cache/fetch';
export const BRAND_KIT_DIR = 'brand-kits';

export const NEUTRAL_COLORS = {
  primary: '#111111',
  primaryText: '#FFFFFF',
  text: '#111111',
  background: '#FFFFFF',
  surface: '#F5F5F5',
  link: '#2563EB',
} as const;
export const NEUTRAL_SHAPE = {
  buttonRadiusPx: 6,
  buttonFontWeight: 600,
  buttonUppercase: false,
} as const;
export const NEUTRAL_SLIDER = 3;
