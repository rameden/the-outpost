// A total that's partly a guess says so, in the same words wherever it's shown: some of it went on a
// model whose price wasn't known, back when that was counted at the dearest price listed (costs.service.ts,
// guessedUsd). Such a model counts as nothing now, so only what was logged before 12/23/2026 has a guess in it.
export const guessNote = (amount: string): string => `includes a guess: ${amount} on a model whose price wasn't known`;
