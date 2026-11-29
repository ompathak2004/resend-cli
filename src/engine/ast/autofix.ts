import { EXTRA_BLOCK_WHY, matchSlots, RECIPES } from '../design/recipes';
import { findRule, ruleApplies } from '../design/rules';
import type {
  AutoFix,
  Block,
  EmailAst,
  HeadingBlock,
  Issue,
  Item,
  TemplateVariable,
} from '../types';
import { parseInline } from './inline';
import { type LinkPolicy, linkPolicy, upgradeHttp } from './links';
import {
  BLOCK_FIELDS,
  type ContentField,
  ITEM_FIELDS,
  itemSpec,
  TOP_LIMITS,
} from './schema';
import type { AstContext, FixResult } from './types';
import {
  collectUsedKeys,
  implicitVariableKeys,
  isReserved,
  isValidKey,
  normalizePlaceholders,
  RENAMED_RESERVED,
} from './variables';

export const WHY_PATTERN = /^R\d{2}(,R\d{2})*: \S.{2,}$/;

export const FALLBACK_NOTES: Record<string, string> = {
  en: 'If the button does not work, copy this link into your browser:',
};

const isControl = (code: number): boolean =>
  code <= 8 ||
  code === 11 ||
  code === 12 ||
  (code >= 14 && code <= 31) ||
  code === 127;

const removeControl = (value: string): string =>
  Array.from(value)
    .filter((char) => !isControl(char.charCodeAt(0)))
    .join('');

export const cleanString = (value: string): string =>
  removeControl(value)

    .replace(/[\r\n\t]+/g, ' ')
    .trim();

export const cutAtWord = (value: string, max: number): string => {
  if (value.length <= max) {
    return value;
  }
  const slice = value.slice(0, max + 1);
  const space = slice.lastIndexOf(' ');
  return (space > 0 ? slice.slice(0, space) : value.slice(0, max)).trimEnd();
};

export const isValidWhy = (
  why: string,
  ctx: Pick<AstContext, 'type' | 'legalClass'>,
): boolean => {
  if (why.length > TOP_LIMITS.why.max || !WHY_PATTERN.test(why)) {
    return false;
  }
  const ids = why.slice(0, why.indexOf(':')).split(',');
  return ids.every((id) => {
    const rule = findRule(id);
    return rule !== undefined && ruleApplies(rule, ctx.type, ctx.legalClass);
  });
};

const languageNote = (language: string): string =>
  FALLBACK_NOTES[language.slice(0, 2).toLowerCase()] ?? FALLBACK_NOTES.en;

type Record_ = Record<string, unknown>;

const clone = (ast: EmailAst): EmailAst =>
  JSON.parse(JSON.stringify(ast)) as EmailAst;

const stringFields: ContentField[] = [
  'title',
  'text',
  'note',
  'href',
  'src',
  'alt',
];

export const autofix = (
  input: EmailAst,
  ctx: AstContext,
): FixResult<EmailAst> => {
  const ast = clone(input);
  const fixes: AutoFix[] = [];
  const issues: Issue[] = [];
  const policy: LinkPolicy = linkPolicy(ctx.brand, ctx.approvedDomains);
  const fix = (path: string, rule: string, message: string) => {
    fixes.push({ path, rule, message });
  };

  ast.blocks.forEach((block, index) => {
    const record = block as unknown as Record_;
    const allowed = BLOCK_FIELDS[block.type];
    if (!allowed) {
      return;
    }
    for (const key of Object.keys(record)) {
      if (key === 'type' || key === 'why') {
        continue;
      }
      if (!(allowed as readonly string[]).includes(key)) {
        const value = record[key];
        const neutral =
          value === '' ||
          value === 'none' ||
          (key === 'align' && value === 'left') ||
          (Array.isArray(value) && value.length === 0);
        delete record[key];
        if (!neutral) {
          fix(
            `/blocks/${index}/${key}`,
            'F08',
            `Removed "${key}", which a ${block.type} block does not use.`,
          );
        }
      }
    }
    const items = record.items;
    const spec = itemSpec(block.type, String(record.variant ?? 'none'));
    if (Array.isArray(items) && spec) {
      items.forEach((item: Item, itemIndex: number) => {
        for (const field of ITEM_FIELDS) {
          if (!spec.fields[field] && item[field] !== '') {
            item[field] = '';
            fix(
              `/blocks/${index}/items/${itemIndex}/${field}`,
              'F08',
              `Cleared "${field}", which this item does not use.`,
            );
          }
        }
      });
    }
  });

  const eachString = (
    apply: (value: string, path: string, variables: boolean) => string,
  ) => {
    ast.subject = apply(ast.subject, '/subject', true);
    ast.preheader = apply(ast.preheader, '/preheader', true);
    ast.rationale = apply(ast.rationale, '/rationale', false);
    ast.blocks.forEach((block, index) => {
      const record = block as unknown as Record_;
      if (typeof record.why === 'string') {
        record.why = apply(record.why, `/blocks/${index}/why`, false);
      }
      for (const field of stringFields) {
        if (typeof record[field] === 'string') {
          record[field] = apply(
            record[field] as string,
            `/blocks/${index}/${field}`,
            true,
          );
        }
      }
      if (Array.isArray(record.items)) {
        (record.items as Item[]).forEach((item, itemIndex) => {
          for (const field of ITEM_FIELDS) {
            if (typeof item[field] === 'string') {
              item[field] = apply(
                item[field],
                `/blocks/${index}/items/${itemIndex}/${field}`,
                true,
              );
            }
          }
        });
      }
    });
  };

  eachString((value, path) => {
    const next = cleanString(value);
    if (next !== value) {
      fix(
        path,
        'F01',
        'Trimmed the text and removed line breaks, tabs, or control characters.',
      );
    }
    return next;
  });

  eachString((value, path, variables) => {
    if (!variables) {
      return value;
    }
    const normalized = normalizePlaceholders(value);
    for (const rule of normalized.rules) {
      const messages = {
        F03: 'Rewrote a variable to the {{{key}}} form.',
        F04: 'Replaced invalid characters in a variable key with "_".',
        F05: 'Renamed a reserved variable to its lower-case form.',
      };
      fix(path, rule, messages[rule]);
    }
    return normalized.text;
  });

  const limits: Array<['preheader' | 'rationale', number]> = [
    ['preheader', TOP_LIMITS.preheader.max],
    ['rationale', TOP_LIMITS.rationale.max],
  ];
  for (const [field, max] of limits) {
    if (ast[field].length > max) {
      ast[field] = cutAtWord(ast[field], max);
      fix(`/${field}`, 'F02', `Cut "${field}" to ${max} characters.`);
    }
  }
  ast.blocks.forEach((block, index) => {
    if (block.why.length > TOP_LIMITS.why.max) {
      block.why = cutAtWord(block.why, TOP_LIMITS.why.max);
      fix(
        `/blocks/${index}/why`,
        'F02',
        `Cut "why" to ${TOP_LIMITS.why.max} characters.`,
      );
    }
  });

  const headers = ast.blocks.filter((block) => block.type === 'header');
  const footers = ast.blocks.filter((block) => block.type === 'footer');
  const headerOk =
    headers.length <= 1 &&
    (headers.length === 0 || ast.blocks[0].type === 'header');
  const footerOk =
    footers.length <= 1 &&
    (footers.length === 0 ||
      ast.blocks[ast.blocks.length - 1].type === 'footer');
  if (!headerOk || !footerOk) {
    const middle = ast.blocks.filter(
      (block) => block.type !== 'header' && block.type !== 'footer',
    );
    ast.blocks = [
      ...(headers.length > 0 ? [headers[0]] : []),
      ...middle,
      ...(footers.length > 0 ? [footers[footers.length - 1]] : []),
    ];
    fix(
      '/blocks',
      'F10',
      'Moved the header to the start and the footer to the end, and removed duplicates.',
    );
  }

  ast.blocks.forEach((block, index) => {
    if (block.type === 'footer' && block.variant !== ctx.legalClass) {
      block.variant = ctx.legalClass;
      fix(
        `/blocks/${index}/variant`,
        'F11',
        `Set the footer variant to "${ctx.legalClass}".`,
      );
    }
  });

  let removed = true;
  while (removed) {
    removed = false;
    for (let index = 0; index < ast.blocks.length; index += 1) {
      const block = ast.blocks[index];
      const previous = ast.blocks[index - 1];
      const empty =
        (block.type === 'text' && block.text === '') ||
        (block.type === 'list' &&
          Array.isArray(block.items) &&
          block.items.length === 0) ||
        (block.type === 'divider' &&
          (index === 0 ||
            index === ast.blocks.length - 1 ||
            previous?.type === 'divider'));
      if (empty) {
        ast.blocks.splice(index, 1);
        fix(
          `/blocks/${index}`,
          'F12',
          `Deleted an empty or misplaced ${block.type} block.`,
        );
        removed = true;
        break;
      }
    }
  }

  const recipe = RECIPES[ctx.type];
  if (recipe?.primaryAction.fallbackUrl) {
    ast.blocks.forEach((block, index) => {
      if (
        block.type === 'button' &&
        block.variant === 'primary' &&
        block.note === ''
      ) {
        block.note = languageNote(ctx.language);
        issues.push({
          path: `/blocks/${index}/note`,
          rule: 'R21',
          message:
            'The raw-link caption was empty; code inserted the default sentence.',
          severity: 'warn',
        });
        fix(
          `/blocks/${index}/note`,
          'F09',
          'Set the default caption above the raw link.',
        );
      }
    });
  }

  const upgrade = (value: string, path: string, footer: boolean): string => {
    const next = upgradeHttp(value, policy, footer);
    if (next !== null) {
      fix(path, 'F13', 'Changed http:// to https://.');
      return next;
    }
    return value;
  };
  const upgradeInline = (value: string, path: string): string => {
    const { segments } = parseInline(value);
    let next = value;
    for (const segment of segments) {
      if (segment.kind === 'link') {
        const upgraded = upgradeHttp(segment.href, policy, false);
        if (upgraded !== null) {
          next = next.replace(`](${segment.href})`, `](${upgraded})`);
          fix(path, 'F13', 'Changed http:// to https://.');
        }
      }
    }
    return next;
  };
  ast.blocks.forEach((block, index) => {
    const record = block as unknown as Record_;
    const footer = block.type === 'footer';
    for (const field of ['href', 'src'] as const) {
      if (typeof record[field] === 'string') {
        record[field] = upgrade(
          record[field] as string,
          `/blocks/${index}/${field}`,
          footer,
        );
      }
    }
    if (
      typeof record.text === 'string' &&
      ['text', 'callout', 'footer'].includes(block.type)
    ) {
      record.text = upgradeInline(
        record.text as string,
        `/blocks/${index}/text`,
      );
    }
    if (Array.isArray(record.items)) {
      (record.items as Item[]).forEach((item, itemIndex) => {
        const base = `/blocks/${index}/items/${itemIndex}`;
        item.href = upgrade(item.href, `${base}/href`, footer);
        item.src = upgrade(item.src, `${base}/src`, footer);
        if (block.type === 'columns' || block.type === 'list') {
          item.text = upgradeInline(item.text, `${base}/text`);
        }
      });
    }
  });

  if (recipe) {
    const match = matchSlots(
      ast.blocks as Array<Block & { variant?: string }>,
      recipe,
    );
    ast.blocks.forEach((block, index) => {
      if (!isValidWhy(block.why, ctx)) {
        const slotIndex = match.slots[index];
        block.why =
          slotIndex === -1
            ? EXTRA_BLOCK_WHY
            : recipe.slots[slotIndex].defaultWhy;
        fix(
          `/blocks/${index}/why`,
          'A05',
          'Replaced an invalid "why" with the reason of the recipe.',
        );
      }
    });
  }

  const hasHero = ast.blocks.some((block) => block.type === 'hero');
  let previous = hasHero ? 1 : 0;
  ast.blocks.forEach((block, index) => {
    if (block.type !== 'heading' || !/^h[123]$/.test(block.variant)) {
      return;
    }
    const declared = Number(block.variant.slice(1));
    const effective = hasHero && declared === 1 ? 2 : declared;
    let target = effective;
    if (previous === 0) {
      target = 1;
    } else if (effective === 1) {
      target = 2;
    } else if (effective > previous + 1) {
      target = previous + 1;
    }
    if (target !== effective) {
      block.variant = `h${target}` as HeadingBlock['variant'];
      fix(
        `/blocks/${index}/variant`,
        'R42',
        `Changed the heading level to h${target} so the levels stay in order.`,
      );
    }
    previous = target;
  });

  for (const variable of ast.variables) {
    const renamed = RENAMED_RESERVED[variable.key];
    if (renamed) {
      fix(
        '/variables',
        'F05',
        `Renamed the declared variable ${variable.key} to ${renamed}.`,
      );
      variable.key = renamed;
    }
  }

  const implicit = implicitVariableKeys(ctx.brand, ctx.legalClass);
  const used = [...collectUsedKeys(ast), ...implicit].filter(
    (key, index, all) => all.indexOf(key) === index,
  );
  const flagKeys = (ctx.flagVariables ?? []).map((entry) => entry.key);
  const declared = new Map<string, TemplateVariable>();
  for (const variable of ast.variables) {
    if (!declared.has(variable.key)) {
      declared.set(variable.key, variable);
    }
  }
  const next: TemplateVariable[] = [];
  for (const key of used) {
    const existing = declared.get(key);
    if (existing) {
      next.push(existing);
    } else if (implicit.includes(key)) {
      next.push({ key, type: 'string' });
      fix(
        '/variables',
        'F06',
        `Declared "${key}", which the footer prints because the brand kit has no value for it.`,
      );
      issues.push({
        path: '/variables',
        rule: key === 'company_address' ? 'R30' : 'R29',
        message: `The brand kit has no ${key === 'company_address' ? 'postal address' : 'name'}; the footer prints {{{${key}}}} and the sender must fill it.`,
        severity: 'warn',
      });
    } else if (isValidKey(key) && !isReserved(key)) {
      next.push({ key, type: 'string' });
      fix('/variables', 'F06', `Declared the used variable "${key}".`);
      issues.push({
        path: '/variables',
        rule: 'F06',
        message: `The variable "${key}" was used but not declared; code declared it as a string.`,
        severity: 'warn',
      });
    }
  }
  for (const variable of declared.values()) {
    if (used.includes(variable.key)) {
      continue;
    }
    if (flagKeys.includes(variable.key)) {
      next.push(variable);
      issues.push({
        path: '/variables',
        rule: 'F07',
        message: `The variable "${variable.key}" from --var is not used in the email.`,
        severity: 'warn',
      });
    } else {
      fix(
        '/variables',
        'F07',
        `Removed the unused variable "${variable.key}".`,
      );
    }
  }
  ast.variables = next;

  return { value: ast, fixes, issues };
};
