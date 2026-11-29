import { describe, expect, it } from 'vitest';
import {
  CACHED_INPUT_USD_PER_MTOK,
  estimateCostUsd,
  INPUT_USD_PER_MTOK,
  OUTPUT_USD_PER_MTOK,
} from '../../../src/engine/model/pricing';

describe('pricing', () => {
  it('uses the verified Cerebras prices', () => {
    expect(INPUT_USD_PER_MTOK).toBe(0.35);
    expect(OUTPUT_USD_PER_MTOK).toBe(0.75);
    expect(CACHED_INPUT_USD_PER_MTOK).toBe(INPUT_USD_PER_MTOK);
  });

  it('matches the lean typical run of the blueprint', () => {
    const usd = estimateCostUsd([
      { inputTokens: 1_100, cachedInputTokens: 0, outputTokens: 250 },
      { inputTokens: 4_500, cachedInputTokens: 0, outputTokens: 1_500 },
    ]);
    expect(usd).toBeCloseTo(0.0032725, 10);
  });

  it('bills cached input at the full input price', () => {
    const cached = estimateCostUsd([
      { inputTokens: 4_500, cachedInputTokens: 4_000, outputTokens: 0 },
    ]);
    const uncached = estimateCostUsd([
      { inputTokens: 4_500, cachedInputTokens: 0, outputTokens: 0 },
    ]);
    expect(cached).toBeCloseTo(uncached, 12);
  });

  it('is 0 with no calls', () => {
    expect(estimateCostUsd([])).toBe(0);
  });
});
