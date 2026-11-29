import { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip } from 'node:zlib';
import { EngineError } from '../types';
import { META_CHARSET_SNIFF_BYTES } from './constants';

export type BodyLimit = { bytes: number; mode: 'truncate' | 'discard' };

export type BodyResult = {
  bytes: Uint8Array;
  truncated: boolean;
  oversize: boolean;
};

const badEncoding = (): EngineError =>
  new EngineError('url_fetch_error', 'The response could not be decoded.', {
    details: { reason: 'bad_encoding' },
  });

const abortPromise = (signal: AbortSignal): Promise<never> =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    });
  });

const encodingOf = (header: string | undefined): string =>
  (header ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '' && part !== 'identity')
    .join(',');

type Source = {
  iterator: AsyncIterator<Uint8Array>;
  close: () => void;
};

const openSource = (
  body: AsyncIterable<Uint8Array>,
  encoding: string,
): Source => {
  if (encoding === '') {
    const iterator = body[Symbol.asyncIterator]();
    return {
      iterator,
      close: () => {
        void iterator.return?.().catch(() => {});
      },
    };
  }
  let inflater: ReturnType<typeof createGunzip>;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    inflater = createGunzip();
  } else if (encoding === 'br') {
    inflater = createBrotliDecompress();
  } else {
    throw badEncoding();
  }
  const input = Readable.from(body, { objectMode: false });
  input.on('error', (err) => inflater.destroy(err));
  inflater.on('error', () => {});
  input.pipe(inflater);
  const iterator = inflater[
    Symbol.asyncIterator
  ]() as AsyncIterator<Uint8Array>;
  return {
    iterator,
    close: () => {
      input.unpipe(inflater);
      input.destroy();
      inflater.destroy();
    },
  };
};

export const readBody = async (
  body: AsyncIterable<Uint8Array>,
  contentEncoding: string | undefined,
  limit: BodyLimit,
  signal: AbortSignal,
): Promise<BodyResult> => {
  const encoding = encodingOf(contentEncoding);
  const source = openSource(body, encoding);
  const aborted = abortPromise(signal);
  aborted.catch(() => {});
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  let oversize = false;
  try {
    while (true) {
      let step: IteratorResult<Uint8Array>;
      try {
        step = await Promise.race([source.iterator.next(), aborted]);
      } catch (err) {
        if (signal.aborted) {
          throw err;
        }
        if (encoding !== '') {
          throw badEncoding();
        }
        throw err;
      }
      if (step.done) {
        break;
      }
      const chunk = step.value;
      if (total + chunk.byteLength > limit.bytes) {
        if (limit.mode === 'discard') {
          oversize = true;
          chunks.length = 0;
          total = 0;
          break;
        }
        const room = limit.bytes - total;
        if (room > 0) {
          chunks.push(chunk.subarray(0, room));
          total += room;
        }
        truncated = true;
        break;
      }
      chunks.push(chunk);
      total += chunk.byteLength;
    }
  } finally {
    source.close();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated, oversize };
};

export const discardBody = (body: AsyncIterable<Uint8Array>): void => {
  const iterator = body[Symbol.asyncIterator]();
  void iterator.return?.().catch(() => {});
};

const charsetFromContentType = (contentType: string): string | undefined => {
  const match = /charset\s*=\s*"?([A-Za-z0-9._:-]{1,40})"?/i.exec(
    contentType.slice(0, 500),
  );
  return match?.[1];
};

const charsetFromMeta = (bytes: Uint8Array): string | undefined => {
  const head = new TextDecoder('latin1').decode(
    bytes.subarray(0, META_CHARSET_SNIFF_BYTES),
  );
  const direct =
    /<meta[^>]{0,200}?charset\s*=\s*["']?([A-Za-z0-9._:-]{1,40})/i.exec(head);
  return direct?.[1];
};

const makeDecoder = (label: string | undefined): TextDecoder => {
  if (label) {
    try {
      return new TextDecoder(label.toLowerCase(), { fatal: false });
    } catch {}
  }
  return new TextDecoder('utf-8', { fatal: false });
};

export const decodeText = (
  bytes: Uint8Array,
  contentType: string,
  sniffMeta: boolean,
): string => {
  const label =
    charsetFromContentType(contentType) ??
    (sniffMeta ? charsetFromMeta(bytes) : undefined);
  return makeDecoder(label).decode(bytes);
};

export const mediaType = (contentType: string): string =>
  (contentType.split(';')[0] ?? '').trim().toLowerCase();
