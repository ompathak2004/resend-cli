import type { InlineParse, InlineSegment } from './types';

const LINK_PATTERN = /^\[([^[\]*]+)\]\(([^()\s]+)\)/;
const MARK_PATTERN = /\*\*|\[[^\]]*\]\(/;

export const hasInlineMarks = (text: string): boolean =>
  MARK_PATTERN.test(text);

export const parseInline = (text: string): InlineParse => {
  const segments: InlineSegment[] = [];
  const errors: string[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer !== '') {
      segments.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };
  let index = 0;
  while (index < text.length) {
    if (text.startsWith('**', index)) {
      const end = text.indexOf('**', index + 2);
      if (end === -1) {
        errors.push('A "**" mark has no closing "**".');
        buffer += text.slice(index);
        break;
      }
      const inner = text.slice(index + 2, end);
      if (inner.trim() === '' || /[[\]*]/.test(inner)) {
        errors.push('A bold mark is empty or holds another mark.');
        buffer += text.slice(index, end + 2);
        index = end + 2;
        continue;
      }
      flush();
      segments.push({ kind: 'bold', text: inner });
      index = end + 2;
      continue;
    }
    if (text[index] === '[') {
      const rest = text.slice(index);
      const match = LINK_PATTERN.exec(rest);
      if (match) {
        flush();
        segments.push({ kind: 'link', label: match[1], href: match[2] });
        index += match[0].length;
        continue;
      }
      if (/^\[[^\]]*\]\(/.test(rest)) {
        errors.push(
          'A link mark must be "[label](url)" with no space in the URL.',
        );
      }
    }
    buffer += text[index];
    index += 1;
  }
  flush();
  return { segments, errors };
};

export const stripInline = (text: string): string =>
  parseInline(text)
    .segments.map((segment) =>
      segment.kind === 'link' ? segment.label : segment.text,
    )
    .join('');
