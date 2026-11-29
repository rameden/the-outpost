// A fresh token tally, which several parts of the camp had each written out for themselves.
//
// Pure: no Node APIs and no imports.

// Tokens in, out, read from the cache and written to it, all at nothing: a new object each time,
// to add a run's replies into.
export const zeroUsage = (): { input: number; output: number; cacheRead: number; cacheWrite: number } =>
  ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
