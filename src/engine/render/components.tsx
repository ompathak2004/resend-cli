import { parseInline, stripInline } from '../ast/inline';
import {
  COMPANY_ADDRESS_VARIABLE,
  placeholder,
  UNSUBSCRIBE_VARIABLE,
} from '../ast/variables';
import { RECIPES } from '../design/recipes';
import type {
  Block,
  BrandKit,
  ButtonBlock,
  CalloutBlock,
  CodeBlock,
  ColumnsBlock,
  EmailAst,
  FooterBlock,
  HeaderBlock,
  HeadingBlock,
  HeroBlock,
  ImageBlock,
  Item,
  ListBlock,
  TextBlock,
} from '../types';
import { ENHANCEMENT_CSS } from './css';
import {
  IMAGE_BOX,
  type ResolvedTheme,
  resolveTheme,
  type Theme,
  type ThemeKey,
  TYPE,
  WIDTH,
} from './theme';
import { concat, node, type RenderNode, type StyleObject, t } from './tree';

export const CENTER_TEXT_MAX = 120;
export const REPEAT_AFTER_CHARS = 600;
export const UNSUBSCRIBE_LABEL = 'Unsubscribe';
export const FOOTER_SEPARATOR = ' · ';

export interface BuildOptions {
  markBlocks?: boolean;
  resolved?: ResolvedTheme;
}

type TypeKey = keyof typeof TYPE;

const textStyle = (
  size: TypeKey,
  color: ThemeKey,
  font: 'fontBody' | 'fontHeading' | 'fontMono' = 'fontBody',
  extra: StyleObject = {},
): StyleObject => {
  const scale = TYPE[size];
  return {
    margin: 0,
    fontFamily: t(font),
    fontSize: scale.fontSize,
    lineHeight: scale.lineHeight,
    fontWeight: scale.fontWeight,
    color: t(color),
    ...extra,
  };
};

const pad = (value: number): string => (value === 0 ? '0' : `${value}px`);

const link = (
  href: string,
  label: string,
  extra: StyleObject = {},
): RenderNode =>
  node(
    'Link',
    {
      className: 'em-link',
      href,
      style: { color: t('link'), textDecoration: 'underline', ...extra },
    },
    [label],
  );

const inline = (text: string): Array<RenderNode | string> =>
  parseInline(text).segments.map((segment) => {
    if (segment.kind === 'bold') {
      return node('strong', {}, [segment.text]);
    }
    if (segment.kind === 'link') {
      return link(segment.href, segment.label);
    }
    return segment.text;
  });

const textNode = (
  className: 'em-text' | 'em-muted',
  style: StyleObject,
  children: Array<RenderNode | string>,
): RenderNode => node('Text', { className, style }, children);

const imageNode = (
  src: string,
  alt: string,
  width: number,
  height: number,
  extra: StyleObject = {},
): RenderNode =>
  node('Img', {
    src,
    alt,
    width,
    height,
    style: {
      display: 'block',
      width: '100%',
      maxWidth: width,
      height: 'auto',
      border: 0,
      backgroundColor: t('surface'),
      color: t('muted'),
      fontFamily: t('fontBody'),
      fontSize: 14,
      lineHeight: '20px',
      ...extra,
    },
  });

class Builder {
  constructor(
    private readonly ast: EmailAst,
    private readonly theme: Theme,
    private readonly options: BuildOptions,
  ) {}

  private wrapper(
    index: number,
    top: number,
    gap: number,
    children: RenderNode[],
    extra: StyleObject = {},
  ): RenderNode {
    const props: Record<string, StyleObject | string | ReturnType<typeof t>> = {
      className: 'em-bg',
      tdClassName: 'em-pad',
      bgcolor: t('bg'),
      style: {
        backgroundColor: t('bg'),
        ...extra,
        padding: `${pad(top)} 24px ${pad(gap)} 24px`,
      },
    };
    if (this.options.markBlocks) {
      props['data-b'] = String(index);
    }
    return node('Section', props, children);
  }

  header(block: HeaderBlock, index: number): RenderNode {
    const theme = this.theme;
    const align = block.align;
    const nameStyle = textStyle('body', 'text', 'fontHeading', {
      fontSize: 20,
      lineHeight: '32px',
      fontWeight: 700,
      textAlign: align,
    });
    if (theme.logoMode === 'wide') {
      return this.wrapper(index, 0, 32, [
        node('Img', {
          className: 'em-logo',
          src: theme.logoUrl,
          width: theme.logoWidth,
          height: theme.logoHeight,
          alt: theme.logoAlt,
          style: {
            display: 'block',
            border: 0,
            margin: align === 'center' ? '0 auto' : 0,
            backgroundColor: t('bg'),
            color: t('text'),
            fontFamily: t('fontHeading'),
            fontSize: 20,
            lineHeight: '32px',
            fontWeight: 700,
          },
        }),
      ]);
    }
    if (theme.logoMode === 'icon') {
      return this.wrapper(index, 0, 32, [
        node('Row', { align, style: { width: 'auto' } }, [
          node('Column', { width: theme.logoWidth + 8, valign: 'middle' }, [
            node('Img', {
              className: 'em-logo',
              src: theme.logoUrl,
              width: theme.logoWidth,
              height: theme.logoHeight,
              alt: '',
              role: 'presentation',
              style: { display: 'block', border: 0, backgroundColor: t('bg') },
            }),
          ]),
          node('Column', { valign: 'middle' }, [
            textNode('em-text', { ...nameStyle, textAlign: 'left' }, [
              theme.name,
            ]),
          ]),
        ]),
      ]);
    }
    return this.wrapper(index, 0, 32, [
      textNode('em-text', nameStyle, [theme.name]),
    ]);
  }

  hero(block: HeroBlock, index: number): RenderNode {
    const children: RenderNode[] = [];
    if (block.src !== '') {
      children.push(
        imageNode(block.src, block.alt, IMAGE_BOX.width, IMAGE_BOX.height, {
          marginBottom: 24,
        }),
      );
    }
    children.push(
      node(
        'Heading',
        {
          as: 'h1',
          className: 'em-text',
          style: textStyle('h1', 'text', 'fontHeading', {
            textAlign: block.align,
          }),
        },
        [block.title],
      ),
    );
    if (block.text !== '') {
      children.push(
        textNode(
          'em-text',
          textStyle('body', 'text', 'fontBody', {
            margin: '12px 0 0 0',
            textAlign: block.align,
          }),
          [block.text],
        ),
      );
    }
    return this.wrapper(index, 8, 24, children);
  }

  heading(block: HeadingBlock, index: number): RenderNode {
    const hasHero = this.ast.blocks.some((entry) => entry.type === 'hero');
    const level = block.variant === 'h1' && hasHero ? 'h2' : block.variant;
    return this.wrapper(index, 8, 12, [
      node(
        'Heading',
        {
          as: level,
          className: 'em-text',
          style: textStyle(level, 'text', 'fontHeading', {
            textAlign: block.align,
          }),
        },
        [block.text],
      ),
    ]);
  }

  text(block: TextBlock, index: number): RenderNode {
    const align =
      block.align === 'center' &&
      stripInline(block.text).length <= CENTER_TEXT_MAX
        ? 'center'
        : 'left';
    const size: TypeKey =
      block.variant === 'lead'
        ? 'lead'
        : block.variant === 'muted'
          ? 'small'
          : 'body';
    const muted = block.variant === 'muted';
    return this.wrapper(index, 0, 16, [
      textNode(
        muted ? 'em-muted' : 'em-text',
        textStyle(size, muted ? 'muted' : 'text', 'fontBody', {
          textAlign: align,
        }),
        inline(block.text),
      ),
    ]);
  }

  button(block: ButtonBlock, index: number): RenderNode {
    const theme = this.theme;
    const primary = block.variant === 'primary';
    const fill = primary ? t('primary') : t('bg');
    const rowStyle: StyleObject = {
      width: '100%',
      maxWidth: WIDTH.button,
      backgroundColor: fill,
      borderRadius: t('radius'),
    };
    let className = 'em-btn';
    if (!primary) {
      rowStyle.border = concat('1px solid ', t('text'));
    } else if (theme.buttonBorder) {
      rowStyle.border = concat('1px solid ', t('text'));
    } else if (theme.ring) {
      rowStyle.border = concat('1px solid ', t('primary'));
    }
    if (primary && theme.ring) {
      className = 'em-btn em-ring';
    }
    const buttonStyle: StyleObject = {
      display: 'block',
      padding: '15px 24px',
      backgroundColor: fill,
      borderRadius: t('radius'),
      color: primary ? t('primaryText') : t('text'),
      fontFamily: t('fontBody'),
      fontSize: 16,
      fontWeight: t('buttonWeight'),
      textAlign: 'center',
      textDecoration: 'none',
    };
    if (theme.buttonUppercase) {
      buttonStyle.textTransform = 'uppercase';
      buttonStyle.letterSpacing = '0.5px';
    }
    const children: RenderNode[] = [
      node(
        'Row',
        { align: block.align, className, bgcolor: fill, style: rowStyle },
        [
          node(
            'Column',
            { align: 'center', style: { borderRadius: t('radius') } },
            [
              node('Button', { href: block.href, style: buttonStyle }, [
                block.text,
              ]),
            ],
          ),
        ],
      ),
    ];
    if (block.note !== '') {
      children.push(
        node(
          'Text',
          {
            className: 'em-muted',
            'data-skip-in-text': 'true',
            style: textStyle('small', 'muted', 'fontBody', {
              margin: '16px 0 0 0',
            }),
          },
          [
            block.note,
            node('br'),
            link(block.href, block.href, { wordBreak: 'break-all' }),
          ],
        ),
      );
    }
    return this.wrapper(index, 8, 24, children);
  }

  image(block: ImageBlock, index: number): RenderNode {
    const children: RenderNode[] = [
      imageNode(block.src, block.alt, IMAGE_BOX.width, IMAGE_BOX.height),
    ];
    const caption =
      block.note !== '' ? block.note : block.href !== '' ? block.alt : '';
    if (caption !== '') {
      children.push(
        textNode(
          'em-muted',
          textStyle('small', 'muted', 'fontBody', {
            margin: '8px 0 0 0',
            textAlign: block.align,
          }),
          [block.href !== '' ? link(block.href, caption) : caption],
        ),
      );
    }
    return this.wrapper(index, 0, 24, children);
  }

  divider(index: number): RenderNode {
    return this.wrapper(index, 0, 24, [
      node('Hr', {
        className: 'em-border',
        style: { margin: 0, borderTop: concat('1px solid ', t('border')) },
      }),
    ]);
  }

  columns(block: ColumnsBlock, index: number): RenderNode {
    const stacked = block.items.length > 2;
    const cards = block.items.map((item: Item) => {
      const width = stacked ? WIDTH.content : WIDTH.card;
      const inner: RenderNode[] = [];
      if (item.src !== '') {
        inner.push(
          stacked
            ? imageNode(item.src, item.alt, IMAGE_BOX.width, IMAGE_BOX.height, {
                marginBottom: 12,
              })
            : imageNode(item.src, item.alt, IMAGE_BOX.card, IMAGE_BOX.card, {
                marginBottom: 12,
              }),
        );
      }
      if (item.title !== '') {
        inner.push(
          textNode(
            'em-text',
            textStyle('body', 'text', 'fontBody', {
              fontWeight: 600,
              margin: '0 0 4px 0',
            }),
            [item.href !== '' ? link(item.href, item.title) : item.title],
          ),
        );
      }
      inner.push(
        textNode('em-muted', textStyle('small', 'muted'), inline(item.text)),
      );
      return node(
        'div',
        {
          className: 'em-col',
          style: {
            display: 'inline-block',
            width: '100%',
            maxWidth: width,
            verticalAlign: 'top',
          },
        },
        [
          node(
            'Section',
            { style: { padding: stacked ? '0 0 16px 0' : '0 12px 16px 0' } },
            inner,
          ),
        ],
      );
    });
    return this.wrapper(index, 0, 24, cards, {
      fontSize: 0,
      textAlign: 'left',
    });
  }

  code(block: CodeBlock, index: number): RenderNode {
    const children: RenderNode[] = [];
    if (block.title !== '') {
      children.push(
        textNode(
          'em-text',
          textStyle('body', 'text', 'fontBody', {
            margin: '0 0 8px 0',
            textAlign: block.align,
          }),
          [block.title],
        ),
      );
    }
    children.push(
      node(
        'Section',
        {
          className: 'em-surface',
          bgcolor: t('surface'),
          style: {
            backgroundColor: t('surface'),
            borderRadius: 8,
            padding: '16px 8px',
          },
        },
        [
          textNode(
            'em-text',
            textStyle('code', 'text', 'fontMono', {
              letterSpacing: TYPE.code.letterSpacing,
              textAlign: 'center',
              wordBreak: 'break-all',
            }),
            [block.text],
          ),
        ],
      ),
    );
    if (block.note !== '') {
      children.push(
        textNode(
          'em-muted',
          textStyle('small', 'muted', 'fontBody', {
            margin: '8px 0 0 0',
            textAlign: block.align,
          }),
          [block.note],
        ),
      );
    }
    return this.wrapper(index, 0, 24, children);
  }

  list(block: ListBlock, index: number): RenderNode {
    if (block.variant === 'rows') {
      const recipe = RECIPES[this.ast.type];
      const firstRows = this.ast.blocks.findIndex(
        (entry) => entry.type === 'list' && entry.variant === 'rows',
      );
      const emphasize =
        firstRows === index &&
        (recipe?.slots.some((slot) => slot.props?.emphasizeLast === true) ??
          false);
      const cell = (color: 'muted' | 'text', last: boolean): StyleObject => ({
        padding: '8px 8px 8px 0',
        borderBottom: concat('1px solid ', t('border')),
        fontFamily: t('fontBody'),
        fontSize: TYPE.body.fontSize,
        lineHeight: TYPE.body.lineHeight,
        fontWeight: last && emphasize ? 700 : 400,
        color: t(color),
      });
      const rows = block.items.map((item: Item, itemIndex: number) => {
        const last = itemIndex === block.items.length - 1;
        return node('Row', {}, [
          node(
            'Column',
            {
              className: 'em-muted em-border',
              width: '60%',
              valign: 'top',
              style: cell('muted', last),
            },
            inline(item.title),
          ),
          node(
            'Column',
            {
              className: 'em-text em-border',
              width: '40%',
              align: 'right',
              valign: 'top',
              style: { ...cell('text', last), textAlign: 'right' },
            },
            inline(item.text),
          ),
        ]);
      });
      return this.wrapper(index, 0, 16, rows);
    }
    const tag = block.variant === 'number' ? 'ol' : 'ul';
    return this.wrapper(index, 0, 16, [
      node(
        tag,
        { style: { margin: 0, padding: '0 0 0 24px' } },
        block.items.map((item: Item) =>
          node(
            'li',
            {
              className: 'em-text',
              style: textStyle('body', 'text', 'fontBody', {
                margin: '0 0 8px 0',
              }),
            },
            inline(item.text),
          ),
        ),
      ),
    ]);
  }

  callout(block: CalloutBlock, index: number): RenderNode {
    const toneKey: Record<CalloutBlock['variant'], ThemeKey> = {
      info: 'toneInfo',
      success: 'toneSuccess',
      warning: 'toneWarning',
      danger: 'toneDanger',
    };
    const inner: RenderNode[] = [];
    if (block.title !== '') {
      inner.push(
        textNode(
          'em-text',
          textStyle('body', 'text', 'fontBody', {
            fontWeight: 700,
            margin: '0 0 4px 0',
          }),
          [block.title],
        ),
      );
    }
    inner.push(
      textNode('em-text', textStyle('body', 'text'), inline(block.text)),
    );
    return this.wrapper(index, 0, 24, [
      node(
        'Section',
        {
          className: 'em-surface',
          bgcolor: t('surface'),
          style: {
            backgroundColor: t('surface'),
            borderLeft: concat(
              '4px solid ',
              t(toneKey[block.variant] ?? 'toneInfo'),
            ),
            padding: '16px',
          },
        },
        inner,
      ),
    ]);
  }

  footer(block: FooterBlock, index: number): RenderNode {
    const theme = this.theme;
    const marketing = block.variant === 'marketing';
    const lineStyle = (last: boolean) =>
      textStyle('small', 'muted', 'fontBody', {
        margin: last ? 0 : '0 0 8px 0',
        textAlign: block.align,
      });
    const lines: Array<Array<RenderNode | string>> = [inline(block.text)];
    const company = theme.legalName.includes(theme.name)
      ? theme.legalName
      : `${theme.name}${FOOTER_SEPARATOR}${theme.legalName}`;
    lines.push([
      theme.hostname === ''
        ? company
        : `${company}${FOOTER_SEPARATOR}${theme.hostname}`,
    ]);
    const address =
      theme.address !== ''
        ? theme.address
        : marketing
          ? placeholder(COMPANY_ADDRESS_VARIABLE)
          : '';
    if (address !== '') {
      lines.push([address]);
    }
    const links: RenderNode[] = [];
    if (marketing) {
      links.push(link(placeholder(UNSUBSCRIBE_VARIABLE), UNSUBSCRIBE_LABEL));
    }
    for (const item of block.items.slice(0, 4)) {
      links.push(link(item.href, item.title));
    }
    if (links.length > 0) {
      const joined: Array<RenderNode | string> = [];
      links.forEach((entry, position) => {
        if (position > 0) {
          joined.push(FOOTER_SEPARATOR);
        }
        joined.push(entry);
      });
      lines.push(joined);
    }
    return this.wrapper(index, 0, 0, [
      node('Hr', {
        className: 'em-border',
        style: {
          margin: '0 0 24px 0',
          borderTop: concat('1px solid ', t('border')),
        },
      }),
      ...lines.map((children, position) =>
        textNode(
          'em-muted',
          lineStyle(position === lines.length - 1),
          children,
        ),
      ),
    ]);
  }

  block(block: Block, index: number): RenderNode {
    switch (block.type) {
      case 'header':
        return this.header(block, index);
      case 'hero':
        return this.hero(block, index);
      case 'heading':
        return this.heading(block, index);
      case 'text':
        return this.text(block, index);
      case 'button':
        return this.button(block, index);
      case 'image':
        return this.image(block, index);
      case 'divider':
        return this.divider(index);
      case 'columns':
        return this.columns(block, index);
      case 'code':
        return this.code(block, index);
      case 'list':
        return this.list(block, index);
      case 'callout':
        return this.callout(block, index);
      case 'footer':
        return this.footer(block, index);
      default:
        return this.wrapper(index, 0, 0, []);
    }
  }
}

const copyAfter = (ast: EmailAst, from: number): number =>
  ast.blocks.slice(from + 1).reduce((sum, block) => {
    switch (block.type) {
      case 'hero':
        return sum + block.title.length + block.text.length;
      case 'heading':
      case 'text':
      case 'callout':
        return (
          sum +
          stripInline(block.text).length +
          ('title' in block ? block.title.length : 0)
        );
      case 'list':
      case 'columns':
        return (
          sum +
          block.items.reduce(
            (total: number, item: Item) =>
              total + item.title.length + stripInline(item.text).length,
            0,
          )
        );
      default:
        return sum;
    }
  }, 0);

export const repeatButtonIndex = (
  ast: EmailAst,
  legalClass: string,
): number => {
  if (legalClass !== 'marketing') {
    return -1;
  }
  const index = ast.blocks.findIndex(
    (block) => block.type === 'button' && block.variant === 'primary',
  );
  if (index === -1) {
    return -1;
  }
  return copyAfter(ast, index) > REPEAT_AFTER_CHARS ? index : -1;
};

export const buildTree = (
  ast: EmailAst,
  brand?: BrandKit,
  options: BuildOptions = {},
): RenderNode => {
  const resolved = options.resolved ?? resolveTheme(brand);
  const theme = resolved.theme;
  const builder = new Builder(ast, theme, options);
  const blocks = ast.blocks.map((block, index) => builder.block(block, index));
  const footer = ast.blocks.find((block) => block.type === 'footer');
  const repeat = repeatButtonIndex(
    ast,
    footer?.type === 'footer' ? footer.variant : 'transactional',
  );
  if (repeat !== -1) {
    const original = ast.blocks[repeat] as ButtonBlock;
    blocks.splice(
      blocks.length - 1,
      0,
      builder.button({ ...original, note: '' }, repeat),
    );
  }
  return node('Html', { lang: theme.lang, dir: theme.dir }, [
    node('Head', {}, [
      node('title', {}, [ast.subject]),
      node('meta', {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      }),
      node('meta', { name: 'color-scheme', content: 'light dark' }),
      node('meta', { name: 'supported-color-schemes', content: 'light dark' }),
      node('meta', {
        name: 'format-detection',
        content: 'telephone=no, date=no, address=no, email=no',
      }),
      node('style', {}, [ENHANCEMENT_CSS]),
    ]),
    node(
      'Body',
      { style: { backgroundColor: t('bg'), margin: 0, padding: 0 } },
      [
        node('Preview', { useTitleTag: false }, [ast.preheader]),
        node(
          'Section',
          {
            className: 'em-bg',
            bgcolor: t('bg'),
            style: { backgroundColor: t('bg'), padding: '32px 0' },
          },
          [
            node(
              'Container',
              {
                className: 'em-bg',
                bgcolor: t('bg'),
                style: { maxWidth: WIDTH.container, backgroundColor: t('bg') },
              },
              blocks,
            ),
          ],
        ),
      ],
    ),
  ]);
};
