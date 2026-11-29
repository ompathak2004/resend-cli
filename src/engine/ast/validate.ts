import { checkDesign } from '../design/rubric';
import { isSecretRequest, SECRET_REQUEST_PATTERN } from '../design/rules';
import {
  type Block,
  type BlockType,
  EMAIL_TYPES,
  type EmailAst,
  type Issue,
  type Item,
  type WireAst,
} from '../types';
import { isValidWhy } from './autofix';
import { hasInlineMarks, parseInline } from './inline';
import {
  checkHref,
  checkSrc,
  type LinkPolicy,
  linkPolicy,
  type UrlCheck,
} from './links';
import {
  BLOCK_FIELDS,
  BLOCK_TYPES,
  BLOCK_VARIANTS,
  FIELD_RULES,
  INLINE_FIELDS,
  ITEM_FIELDS,
  itemSpec,
  ROOT_STORED_FIELDS,
  ROOT_WIRE_FIELDS,
  TOP_LIMITS,
  WIRE_FIELDS,
} from './schema';
import type { AstContext, ParseResult } from './types';
import {
  collectStrings,
  findPlaceholders,
  hasStrayBraces,
  isReserved,
  isValidKey,
  MAX_VARIABLES,
} from './variables';

export { parseInline } from './inline';

export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

const UNSAFE_TEXT =
  /<[a-z/!]|javascript:|vbscript:|\bdata:[a-z]+\/[a-z0-9.+-]+[;,]/i;

const issue = (
  path: string,
  rule: string,
  message: string,
  severity: Issue['severity'] = 'error',
): Issue => ({ path, rule, message, severity });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const sameKeys = (value: Record<string, unknown>, keys: readonly string[]) => {
  const actual = Object.keys(value);
  const missing = keys.filter((key) => !actual.includes(key));
  const extra = actual.filter((key) => !keys.includes(key));
  return { missing, extra };
};

const keyIssues = (
  value: Record<string, unknown>,
  keys: readonly string[],
  path: string,
): Issue[] => {
  const { missing, extra } = sameKeys(value, keys);
  const found: Issue[] = [];
  for (const key of missing) {
    found.push(issue(`${path}/${key}`, 'S01', `The key "${key}" is missing.`));
  }
  for (const key of extra) {
    found.push(
      issue(`${path}/${key}`, 'S01', `The key "${key}" is not allowed here.`),
    );
  }
  return found;
};

const checkItems = (value: unknown, path: string): Issue[] => {
  if (!Array.isArray(value)) {
    return [issue(path, 'S01', '"items" must be an array.')];
  }
  const found: Issue[] = [];
  value.forEach((item, index) => {
    const itemPath = `${path}/${index}`;
    if (!isRecord(item)) {
      found.push(issue(itemPath, 'S01', 'Each item must be an object.'));
      return;
    }
    found.push(...keyIssues(item, ITEM_FIELDS, itemPath));
    for (const field of ITEM_FIELDS) {
      if (field in item && typeof item[field] !== 'string') {
        found.push(
          issue(`${itemPath}/${field}`, 'S01', `"${field}" must be a string.`),
        );
      }
    }
  });
  return found;
};

export const checkShape = (
  value: unknown,
  form: 'wire' | 'stored',
): Issue[] => {
  if (!isRecord(value)) {
    return [issue('', 'S01', 'The document must be a JSON object.')];
  }
  const found: Issue[] = [];
  found.push(
    ...keyIssues(
      value,
      form === 'wire' ? ROOT_WIRE_FIELDS : ROOT_STORED_FIELDS,
      '',
    ),
  );
  for (const key of ['subject', 'preheader', 'rationale']) {
    if (key in value && typeof value[key] !== 'string') {
      found.push(issue(`/${key}`, 'S01', `"${key}" must be a string.`));
    }
  }
  if (form === 'stored') {
    if ('schemaVersion' in value && value.schemaVersion !== 1) {
      found.push(issue('/schemaVersion', 'S01', '"schemaVersion" must be 1.'));
    }
    if (
      'type' in value &&
      !(EMAIL_TYPES as readonly unknown[]).includes(value.type)
    ) {
      found.push(
        issue('/type', 'S01', '"type" must be one of the 19 email types.'),
      );
    }
    if ('variables' in value) {
      if (!Array.isArray(value.variables)) {
        found.push(issue('/variables', 'S01', '"variables" must be an array.'));
      } else {
        value.variables.forEach((entry, index) => {
          const path = `/variables/${index}`;
          if (
            !isRecord(entry) ||
            typeof entry.key !== 'string' ||
            (entry.type !== 'string' && entry.type !== 'number') ||
            Object.keys(entry).some(
              (key) => !['key', 'type', 'fallbackValue'].includes(key),
            ) ||
            ('fallbackValue' in entry &&
              typeof entry.fallbackValue !== 'string' &&
              typeof entry.fallbackValue !== 'number')
          ) {
            found.push(
              issue(
                path,
                'S01',
                'A variable must be { key, type, fallbackValue? }.',
              ),
            );
          }
        });
      }
    }
  }
  if (!('blocks' in value)) {
    return found;
  }
  if (!Array.isArray(value.blocks)) {
    found.push(issue('/blocks', 'S01', '"blocks" must be an array.'));
    return found;
  }
  value.blocks.forEach((block, index) => {
    const path = `/blocks/${index}`;
    if (!isRecord(block)) {
      found.push(issue(path, 'S01', 'Each block must be an object.'));
      return;
    }
    if (!(BLOCK_TYPES as readonly unknown[]).includes(block.type)) {
      found.push(
        issue(
          `${path}/type`,
          'S01',
          'The block type is not one of the 12 types.',
        ),
      );
      return;
    }
    const type = block.type as BlockType;
    const keys =
      form === 'wire' ? WIRE_FIELDS : ['type', 'why', ...BLOCK_FIELDS[type]];
    found.push(...keyIssues(block, keys, path));
    for (const key of keys) {
      if (key === 'items') {
        if (key in block) {
          found.push(...checkItems(block.items, `${path}/items`));
        }
      } else if (key in block && typeof block[key] !== 'string') {
        found.push(
          issue(`${path}/${key}`, 'S01', `"${key}" must be a string.`),
        );
      }
    }
    if (
      'align' in block &&
      block.align !== 'left' &&
      block.align !== 'center'
    ) {
      found.push(
        issue(`${path}/align`, 'S01', '"align" must be "left" or "center".'),
      );
    }
  });
  return found;
};

const parseJson = (text: string): ParseResult<unknown> => {
  try {
    return { value: JSON.parse(text) as unknown, issues: [] };
  } catch (error) {
    return {
      value: undefined,
      issues: [
        issue(
          '',
          'S01',
          `The JSON does not parse: ${(error as Error).message}`,
        ),
      ],
    };
  }
};

export const parseWireAst = (text: string): ParseResult<WireAst> => {
  const parsed = parseJson(text);
  if (parsed.value === undefined) {
    return { value: undefined, issues: parsed.issues };
  }
  const issues = checkShape(parsed.value, 'wire');
  return {
    value: issues.length === 0 ? (parsed.value as WireAst) : undefined,
    issues,
  };
};

export const parseEmailAst = (text: string): ParseResult<EmailAst> => {
  const parsed = parseJson(text);
  if (parsed.value === undefined) {
    return { value: undefined, issues: parsed.issues };
  }
  const issues = checkShape(parsed.value, 'stored');
  return {
    value: issues.length === 0 ? (parsed.value as EmailAst) : undefined,
    issues,
  };
};

const field = (block: Block, name: string): unknown =>
  (block as unknown as Record<string, unknown>)[name];

export const schemaChecks = (ast: EmailAst): Issue[] => {
  const found = checkShape(ast, 'stored');
  if (found.length > 0) {
    return found;
  }
  ast.blocks.forEach((block, index) => {
    const path = `/blocks/${index}`;
    const variant = field(block, 'variant');
    const allowed = BLOCK_VARIANTS[block.type];
    if (
      typeof variant === 'string' &&
      !(allowed as readonly string[]).includes(variant)
    ) {
      found.push(
        issue(
          `${path}/variant`,
          'S02',
          `A ${block.type} block needs a variant of: ${allowed.join(', ')}.`,
        ),
      );
    }
    const rules = FIELD_RULES[block.type];
    for (const [name, rule] of Object.entries(rules)) {
      if (rule?.need === 'req' && field(block, name) === '') {
        found.push(
          issue(
            `${path}/${name}`,
            'S03',
            `A ${block.type} block needs a non-empty "${name}".`,
          ),
        );
      }
    }
    const items = field(block, 'items');
    const spec = itemSpec(block.type, String(variant ?? 'none'));
    if (Array.isArray(items) && spec) {
      if (items.length < spec.min || items.length > spec.max) {
        found.push(
          issue(
            `${path}/items`,
            'S04',
            `A ${block.type} block needs ${spec.min} to ${spec.max} items.`,
          ),
        );
      }
      (items as Item[]).forEach((item, itemIndex) => {
        for (const [name, rule] of Object.entries(spec.fields)) {
          if (rule?.need === 'req' && item[name as keyof Item] === '') {
            found.push(
              issue(
                `${path}/items/${itemIndex}/${name}`,
                'S04',
                `Each item needs a non-empty "${name}".`,
              ),
            );
          }
        }
        if (block.type === 'columns' && item.href !== '' && item.title === '') {
          found.push(
            issue(
              `${path}/items/${itemIndex}/title`,
              'S04',
              'A card with a link needs a title for the link text.',
            ),
          );
        }
      });
    }
  });
  return found;
};

const urlIssues = (
  result: UrlCheck,
  path: string,
  rule: 'A06' | 'A07',
): Issue[] => {
  if (!result.ok) {
    return [issue(path, rule, result.reason)];
  }
  return result.warnings.map((warning) =>
    warning === 'idn'
      ? issue(
          path,
          rule,
          'The host is an encoded international name (xn--); check that it is the right site.',
          'warn',
        )
      : issue(
          path,
          'A12',
          `domain_mismatch: the host "${result.host}" is approved but is not the brand host.`,
          'warn',
        ),
  );
};

const inlineAllowed = (block: Block, name: string): boolean =>
  (INLINE_FIELDS[block.type] ?? []).includes(name);

export const astChecks = (ast: EmailAst, ctx: AstContext): Issue[] => {
  const found: Issue[] = [];
  const policy: LinkPolicy = linkPolicy(ctx.brand, ctx.approvedDomains);

  if (
    ast.blocks.length < TOP_LIMITS.blocks.min ||
    ast.blocks.length > TOP_LIMITS.blocks.max
  ) {
    found.push(
      issue(
        '/blocks',
        'A01',
        `An email needs ${TOP_LIMITS.blocks.min} to ${TOP_LIMITS.blocks.max} blocks.`,
      ),
    );
  }
  const headers = ast.blocks.filter((block) => block.type === 'header').length;
  const footers = ast.blocks.filter((block) => block.type === 'footer').length;
  if (headers !== 1 || ast.blocks[0]?.type !== 'header') {
    found.push(
      issue(
        '/blocks',
        'A02',
        'The email needs exactly one header, at index 0.',
      ),
    );
  }
  if (footers !== 1 || ast.blocks[ast.blocks.length - 1]?.type !== 'footer') {
    found.push(
      issue(
        '/blocks',
        'A02',
        'The email needs exactly one footer, at the last index.',
      ),
    );
  }
  const heroes = ast.blocks
    .map((block, index) => (block.type === 'hero' ? index : -1))
    .filter((index) => index !== -1);
  if (heroes.length > 1 || (heroes.length === 1 && heroes[0] !== 1)) {
    found.push(
      issue('/blocks', 'A03', 'At most one hero is allowed, at index 1.'),
    );
  }

  const lengthCheck = (path: string, value: string, max: number, min = 0) => {
    if (value.length > max || value.length < min) {
      found.push(
        issue(
          path,
          'A04',
          min > 0
            ? `This text needs ${min} to ${max} characters.`
            : `This text has more than ${max} characters.`,
        ),
      );
    }
  };
  lengthCheck(
    '/subject',
    ast.subject,
    TOP_LIMITS.subject.max,
    TOP_LIMITS.subject.min,
  );
  if (/[\r\n]/.test(ast.subject)) {
    found.push(
      issue('/subject', 'A04', 'The subject must not have a line break.'),
    );
  }
  lengthCheck(
    '/preheader',
    ast.preheader,
    TOP_LIMITS.preheader.max,
    TOP_LIMITS.preheader.min,
  );
  lengthCheck(
    '/rationale',
    ast.rationale,
    TOP_LIMITS.rationale.max,
    TOP_LIMITS.rationale.min,
  );

  ast.blocks.forEach((block, index) => {
    const path = `/blocks/${index}`;
    lengthCheck(
      `${path}/why`,
      block.why,
      TOP_LIMITS.why.max,
      TOP_LIMITS.why.min,
    );
    if (!isValidWhy(block.why, ctx)) {
      found.push(
        issue(
          `${path}/why`,
          'A05',
          '"why" must be "R<nn>: <reason>" with rule ids R01 to R48 that apply to this email.',
          'warn',
        ),
      );
    }
    for (const [name, rule] of Object.entries(FIELD_RULES[block.type])) {
      const value = field(block, name);
      if (typeof value === 'string' && rule) {
        lengthCheck(`${path}/${name}`, value, rule.max);
      }
    }
    const items = field(block, 'items');
    const spec = itemSpec(
      block.type,
      String(field(block, 'variant') ?? 'none'),
    );
    if (Array.isArray(items) && spec) {
      (items as Item[]).forEach((item, itemIndex) => {
        for (const [name, rule] of Object.entries(spec.fields)) {
          if (rule) {
            lengthCheck(
              `${path}/items/${itemIndex}/${name}`,
              item[name as keyof Item],
              rule.max,
            );
          }
        }
      });
    }

    const footer = block.type === 'footer';
    const href = field(block, 'href');
    if (typeof href === 'string' && href !== '') {
      found.push(
        ...urlIssues(checkHref(href, policy, footer), `${path}/href`, 'A06'),
      );
    }
    const src = field(block, 'src');
    if (typeof src === 'string' && src !== '') {
      found.push(...urlIssues(checkSrc(src, policy), `${path}/src`, 'A07'));
      const alt = field(block, 'alt');
      if (alt === '') {
        found.push(issue(`${path}/alt`, 'A08', 'An image needs alt text.'));
      }
    }
    if (Array.isArray(items)) {
      (items as Item[]).forEach((item, itemIndex) => {
        const itemPath = `${path}/items/${itemIndex}`;
        if (item.href !== '') {
          found.push(
            ...urlIssues(
              checkHref(item.href, policy, footer),
              `${itemPath}/href`,
              'A06',
            ),
          );
        }
        if (item.src !== '') {
          found.push(
            ...urlIssues(checkSrc(item.src, policy), `${itemPath}/src`, 'A07'),
          );
          if (item.alt === '') {
            found.push(
              issue(`${itemPath}/alt`, 'A08', 'An image needs alt text.'),
            );
          }
        }
      });
    }

    const inlineTargets: Array<[string, string, boolean]> = [];
    for (const name of ['title', 'text', 'note', 'alt']) {
      const value = field(block, name);
      if (typeof value === 'string') {
        inlineTargets.push([
          `${path}/${name}`,
          value,
          inlineAllowed(block, name),
        ]);
      }
    }
    if (Array.isArray(items)) {
      (items as Item[]).forEach((item, itemIndex) => {
        inlineTargets.push([
          `${path}/items/${itemIndex}/text`,
          item.text,
          inlineAllowed(block, 'items.text'),
        ]);
        inlineTargets.push([
          `${path}/items/${itemIndex}/title`,
          item.title,
          false,
        ]);
      });
    }
    for (const [targetPath, value, allowed] of inlineTargets) {
      if (!allowed) {
        if (hasInlineMarks(value)) {
          found.push(
            issue(
              targetPath,
              'A10',
              'Inline marks are not allowed in this field.',
            ),
          );
        }
        continue;
      }
      const parsed = parseInline(value);
      for (const error of parsed.errors) {
        found.push(issue(targetPath, 'A10', error));
      }
      for (const segment of parsed.segments) {
        if (segment.kind === 'link') {
          const result = checkHref(segment.href, policy, false);
          if (!result.ok) {
            found.push(
              issue(targetPath, 'A10', `Inline link: ${result.reason}`),
            );
          } else {
            found.push(
              ...urlIssues(result, targetPath, 'A06').filter(
                (entry) => entry.severity === 'warn',
              ),
            );
          }
        }
      }
    }
  });

  for (const entry of collectStrings(ast)) {
    if (UNSAFE_TEXT.test(entry.value)) {
      found.push(
        issue(
          entry.path,
          'A11',
          'Text must not contain an HTML tag, javascript:, vbscript:, or a data: URL.',
        ),
      );
    }
    if (!entry.variables) {
      if (/\{\{|\}\}/.test(entry.value)) {
        found.push(
          issue(entry.path, 'A09', 'This field cannot hold a variable.'),
        );
      }
      continue;
    }
    if (hasStrayBraces(entry.value)) {
      found.push(
        issue(
          entry.path,
          'A09',
          'Each "{{" or "}}" must be part of a {{{key}}} variable.',
        ),
      );
    }
    for (const key of findPlaceholders(entry.value)) {
      if (!isValidKey(key)) {
        found.push(
          issue(entry.path, 'A09', `The variable key "${key}" is not valid.`),
        );
      } else if (isReserved(key)) {
        found.push(
          issue(entry.path, 'A09', `The variable name "${key}" is reserved.`),
        );
      }
    }
    const sentences = entry.value.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      if (isSecretRequest(sentence, SECRET_REQUEST_PATTERN)) {
        found.push(
          issue(
            entry.path,
            'A13',
            'The copy must not ask the reader to send a password, code, or card data.',
          ),
        );
      }
    }
  }

  if (ast.variables.length > MAX_VARIABLES) {
    found.push(
      issue(
        '/variables',
        'A09',
        `At most ${MAX_VARIABLES} variables are allowed.`,
      ),
    );
  }
  ast.variables.forEach((variable, index) => {
    if (!isValidKey(variable.key)) {
      found.push(
        issue(
          `/variables/${index}/key`,
          'A09',
          `The variable key "${variable.key}" is not valid.`,
        ),
      );
    } else if (isReserved(variable.key)) {
      found.push(
        issue(
          `/variables/${index}/key`,
          'A09',
          `The variable name "${variable.key}" is reserved.`,
        ),
      );
    }
  });

  if (ctx.brand) {
    for (const [name, leaf] of Object.entries(ctx.brand.colors)) {
      if (!HEX_COLOR.test(leaf.value)) {
        found.push(
          issue(
            `/brandKit/colors/${name}`,
            'A14',
            `The brand colour "${name}" is not #RRGGBB; the neutral colour is used.`,
            'warn',
          ),
        );
      }
    }
  }
  return found;
};

export const errorCount = (issues: Issue[]): number =>
  issues.filter((entry) => entry.severity === 'error').length;

export const validateAst = (ast: EmailAst, ctx: AstContext): Issue[] => {
  const schema = schemaChecks(ast);
  if (errorCount(schema) > 0) {
    return schema;
  }
  return [...schema, ...astChecks(ast, ctx), ...checkDesign(ast, ctx)];
};
