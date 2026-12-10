// A fresh token tally, which several parts of the camp had each written out for themselves.
//
// Pure: no Node APIs and no imports.

// Tokens in, out, read from the cache and written to it, all at nothing: a new object each time,
// to add a run's replies into.
export const zeroUsage = (): { input: number; output: number; cacheRead: number; cacheWrite: number } =>
  ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

// What one model request read in: its fresh input, plus what it read from the cache and wrote to
// it. For a run's last request, that is how full its context was when it ended.
export const inputSize = (u: { input: number; cacheRead?: number; cacheWrite?: number }): number =>
  u.input + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
