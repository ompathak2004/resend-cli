import { MAX_HTML_TAGS } from './constants';

export type HtmlToken =
  | {
      type: 'open';
      name: string;
      attrs: Record<string, string>;
      selfClosing: boolean;
    }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string; raw: boolean };

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
};

const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea']);
const DECODED_RAW = new Set(['title', 'textarea']);

export const decodeEntities = (text: string): string => {
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z]{2,8});?/g,
    (match, body: string) => {
      if (body.startsWith('#')) {
        const code =
          body[1] === 'x' || body[1] === 'X'
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
          return match;
        }
        if (code >= 0xd800 && code <= 0xdfff) {
          return '�';
        }
        return String.fromCodePoint(code);
      }
      const named = NAMED_ENTITIES[body.toLowerCase()];
      return named ?? match;
    },
  );
};

const isNameStart = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

const isSpace = (ch: string | undefined): boolean =>
  ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '\f';

export type ScanResult = { tokens: HtmlToken[]; truncated: boolean };

export const scanHtml = (html: string, maxTags = MAX_HTML_TAGS): ScanResult => {
  const tokens: HtmlToken[] = [];
  const length = html.length;
  let i = 0;
  let tags = 0;
  let textStart = 0;
  const flushText = (end: number) => {
    if (end > textStart) {
      tokens.push({
        type: 'text',
        text: decodeEntities(html.slice(textStart, end)),
        raw: false,
      });
    }
  };
  while (i < length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      break;
    }
    if (html.startsWith('<!--', lt)) {
      flushText(lt);
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? length : end + 3;
      textStart = i;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      flushText(lt);
      const end = html.indexOf('>', lt + 2);
      i = end < 0 ? length : end + 1;
      textStart = i;
      continue;
    }
    const closing = html[lt + 1] === '/';
    const nameStart = closing ? lt + 2 : lt + 1;
    if (!isNameStart(html.charCodeAt(nameStart))) {
      i = lt + 1;
      continue;
    }
    if (tags >= maxTags) {
      flushText(lt);
      return { tokens, truncated: true };
    }
    flushText(lt);
    tags += 1;
    let j = nameStart;
    while (
      j < length &&
      !isSpace(html[j]) &&
      html[j] !== '/' &&
      html[j] !== '>'
    ) {
      j += 1;
    }
    const name = html.slice(nameStart, j).toLowerCase();
    if (closing) {
      const end = html.indexOf('>', j);
      i = end < 0 ? length : end + 1;
      tokens.push({ type: 'close', name });
      textStart = i;
      continue;
    }
    const attrs: Record<string, string> = {};
    let selfClosing = false;
    while (j < length) {
      while (j < length && isSpace(html[j])) {
        j += 1;
      }
      if (j >= length) {
        break;
      }
      if (html[j] === '>') {
        j += 1;
        break;
      }
      if (html[j] === '/') {
        if (html[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          break;
        }
        j += 1;
        continue;
      }
      const attrStart = j;
      while (
        j < length &&
        !isSpace(html[j]) &&
        html[j] !== '=' &&
        html[j] !== '>' &&
        !(html[j] === '/' && html[j + 1] === '>')
      ) {
        j += 1;
      }
      const attrName = html.slice(attrStart, j).toLowerCase();
      while (j < length && isSpace(html[j])) {
        j += 1;
      }
      let value = '';
      if (html[j] === '=') {
        j += 1;
        while (j < length && isSpace(html[j])) {
          j += 1;
        }
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, j + 1);
          const stop = end < 0 ? length : end;
          value = html.slice(j + 1, stop);
          j = stop + 1;
        } else {
          const valueStart = j;
          while (j < length && !isSpace(html[j]) && html[j] !== '>') {
            j += 1;
          }
          value = html.slice(valueStart, j);
        }
      }
      if (attrName !== '' && !(attrName in attrs)) {
        attrs[attrName] = decodeEntities(value);
      }
    }
    i = j;
    tokens.push({ type: 'open', name, attrs, selfClosing });
    textStart = i;
    if (RAW_TEXT.has(name) && !selfClosing) {
      const closeAt = findRawClose(html, name, i);
      const raw = html.slice(i, closeAt.start);
      tokens.push({
        type: 'text',
        text: DECODED_RAW.has(name) ? decodeEntities(raw) : raw,
        raw: true,
      });
      tokens.push({ type: 'close', name });
      i = closeAt.end;
      textStart = i;
    }
  }
  flushText(length);
  return { tokens, truncated: false };
};

const findRawClose = (
  html: string,
  name: string,
  from: number,
): { start: number; end: number } => {
  const lower = `</${name}`;
  let at = from;
  while (true) {
    const found = indexOfInsensitive(html, lower, at);
    if (found < 0) {
      return { start: html.length, end: html.length };
    }
    const after = html[found + lower.length];
    if (
      after === undefined ||
      after === '>' ||
      after === '/' ||
      isSpace(after)
    ) {
      const gt = html.indexOf('>', found);
      return { start: found, end: gt < 0 ? html.length : gt + 1 };
    }
    at = found + lower.length;
  }
};

const indexOfInsensitive = (
  haystack: string,
  needle: string,
  from: number,
): number => {
  const first = needle[0];
  let at = haystack.indexOf(first, from);
  while (at >= 0) {
    if (haystack.slice(at, at + needle.length).toLowerCase() === needle) {
      return at;
    }
    at = haystack.indexOf(first, at + 1);
  }
  return -1;
};

export const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
