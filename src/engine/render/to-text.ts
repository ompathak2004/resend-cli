import { toPlainText } from 'react-email';

type PlainTextOptions = NonNullable<Parameters<typeof toPlainText>[1]>;

interface TextElement {
  attribs?: Record<string, string>;
}

interface TextBuilder {
  addInline: (text: string) => void;
  addLineBreak: () => void;
}

const altOf = (element: TextElement): string =>
  (element.attribs?.alt ?? '').trim();

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
  selector,
  options: { uppercase: false },
}));

const OPTIONS = {
  formatters: {
    imageAlt: (element: TextElement, _walk: unknown, builder: TextBuilder) => {
      const alt = altOf(element);
      if (alt !== '') {
        builder.addInline(`[${alt}]`);
      }
    },
    logoAlt: (element: TextElement, _walk: unknown, builder: TextBuilder) => {
      const alt = altOf(element);
      if (alt !== '') {
        builder.addInline(alt);
      }
    },
  },
  selectors: [
    ...HEADINGS,
    { selector: 'img', format: 'imageAlt' },
    { selector: 'img.em-logo', format: 'logoAlt' },
    { selector: 'title', format: 'skip' },
    { selector: 'style', format: 'skip' },
  ],
} as unknown as PlainTextOptions;

export const toText = (html: string): string =>
  toPlainText(html, OPTIONS)
    .split('\n')
    .map((line) => line.replace(/[ \t ]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
