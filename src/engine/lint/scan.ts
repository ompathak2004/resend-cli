export interface HtmlNode {
  name: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  children: Array<HtmlNode | string>;
  parent: HtmlNode | null;
}

export interface ScanResult {
  root: HtmlNode;
  nodes: HtmlNode[];
  error: string | null;
  styleText: string;
}

export const VOID_ELEMENTS = new Set([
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
  'source',
  'track',
  'wbr',
]);

const RAW_TEXT = new Set(['style', 'script', 'title', 'textarea']);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export const decodeEntities = (value: string): string =>
  value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (match, entity: string) => {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      }
      if (entity.startsWith('#')) {
        return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    },
  );

export const parseStyle = (value: string): Record<string, string> => {
  const style: Record<string, string> = {};
  for (const part of value.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) {
      continue;
    }
    const key = part.slice(0, colon).trim().toLowerCase();
    if (key !== '') {
      style[key] = part.slice(colon + 1).trim();
    }
  }
  return style;
};

const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

const parseAttributes = (source: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1].toLowerCase();
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
};

const element = (
  name: string,
  attrs: Record<string, string>,
  parent: HtmlNode | null,
): HtmlNode => ({
  name,
  attrs,
  style: parseStyle(attrs.style ?? ''),
  children: [],
  parent,
});

export const scanHtml = (html: string): ScanResult => {
  const root = element('#root', {}, null);
  const nodes: HtmlNode[] = [];
  const stack: HtmlNode[] = [root];
  let styleText = '';
  let error: string | null = null;
  let position = 0;
  const current = () => stack[stack.length - 1];
  while (position < html.length && error === null) {
    const next = html.indexOf('<', position);
    if (next === -1) {
      current().children.push(decodeEntities(html.slice(position)));
      break;
    }
    if (next > position) {
      current().children.push(decodeEntities(html.slice(position, next)));
    }
    if (html.startsWith('<!--', next)) {
      const end = html.indexOf('-->', next + 4);
      if (end === -1) {
        error = 'A comment is not closed.';
        break;
      }
      position = end + 3;
      continue;
    }
    if (html.startsWith('<!', next) || html.startsWith('<?', next)) {
      const end = html.indexOf('>', next);
      position = end === -1 ? html.length : end + 1;
      continue;
    }
    const end = html.indexOf('>', next);
    if (end === -1) {
      error = 'A tag is not closed.';
      break;
    }
    const raw = html.slice(next + 1, end);
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim().toLowerCase();
      if (current().name !== name) {
        error = `Unbalanced tag: </${name}> closes <${current().name}>.`;
        break;
      }
      stack.pop();
      position = end + 1;
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(body);
    if (!nameMatch) {
      current().children.push(decodeEntities('<'));
      position = next + 1;
      continue;
    }
    const name = nameMatch[1].toLowerCase();
    const node = element(
      name,
      parseAttributes(body.slice(nameMatch[1].length)),
      current(),
    );
    current().children.push(node);
    nodes.push(node);
    position = end + 1;
    if (RAW_TEXT.has(name) && !selfClosing) {
      const close = html.toLowerCase().indexOf(`</${name}`, position);
      if (close === -1) {
        error = `<${name}> is not closed.`;
        break;
      }
      const content = html.slice(position, close);
      node.children.push(
        name === 'style' || name === 'script'
          ? content
          : decodeEntities(content),
      );
      if (name === 'style') {
        styleText += content;
      }
      const closeEnd = html.indexOf('>', close);
      position = closeEnd === -1 ? html.length : closeEnd + 1;
      continue;
    }
    if (!selfClosing && !VOID_ELEMENTS.has(name)) {
      stack.push(node);
    }
  }
  if (error === null && stack.length !== 1) {
    error = `Unbalanced tag: <${current().name}> is not closed.`;
  }
  return { root, nodes, error, styleText };
};

const HIDDEN_TAGS = new Set(['head', 'style', 'script', 'title']);

export const isHidden = (node: HtmlNode): boolean =>
  (node.style.display ?? '').replace(/\s/g, '').toLowerCase() === 'none';

export const textOf = (node: HtmlNode, skipHidden = true): string => {
  let out = '';
  for (const child of node.children) {
    if (typeof child === 'string') {
      out += child;
    } else if (
      !HIDDEN_TAGS.has(child.name) &&
      !(skipHidden && isHidden(child))
    ) {
      out += child.name === 'br' ? '\n' : textOf(child, skipHidden);
    }
  }
  return out;
};

const INVISIBLE = new Set([0x200b, 0x200c, 0x200d, 0xfeff, 0x034f]);

export const normalizeText = (value: string): string =>
  Array.from(value)
    .filter((char) => !INVISIBLE.has(char.charCodeAt(0)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

export const ancestors = (node: HtmlNode): HtmlNode[] => {
  const list: HtmlNode[] = [];
  let parent = node.parent;
  while (parent) {
    list.push(parent);
    parent = parent.parent;
  }
  return list;
};

export const descendants = (node: HtmlNode): HtmlNode[] => {
  const list: HtmlNode[] = [];
  for (const child of node.children) {
    if (typeof child !== 'string') {
      list.push(child, ...descendants(child));
    }
  }
  return list;
};

export const classesOf = (node: HtmlNode): string[] =>
  (node.attrs.class ?? '').split(/\s+/).filter((name) => name !== '');

export const blockIndexOf = (node: HtmlNode): number | undefined => {
  for (const candidate of [node, ...ancestors(node)]) {
    const value = candidate.attrs['data-b'];
    if (value !== undefined) {
      return Number(value);
    }
  }
  return undefined;
};

export const pxValue = (value: string | undefined): number | null => {
  if (value === undefined) {
    return null;
  }
  const match = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(value.trim());
  return match ? Number(match[1]) : null;
};

export const paddingOf = (
  style: Record<string, string>,
): { top: number; bottom: number } => {
  let top = 0;
  let bottom = 0;
  if (style.padding) {
    const parts = style.padding.split(/\s+/).map((part) => pxValue(part) ?? 0);
    top = parts[0] ?? 0;
    bottom = parts[2] ?? parts[0] ?? 0;
  }
  const explicitTop = pxValue(style['padding-top']);
  const explicitBottom = pxValue(style['padding-bottom']);
  return {
    top: explicitTop ?? top,
    bottom: explicitBottom ?? bottom,
  };
};
