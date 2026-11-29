import type { AstContext } from '../../../src/engine/ast/types';
import { RECIPES } from '../../../src/engine/design/recipes';
import type { EmailAst, EmailType } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';
import { makeBrand } from '../render/brand';

export const BRAND = makeBrand({
  logo: { url: 'https://acme.com/logo.png', width: 120, height: 40 },
});

export const contextFor = (
  type: EmailType,
  extra: Partial<AstContext> = {},
): AstContext => ({
  type,
  legalClass: RECIPES[type].legalClass,
  language: 'en',
  brand: BRAND,
  ...extra,
});

export const copyOf = (type: EmailType): EmailAst =>
  JSON.parse(JSON.stringify(FIXTURE_ASTS[type])) as EmailAst;

export const block = (ast: EmailAst, index: number): Record<string, unknown> =>
  ast.blocks[index] as unknown as Record<string, unknown>;
