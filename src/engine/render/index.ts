import { type BrandKit, type EmailAst, EngineError } from '../types';
import { buildTree } from './components';
import { type ResolvedTheme, resolveTheme } from './theme';
import { toHtml } from './to-html';
import { toText } from './to-text';
import { toTsx } from './to-tsx';

export interface RenderResult {
  html: string;
  markedHtml: string;
  text: string;
  tsx: string;
  resolved: ResolvedTheme;
}

export const renderEmail = async (
  ast: EmailAst,
  brand?: BrandKit,
): Promise<RenderResult> => {
  const resolved = resolveTheme(brand);
  const tree = buildTree(ast, brand, { resolved });
  const marked = buildTree(ast, brand, { resolved, markBlocks: true });
  try {
    const html = await toHtml(tree, resolved.theme);
    const markedHtml = await toHtml(marked, resolved.theme);
    return {
      html,
      markedHtml,
      text: toText(html),
      tsx: toTsx(ast, tree, resolved.theme),
      resolved,
    };
  } catch (error) {
    throw new EngineError(
      'react_email_render_error',
      'React Email could not render the template.',
      { cause: error },
    );
  }
};

export { buildTree } from './components';
export { ENHANCEMENT_CSS } from './css';
export { resolveTheme } from './theme';
export { toHtml } from './to-html';
export { toText } from './to-text';
export { toTsx } from './to-tsx';
