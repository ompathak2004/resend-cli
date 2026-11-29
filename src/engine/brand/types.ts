import type { BrandKit, BrandWarning } from '../types';

export type ResourceKind = 'page' | 'css' | 'manifest' | 'robots' | 'image';

export type BrandOverrides = {
  brandColor?: string;
  logoUrl?: string;
  font?: string;
};

export type FetchResult = {
  requestedUrl: string;
  finalUrl: URL;
  status: number;
  headers: Record<string, string>;
  contentType: string;
  bytes: Uint8Array;
  text: string;
  truncated: boolean;
  oversize: boolean;
  fromCache: boolean;
  stale: boolean;
  bodySha256: string;
  redirects: number;
};

export type FetchOptions = {
  storeBody?: boolean | (() => boolean);
  guard?: (url: URL) => Promise<void>;
  staleOnError?: boolean;
  capBytes?: number;
  maxRedirects?: number;
};

export type HttpCacheEntry = {
  schemaVersion: 1;
  url: string;
  finalUrl: string;
  status: number;
  fetchedAt: number;
  readAt?: number;
  etag: string | null;
  lastModified: string | null;
  contentType: string;
  truncated: boolean;
  bodySha256: string;
  body: string;
};

export type ColorFamily =
  | 'token'
  | 'declared'
  | 'button'
  | 'link'
  | 'surface'
  | 'none';

export type ColorRole =
  | 'token'
  | 'themeColor'
  | 'manifestTheme'
  | 'buttonBackground'
  | 'buttonGradient'
  | 'link'
  | 'headerBackground'
  | 'iconColor'
  | 'utilityClass'
  | 'border'
  | 'bodyText';

export type ColorCandidate = {
  hex: string;
  role: ColorRole;
  family: ColorFamily;
  weight: number;
  trust: number;
  source: string;
  scheme: 'light' | 'dark';
};

export type ColorCluster = {
  hex: string;
  weight: number;
  families: ColorFamily[];
  members: ColorCandidate[];
};

export type SourcedValue<T> = { value: T; source: string; confidence: number };

export type BrandEvidence = {
  colorClusters: { hex: string; weight: number; families: string[] }[];
  skippedColors: number;
  coverage: number;
  requests: number;
};

export type BrandKitFile = {
  schemaVersion: 1;
  extractorVersion: number;
  originKey: string;
  requestedUrl: string;
  finalUrl: string;
  createdAt: number;
  checkedAt: number;
  inputsHash: string;
  kit: BrandKit | null;
  overrides: BrandOverrides;
  evidence: BrandEvidence;
};

export type BlockedReason = {
  code: 'robots_disallowed' | 'bot_wall' | 'url_fetch_error';
  reason: string;
};

export type WarningSink = {
  add(warning: BrandWarning): void;
  has(warning: BrandWarning): boolean;
  list(): BrandWarning[];
};
