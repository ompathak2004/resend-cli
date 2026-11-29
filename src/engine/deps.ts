import type { BrandDeps, EngineDeps } from './types';

export function toBrandDeps(
  deps: Omit<EngineDeps, 'model' | 'fetch'>,
): BrandDeps {
  const signal = deps.signal ?? new AbortController().signal;
  return {
    transport: deps.transport,
    resolveDns: deps.resolveDns,
    store: deps.store,
    now: () => deps.clock.now(),
    sleep: (ms: number) => deps.clock.sleep(ms, signal),
    signal,
    emit: (event) => deps.onEvent?.(event),
  };
}
