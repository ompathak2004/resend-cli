import type { Theme, ThemeKey } from './theme';

export interface ThemeRef {
  $: 'theme';
  key: ThemeKey;
}

export interface Concat {
  $: 'concat';
  parts: Array<string | number | ThemeRef>;
}

export type Scalar = string | number | boolean;
export type Value = Scalar | ThemeRef | Concat;
export type StyleObject = Record<string, Value>;
export type PropValue = Value | StyleObject;

export interface RenderNode {
  tag: string;
  props: Record<string, PropValue>;
  children: Array<RenderNode | string>;
}

export const COMPONENT_TAGS = [
  'Body',
  'Button',
  'Column',
  'Container',
  'Head',
  'Heading',
  'Hr',
  'Html',
  'Img',
  'Link',
  'Preview',
  'Row',
  'Section',
  'Text',
] as const;

export type ComponentTag = (typeof COMPONENT_TAGS)[number];

export const t = (key: ThemeKey): ThemeRef => ({ $: 'theme', key });

export const concat = (
  ...parts: Array<string | number | ThemeRef>
): Concat => ({
  $: 'concat',
  parts,
});

export const node = (
  tag: string,
  props: Record<string, PropValue> = {},
  children: Array<RenderNode | string> = [],
): RenderNode => ({ tag, props, children });

export const isThemeRef = (value: unknown): value is ThemeRef =>
  typeof value === 'object' &&
  value !== null &&
  (value as ThemeRef).$ === 'theme';

export const isConcat = (value: unknown): value is Concat =>
  typeof value === 'object' &&
  value !== null &&
  (value as Concat).$ === 'concat';

export const isStyle = (value: PropValue): value is StyleObject =>
  typeof value === 'object' &&
  value !== null &&
  !isThemeRef(value) &&
  !isConcat(value);

export const resolveValue = (value: Value, theme: Theme): Scalar => {
  if (isThemeRef(value)) {
    return theme[value.key];
  }
  if (isConcat(value)) {
    return value.parts
      .map((part) =>
        isThemeRef(part) ? String(theme[part.key]) : String(part),
      )
      .join('');
  }
  return value;
};

export const walkStrings = (
  root: RenderNode,
  visit: (value: string) => void,
): void => {
  const visitValue = (value: PropValue) => {
    if (typeof value === 'string') {
      visit(value);
    } else if (isConcat(value)) {
      for (const part of value.parts) {
        if (typeof part === 'string') {
          visit(part);
        }
      }
    } else if (isStyle(value)) {
      for (const inner of Object.values(value)) {
        visitValue(inner);
      }
    }
  };
  for (const value of Object.values(root.props)) {
    visitValue(value);
  }
  for (const child of root.children) {
    if (typeof child === 'string') {
      visit(child);
    } else {
      walkStrings(child, visit);
    }
  }
};
