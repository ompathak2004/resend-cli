import { stripInline } from '../ast/inline';
import { PLACEHOLDER_PATTERN } from '../ast/variables';
import type { CheckStatus } from '../design/rubric';
import { buildTree } from '../render/components';
import { type ResolvedTheme, resolveTheme } from '../render/theme';
import { toText } from '../render/to-text';
import { walkStrings } from '../render/tree';
import type { BrandKit, EmailAst, Item } from '../types';
import {
  LINT_RULES,
  type LintContext,
  type LintFix,
  type LintIssue,
  type LintRule,
  type LintSeverity,
} from './rules';
import {
  ancestors,
  classesOf,
  type HtmlNode,
  normalizeText,
  scanHtml,
  textOf,
} from './scan';

export interface LintResult {
  id: string;
  severity: LintSeverity;
  title: string;
  fix: LintFix;
  status: CheckStatus;
  fixedByCode: boolean;
  detail: string;
  issues: LintIssue[];
}

export interface LintOptions {
  markedHtml?: string;
  text?: string;
  legalClass?: 'transactional' | 'marketing';
  structural?: boolean;
}

const TEXT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'a']);

export const imagesOff = (html: string): string =>
  html.replace(/<img\b[^>]*>/gi, (tag) => {
    const match = /\salt="([^"]*)"/i.exec(tag);
    return match ? match[1] : '';
  });

export const stripStyles = (html: string): string =>
  html.replace(/<style[\s\S]*?<\/style>/gi, '');

export const visibleText = (html: string): string => {
  const scan = scanHtml(html);
  const body = scan.nodes.find((node) => node.name === 'body') ?? scan.root;
  return normalizeText(textOf(body));
};

export const copyStrings = (ast: EmailAst): string[] => {
  const strings: string[] = [];
  for (const block of ast.blocks) {
    switch (block.type) {
      case 'hero':
        strings.push(block.title, block.text);
        break;
      case 'heading':
      case 'text':
        strings.push(stripInline(block.text));
        break;
      case 'button':
        strings.push(block.text);
        break;
      case 'code':
        strings.push(block.text);
        break;
      case 'list':
        for (const item of block.items as Item[]) {
          strings.push(stripInline(item.title), stripInline(item.text));
        }
        break;
      case 'callout':
        strings.push(block.title, stripInline(block.text));
        break;
      default:
        break;
    }
  }
  return strings.map(normalizeText).filter((value) => value !== '');
};

const primaryAnchors = (nodes: HtmlNode[], primary: string): HtmlNode[] =>
  nodes.filter((node) => {
    if (node.name !== 'a') {
      return false;
    }
    const table = ancestors(node).find(
      (entry) => entry.name === 'table' && classesOf(entry).includes('em-btn'),
    );
    return (
      table !== undefined &&
      (node.style['background-color'] ?? '').toUpperCase() ===
        primary.toUpperCase()
    );
  });

const legalClassOf = (ast: EmailAst): 'transactional' | 'marketing' => {
  const footer = ast.blocks.find((block) => block.type === 'footer');
  return footer?.type === 'footer' && footer.variant === 'marketing'
    ? 'marketing'
    : 'transactional';
};

const toResult = (
  rule: Pick<LintRule, 'id' | 'severity' | 'title' | 'fix'>,
  issues: LintIssue[],
  fixedByCode = false,
  extraDetail = '',
): LintResult => {
  let status: CheckStatus = 'pass';
  if (issues.some((entry) => entry.severity === 'error')) {
    status = 'fail';
  } else if (issues.some((entry) => entry.severity === 'warn')) {
    status = 'warn';
  } else if (issues.length > 0) {
    status = rule.severity === 'manual' ? 'manual' : 'pass';
  }
  const detail = [extraDetail, ...issues.map((entry) => entry.detail)]
    .filter((line) => line !== '')
    .join(' ');
  return {
    id: rule.id,
    severity: rule.severity,
    title: rule.title,
    fix: rule.fix,
    status,
    fixedByCode,
    detail,
    issues,
  };
};

const issueSeverity = (
  rule: LintRule,
  override?: LintIssue['severity'],
): LintIssue['severity'] => {
  if (override) {
    return override;
  }
  if (rule.severity === 'manual') {
    return 'info';
  }
  return rule.severity;
};

const buildContext = (
  html: string,
  scanSource: string,
  ast: EmailAst,
  resolved: ResolvedTheme,
  text: string,
  legalClass: 'transactional' | 'marketing',
  expected: number | null,
): LintContext => {
  const scan = scanHtml(scanSource);
  return {
    html,
    bytes: new TextEncoder().encode(html).length,
    scan,
    ast,
    theme: resolved.theme,
    text,
    legalClass,
    declared: ast.variables.map((variable) => variable.key),
    expectedPlaceholders: expected,
    primaryAnchors: primaryAnchors(scan.nodes, resolved.theme.primary),
    imagesOffText: visibleText(imagesOff(scanSource)),
  };
};

const runRules = (ctx: LintContext): LintIssue[][] =>
  LINT_RULES.map((rule) =>
    rule.check(ctx).map((entry) => ({
      id: rule.id,
      severity: issueSeverity(rule, entry.severity),
      detail: entry.detail,
      ...(entry.blockIndex === undefined
        ? {}
        : { blockIndex: entry.blockIndex }),
    })),
  );

export const runLint = (
  html: string,
  ast: EmailAst,
  brand?: BrandKit,
  theme?: ResolvedTheme,
  options: LintOptions = {},
): LintResult[] => {
  const resolved = theme ?? resolveTheme(brand);
  const scanSource = options.markedHtml ?? html;
  const scan = scanHtml(scanSource);
  if (scan.error !== null) {
    return [
      toResult(
        {
          id: 'SCAN',
          severity: 'error',
          title: 'HTML scans as balanced tags',
          fix: 'guard',
        },
        [{ id: 'SCAN', severity: 'error', detail: scan.error }],
      ),
    ];
  }
  const text = options.text ?? toText(html);
  const legalClass = options.legalClass ?? legalClassOf(ast);
  let expected = 0;
  walkStrings(buildTree(ast, brand, { resolved }), (value) => {
    expected += Array.from(value.matchAll(PLACEHOLDER_PATTERN)).length;
  });
  const ctx = buildContext(
    html,
    scanSource,
    ast,
    resolved,
    text,
    legalClass,
    expected,
  );
  const perRule = runRules(ctx);
  const results = LINT_RULES.map((rule, index) => {
    const codeFixes = resolved.fixes.filter((fix) => fix.id === rule.id);
    const detail = codeFixes
      .map((fix) => `${fix.message} (${fix.field}: ${fix.from} -> ${fix.to})`)
      .join(' ');
    return toResult(rule, perRule[index], codeFixes.length > 0, detail);
  });
  if (options.structural === false) {
    return results;
  }

  const imageIssues: LintIssue[] = [];
  const offText = ctx.imagesOffText;
  for (const copy of copyStrings(ast)) {
    if (!offText.includes(copy)) {
      imageIssues.push({
        id: 'IMG',
        severity: 'error',
        detail: `With images off, "${copy.slice(0, 40)}" is missing.`,
      });
    }
  }
  const name = normalizeText(resolved.theme.name).toLowerCase();
  if (
    !offText
      .toLowerCase()
      .slice(0, 300 + name.length)
      .includes(name)
  ) {
    imageIssues.push({
      id: 'IMG',
      severity: 'error',
      detail:
        'With images off, the brand name is not in the first 300 characters.',
    });
  }
  const offScan = scanHtml(imagesOff(scanSource));
  for (const node of offScan.nodes) {
    if (node.name === 'a' && normalizeText(textOf(node)) === '') {
      imageIssues.push({
        id: 'IMG',
        severity: 'error',
        detail: 'With images off, a link has no visible text.',
      });
    }
  }
  results.push(
    toResult(
      {
        id: 'IMG',
        severity: 'error',
        title: 'Images-off test (5.8)',
        fix: 'guard',
      },
      imageIssues,
    ),
  );

  const colourIssues: LintIssue[] = [];
  for (const node of ctx.scan.nodes) {
    const wrapper =
      node.name === 'table' &&
      (node.attrs['data-b'] !== undefined ||
        (options.markedHtml === undefined &&
          classesOf(node).includes('em-bg')));
    if (wrapper && !('background-color' in node.style)) {
      colourIssues.push({
        id: 'R45',
        severity: 'error',
        detail: 'A block table has no background-color.',
      });
    }
    const ownText = node.children.some(
      (child) => typeof child === 'string' && normalizeText(child) !== '',
    );
    if (
      (TEXT_TAGS.has(node.name) || (node.name === 'td' && ownText)) &&
      ownText &&
      !('color' in node.style)
    ) {
      const inherits =
        node.name === 'a'
          ? false
          : ancestors(node).some(
              (entry) => TEXT_TAGS.has(entry.name) && 'color' in entry.style,
            );
      if (!inherits) {
        colourIssues.push({
          id: 'R45',
          severity: 'error',
          detail: `A <${node.name}> with text has no color.`,
        });
      }
    }
  }
  results.push(
    toResult(
      {
        id: 'R45',
        severity: 'error',
        title: 'Explicit colours on each cell',
        fix: 'guard',
      },
      colourIssues,
    ),
  );

  const stripped = stripStyles(html);
  const strippedCtx = buildContext(
    stripped,
    stripStyles(scanSource),
    ast,
    resolved,
    text,
    legalClass,
    expected,
  );
  const strippedIssues = runRules(strippedCtx)
    .flat()
    .filter((entry) => entry.severity === 'error')
    .map((entry) => ({
      ...entry,
      id: 'CSS',
      detail: `${entry.id}: ${entry.detail}`,
    }));
  results.push(
    toResult(
      {
        id: 'CSS',
        severity: 'error',
        title: 'Style-removed test (5.9)',
        fix: 'guard',
      },
      strippedIssues,
    ),
  );

  return results;
};

export const lintIssues = (results: LintResult[]): LintIssue[] =>
  results.flatMap((result) => result.issues);

export const lintErrors = (results: LintResult[]): LintIssue[] =>
  lintIssues(results).filter((entry) => entry.severity === 'error');
