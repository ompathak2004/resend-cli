import { beforeAll, describe, expect, it } from 'vitest';
import { autofix } from '../../../src/engine/ast/autofix';
import { LINT_RULE_IDS } from '../../../src/engine/lint/rules';
import {
  imagesOff,
  type LintResult,
  lintErrors,
  runLint,
  stripStyles,
  visibleText,
} from '../../../src/engine/lint/run';
import { scanHtml } from '../../../src/engine/lint/scan';
import {
  type RenderResult,
  renderEmail,
} from '../../../src/engine/render/index';
import type { Theme } from '../../../src/engine/render/theme';
import type { EmailAst } from '../../../src/engine/types';
import { BRAND, contextFor } from '../ast/helpers';
import { FIXTURE_ASTS } from '../render/asts';

let ast: EmailAst;
let base: RenderResult;
let marketingAst: EmailAst;
let marketing: RenderResult;

beforeAll(async () => {
  ast = autofix(
    FIXTURE_ASTS.password_reset,
    contextFor('password_reset'),
  ).value;
  base = await renderEmail(ast, BRAND);
  marketingAst = autofix(
    FIXTURE_ASTS.newsletter,
    contextFor('newsletter'),
  ).value;
  marketing = await renderEmail(marketingAst, BRAND);
});

const lint = (
  html: string,
  options: { theme?: Partial<Theme>; text?: string; source?: EmailAst } = {},
): LintResult[] =>
  runLint(
    html,
    options.source ?? ast,
    BRAND,
    { ...base.resolved, theme: { ...base.resolved.theme, ...options.theme } },
    { text: options.text ?? base.text },
  );

const status = (results: LintResult[], id: string) =>
  results.find((entry) => entry.id === id)?.status;

const BODY_END = '</td></tr></tbody></table><!--/$-->';

const inBody = (snippet: string): string => {
  expect(base.html).toContain(BODY_END);
  return base.html.replace(BODY_END, `${snippet}${BODY_END}`);
};

const inHead = (snippet: string): string =>
  base.html.replace('</head>', `${snippet}</head>`);

const replaced = (from: string | RegExp, to: string): string => {
  const next = base.html.replace(from, to);
  expect(next).not.toBe(base.html);
  return next;
};

const IMG = (attrs: string) => `<img ${attrs}/>`;

type Case = [
  string,
  () => string,
  'fail' | 'warn',
  Partial<Parameters<typeof lint>[1]>?,
];

const CASES: Case[] = [
  ['L01', () => inBody(`<!-- ${'x'.repeat(110000)} -->`), 'fail'],
  ['L02', () => inBody(`<!-- ${'x'.repeat(85000)} -->`), 'warn'],
  [
    'L03',
    () => replaced('<html dir="ltr" lang="en">', '<html dir="ltr" lang="">'),
    'fail',
  ],
  ['L04', () => replaced('<html dir="ltr"', '<html dir="up"'), 'warn'],
  [
    'L05',
    () => inBody(IMG('src="https://acme.com/a.png" width="10" height="10"')),
    'fail',
  ],
  [
    'L06',
    () =>
      inBody(IMG('alt="" src="https://acme.com/a.png" width="10" height="10"')),
    'fail',
  ],
  [
    'L07',
    () => inBody(IMG('alt="x" src="https://acme.com/a.png" height="10"')),
    'fail',
  ],
  [
    'L08',
    () =>
      inBody(
        IMG('alt="x" src="data:image/png;base64,AAAA" width="10" height="10"'),
      ),
    'fail',
  ],
  [
    'L09',
    () =>
      inBody(IMG('alt="x" src="http://acme.com/a.png" width="10" height="10"')),
    'fail',
  ],
  [
    'L10',
    () =>
      replaced(
        '>Reset password</span>',
        `>${IMG('alt="" role="presentation" src="https://acme.com/a.png" width="10" height="10"')}</span>`,
      ),
    'fail',
  ],
  [
    'L11',
    () =>
      inBody(
        `<a href="https://acme.com/x">${IMG('alt="x" src="https://acme.com/a.png" width="10" height="10"')}</a>`,
      ),
    'fail',
  ],
  [
    'L12',
    () =>
      inBody(
        '<table><tbody><tr><td style="color:#000000">x</td></tr></tbody></table>',
      ),
    'warn',
  ],
  [
    'L13',
    () =>
      inBody(
        '<table role="presentation"><tbody><tr><th>x</th></tr></tbody></table>',
      ),
    'warn',
  ],
  ['L14', () => replaced('max-width:600px', 'max-width:700px'), 'warn'],
  [
    'L15',
    () => inBody('<p style="display:none;color:#000000">hidden</p>'),
    'fail',
  ],
  ['L16', () => inBody('<p class="em-text" style="margin:0">x</p>'), 'fail'],
  [
    'L17',
    () => inHead('<link rel="stylesheet" href="https://acme.com/a.css"/>'),
    'fail',
  ],
  ['L18', () => inBody('<script>alert(1)</script>'), 'fail'],
  ['L19', () => inBody('<form><input name="x"/></form>'), 'fail'],
  ['L20', () => inBody('<p style="color:var(--brand)">x</p>'), 'fail'],
  [
    'L21',
    () => inBody('<p style="color:light-dark(#000000, #FFFFFF)">x</p>'),
    'fail',
  ],
  ['L22', () => inBody('<div style="display:grid">x</div>'), 'fail'],
  ['L23', () => inBody('<div style="display:flex">x</div>'), 'fail'],
  [
    'L24',
    () =>
      inBody('<div style="border-radius:4px;background-color:#FFFFFF">x</div>'),
    'warn',
  ],
  [
    'L25',
    () =>
      inBody(
        '<p style="background-image:url(https://acme.com/a.png);color:#000000">x</p>',
      ),
    'fail',
  ],
  ['L26', () => inBody('<svg></svg>'), 'fail'],
  [
    'L27',
    () =>
      inBody(
        IMG('alt="x" src="https://acme.com/a.webp" width="10" height="10"'),
      ),
    'warn',
  ],
  [
    'L27',
    () =>
      inBody(
        IMG('alt="x" src="https://acme.com/a.svg" width="10" height="10"'),
      ),
    'fail',
  ],
  [
    'L28',
    () => inBody('<a href="http://acme.com/x" style="color:#000000">Help</a>'),
    'fail',
  ],
  [
    'L29',
    () =>
      inBody(
        '<a href="https://acme.com/x" style="color:#000000">click here</a>',
      ),
    'fail',
  ],
  ['L30', () => inBody('<a href="https://acme.com/x"> </a>'), 'fail'],
  [
    'L31',
    () =>
      inBody(
        '<a href="https://acme.com/x" style="color:#000000">Help</a>'.repeat(
          30,
        ),
      ),
    'warn',
  ],
  [
    'L32',
    () => inBody('<a href="https://bit.ly/x" style="color:#000000">Help</a>'),
    'warn',
  ],
  [
    'L33',
    () =>
      '<!DOCTYPE html><html lang="en" dir="ltr"><head></head><body><p style="color:#000000">Hi</p></body></html>',
    'warn',
  ],
  ['L34', () => base.html, 'fail', { text: ' ' }],
  [
    'L35',
    () => inBody('<p style="font-size:12px;color:#000000">x</p>'),
    'fail',
  ],
  [
    'L36',
    () => inBody('<p style="font-size:10px;color:#000000">x</p>'),
    'fail',
  ],
  [
    'L37',
    () =>
      base.html.replace(/padding(-top|-bottom)?:15px/g, (match) =>
        match.replace('15px', '5px'),
      ),
    'fail',
  ],
  [
    'L38',
    () =>
      replaced(
        /class="em-btn([^"]*)" bgcolor="#[0-9A-F]{6}"/,
        'class="em-btn$1"',
      ),
    'warn',
  ],
  [
    'L39',
    () => replaced('display:none;overflow:hidden', 'overflow:hidden'),
    'warn',
  ],
  [
    'L40',
    () =>
      replaced(
        '<meta content="text/html; charset=UTF-8" http-equiv="Content-Type"/>',
        '',
      ),
    'fail',
  ],
  ['L41', () => replaced(/<title>[^<]*<\/title>/, '<title></title>'), 'warn'],
  [
    'L42',
    () =>
      replaced(
        '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
        '',
      ),
    'warn',
  ],
  [
    'L43',
    () => inBody('<p style="position:absolute;color:#000000">x</p>'),
    'fail',
  ],
  ['L44', () => inBody('<p style="float:left;color:#000000">x</p>'), 'fail'],
  ['L45', () => replaced('<style>', '<style>@import x.css;'), 'fail'],
  [
    'L46',
    () => inBody('<p style="font-family:Inter;color:#000000">x</p>'),
    'fail',
  ],
  [
    'L46',
    () => replaced('<style>', '<style>@font-face { font-family: X; }'),
    'fail',
  ],
  ['L47', () => base.html, 'fail', { theme: { muted: '#EEEEEE' } }],
  ['L48', () => base.html, 'warn', { theme: { text: '#000000' } }],
  ['L49', () => base.html, 'fail', { theme: { name: 'Zebra' } }],
  [
    'L51',
    () =>
      inBody(IMG('alt="x" src="https://acme.com/p.gif" width="1" height="1"')),
    'fail',
  ],
  [
    'L52',
    () =>
      inBody(
        '<a href="javascript:alert(1)" onclick="x()" style="color:#000000">Help</a>',
      ),
    'fail',
  ],
  [
    'L53',
    () => inBody('<p style="color:#000000">{{{undeclared}}} and {{ x</p>'),
    'fail',
  ],
  [
    'L54',
    () => replaced('<meta name="color-scheme" content="light dark"/>', ''),
    'fail',
  ],
  [
    'L55',
    () =>
      inBody(
        '<table role="presentation"><tbody><tr><td>a</td><td>b</td><td>c</td></tr></tbody></table>',
      ),
    'fail',
  ],
  ['L56', () => inBody('<p style="font-size:1em;color:#000000">x</p>'), 'fail'],
  [
    'L57',
    () =>
      replaced('<style>', `<style>${'.em-x { color: #000000; } '.repeat(700)}`),
    'fail',
  ],
  [
    'L57',
    () =>
      replaced('<style>', `<style>${'.em-x { color: #000000; } '.repeat(320)}`),
    'warn',
  ],
];

describe('lint L01 to L57 (5.13)', () => {
  it('has every rule id from L01 to L57', () => {
    expect(LINT_RULE_IDS).toEqual(
      Array.from(
        { length: 57 },
        (_, index) => `L${String(index + 1).padStart(2, '0')}`,
      ),
    );
  });

  it('passes every rule on the rendered fixture', () => {
    const results = runLint(base.html, ast, BRAND, base.resolved, {
      markedHtml: base.markedHtml,
      text: base.text,
    });
    expect(results.filter((entry) => entry.status !== 'pass')).toEqual([]);
  });

  it.each(
    CASES.map((entry, index) => [entry[0], index, entry[2]] as const),
  )('%s finds the planted error (case %i, %s)', (id, index, expected) => {
    const [, make, , options] = CASES[index];
    expect(status(lint(make(), options ?? {}), id)).toBe(expected);
  });

  it('covers each rule with a planted error, L50 aside', () => {
    const planted = new Set(CASES.map((entry) => entry[0]));
    for (const id of LINT_RULE_IDS.filter((entry) => entry !== 'L50')) {
      expect(planted.has(id), id).toBe(true);
    }
  });

  it('L50 is a manual line for marketing mail only', () => {
    expect(
      status(
        runLint(marketing.html, marketingAst, BRAND, marketing.resolved),
        'L50',
      ),
    ).toBe('manual');
    expect(status(lint(base.html), 'L50')).toBe('pass');
  });

  it('names the block of an issue through the lint-only marker', () => {
    const marked = base.markedHtml
      .replace('data-b="2"', 'data-b="2" ')
      .replace(
        /(<td class="em-pad" style="padding:0 24px 16px 24px">)/,
        '$1<p style="font-size:10px;color:#000000">x</p>',
      );
    const results = runLint(base.html, ast, BRAND, base.resolved, {
      markedHtml: marked,
      text: base.text,
    });
    const issue = results.find((entry) => entry.id === 'L36')?.issues[0];
    expect(issue?.blockIndex).toBe(2);
  });

  it('records the automatic colour fixes under L47', () => {
    const brand = {
      ...BRAND,
      colors: {
        ...BRAND.colors,
        link: { ...BRAND.colors.link, value: '#DDDDDD' },
      },
    };
    const results = runLint(base.html, ast, brand);
    const l47 = results.find((entry) => entry.id === 'L47');
    expect(l47?.status).toBe('pass');
    expect(l47?.fixedByCode).toBe(true);
    expect(l47?.detail).toContain('#DDDDDD');
  });
});

describe('structural tests (5.8, 5.9, R45)', () => {
  it('SCAN stops on unbalanced HTML', () => {
    const results = lint(inBody('<div><p>x</div>'));
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 'SCAN', status: 'fail' });
    expect(scanHtml('<div></div>').error).toBeNull();
  });

  it('images off: the email keeps its copy and the brand name', () => {
    const off = imagesOff(base.html);
    expect(off).not.toContain('<img');
    expect(visibleText(off).slice(0, 300)).toContain('Acme');
    expect(status(lint(base.html), 'IMG')).toBe('pass');
    expect(
      status(lint(replaced('>Reset your password</h1>', '></h1>')), 'IMG'),
    ).toBe('fail');
  });

  it('style removed: the lint still has no error', () => {
    const stripped = stripStyles(base.html);
    expect(stripped).not.toContain('<style');
    expect(lintErrors(lint(stripped))).toEqual([]);
    expect(
      status(
        lint(inBody('<p style="font-size:12px;color:#000000">x</p>')),
        'CSS',
      ),
    ).toBe('fail');
  });

  it('R45: each text element has an explicit colour', () => {
    expect(status(lint(base.html), 'R45')).toBe('pass');
    expect(
      status(lint(inBody('<p style="margin:0">no colour</p>')), 'R45'),
    ).toBe('fail');
  });
});
