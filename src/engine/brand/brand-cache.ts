import type { Store } from '../types';
import { BRAND_KIT_DIR, CACHE_SCHEMA_VERSION } from './constants';
import type { BrandKitFile } from './types';

export const brandKitPath = (key: string): string =>
  `${BRAND_KIT_DIR}/${key}.json`;

const isFile = (value: unknown, key: string): value is BrandKitFile => {
  const file = value as BrandKitFile;
  return (
    !!file &&
    typeof file === 'object' &&
    file.schemaVersion === CACHE_SCHEMA_VERSION &&
    file.originKey === key &&
    typeof file.extractorVersion === 'number' &&
    typeof file.checkedAt === 'number' &&
    typeof file.createdAt === 'number' &&
    typeof file.inputsHash === 'string' &&
    (file.kit === null || typeof file.kit === 'object') &&
    !!file.overrides &&
    typeof file.overrides === 'object'
  );
};

export class BrandStore {
  constructor(private readonly store: Store) {}

  async read(key: string): Promise<BrandKitFile | undefined> {
    let raw: string | undefined;
    try {
      raw = await this.store.read(brandKitPath(key));
    } catch {
      return undefined;
    }
    if (raw === undefined) {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return isFile(parsed, key) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  async update(
    key: string,
    change: (existing: BrandKitFile | undefined) => BrandKitFile,
  ): Promise<void> {
    const path = brandKitPath(key);
    await this.store.withLock(path, async () => {
      const existing = await this.read(key);
      await this.store.write(
        path,
        `${JSON.stringify(change(existing), null, 2)}\n`,
      );
    });
  }
}
