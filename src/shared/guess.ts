// A total that's partly a guess says so, in the same words wherever it's shown: some of it went on a
// model whose price isn't known, and was counted at the stand-in price (costs.service.ts, guessedUsd).
export const guessNote = (amount: string): string => `includes a guess: ${amount} on a model whose price isn't known`;
