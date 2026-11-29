import type { StepUsage } from '../types';

export const INPUT_USD_PER_MTOK = 0.35;
export const OUTPUT_USD_PER_MTOK = 0.75;
export const CACHED_INPUT_USD_PER_MTOK = INPUT_USD_PER_MTOK;

export const PRICE = {
  model: 'gpt-oss-120b',
  inputPerMTok: INPUT_USD_PER_MTOK,
  outputPerMTok: OUTPUT_USD_PER_MTOK,
  cachedInputPerMTok: CACHED_INPUT_USD_PER_MTOK,
  asOf: '2026-11-29',
} as const;

export const estimateCostUsd = (
  steps: Pick<
    StepUsage,
    'inputTokens' | 'cachedInputTokens' | 'outputTokens'
  >[],
): number => {
  let usd = 0;
  for (const step of steps) {
    const cached = Math.min(step.cachedInputTokens, step.inputTokens);
    usd +=
      (step.inputTokens - cached) * PRICE.inputPerMTok +
      cached * PRICE.cachedInputPerMTok +
      step.outputTokens * PRICE.outputPerMTok;
  }
  return usd / 1_000_000;
};
