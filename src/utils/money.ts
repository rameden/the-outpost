// An amount in dollars as plain text, which reports.service.ts and routing-summary.service.ts had each written out
// for themselves. (costs.service.ts has usd, which says "$0" and "<$0.01" for the smallest amounts; this
// doesn't.)
//
// Pure: no Node APIs and no imports.

// Dollars to the cent: 1.5 → "$1.50", 0 → "$0.00", 0.004 → "$0.00".
export const dollars = (n: number) => `$${n.toFixed(2)}`;
