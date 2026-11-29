import { PLACEHOLDER_PATTERN } from '../ast/variables';
import type { EmailAst, TemplateVariable } from '../types';
import { ENHANCEMENT_CSS } from './css';
import type { Theme, ThemeKey } from './theme';
import {
  COMPONENT_TAGS,
  isConcat,
  isStyle,
  isThemeRef,
  type PropValue,
  type RenderNode,
  type Value,
} from './tree';

const INDENT = '  ';
const SPECIAL = /[{}<>&"'\\]/;
const JS_RESERVED = new Set([
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
  'let',
  'static',
  'await',
  'theme',
  'ENHANCEMENT_CSS',
  'PreviewProps',
]);

export const pascalCase = (value: string): string =>
  value
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join('');

export const camelCase = (key: string): string => {
  const parts = key.split('_').filter((part) => part !== '');
  if (parts.length === 0) {
    return 'value';
  }
  const normal = (part: string) =>
    part === part.toUpperCase() ? part.toLowerCase() : part;
  const [first, ...rest] = parts.map(normal);
  const head = first[0].toLowerCase() + first.slice(1);
  const name =
    head + rest.map((part) => part[0].toUpperCase() + part.slice(1)).join('');
  return /^[0-9]/.test(name) ? `v${name}` : name;
};

export const propNames = (
  variables: TemplateVariable[],
): Map<string, string> => {
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const variable of variables) {
    let name = camelCase(variable.key);
    if (JS_RESERVED.has(name)) {
      name = `${name}Value`;
    }
    let candidate = name;
    let counter = 2;
    while (used.has(candidate)) {
      candidate = `${name}${counter}`;
      counter += 1;
    }
    used.add(candidate);
    names.set(variable.key, candidate);
  }
  return names;
};

const quote = (value: string): string =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

const templateBody = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');

class Printer {
  readonly used = new Set<string>();
  readonly themeKeys = new Set<ThemeKey>();

  constructor(private readonly names: Map<string, string>) {}

  private hasProp(value: string): boolean {
    return Array.from(value.matchAll(PLACEHOLDER_PATTERN)).some((match) =>
      this.names.has(match[1]),
    );
  }

  private template(value: string): string {
    const body = templateBody(value).replace(
      PLACEHOLDER_PATTERN,
      (match, key: string) => {
        const name = this.names.get(key);
        return name ? `\${${name}}` : match;
      },
    );
    return `\`${body}\``;
  }

  private stringExpression(value: string): string {
    if (this.hasProp(value)) {
      const whole = /^\{\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}\}$/.exec(value);
      const name = whole ? this.names.get(whole[1]) : undefined;
      return name ?? this.template(value);
    }
    return quote(value);
  }

  private valueExpression(value: Value): string {
    if (isThemeRef(value)) {
      this.themeKeys.add(value.key);
      return `theme.${value.key}`;
    }
    if (isConcat(value)) {
      const body = value.parts
        .map((part) => {
          if (isThemeRef(part)) {
            this.themeKeys.add(part.key);
            return `\${theme.${part.key}}`;
          }
          return templateBody(String(part));
        })
        .join('');
      return `\`${body}\``;
    }
    if (typeof value === 'string') {
      return this.stringExpression(value);
    }
    return String(value);
  }

  private attribute(name: string, value: PropValue): string {
    if (isStyle(value)) {
      const entries = Object.entries(value).map(
        ([key, inner]) =>
          `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key)}: ${this.valueExpression(inner)}`,
      );
      return `${name}={{ ${entries.join(', ')} }}`;
    }
    if (
      typeof value === 'string' &&
      !this.hasProp(value) &&
      !SPECIAL.test(value)
    ) {
      return `${name}="${value}"`;
    }
    return `${name}={${this.valueExpression(value)}}`;
  }

  private child(value: string, alone: boolean, parent: string): string {
    if (parent === 'style' && value === ENHANCEMENT_CSS) {
      return '{ENHANCEMENT_CSS}';
    }
    const plain =
      alone &&
      !this.hasProp(value) &&
      !SPECIAL.test(value) &&
      value.trim() === value &&
      value !== '';
    return plain ? value : `{${this.stringExpression(value)}}`;
  }

  print(tree: RenderNode, depth: number): string[] {
    if ((COMPONENT_TAGS as readonly string[]).includes(tree.tag)) {
      this.used.add(tree.tag);
    }
    const pad = INDENT.repeat(depth);
    const attributes = Object.entries(tree.props).map(([key, value]) =>
      this.attribute(key, value),
    );
    const open =
      attributes.length > 0
        ? `<${tree.tag} ${attributes.join(' ')}`
        : `<${tree.tag}`;
    if (tree.children.length === 0) {
      return [`${pad}${open} />`];
    }
    const lines = [`${pad}${open}>`];
    const alone = tree.children.length === 1;
    for (const child of tree.children) {
      if (typeof child === 'string') {
        lines.push(
          `${INDENT.repeat(depth + 1)}${this.child(child, alone, tree.tag)}`,
        );
      } else {
        lines.push(...this.print(child, depth + 1));
      }
    }
    lines.push(`${pad}</${tree.tag}>`);
    return lines;
  }
}

const sampleValue = (variable: TemplateVariable): string | number => {
  if (variable.fallbackValue !== undefined) {
    return variable.fallbackValue;
  }
  const key = variable.key.toLowerCase();
  if (variable.type === 'number') {
    return 1;
  }
  if (key.endsWith('url')) {
    return `https://example.com/${key.replace(/_?url$/, '').replace(/_/g, '-') || 'link'}`;
  }
  if (key.includes('email')) {
    return 'alex@example.com';
  }
  if (key.includes('name')) {
    return 'Alex';
  }
  if (key.includes('date')) {
    return 'May 1, 2026';
  }
  if (key.includes('code')) {
    return '123456';
  }
  return `Sample ${key.replace(/_/g, ' ')}`;
};

export const toTsx = (
  ast: EmailAst,
  tree: RenderNode,
  theme: Theme,
): string => {
  const names = propNames(ast.variables);
  const printer = new Printer(names);
  const body = printer.print(tree, 2);
  const component = `${pascalCase(ast.type)}Email`;
  const imports = Array.from(printer.used).sort();
  const themeEntries = (Object.keys(theme) as ThemeKey[])
    .filter((key) => printer.themeKeys.has(key))
    .map((key) => {
      const value = theme[key];
      return `  ${key}: ${typeof value === 'string' ? quote(value) : String(value)},`;
    });
  const lines: string[] = [
    `import { ${imports.join(', ')} } from 'react-email';`,
    '',
    'const theme = {',
    ...themeEntries,
    '};',
    '',
    `const ENHANCEMENT_CSS = \`${templateBody(ENHANCEMENT_CSS)}\`;`,
    '',
  ];
  const variables = ast.variables.filter((variable) => names.has(variable.key));
  if (variables.length > 0) {
    lines.push(`interface ${component}Props {`);
    for (const variable of variables) {
      lines.push(
        `  ${names.get(variable.key)}?: ${variable.type === 'number' ? 'string | number' : 'string'};`,
      );
    }
    lines.push('}', '');
    lines.push(`export default function ${component}({`);
    for (const variable of variables) {
      lines.push(
        `  ${names.get(variable.key)} = ${quote(`{{{${variable.key}}}}`)},`,
      );
    }
    lines.push(`}: ${component}Props) {`);
  } else {
    lines.push(`export default function ${component}() {`);
  }
  lines.push('  return (', ...body, '  );', '}', '');
  if (variables.length > 0) {
    lines.push(`${component}.PreviewProps = {`);
    for (const variable of variables) {
      const sample = sampleValue(variable);
      lines.push(
        `  ${names.get(variable.key)}: ${typeof sample === 'number' ? String(sample) : quote(sample)},`,
      );
    }
    lines.push(`} satisfies ${component}Props;`, '');
  }
  return lines.join('\n');
};
