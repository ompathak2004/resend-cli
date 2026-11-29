import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrandInput, BrandKit } from '../../../src/engine/types';
import {
  createFixtureTransport,
  type FixtureTransport,
  gifBytes,
  jpegBytes,
  pngBytes,
  type Route,
  webpExtended,
} from './helpers';

export const SITES_DIR = join(__dirname, 'fixtures', 'sites');

type ImageSpec = {
  format: 'png' | 'gif' | 'jpeg' | 'webp';
  width: number;
  height: number;
};

type SiteResponse = {
  url: string;
  status: number;
  headers?: Record<string, string>;
  file?: string;
  image?: ImageSpec;
  gzip?: boolean;
};

export type SiteFixture = {
  pattern: string;
  input: { url: string; overrides?: BrandInput['overrides'] };
  dns?: Record<string, string[]>;
  responses: SiteResponse[];
};

const imageBytes = (spec: ImageSpec): Uint8Array => {
  switch (spec.format) {
    case 'gif':
      return gifBytes(spec.width, spec.height);
    case 'jpeg':
      return jpegBytes(spec.width, spec.height);
    case 'webp':
      return webpExtended(spec.width, spec.height);
    default:
      return pngBytes(spec.width, spec.height);
  }
};

export const loadSite = (
  name: string,
): {
  site: SiteFixture;
  fixture: FixtureTransport;
  expected: () => BrandKit | undefined;
} => {
  const dir = join(SITES_DIR, name);
  const site = JSON.parse(
    readFileSync(join(dir, 'site.json'), 'utf-8'),
  ) as SiteFixture;
  const routes: Record<string, Route> = {};
  for (const response of site.responses) {
    const headers = { ...(response.headers ?? {}) };
    if (response.gzip) {
      delete headers['content-encoding'];
    }
    routes[response.url] = {
      status: response.status,
      headers,
      gzip: response.gzip,
      body: response.image
        ? imageBytes(response.image)
        : response.file
          ? readFileSync(join(dir, response.file))
          : '',
    };
  }
  return {
    site,
    fixture: createFixtureTransport(routes),
    expected: () => {
      try {
        return JSON.parse(
          readFileSync(join(dir, 'expected.json'), 'utf-8'),
        ) as BrandKit;
      } catch {
        return undefined;
      }
    },
  };
};
