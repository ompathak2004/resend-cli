import {
  AST_SCHEMA_VERSION,
  type AutoFix,
  type Block,
  type BlockType,
  EMAIL_TYPES,
  type EmailAst,
  type Item,
  type Plan,
  type TemplateVariable,
  type WireAst,
  type WireBlock,
  type WireVariant,
} from '../types';
import { mergeVariables } from './variables';

export const BLOCK_TYPES = [
  'header',
  'hero',
  'heading',
  'text',
  'button',
  'image',
  'divider',
  'columns',
  'code',
  'list',
  'callout',
  'footer',
] as const satisfies readonly BlockType[];

export const WIRE_VARIANTS = [
  'none',
  'h1',
  'h2',
  'h3',
  'body',
  'lead',
  'muted',
  'primary',
  'secondary',
  'bullet',
  'number',
  'rows',
  'info',
  'success',
  'warning',
  'danger',
  'transactional',
  'marketing',
] as const satisfies readonly WireVariant[];

export const WIRE_FIELDS = [
  'type',
  'why',
  'variant',
  'align',
  'title',
  'text',
  'note',
  'href',
  'src',
  'alt',
  'items',
] as const;

export type WireField = (typeof WIRE_FIELDS)[number];
export type ContentField = Exclude<WireField, 'type' | 'why'>;

export const ITEM_FIELDS = ['title', 'text', 'href', 'src', 'alt'] as const;
export type ItemField = (typeof ITEM_FIELDS)[number];

export const ROOT_WIRE_FIELDS = [
  'rationale',
  'subject',
  'preheader',
  'blocks',
] as const;

export const ROOT_STORED_FIELDS = [
  'schemaVersion',
  'type',
  'subject',
  'preheader',
  'rationale',
  'blocks',
  'variables',
] as const;

export const BLOCK_FIELDS: Record<BlockType, readonly ContentField[]> = {
  header: ['align'],
  hero: ['align', 'title', 'text', 'src', 'alt'],
  heading: ['variant', 'align', 'text'],
  text: ['variant', 'align', 'text'],
  button: ['variant', 'align', 'text', 'note', 'href'],
  image: ['align', 'note', 'href', 'src', 'alt'],
  divider: [],
  columns: ['items'],
  code: ['align', 'title', 'text', 'note'],
  list: ['variant', 'items'],
  callout: ['variant', 'title', 'text'],
  footer: ['variant', 'align', 'text', 'items'],
};

export const BLOCK_VARIANTS: Record<BlockType, readonly WireVariant[]> = {
  header: ['none'],
  hero: ['none'],
  heading: ['h1', 'h2', 'h3'],
  text: ['body', 'lead', 'muted'],
  button: ['primary', 'secondary'],
  image: ['none'],
  divider: ['none'],
  columns: ['none'],
  code: ['none'],
  list: ['bullet', 'number', 'rows'],
  callout: ['info', 'success', 'warning', 'danger'],
  footer: ['transactional', 'marketing'],
};

export type Requirement = 'req' | 'opt' | 'ifSrc';

export interface FieldRule {
  need: Requirement;
  max: number;
}

export const URL_MAX = 2048;

export const FIELD_RULES: Record<
  BlockType,
  Partial<Record<'title' | 'text' | 'note' | 'href' | 'src' | 'alt', FieldRule>>
> = {
  header: {},
  hero: {
    title: { need: 'req', max: 80 },
    text: { need: 'opt', max: 160 },
    src: { need: 'opt', max: URL_MAX },
    alt: { need: 'ifSrc', max: 125 },
  },
  heading: { text: { need: 'req', max: 80 } },
  text: { text: { need: 'req', max: 600 } },
  button: {
    text: { need: 'req', max: 32 },
    note: { need: 'opt', max: 160 },
    href: { need: 'req', max: URL_MAX },
  },
  image: {
    note: { need: 'opt', max: 160 },
    href: { need: 'opt', max: URL_MAX },
    src: { need: 'req', max: URL_MAX },
    alt: { need: 'req', max: 125 },
  },
  divider: {},
  columns: {},
  code: {
    title: { need: 'opt', max: 60 },
    text: { need: 'req', max: 64 },
    note: { need: 'opt', max: 160 },
  },
  list: {},
  callout: {
    title: { need: 'opt', max: 60 },
    text: { need: 'req', max: 300 },
  },
  footer: { text: { need: 'req', max: 300 } },
};

export interface ItemSpec {
  min: number;
  max: number;
  fields: Partial<Record<ItemField, FieldRule>>;
}

export const itemSpec = (
  type: BlockType,
  variant: string,
): ItemSpec | undefined => {
  if (type === 'columns') {
    return {
      min: 2,
      max: 3,
      fields: {
        title: { need: 'opt', max: 60 },
        text: { need: 'req', max: 200 },
        href: { need: 'opt', max: URL_MAX },
        src: { need: 'opt', max: URL_MAX },
        alt: { need: 'ifSrc', max: 125 },
      },
    };
  }
  if (type === 'list') {
    if (variant === 'rows') {
      return {
        min: 1,
        max: 8,
        fields: {
          title: { need: 'req', max: 60 },
          text: { need: 'req', max: 80 },
        },
      };
    }
    return { min: 1, max: 8, fields: { text: { need: 'req', max: 200 } } };
  }
  if (type === 'footer') {
    return {
      min: 0,
      max: 4,
      fields: {
        title: { need: 'req', max: 32 },
        href: { need: 'req', max: URL_MAX },
      },
    };
  }
  return undefined;
};

export const TOP_LIMITS = {
  subject: { min: 1, max: 70 },
  preheader: { min: 1, max: 90 },
  rationale: { min: 1, max: 240 },
  why: { min: 1, max: 120 },
  blocks: { min: 3, max: 16 },
} as const;

export const INLINE_FIELDS: Partial<Record<BlockType, readonly string[]>> = {
  text: ['text'],
  callout: ['text'],
  footer: ['text'],
  columns: ['items.text'],
  list: ['items.text'],
};

export const EMAIL_AST_SCHEMA_NAME = 'email_ast';

export const EMAIL_AST_SCHEMA = {
  type: 'object',
  properties: {
    rationale: { type: 'string' },
    subject: { type: 'string' },
    preheader: { type: 'string' },
    blocks: { type: 'array', items: { $ref: '#/$defs/block' } },
  },
  required: ['rationale', 'subject', 'preheader', 'blocks'],
  additionalProperties: false,
  $defs: {
    block: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: [...BLOCK_TYPES] },
        why: { type: 'string' },
        variant: { type: 'string', enum: [...WIRE_VARIANTS] },
        align: { type: 'string', enum: ['left', 'center'] },
        title: { type: 'string' },
        text: { type: 'string' },
        note: { type: 'string' },
        href: { type: 'string' },
        src: { type: 'string' },
        alt: { type: 'string' },
        items: { type: 'array', items: { $ref: '#/$defs/item' } },
      },
      required: [...WIRE_FIELDS],
      additionalProperties: false,
    },
    item: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        text: { type: 'string' },
        href: { type: 'string' },
        src: { type: 'string' },
        alt: { type: 'string' },
      },
      required: [...ITEM_FIELDS],
      additionalProperties: false,
    },
  },
} as const;

export const EMAIL_PLAN_SCHEMA_NAME = 'email_plan';

export const PLAN_TONES = [
  'neutral',
  'friendly',
  'formal',
  'playful',
  'serious',
] as const;

export const EMAIL_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    job: { type: 'string' },
    type: { type: 'string', enum: [...EMAIL_TYPES] },
    legalClass: { type: 'string', enum: ['transactional', 'marketing'] },
    language: { type: 'string' },
    tone: { type: 'string', enum: [...PLAN_TONES] },
    variables: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          type: { type: 'string', enum: ['string', 'number'] },
          fallback: { type: 'string' },
        },
        required: ['key', 'type', 'fallback'],
        additionalProperties: false,
      },
    },
  },
  required: ['job', 'type', 'legalClass', 'language', 'tone', 'variables'],
  additionalProperties: false,
} as const;

export const AST_PATCH_SCHEMA_NAME = 'ast_patch';

export const PATCH_OPS = ['replace', 'add', 'remove', 'move'] as const;

export const AST_PATCH_SCHEMA = {
  type: 'object',
  properties: {
    message: { type: 'string' },
    ops: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: [...PATCH_OPS] },
          path: { type: 'string' },
          from: { type: 'string' },
          value: { type: 'string' },
          blocks: { type: 'array', items: { $ref: '#/$defs/block' } },
        },
        required: ['op', 'path', 'from', 'value', 'blocks'],
        additionalProperties: false,
      },
    },
  },
  required: ['message', 'ops'],
  additionalProperties: false,
  $defs: EMAIL_AST_SCHEMA.$defs,
} as const;

export const STRICT_SCHEMA_LIMITS = {
  characters: 5000,
  testCharacters: 2500,
  depth: 10,
  objectProperties: 500,
  enumValues: 500,
} as const;

export const FORBIDDEN_SCHEMA_KEYWORDS = [
  'oneOf',
  'allOf',
  'not',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'nullable',
  'if',
  'then',
  'else',
  'patternProperties',
  'unevaluatedProperties',
  'dependentRequired',
  'dependentSchemas',
  '$anchor',
  'prefixItems',
] as const;

export interface SchemaStats {
  characters: number;
  depth: number;
  objectProperties: number;
  enumValues: number;
  forbidden: string[];
  arraysWithoutItems: string[];
  recursiveRefs: string[];
  externalRefs: string[];
}

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const refTarget = (ref: string): string | null => {
  const match = /^#\/\$defs\/([^/]+)$/.exec(ref);
  return match ? match[1] : null;
};

const isObject = (
  value: JsonValue | undefined,
): value is { [key: string]: JsonValue } =>
  value !== null &&
  value !== undefined &&
  typeof value === 'object' &&
  !Array.isArray(value);

const childSchemas = (
  node: { [key: string]: JsonValue },
  path: string,
): Array<[JsonValue, string]> => {
  const children: Array<[JsonValue, string]> = [];
  if (isObject(node.properties)) {
    for (const [name, child] of Object.entries(node.properties)) {
      children.push([child, `${path}/properties/${name}`]);
    }
  }
  if (isObject(node.items)) {
    children.push([node.items, `${path}/items`]);
  }
  if (Array.isArray(node.anyOf)) {
    node.anyOf.forEach((child, index) => {
      children.push([child, `${path}/anyOf/${index}`]);
    });
  }
  return children;
};

export const schemaStats = (schema: unknown): SchemaStats => {
  const root = schema as { [key: string]: JsonValue };
  const defs = isObject(root.$defs) ? root.$defs : {};
  const stats: SchemaStats = {
    characters: Object.keys(defs).reduce((sum, name) => sum + name.length, 0),
    depth: 0,
    objectProperties: 0,
    enumValues: 0,
    forbidden: [],
    arraysWithoutItems: [],
    recursiveRefs: [],
    externalRefs: [],
  };
  const count = (node: JsonValue, path: string): void => {
    if (!isObject(node)) {
      return;
    }
    for (const key of Object.keys(node)) {
      const forbidden =
        key === 'nullable'
          ? node[key] === true
          : (FORBIDDEN_SCHEMA_KEYWORDS as readonly string[]).includes(key);
      if (forbidden) {
        stats.forbidden.push(`${path}/${key}`);
      }
    }
    if (node.type === 'array' && !isObject(node.items)) {
      stats.arraysWithoutItems.push(path);
    }
    if (Array.isArray(node.enum)) {
      stats.enumValues += node.enum.length;
      for (const value of node.enum) {
        if (typeof value === 'string') {
          stats.characters += value.length;
        }
      }
    }
    if (typeof node.const === 'string') {
      stats.characters += node.const.length;
    }
    if (typeof node.$ref === 'string' && refTarget(node.$ref) === null) {
      stats.externalRefs.push(path);
    }
    if (isObject(node.properties)) {
      for (const name of Object.keys(node.properties)) {
        stats.objectProperties += 1;
        stats.characters += name.length;
      }
    }
    for (const [child, childPath] of childSchemas(node, path)) {
      count(child, childPath);
    }
  };
  const measure = (
    node: JsonValue,
    path: string,
    depth: number,
    stack: string[],
  ): void => {
    if (!isObject(node)) {
      return;
    }
    const container = node.type === 'object' || node.type === 'array';
    const level = depth + (container ? 1 : 0);
    stats.depth = Math.max(stats.depth, level);
    if (typeof node.$ref === 'string') {
      const target = refTarget(node.$ref);
      if (target !== null && stack.includes(target)) {
        stats.recursiveRefs.push(path);
      } else if (target !== null && defs[target] !== undefined) {
        measure(defs[target], `${path}/$ref(${target})`, level, [
          ...stack,
          target,
        ]);
      }
    }
    for (const [child, childPath] of childSchemas(node, path)) {
      measure(child, childPath, level, stack);
    }
  };
  count(root, '');
  for (const [name, def] of Object.entries(defs)) {
    count(def, `/$defs/${name}`);
  }
  measure(root, '', 0, []);
  return stats;
};

export const schemaCharCount = (schema: unknown): number =>
  schemaStats(schema).characters;

const NEUTRAL_ITEM: Item = { title: '', text: '', href: '', src: '', alt: '' };

export const neutralValue = (field: ContentField): string | Item[] => {
  if (field === 'variant') {
    return 'none';
  }
  if (field === 'align') {
    return 'left';
  }
  if (field === 'items') {
    return [];
  }
  return '';
};

const isNeutral = (field: ContentField, value: unknown): boolean => {
  if (field === 'items') {
    return Array.isArray(value) && value.length === 0;
  }
  return value === neutralValue(field) || value === undefined;
};

const copyItem = (item: Item): Item => ({
  title: item.title,
  text: item.text,
  href: item.href,
  src: item.src,
  alt: item.alt,
});

export const fromWire = (
  wire: WireAst,
  plan: Pick<Plan, 'type' | 'variables'>,
  flagVariables: TemplateVariable[] = [],
  fixes?: AutoFix[],
): EmailAst => {
  const blocks = wire.blocks.map((source, index) => {
    const allowed = BLOCK_FIELDS[source.type] ?? [];
    const block: Record<string, unknown> = {
      type: source.type,
      why: source.why,
    };
    for (const field of WIRE_FIELDS) {
      if (field === 'type' || field === 'why') {
        continue;
      }
      const value = source[field];
      if (allowed.includes(field)) {
        block[field] =
          field === 'items' ? (value as Item[]).map(copyItem) : value;
      } else if (!isNeutral(field, value)) {
        fixes?.push({
          path: `/blocks/${index}/${field}`,
          rule: 'F08',
          message: `Removed "${field}", which a ${source.type} block does not use.`,
        });
      }
    }
    return block as unknown as Block;
  });
  return {
    schemaVersion: AST_SCHEMA_VERSION,
    type: plan.type,
    subject: wire.subject,
    preheader: wire.preheader,
    rationale: wire.rationale,
    blocks,
    variables: mergeVariables(plan.variables, flagVariables),
  };
};

export const toWireBlock = (block: Block): WireBlock => {
  const record = block as unknown as Record<string, unknown>;
  const pick = <T>(field: ContentField, fallback: T): T =>
    record[field] === undefined ? fallback : (record[field] as T);
  return {
    type: block.type,
    why: block.why,
    variant: pick<WireVariant>('variant', 'none'),
    align: pick('align', 'left'),
    title: pick('title', ''),
    text: pick('text', ''),
    note: pick('note', ''),
    href: pick('href', ''),
    src: pick('src', ''),
    alt: pick('alt', ''),
    items: pick<Item[]>('items', []).map(copyItem),
  };
};

export const toWire = (ast: EmailAst): WireAst => ({
  rationale: ast.rationale,
  subject: ast.subject,
  preheader: ast.preheader,
  blocks: ast.blocks.map(toWireBlock),
});

export const emptyItem = (): Item => ({ ...NEUTRAL_ITEM });
