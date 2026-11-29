import type {
  AutoFix,
  BrandKit,
  EmailType,
  Issue,
  TemplateVariable,
} from '../types';

export type LegalClass = 'transactional' | 'marketing';

export interface AstContext {
  type: EmailType;
  legalClass: LegalClass;
  language: string;
  brand?: BrandKit;
  approvedDomains?: string[];
  flagVariables?: TemplateVariable[];
}

export type InlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; label: string; href: string };

export interface InlineParse {
  segments: InlineSegment[];
  errors: string[];
}

export interface FixResult<T> {
  value: T;
  fixes: AutoFix[];
  issues: Issue[];
}

export interface ParseResult<T> {
  value: T | undefined;
  issues: Issue[];
}
