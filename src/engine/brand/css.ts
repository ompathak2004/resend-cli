import {
  MAX_CSS_NESTING,
  MAX_CSS_RULES,
  MAX_SELECTOR_CHARS,
  MAX_VAR_RESOLUTION_WORK,
  MAX_VAR_VALUE_CHARS,
  VAR_MAX_DEPTH,
} from './constants';

export type CssDeclaration = { prop: string; value: string };

export type CssRule = {
  selector: string;
  declarations: CssDeclaration[];
  atRules: string[];
};

export type CssScan = { rules: CssRule[]; truncated: boolean; imports: number };

export const stripComments = (css: string): string => {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < css.length) {
        out += css[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
};

const NESTED_AT_RULES = new Set([
  'media',
  'supports',
  'layer',
  'container',
  'document',
  'scope',
  'starting-style',
]);
const SKIPPED_AT_RULES = new Set([
  'keyframes',
  '-webkit-keyframes',
  '-moz-keyframes',
  'counter-style',
  'font-feature-values',
]);

const joinSelector = (parent: string | null, child: string): string | null => {
  const trimmed = child.trim();
  let joined: string;
  if (!parent) {
    joined = trimmed;
  } else if (trimmed.includes('&')) {
    const count = trimmed.split('&').length - 1;
    if (count * parent.length + trimmed.length > MAX_SELECTOR_CHARS) {
      return null;
    }
    joined = trimmed.replace(/&/g, () => parent);
  } else {
    joined = `${parent} ${trimmed}`;
  }
  return joined.length > MAX_SELECTOR_CHARS ? null : joined;
};

export const parseDeclaration = (text: string): CssDeclaration | null => {
  const colon = text.indexOf(':');
  if (colon <= 0) {
    return null;
  }
  const rawProp = text.slice(0, colon).trim();
  if (rawProp === '' || /[\s{}]/.test(rawProp)) {
    return null;
  }
  const prop = rawProp.startsWith('--') ? rawProp : rawProp.toLowerCase();
  let value = text.slice(colon + 1).trim();
  value = value.replace(/\s*!\s*important\s*$/i, '').trim();
  return { prop, value };
};

export const parseDeclarations = (text: string): CssDeclaration[] => {
  const out: CssDeclaration[] = [];
  for (const part of splitTopLevel(text, ';')) {
    const decl = parseDeclaration(part);
    if (decl) {
      out.push(decl);
    }
  }
  return out;
};

export const scanCss = (input: string, maxRules = MAX_CSS_RULES): CssScan => {
  const css = stripComments(input);
  const rules: CssRule[] = [];
  let i = 0;
  let truncated = false;
  let imports = 0;

  const readPrelude = (): { text: string; stop: string } => {
    const start = i;
    let quote: string | null = null;
    let parens = 0;
    while (i < css.length) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        parens += 1;
      } else if (ch === ')') {
        parens = Math.max(0, parens - 1);
      } else if (parens === 0 && (ch === '{' || ch === ';' || ch === '}')) {
        return { text: css.slice(start, i), stop: ch };
      }
      i += 1;
    }
    return { text: css.slice(start), stop: '' };
  };

  const skipBlock = () => {
    let depth = 1;
    let quote: string | null = null;
    while (i < css.length && depth > 0) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
      }
      i += 1;
    }
  };

  const addRule = (rule: CssRule): boolean => {
    if (rules.length >= maxRules) {
      truncated = true;
      return false;
    }
    rules.push(rule);
    return true;
  };

  const parseBlock = (
    current: CssRule | null,
    parent: string | null,
    atRules: string[],
    depth: number,
  ) => {
    while (i < css.length) {
      if (truncated) {
        return;
      }
      const { text, stop } = readPrelude();
      const prelude = text.trim();
      if (stop === '') {
        if (current && prelude) {
          const decl = parseDeclaration(prelude);
          if (decl) {
            current.declarations.push(decl);
          }
        }
        return;
      }
      i += 1;
      if (stop === ';') {
        if (prelude.startsWith('@')) {
          if (/^@import\b/i.test(prelude)) {
            imports += 1;
          }
          continue;
        }
        if (current && prelude) {
          const decl = parseDeclaration(prelude);
          if (decl) {
            current.declarations.push(decl);
          }
        }
        continue;
      }
      if (stop === '}') {
        if (depth === 0) {
          continue;
        }
        if (current && prelude) {
          const decl = parseDeclaration(prelude);
          if (decl) {
            current.declarations.push(decl);
          }
        }
        return;
      }
      if (depth >= MAX_CSS_NESTING) {
        skipBlock();
        continue;
      }
      if (prelude.startsWith('@')) {
        const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? '';
        if (NESTED_AT_RULES.has(name)) {
          parseBlock(
            current && parent ? current : null,
            parent,
            [...atRules, prelude],
            depth + 1,
          );
          continue;
        }
        if (SKIPPED_AT_RULES.has(name)) {
          skipBlock();
          continue;
        }
        const rule: CssRule = {
          selector: `@${name}`,
          declarations: [],
          atRules,
        };
        if (!addRule(rule)) {
          return;
        }
        parseBlock(rule, null, atRules, depth + 1);
        continue;
      }
      const selector = joinSelector(parent, prelude);
      if (selector === null) {
        skipBlock();
        continue;
      }
      const rule: CssRule = {
        selector,
        declarations: [],
        atRules,
      };
      if (!addRule(rule)) {
        return;
      }
      parseBlock(rule, rule.selector, atRules, depth + 1);
    }
  };

  parseBlock(null, null, [], 0);
  return { rules, truncated, imports };
};

export const splitTopLevel = (text: string, separator: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth += 1;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && ch === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== '');
};

export const selectorParts = (selector: string): string[] =>
  splitTopLevel(selector, ',');

const DARK_MARKER =
  /\.dark\b|\[data-(?:theme|mode)\s*=\s*["']?dark["']?\s*\]|\.theme-dark\b/i;

export const isDarkSelector = (selector: string): boolean =>
  DARK_MARKER.test(selector.slice(0, 2_000));

export const isDarkRule = (rule: CssRule): boolean =>
  isDarkSelector(rule.selector) ||
  rule.atRules.some((at) => /prefers-color-scheme\s*:\s*dark/i.test(at));

export const stripDarkMarkers = (selector: string): string =>
  selector
    .replace(/\.dark\b/gi, '')
    .replace(/\[data-(?:theme|mode)\s*=\s*["']?dark["']?\s*\]/gi, '')
    .replace(/\.theme-dark\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

const ROOT_SELECTORS = new Set([
  ':root',
  'html',
  'body',
  ':host',
  '@theme',
  '',
]);

export const isRootSelector = (part: string): boolean =>
  ROOT_SELECTORS.has(stripDarkMarkers(part).toLowerCase());

export type VarMap = Map<string, string>;

export const buildVarMap = (rules: CssRule[]): VarMap => {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  for (const rule of rules) {
    if (!selectorParts(rule.selector).some(isRootSelector)) {
      continue;
    }
    const target = isDarkRule(rule) ? dark : light;
    for (const decl of rule.declarations) {
      if (decl.prop.startsWith('--')) {
        target.set(decl.prop, decl.value);
      }
    }
  }
  const merged = new Map<string, string>(dark);
  for (const [key, value] of light) {
    merged.set(key, value);
  }
  return merged;
};

const findVar = (text: string, from: number): number =>
  text.toLowerCase().indexOf('var(', from);

const UNRESOLVED = 'var(--unresolved)';

export type VarResolver = (value: string) => string;

export const createVarResolver = (vars: VarMap): VarResolver => {
  const memo = new Map<string, string>();
  const active = new Set<string>();
  let work = 0;
  const run = (value: string, depth: number): string => {
    if (depth > VAR_MAX_DEPTH) {
      return value.length > MAX_VAR_VALUE_CHARS ? UNRESOLVED : value;
    }
    let out = '';
    const append = (piece: string): boolean => {
      out += piece;
      work += piece.length;
      return (
        out.length <= MAX_VAR_VALUE_CHARS && work <= MAX_VAR_RESOLUTION_WORK
      );
    };
    let i = 0;
    while (i < value.length) {
      const at = findVar(value, i);
      if (at < 0) {
        if (!append(value.slice(i))) {
          return UNRESOLVED;
        }
        break;
      }
      if (!append(value.slice(i, at))) {
        return UNRESOLVED;
      }
      let j = at + 4;
      let parens = 1;
      while (j < value.length && parens > 0) {
        if (value[j] === '(') {
          parens += 1;
        } else if (value[j] === ')') {
          parens -= 1;
        }
        j += 1;
      }
      if (parens > 0) {
        if (!append(value.slice(at))) {
          return UNRESOLVED;
        }
        break;
      }
      const inner = value.slice(at + 4, j - 1);
      const name = (splitTopLevel(inner, ',')[0] ?? '').trim();
      const fallback = inner.includes(',')
        ? inner.slice(inner.indexOf(',') + 1).trim()
        : undefined;
      const known = vars.get(name);
      let piece: string;
      if (known !== undefined && !active.has(name)) {
        let resolved = memo.get(name);
        if (resolved === undefined) {
          active.add(name);
          resolved = run(known, depth + 1);
          active.delete(name);
          memo.set(name, resolved);
        }
        piece = resolved;
      } else if (fallback !== undefined) {
        piece = run(fallback, depth + 1);
      } else {
        piece = value.slice(at, j);
      }
      if (!append(piece)) {
        return UNRESOLVED;
      }
      i = j;
    }
    return out;
  };
  return (value) => run(value, 0);
};

export const resolveVars = (value: string, vars: VarMap): string =>
  createVarResolver(vars)(value);
