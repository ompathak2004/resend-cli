import {
  isWholeVariable,
  PLACEHOLDER_PATTERN,
  UNSUBSCRIBE_VARIABLE,
} from '../ast/variables';
import { isVagueLabel } from '../design/rubric';
import {
  CLASS_PROPERTIES,
  STYLE_TAG_BUDGET,
  STYLE_TAG_LIMIT,
} from '../render/css';
import {
  DARK_PAIRS,
  endsWithGeneric,
  THEME_PAIRS,
  type Theme,
} from '../render/theme';
import type { EmailAst } from '../types';
import { contrastRatio } from './contrast';
import {
  ancestors,
  blockIndexOf,
  classesOf,
  descendants,
  type HtmlNode,
  isHidden,
  normalizeText,
  paddingOf,
  pxValue,
  type ScanResult,
  textOf,
} from './scan';

export const GMAIL_CLIP_BYTES = 102400;
export const SIZE_WARNING_BYTES = 80000;
export const MAX_LINKS = 30;
export const MIN_VISIBLE_TEXT = 200;
export const MIN_BUTTON_HEIGHT = 44;
export const SHORTENERS = ['bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'ow.ly'];
export const BRAND_TEXT_WINDOW = 300;

export type LintSeverity = 'error' | 'warn' | 'manual';
export type LintFix = 'guard' | 'code' | 'model' | 'user';

export interface LintIssue {
  id: string;
  severity: 'error' | 'warn' | 'info';
  blockIndex?: number;
  detail: string;
}

export interface LintContext {
  html: string;
  bytes: number;
  scan: ScanResult;
  ast: EmailAst;
  theme: Theme;
  text: string;
  legalClass: 'transactional' | 'marketing';
  declared: string[];
  expectedPlaceholders: number | null;
  primaryAnchors: HtmlNode[];
  imagesOffText: string;
}

export interface LintRule {
  id: string;
  severity: LintSeverity;
  title: string;
  fix: LintFix;
  check: (
    ctx: LintContext,
  ) => Array<
    Omit<LintIssue, 'id' | 'severity'> & { severity?: LintIssue['severity'] }
  >;
}

type Found = ReturnType<LintRule['check']>;

const nodesNamed = (ctx: LintContext, ...names: string[]): HtmlNode[] =>
  ctx.scan.nodes.filter((node) => names.includes(node.name));

const at = (node: HtmlNode, detail: string): Found[number] => {
  const blockIndex = blockIndexOf(node);
  return blockIndex === undefined ? { detail } : { detail, blockIndex };
};

const visible = (node: HtmlNode): string => normalizeText(textOf(node));

const styleValues = (
  ctx: LintContext,
): Array<{ node: HtmlNode; key: string; value: string }> =>
  ctx.scan.nodes.flatMap((node) =>
    Object.entries(node.style).map(([key, value]) => ({ node, key, value })),
  );

const compact = (value: string): string =>
  value.replace(/\s+/g, '').toLowerCase();

const findInStyles = (
  ctx: LintContext,
  test: (key: string, value: string) => boolean,
  detail: string,
): Found => {
  const found: Found = [];
  for (const entry of styleValues(ctx)) {
    if (test(entry.key, compact(entry.value))) {
      found.push(at(entry.node, detail));
    }
  }
  return found;
};

const htmlNode = (ctx: LintContext): HtmlNode | undefined =>
  nodesNamed(ctx, 'html')[0];

const anchors = (ctx: LintContext): HtmlNode[] => nodesNamed(ctx, 'a');

const hostOf = (href: string): string | null => {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const hasPropertyFamily = (
  style: Record<string, string>,
  property: string,
): boolean => {
  if (property === 'border' || property === 'padding') {
    return Object.keys(style).some(
      (key) => key === property || key.startsWith(`${property}-`),
    );
  }
  return property in style;
};

export const LINT_RULES: LintRule[] = [
  {
    id: 'L01',
    severity: 'error',
    title:
      'HTML is not clipped by Gmail (industry-measured about 102 KB, not published by Google)',
    fix: 'user',
    check: (ctx) =>
      ctx.bytes > GMAIL_CLIP_BYTES
        ? [{ detail: `${ctx.bytes} bytes; the limit is ${GMAIL_CLIP_BYTES}.` }]
        : [],
  },
  {
    id: 'L02',
    severity: 'warn',
    title: 'Size margin',
    fix: 'user',
    check: (ctx) =>
      ctx.bytes > SIZE_WARNING_BYTES
        ? [
            {
              detail: `${ctx.bytes} bytes; keep it under ${SIZE_WARNING_BYTES}.`,
            },
          ]
        : [],
  },
  {
    id: 'L03',
    severity: 'error',
    title: 'Language is set',
    fix: 'guard',
    check: (ctx) =>
      (htmlNode(ctx)?.attrs.lang ?? '').trim() === ''
        ? [{ detail: '<html> has no lang.' }]
        : [],
  },
  {
    id: 'L04',
    severity: 'warn',
    title: 'Direction is set',
    fix: 'guard',
    check: (ctx) => {
      const dir = htmlNode(ctx)?.attrs.dir;
      return dir === 'ltr' || dir === 'rtl'
        ? []
        : [{ detail: '<html dir> is not ltr or rtl.' }];
    },
  },
  {
    id: 'L05',
    severity: 'error',
    title: 'Each image has alt',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter((node) => !('alt' in node.attrs))
        .map((node) => at(node, 'An <img> has no alt attribute.')),
  },
  {
    id: 'L06',
    severity: 'error',
    title: 'Alt text is useful',
    fix: 'model',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter(
          (node) =>
            'alt' in node.attrs &&
            node.attrs.alt.trim() === '' &&
            node.attrs.role !== 'presentation',
        )
        .map((node) =>
          at(node, 'An image has empty alt text and is not marked decorative.'),
        ),
  },
  {
    id: 'L07',
    severity: 'error',
    title: 'Image size is fixed',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter(
          (node) =>
            !/^\d+$/.test(node.attrs.width ?? '') ||
            !/^\d+$/.test(node.attrs.height ?? ''),
        )
        .map((node) =>
          at(node, 'An <img> needs integer width and height attributes.'),
        ),
  },
  {
    id: 'L08',
    severity: 'error',
    title: 'No data: image',
    fix: 'code',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter((node) => /^\s*data:/i.test(node.attrs.src ?? ''))
        .map((node) => at(node, 'An image uses a data: URL.')),
  },
  {
    id: 'L09',
    severity: 'error',
    title: 'Image URL is safe',
    fix: 'code',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter((node) => {
          const src = node.attrs.src ?? '';
          return !src.startsWith('https://') && !isWholeVariable(src);
        })
        .map((node) =>
          at(node, 'An image src is not https:// or one placeholder.'),
        ),
  },
  {
    id: 'L10',
    severity: 'error',
    title: 'No image-only action',
    fix: 'guard',
    check: (ctx) =>
      ctx.primaryAnchors
        .filter(
          (node) =>
            descendants(node).some((child) => child.name === 'img') &&
            visible(node) === '',
        )
        .map((node) =>
          at(node, 'The primary action is an image with no text.'),
        ),
  },
  {
    id: 'L11',
    severity: 'error',
    title: 'No image-only link',
    fix: 'guard',
    check: (ctx) =>
      anchors(ctx)
        .filter(
          (node) =>
            descendants(node).some((child) => child.name === 'img') &&
            visible(node) === '',
        )
        .map((node) => at(node, 'A link holds only an image.')),
  },
  {
    id: 'L12',
    severity: 'warn',
    title: 'Tables are layout tables',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'table')
        .filter((node) => node.attrs.role !== 'presentation')
        .map((node) => at(node, 'A <table> has no role="presentation".')),
  },
  {
    id: 'L13',
    severity: 'warn',
    title: 'No <th>',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'th').map((node) => at(node, 'A <th> tag is present.')),
  },
  {
    id: 'L14',
    severity: 'warn',
    title: 'Width limit',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      for (const node of ctx.scan.nodes) {
        const max = pxValue(node.style['max-width']);
        if (node.name === 'table' && max !== null && max > 600) {
          found.push(at(node, `A table has max-width ${max}px.`));
        }
        const width = node.attrs.width;
        if (width !== undefined && /^\d+$/.test(width) && Number(width) > 600) {
          found.push(at(node, `A width attribute is ${width}.`));
        }
        const styleWidth = pxValue(node.style.width);
        if (styleWidth !== null && styleWidth > 552) {
          found.push(
            at(
              node,
              `A fixed width of ${styleWidth}px is wider than the text column.`,
            ),
          );
        }
      }
      return found;
    },
  },
  {
    id: 'L15',
    severity: 'error',
    title: 'No hidden content',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      if (/display\s*:\s*none/i.test(ctx.scan.styleText)) {
        found.push({ detail: 'The <style> block hides content.' });
      }
      for (const node of ctx.scan.nodes) {
        if (isHidden(node) && node.attrs['data-skip-in-text'] !== 'true') {
          found.push(
            at(node, 'An element other than the preheader has display:none.'),
          );
        }
      }
      return found;
    },
  },
  {
    id: 'L16',
    severity: 'error',
    title: 'Classes are enhancement only',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      for (const node of ctx.scan.nodes) {
        for (const name of classesOf(node)) {
          for (const property of CLASS_PROPERTIES[name] ?? []) {
            if (!hasPropertyFamily(node.style, property)) {
              found.push(
                at(
                  node,
                  `Class ${name} changes ${property}, but the element has no inline ${property}.`,
                ),
              );
            }
          }
        }
      }
      return found;
    },
  },
  {
    id: 'L17',
    severity: 'error',
    title: 'No stylesheet link',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'link').map((node) =>
        at(node, 'A <link> element is present.'),
      ),
  },
  {
    id: 'L18',
    severity: 'error',
    title: 'No script',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'script').map((node) =>
        at(node, 'A <script> element is present.'),
      ),
  },
  {
    id: 'L19',
    severity: 'error',
    title: 'No active content',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'form', 'iframe', 'object', 'embed', 'input').map(
        (node) => at(node, `A <${node.name}> element is present.`),
      ),
  },
  {
    id: 'L20',
    severity: 'error',
    title: 'No CSS variables',
    fix: 'guard',
    check: (ctx) => {
      const found = findInStyles(
        ctx,
        (key, value) => key.startsWith('--') || value.includes('var('),
        'A style uses a CSS variable.',
      );
      if (/var\(|(^|[;{\s])--[a-z]/i.test(ctx.scan.styleText)) {
        found.push({ detail: 'The <style> block uses a CSS variable.' });
      }
      return found;
    },
  },
  {
    id: 'L21',
    severity: 'error',
    title: 'No light-dark()',
    fix: 'guard',
    check: (ctx) =>
      /light-dark\(/i.test(ctx.html)
        ? [{ detail: 'light-dark() is used.' }]
        : [],
  },
  {
    id: 'L22',
    severity: 'error',
    title: 'No grid',
    fix: 'guard',
    check: (ctx) =>
      findInStyles(
        ctx,
        (key, value) => key === 'display' && value.includes('grid'),
        'display:grid is used.',
      ),
  },
  {
    id: 'L23',
    severity: 'error',
    title: 'No flex',
    fix: 'guard',
    check: (ctx) =>
      findInStyles(
        ctx,
        (key, value) => key === 'display' && value.includes('flex'),
        'display:flex is used.',
      ),
  },
  {
    id: 'L24',
    severity: 'warn',
    title: 'Square fallback',
    fix: 'guard',
    check: (ctx) =>
      ctx.scan.nodes
        .filter(
          (node) =>
            'border-radius' in node.style &&
            ('background-color' in node.style || 'background' in node.style),
        )
        .filter(
          (node) =>
            ![node, ...ancestors(node)].some(
              (entry) => entry.name === 'table' && 'bgcolor' in entry.attrs,
            ),
        )
        .map((node) =>
          at(
            node,
            'A rounded element with a background is not in a table with bgcolor.',
          ),
        ),
  },
  {
    id: 'L25',
    severity: 'error',
    title: 'No background image',
    fix: 'guard',
    check: (ctx) => {
      const found = findInStyles(
        ctx,
        (key, value) => key === 'background-image' || value.includes('url('),
        'A style uses a background image or url().',
      );
      if (/background-image|url\(/i.test(ctx.scan.styleText)) {
        found.push({
          detail: 'The <style> block uses a background image or url().',
        });
      }
      return found;
    },
  },
  {
    id: 'L26',
    severity: 'error',
    title: 'No inline SVG',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'svg').map((node) =>
        at(node, 'An inline <svg> is present.'),
      ),
  },
  {
    id: 'L27',
    severity: 'warn',
    title: 'Image format',
    fix: 'code',
    check: (ctx) => {
      const found: Found = [];
      for (const node of nodesNamed(ctx, 'img')) {
        const src = (node.attrs.src ?? '').toLowerCase().split(/[?#]/)[0];
        if (src.endsWith('.svg')) {
          found.push({
            ...at(node, 'An SVG image is not shown by many clients.'),
            severity: 'error',
          });
        } else if (src.endsWith('.webp')) {
          found.push({
            ...at(node, 'A WebP image is not shown in classic Outlook.'),
            severity: 'warn',
          });
        }
      }
      return found;
    },
  },
  {
    id: 'L28',
    severity: 'error',
    title: 'Link URL is safe',
    fix: 'model',
    check: (ctx) =>
      anchors(ctx)
        .filter((node) => {
          const href = node.attrs.href ?? '';
          return (
            !isWholeVariable(href) && !/^(https:\/\/|mailto:|tel:)/i.test(href)
          );
        })
        .map((node) =>
          at(
            node,
            `The link "${node.attrs.href ?? ''}" is not https, mailto, tel, or one placeholder.`,
          ),
        ),
  },
  {
    id: 'L29',
    severity: 'error',
    title: 'Link text has meaning',
    fix: 'model',
    check: (ctx) =>
      anchors(ctx)
        .filter((node) => isVagueLabel(visible(node)))
        .map((node) =>
          at(
            node,
            `The link text "${visible(node)}" does not say where it goes.`,
          ),
        ),
  },
  {
    id: 'L30',
    severity: 'error',
    title: 'Link text is present',
    fix: 'model',
    check: (ctx) =>
      anchors(ctx)
        .filter((node) => visible(node) === '')
        .map((node) => at(node, 'A link has no visible text.')),
  },
  {
    id: 'L31',
    severity: 'warn',
    title: 'Link count',
    fix: 'user',
    check: (ctx) =>
      anchors(ctx).length > MAX_LINKS
        ? [
            {
              detail: `${anchors(ctx).length} links; keep it at most ${MAX_LINKS}.`,
            },
          ]
        : [],
  },
  {
    id: 'L32',
    severity: 'warn',
    title: 'No URL shortener',
    fix: 'user',
    check: (ctx) =>
      anchors(ctx)
        .filter((node) => {
          const host = hostOf(node.attrs.href ?? '');
          return (
            host !== null &&
            SHORTENERS.some(
              (entry) => host === entry || host.endsWith(`.${entry}`),
            )
          );
        })
        .map((node) => at(node, 'A link uses a URL shortener.')),
  },
  {
    id: 'L33',
    severity: 'warn',
    title: 'Enough text',
    fix: 'user',
    check: (ctx) => {
      if (ctx.ast.type === 'otp') {
        return [];
      }
      const body = nodesNamed(ctx, 'body')[0];
      const length = body ? visible(body).length : 0;
      return length < MIN_VISIBLE_TEXT
        ? [{ detail: `Visible text has ${length} characters.` }]
        : [];
    },
  },
  {
    id: 'L34',
    severity: 'error',
    title: 'Plain text is present',
    fix: 'guard',
    check: (ctx) =>
      ctx.text.trim() === ''
        ? [{ detail: 'The plain-text part is empty.' }]
        : [],
  },
  {
    id: 'L35',
    severity: 'error',
    title: 'Body text size',
    fix: 'guard',
    check: (ctx) =>
      ctx.scan.nodes
        .filter((node) => {
          const size = pxValue(node.style['font-size']);
          if (size === null) {
            return false;
          }
          if (size === 0) {
            return !descendants(node).some((child) =>
              classesOf(child).includes('em-col'),
            );
          }
          return size < 14;
        })
        .map((node) =>
          at(node, `font-size ${node.style['font-size']} is below 14px.`),
        ),
  },
  {
    id: 'L36',
    severity: 'error',
    title: 'Smallest text',
    fix: 'guard',
    check: (ctx) =>
      ctx.scan.nodes
        .filter((node) => {
          const size = pxValue(node.style['font-size']);
          return size !== null && size > 0 && size < 11;
        })
        .map((node) =>
          at(node, `font-size ${node.style['font-size']} is below 11px.`),
        ),
  },
  {
    id: 'L37',
    severity: 'error',
    title:
      'Button is solid and at least 44 px high (Apple HIG, WCAG 2.5.5 AAA)',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      for (const node of ctx.primaryAnchors) {
        const style = node.style;
        const hasPadding = Object.keys(style).some((key) =>
          key.startsWith('padding'),
        );
        if (!('background-color' in style) || !hasPadding) {
          found.push(
            at(
              node,
              'The primary button needs an inline background-color and padding.',
            ),
          );
          continue;
        }
        const size = pxValue(style['font-size']) ?? 16;
        const { top, bottom } = paddingOf(style);
        const height = size * 1.2 + top + bottom;
        if (height < MIN_BUTTON_HEIGHT) {
          found.push(
            at(
              node,
              `The primary button is about ${height.toFixed(1)}px high.`,
            ),
          );
        }
      }
      return found;
    },
  },
  {
    id: 'L38',
    severity: 'warn',
    title: 'Button is in a cell',
    fix: 'guard',
    check: (ctx) =>
      ctx.primaryAnchors
        .filter((node) => {
          const cell = ancestors(node).find((entry) => entry.name === 'td');
          const table = cell
            ? ancestors(cell).find((entry) => entry.name === 'table')
            : undefined;
          return !table || !('bgcolor' in table.attrs);
        })
        .map((node) =>
          at(
            node,
            'The primary button is not in a cell of a table with bgcolor.',
          ),
        ),
  },
  {
    id: 'L39',
    severity: 'warn',
    title: 'Preheader',
    fix: 'guard',
    check: (ctx) => {
      const body = nodesNamed(ctx, 'body')[0];
      const first = body
        ? descendants(body).find(
            (node) => !['table', 'tbody', 'tr', 'td'].includes(node.name),
          )
        : undefined;
      const text = first ? normalizeText(textOf(first, false)) : '';
      if (!first || !isHidden(first) || text.length < 1 || text.length > 200) {
        return [
          {
            detail:
              'The first element in the body is not a hidden preheader of 1 to 200 characters.',
          },
        ];
      }
      return [];
    },
  },
  {
    id: 'L40',
    severity: 'error',
    title: 'Encoding',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'meta').some(
        (node) =>
          (node.attrs['http-equiv'] ?? '').toLowerCase() === 'content-type' &&
          /charset=utf-8/i.test(node.attrs.content ?? ''),
      )
        ? []
        : [{ detail: 'The head has no UTF-8 Content-Type meta.' }],
  },
  {
    id: 'L41',
    severity: 'warn',
    title: 'Title',
    fix: 'guard',
    check: (ctx) => {
      const title = nodesNamed(ctx, 'title')[0];
      return title && normalizeText(textOf(title, false)) !== ''
        ? []
        : [{ detail: '<title> is empty.' }];
    },
  },
  {
    id: 'L42',
    severity: 'warn',
    title: 'Viewport',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'meta').some(
        (node) =>
          node.attrs.name === 'viewport' &&
          /width=device-width/.test(node.attrs.content ?? ''),
      )
        ? []
        : [{ detail: 'The viewport meta is missing.' }],
  },
  {
    id: 'L43',
    severity: 'error',
    title: 'No positioning',
    fix: 'guard',
    check: (ctx) =>
      findInStyles(ctx, (key) => key === 'position', 'A style uses position.'),
  },
  {
    id: 'L44',
    severity: 'error',
    title: 'No float',
    fix: 'guard',
    check: (ctx) =>
      findInStyles(ctx, (key) => key === 'float', 'A style uses float.'),
  },
  {
    id: 'L45',
    severity: 'error',
    title: 'No @import',
    fix: 'guard',
    check: (ctx) =>
      /@import/i.test(ctx.scan.styleText)
        ? [{ detail: 'The <style> block uses @import.' }]
        : [],
  },
  {
    id: 'L46',
    severity: 'error',
    title: 'Safe fonts',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      if (/@font-face/i.test(ctx.scan.styleText)) {
        found.push({ detail: 'The <style> block uses @font-face.' });
      }
      for (const entry of styleValues(ctx)) {
        if (entry.key === 'font-family' && !endsWithGeneric(entry.value)) {
          found.push(
            at(
              entry.node,
              `The font stack "${entry.value}" has no generic family at the end.`,
            ),
          );
        }
      }
      return found;
    },
  },
  {
    id: 'L47',
    severity: 'error',
    title: 'Contrast',
    fix: 'code',
    check: (ctx) => {
      const found: Found = [];
      for (const pair of THEME_PAIRS) {
        const ratio = contrastRatio(
          String(ctx.theme[pair.fg]),
          String(ctx.theme[pair.bg]),
        );
        if (ratio < pair.min) {
          found.push({
            detail: `${pair.name}: ${ratio.toFixed(2)}:1, needs ${pair.min}:1.`,
          });
        }
      }
      const button = contrastRatio(ctx.theme.primary, ctx.theme.bg);
      if (button < 3 && !ctx.theme.buttonBorder) {
        found.push({
          detail: `primary on bg: ${button.toFixed(2)}:1 and no border.`,
        });
      }
      for (const pair of DARK_PAIRS) {
        const ratio = contrastRatio(pair.fg, pair.bg);
        if (ratio < pair.min) {
          found.push({
            detail: `${pair.name}: ${ratio.toFixed(2)}:1, needs ${pair.min}:1.`,
          });
        }
      }
      return found;
    },
  },
  {
    id: 'L48',
    severity: 'warn',
    title: 'Extreme colours',
    fix: 'user',
    check: (ctx) =>
      ctx.theme.bg === '#000000' ||
      (ctx.theme.bg === '#FFFFFF' && ctx.theme.text === '#000000')
        ? [
            {
              detail:
                'Pure black or pure white with black text inverts badly in dark mode.',
            },
          ]
        : [],
  },
  {
    id: 'L49',
    severity: 'error',
    title: 'Brand name as text',
    fix: 'guard',
    check: (ctx) => {
      const name = normalizeText(ctx.theme.name).toLowerCase();
      const found: Found = [];
      if (
        !ctx.imagesOffText
          .toLowerCase()
          .slice(0, BRAND_TEXT_WINDOW + name.length)
          .includes(name)
      ) {
        found.push({
          detail:
            'The header does not show the brand name as text or alt text.',
        });
      }
      const rules = nodesNamed(ctx, 'hr');
      const last = rules[rules.length - 1];
      const footerText = last?.parent ? visible(last.parent).toLowerCase() : '';
      if (!footerText.includes(name)) {
        found.push({
          detail: 'The footer does not show the brand name as text.',
        });
      }
      return found;
    },
  },
  {
    id: 'L50',
    severity: 'manual',
    title: 'Unsubscribe headers',
    fix: 'user',
    check: (ctx) =>
      ctx.legalClass === 'marketing'
        ? [
            {
              detail:
                'Add List-Unsubscribe and List-Unsubscribe-Post headers at send time.',
              severity: 'info',
            },
          ]
        : [],
  },
  {
    id: 'L51',
    severity: 'error',
    title: 'No spacer or pixel',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'img')
        .filter((node) => {
          const width = Number(node.attrs.width ?? 'NaN');
          const height = Number(node.attrs.height ?? 'NaN');
          return width <= 2 || height <= 2;
        })
        .map((node) => at(node, 'An image is 2px or smaller.')),
  },
  {
    id: 'L52',
    severity: 'error',
    title: 'No event attribute',
    fix: 'guard',
    check: (ctx) => {
      const found: Found = [];
      for (const node of ctx.scan.nodes) {
        for (const name of Object.keys(node.attrs)) {
          if (name.startsWith('on')) {
            found.push(at(node, `The attribute ${name} is an event handler.`));
          }
        }
        if (/^\s*javascript:/i.test(node.attrs.href ?? '')) {
          found.push(at(node, 'A link uses javascript:.'));
        }
      }
      return found;
    },
  },
  {
    id: 'L53',
    severity: 'error',
    title: 'Placeholders are valid',
    fix: 'model',
    check: (ctx) => {
      const found: Found = [];
      const keys = Array.from(
        ctx.html.matchAll(PLACEHOLDER_PATTERN),
        (match) => match[1],
      );
      for (const key of new Set(keys)) {
        if (key !== UNSUBSCRIBE_VARIABLE && !ctx.declared.includes(key)) {
          found.push({
            detail: `The placeholder {{{${key}}}} is not declared.`,
          });
        }
      }
      if (
        ctx.expectedPlaceholders !== null &&
        keys.length !== ctx.expectedPlaceholders
      ) {
        found.push({
          detail: `The HTML has ${keys.length} placeholders; the tree has ${ctx.expectedPlaceholders}.`,
        });
      }
      if (/\{\{|\}\}/.test(ctx.html.replace(PLACEHOLDER_PATTERN, ''))) {
        found.push({
          detail: 'The HTML has "{{" or "}}" outside a {{{key}}} placeholder.',
        });
      }
      return found;
    },
  },
  {
    id: 'L54',
    severity: 'error',
    title: 'Dark-mode meta',
    fix: 'guard',
    check: (ctx) => {
      const names = nodesNamed(ctx, 'meta').map((node) => node.attrs.name);
      return names.includes('color-scheme') &&
        names.includes('supported-color-schemes')
        ? []
        : [
            {
              detail:
                'The head needs color-scheme and supported-color-schemes metas.',
            },
          ];
    },
  },
  {
    id: 'L55',
    severity: 'error',
    title: 'No narrow columns',
    fix: 'guard',
    check: (ctx) =>
      nodesNamed(ctx, 'tr')
        .filter(
          (node) =>
            node.children.filter(
              (child) => typeof child !== 'string' && child.name === 'td',
            ).length > 2,
        )
        .map((node) => at(node, 'A table row has more than 2 cells.')),
  },
  {
    id: 'L56',
    severity: 'error',
    title: 'Pixel units',
    fix: 'guard',
    check: (ctx) =>
      findInStyles(
        ctx,
        (key, value) =>
          key === 'font-size' && value !== '0' && !value.endsWith('px'),
        'A font-size is not in px.',
      ),
  },
  {
    id: 'L57',
    severity: 'error',
    title: 'Style block stays under the Gmail 16 KB <style> limit',
    fix: 'guard',
    check: (ctx) => {
      const bytes = new TextEncoder().encode(ctx.scan.styleText).length;
      if (bytes > STYLE_TAG_LIMIT) {
        return [
          {
            detail: `<style> has ${bytes} bytes; Gmail drops it above ${STYLE_TAG_LIMIT}.`,
          },
        ];
      }
      if (bytes > STYLE_TAG_BUDGET) {
        return [
          {
            detail: `<style> has ${bytes} bytes; keep it under ${STYLE_TAG_BUDGET}.`,
            severity: 'warn',
          },
        ];
      }
      return [];
    },
  },
];

export const LINT_RULE_IDS = LINT_RULES.map((rule) => rule.id);
