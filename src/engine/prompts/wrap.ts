import { ITEM_FIELDS, ROOT_WIRE_FIELDS, WIRE_FIELDS } from '../ast/schema';
import { canonicalJson } from '../hash';
import type { WireAst, WireBlock } from '../types';

const isUnsafe = (code: number): boolean =>
  code <= 0x1f ||
  code === 0x7f ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

const removeUnsafe = (value: string): string =>
  Array.from(value)
    .filter((char) => !isUnsafe(char.charCodeAt(0)))
    .join('');

export const cleanPromptText = (value: string, max?: number): string => {
  const cleaned = removeUnsafe(
    value.normalize('NFC').replace(/\r\n|[\r\n\t\u2028\u2029]/g, ' '),
  ).trim();
  return max === undefined ? cleaned : cleaned.slice(0, max).trimEnd();
};

export const escapeTags = (json: string): string =>
  json.replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

export const cleanDeep = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return cleanPromptText(value);
  }
  if (Array.isArray(value)) {
    return value.map(cleanDeep);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = cleanDeep(entry);
    }
    return out;
  }
  return value;
};

export const sectionJson = (value: unknown): string =>
  escapeTags(canonicalJson(cleanDeep(value)));

export const section = (name: string, body: string): string =>
  `<${name}>${body}</${name}>`;

const orderedBlock = (block: WireBlock): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const field of WIRE_FIELDS) {
    out[field] =
      field === 'items'
        ? block.items.map((item) => {
            const entry: Record<string, string> = {};
            for (const key of ITEM_FIELDS) {
              entry[key] = item[key];
            }
            return entry;
          })
        : block[field];
  }
  return out;
};

export const wireJson = (wire: WireAst): string => {
  const out: Record<string, unknown> = {};
  for (const field of ROOT_WIRE_FIELDS) {
    out[field] =
      field === 'blocks' ? wire.blocks.map(orderedBlock) : wire[field];
  }
  return JSON.stringify(out);
};
