import type { EmailAst } from '../types';
import { emailSection, PATCH_RULES } from './repair';
import { cleanPromptText, section, sectionJson } from './wrap';
import type { BrandPromptView } from './write';

export const REFINE_HISTORY_TURNS = 3;
export const REFINE_REQUEST_MAX = 4000;

export const REFINE_LAST_LINE =
  'Apply the change request with the smallest patch. Keep every other field as it is. A change to colours, fonts, sizes, or the logo is not possible here: return "ops": [] and explain in message.';

export interface RefineUserInput {
  brand: BrandPromptView;
  allowedUrls: string[];
  preferences: string[];
  ast: EmailAst;
  variables: string[];
  history: string[];
  request: string;
}

export const buildRefineUser = (input: RefineUserInput): string =>
  [
    PATCH_RULES,
    section('brand', sectionJson(input.brand)),
    section('allowed_urls', sectionJson(input.allowedUrls)),
    section('preferences', sectionJson(input.preferences)),
    emailSection(input.ast),
    section('variables', sectionJson([...input.variables].sort())),
    section('history', sectionJson(input.history.slice(-REFINE_HISTORY_TURNS))),
    section(
      'change_request',
      sectionJson(cleanPromptText(input.request, REFINE_REQUEST_MAX)),
    ),
    REFINE_LAST_LINE,
  ].join('\n');
