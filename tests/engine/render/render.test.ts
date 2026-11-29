import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { autofix } from '../../../src/engine/ast/autofix';
import { validateAst } from '../../../src/engine/ast/validate';
import { findPlaceholders } from '../../../src/engine/ast/variables';
import { contrastRatio } from '../../../src/engine/lint/contrast';
import { GMAIL_CLIP_BYTES } from '../../../src/engine/lint/rules';
import { lintErrors, runLint } from '../../../src/engine/lint/run';
import { buildTree } from '../../../src/engine/render/components';
import { DARK_PALETTE, ENHANCEMENT_CSS } from '../../../src/engine/render/css';
import { renderEmail } from '../../../src/engine/render/index';
import { resolveTheme } from '../../../src/engine/render/theme';
import { camelCase, propNames } from '../../../src/engine/render/to-tsx';
import {
  type BrandKit,
  EMAIL_TYPES,
  type EmailAst,
  type EmailType,
} from '../../../src/engine/types';
import { contextFor, copyOf } from '../ast/helpers';
import { FIXTURE_ASTS } from './asts';
import { makeBrand } from './brand';

const REPO = resolve(__dirname, '..', '..', '..');
const requireFromRepo = createRequire(join(REPO, 'package.json'));

const BRANDS: Record<string, BrandKit> = {
  wide: makeBrand({
    logo: { url: 'https://acme.com/logo.png', width: 120, height: 40 },
  }),
  icon: makeBrand({
    logo: { url: 'https://acme.com/icon.png', width: 40, height: 40 },
    uppercase: true,
  }),
  text: makeBrand({ bodyFamily: null, address: null }),
};

const brandFor = (type: EmailType): BrandKit => {
  const index = EMAIL_TYPES.indexOf(type);
  return [BRANDS.wide, BRANDS.icon, BRANDS.text][index % 3];
};

const prepare = (type: EmailType, brand: BrandKit): EmailAst =>
  autofix(FIXTURE_ASTS[type], contextFor(type, { brand })).value;

const renderTsx = (tsx: string): Promise<string> => {
  const { code } = transformSync(tsx, {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
    target: 'node20',
  });
  const module = { exports: {} as Record<string, unknown> };
  new Function('require', 'module', 'exports', code)(
    requireFromRepo,
    module,
    module.exports,
  );
  const react = requireFromRepo('react') as typeof import('react');
  const email = requireFromRepo('react-email') as typeof import('react-email');
  const component = module.exports.default as () => null;
  return email.render(react.createElement(component), { pretty: false });
};

describe('M3 acceptance: one AST per email type', () => {
  it.each(
    EMAIL_TYPES,
  )('%s renders to HTML, text, and .tsx with no lint error', async (type) => {
    const brand = brandFor(type);
    const ast = prepare(type, brand);
    expect(
      validateAst(ast, contextFor(type, { brand })).filter(
        (entry) => entry.severity === 'error',
      ),
    ).toEqual([]);
    const result = await renderEmail(ast, brand);

    expect(result.html.startsWith('<!DOCTYPE html')).toBe(true);
    const bytes = Buffer.byteLength(result.html, 'utf8');
    expect(bytes).toBeLessThan(GMAIL_CLIP_BYTES);
    expect(bytes).toBeLessThan(80000);
    expect(result.html).not.toContain('data-b=');
    expect(result.markedHtml).toContain('data-b="0"');

    expect(result.text.length).toBeGreaterThan(0);
    expect(result.text).not.toMatch(/<[a-z/]/i);
    expect(result.text.split('\n')[0]).toBe(brand.site.name.value);
    for (const block of ast.blocks) {
      if (block.type === 'button' && block.variant === 'primary') {
        expect(result.text.split(block.href)).toHaveLength(2);
      }
      if (
        block.type === 'image' ||
        (block.type === 'hero' && block.src !== '')
      ) {
        expect(result.text).toContain(`[${block.alt}]`);
      }
    }

    const component = `${type
      .split('_')
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join('')}Email`;
    expect(result.tsx).toContain(`export default function ${component}(`);
    expect(result.tsx.split('\n')[0]).toMatch(
      /^import \{ [A-Za-z, ]+ \} from 'react-email';$/,
    );
    expect(result.tsx).not.toContain('@react-email/components');
    expect(result.tsx).not.toContain('dangerouslySetInnerHTML');
    for (const block of ast.blocks) {
      expect(result.tsx).not.toContain(block.why);
      expect(result.html).not.toContain(block.why);
      expect(result.text).not.toContain(block.why);
    }

    const lint = runLint(result.html, ast, brand, result.resolved, {
      markedHtml: result.markedHtml,
      text: result.text,
    });
    expect(lintErrors(lint)).toEqual([]);
    expect(lint.filter((entry) => entry.status === 'warn')).toEqual([]);
    expect(lint.find((entry) => entry.id === 'IMG')?.status).toBe('pass');
    expect(lint.find((entry) => entry.id === 'CSS')?.status).toBe('pass');

    expect(await renderTsx(result.tsx)).toBe(result.html);
  });

  it('keeps every placeholder in the HTML, the text, and the .tsx defaults', async () => {
    const ast = prepare('password_reset', BRANDS.wide);
    const result = await renderEmail(ast, BRANDS.wide);
    for (const variable of ast.variables) {
      expect(result.html).toContain(`{{{${variable.key}}}}`);
      expect(result.text).toContain(`{{{${variable.key}}}}`);
      expect(result.tsx).toContain(
        `${camelCase(variable.key)} = '{{{${variable.key}}}}'`,
      );
    }
    expect(result.html).toContain('href="{{{reset_url}}}"');
    expect(result.tsx).toContain('PasswordResetEmail.PreviewProps = {');
  });

  it('keeps placeholders in href and src and only escapes &', async () => {
    const ast = copyOf('product_update');
    const image = ast.blocks[4] as unknown as Record<string, string>;
    image.src = 'https://acme.com/img/{{{image_id}}}.png';
    image.href = 'https://acme.com/a?x={{{a}}}&y={{{b}}}';
    ast.variables.push(
      { key: 'image_id', type: 'string' },
      { key: 'a', type: 'string' },
      { key: 'b', type: 'string' },
    );
    const result = await renderEmail(ast, BRANDS.wide);
    expect(result.html).toContain(
      'src="https://acme.com/img/{{{image_id}}}.png"',
    );
    expect(result.html).toContain(
      'href="https://acme.com/a?x={{{a}}}&amp;y={{{b}}}"',
    );
    expect(await renderTsx(result.tsx)).toBe(result.html);
  });

  it('escapes model text', async () => {
    const ast = copyOf('otp');
    (ast.blocks[2] as unknown as Record<string, string>).text =
      `<script>alert("x")</script> & 'quotes' {curly}`;
    const result = await renderEmail(ast, BRANDS.wide);
    expect(result.html).not.toContain('<script>');
    expect(result.html).toContain('&lt;script&gt;');
    const lint = runLint(result.html, ast, BRANDS.wide, result.resolved);
    expect(lint.find((entry) => entry.id === 'L18')?.status).toBe('pass');
    expect(lint.find((entry) => entry.id === 'L52')?.status).toBe('pass');
    expect(await renderTsx(result.tsx)).toBe(result.html);
  });

  it('gives byte-equal output on two runs', async () => {
    for (const type of EMAIL_TYPES) {
      const ast = prepare(type, brandFor(type));
      const first = await renderEmail(ast, brandFor(type));
      const second = await renderEmail(ast, brandFor(type));
      expect(second.html).toBe(first.html);
      expect(second.text).toBe(first.text);
      expect(second.tsx).toBe(first.tsx);
    }
  });
});

describe('renderer details (5.7)', () => {
  it('selects the header mode from the logo', async () => {
    const wide = await renderEmail(FIXTURE_ASTS.otp, BRANDS.wide);
    expect(wide.html).toContain('class="em-logo" alt="Acme"');
    const icon = await renderEmail(FIXTURE_ASTS.otp, BRANDS.icon);
    expect(icon.html).toMatch(
      /<img class="em-logo" role="presentation" alt=""/,
    );
    const text = await renderEmail(FIXTURE_ASTS.otp, BRANDS.text);
    expect(text.html).not.toContain('class="em-logo"');
    const svg = resolveTheme(
      makeBrand({
        logo: { url: 'https://acme.com/logo.svg', width: 120, height: 40 },
      }),
    );
    expect(svg.theme.logoMode).toBe('text');
    expect(svg.fixes.map((fix) => fix.id)).toEqual(['L27']);
  });

  it('prints the unsubscribe link and the address variable in marketing mail', async () => {
    const ast = autofix(
      FIXTURE_ASTS.newsletter,
      contextFor('newsletter', { brand: BRANDS.text }),
    ).value;
    const result = await renderEmail(ast, BRANDS.text);
    expect(result.html).toContain('href="{{{RESEND_UNSUBSCRIBE_URL}}}"');
    expect(result.html).toContain('{{{company_address}}}');
    expect(ast.variables.map((variable) => variable.key)).toContain(
      'company_address',
    );
    expect(ast.variables.map((variable) => variable.key)).not.toContain(
      'RESEND_UNSUBSCRIBE_URL',
    );
  });

  it('prints {{{company_name}}} when the kit has no name', async () => {
    const brand = makeBrand({ name: '', url: '' });
    const ast = autofix(FIXTURE_ASTS.otp, contextFor('otp', { brand })).value;
    const result = await renderEmail(ast, brand);
    expect(result.html).toContain('{{{company_name}}}');
    expect(
      lintErrors(runLint(result.html, ast, brand, result.resolved)),
    ).toEqual([]);
  });

  it('repeats the primary button at the end of a long marketing email (R08)', async () => {
    const ast = copyOf('winback');
    (ast.blocks[5] as unknown as Record<string, string>).text = 'More news. '
      .repeat(60)
      .trim();
    const tree = JSON.stringify(buildTree(ast, BRANDS.wide));
    expect(tree.split('{{{return_url}}}')).toHaveLength(3);
    const result = await renderEmail(ast, BRANDS.wide);
    expect(
      lintErrors(runLint(result.html, ast, BRANDS.wide, result.resolved)),
    ).toEqual([]);
  });

  it('renders a heading h1 as h2 when a hero exists', async () => {
    const ast = copyOf('product_update');
    (ast.blocks[5] as unknown as Record<string, string>).variant = 'h1';
    const result = await renderEmail(ast, BRANDS.wide);
    expect(result.html.match(/<h1/g)).toHaveLength(1);
  });

  it('stacks three cards and lets two cards sit side by side', async () => {
    const two = await renderEmail(FIXTURE_ASTS.newsletter, BRANDS.wide);
    expect(two.html).toContain('max-width:270px');
    const ast = copyOf('newsletter');
    const cards = ast.blocks[7] as unknown as {
      items: Array<Record<string, string>>;
    };
    cards.items.push({
      title: 'Third',
      text: 'One more card.',
      href: '',
      src: '',
      alt: '',
    });
    const three = await renderEmail(ast, BRANDS.wide);
    expect(three.html).not.toContain('max-width:270px');
    expect(three.html).toContain('max-width:552px;vertical-align:top');
  });

  it('gives camelCase prop names without collisions', () => {
    expect(camelCase('reset_url')).toBe('resetUrl');
    expect(camelCase('ORDER_ID')).toBe('orderId');
    const names = propNames([
      { key: 'reset_url', type: 'string' },
      { key: 'resetUrl', type: 'string' },
      { key: 'default', type: 'string' },
    ]);
    expect([...names.values()]).toEqual([
      'resetUrl',
      'resetUrl2',
      'defaultValue',
    ]);
  });
});

describe('theme and CSS (5.7.1, 5.9, 5.13.3)', () => {
  it('computes known contrast pairs', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });

  it('fixes weak colours and records each fix', () => {
    const { theme, fixes } = resolveTheme(
      makeBrand({
        text: '#CCCCCC',
        primary: '#FFFF00',
        primaryText: '#FFFFFF',
        link: '#EEEEEE',
      }),
    );
    expect(theme.text).toBe('#111111');
    expect(theme.primaryText).toBe('#111111');
    expect(theme.link).toBe('#111111');
    expect(theme.buttonBorder).toBe(true);
    expect(fixes.map((fix) => fix.field)).toEqual(
      expect.arrayContaining(['text', 'primaryText', 'link', 'primary']),
    );
    expect(theme.primary).toBe('#FFFF00');
  });

  it('uses the neutral colour for a value that is not #RRGGBB', () => {
    const { theme, fixes } = resolveTheme(makeBrand({ primary: 'red' }));
    expect(theme.primary).toBe('#111111');
    expect(fixes[0].id).toBe('A14');
  });

  it('keeps the dark palette readable', () => {
    expect(
      contrastRatio(DARK_PALETTE.text, DARK_PALETTE.bg),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(DARK_PALETTE.muted, DARK_PALETTE.surface),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps ENHANCEMENT_CSS free of < > & quotes and comments, and well under 16 KB', () => {
    expect(ENHANCEMENT_CSS).not.toMatch(/[<>&"']/);
    expect(ENHANCEMENT_CSS).not.toContain('/*');
    expect(Buffer.byteLength(ENHANCEMENT_CSS, 'utf8')).toBeLessThan(8192);
  });

  it('font stacks end with a generic family', () => {
    for (const brand of Object.values(BRANDS)) {
      const { theme } = resolveTheme(brand);
      for (const stack of [theme.fontBody, theme.fontHeading, theme.fontMono]) {
        expect(stack).toMatch(/(sans-serif|serif|monospace)$/);
      }
    }
  });
});

describe('source rules (5.7.6)', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? files(join(dir, entry.name))
        : [join(dir, entry.name)],
    );

  it('src/engine/render never uses dangerouslySetInnerHTML', () => {
    for (const file of files(join(REPO, 'src', 'engine', 'render'))) {
      expect(readFileSync(file, 'utf8'), file).not.toContain(
        'dangerouslySetInnerHTML',
      );
    }
  });

  it('src/engine/render never calls encodeURI or pretty: true', () => {
    for (const file of files(join(REPO, 'src', 'engine', 'render'))) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/encodeURI/);
      expect(source).not.toMatch(/pretty:\s*true/);
    }
  });

  it('every placeholder of the tree reaches the HTML', async () => {
    const ast = FIXTURE_ASTS.event;
    const result = await renderEmail(ast, BRANDS.wide);
    const keys = findPlaceholders(result.html);
    expect(new Set(keys)).toEqual(
      new Set(ast.variables.map((variable) => variable.key)),
    );
  });
});
