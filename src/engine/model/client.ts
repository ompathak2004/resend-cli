import type { ModelStep, ReasoningEffort, StepUsage } from '../types';

export interface JsonRequest {
  step: ModelStep;
  system: string;
  user: string;
  schemaName: 'email_plan' | 'email_ast' | 'ast_patch';
  schema: object;
  maxCompletionTokens: number;
  reasoningEffort: ReasoningEffort;
  temperature: number;
  timeoutMs: number;
  promptCacheKey?: string;
  signal?: AbortSignal;
}

export interface JsonResponse<T> {
  value: T;
  usage: StepUsage;
  model: string;
}

export interface ModelClient {
  readonly id: string;
  generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>>;
}

export const CHARS_PER_TOKEN_ESTIMATE = 3;

export const estimateTokens = (text: string): number =>
  Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);

export const estimateRequestTokens = (req: JsonRequest): number =>
  estimateTokens(req.system + req.user);
