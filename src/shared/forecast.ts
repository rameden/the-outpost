// A forecast as it's said, for the server and the page alike: a time first, and a cost only ever
// as one at API prices. The numbers are services/run/forecast.service.ts's.

// A middle and the range the middle half of the past ones fell in (forecast.service.ts, Usual).
export type UsualRange = { mid: number; low: number; high: number };

// What the page is given for one crew member's usual quest (GET /api/forecast), or for one step of
// a plan (an ask's `estimates`): seconds, and how many past quests they're worked out from. A time
// only: no cost is shown yet, and when one is it comes second and says it's at API prices.
export type TimeEstimate = {
  seconds: UsualRange;
  quests: number;
  from: "project" | "all"; // that project's quests, or all of that member's
};
// A plan step's: which step, and the same.
export type StepEstimate = { n: number } & TimeEstimate;

// An estimate as it came over the wire or out of a saved feed, or nothing when it doesn't read as
// one: the page shows no time rather than a wrong one.
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const amount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
export function readEstimate(v: unknown): TimeEstimate | undefined {
  if (!isRecord(v) || !isRecord(v.seconds)) return undefined;
  const { mid, low, high } = v.seconds;
  if (!amount(mid) || !amount(low) || !amount(high)) return undefined;
  return { seconds: { mid, low, high }, quests: amount(v.quests) ? v.quests : 0, from: v.from === "project" ? "project" : "all" };
}
export function readStepEstimate(v: unknown): StepEstimate | undefined {
  const read = readEstimate(v);
  return read && isRecord(v) && typeof v.n === "number" && Number.isInteger(v.n) ? { n: v.n, ...read } : undefined;
}

export const AT_API_PRICES = "at API prices";
export const clock = (seconds: number) => (seconds < 90 ? `${Math.round(seconds)} s` : `${(seconds / 60).toFixed(1)} min`);
export const money = (usd: number) => `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
// "about 4.2 min (usually 1.5 min to 9.0 min)"; the range is left out when it has no width.
export const about = (u: UsualRange, unit: (n: number) => string) => `about ${unit(u.mid)}${u.low < u.high ? ` (usually ${unit(u.low)} to ${unit(u.high)})` : ""}`;
export const aboutTime = (u: UsualRange) => about(u, clock);

// A ticket's brief as its Start step drafts it (the page's startBrief: "Work on OP-3: …", then
// "The ticket is attached: read it first."), with or without the @handle a direct start leads with.
// The backtest tells a run started from a ticket by this and nothing else: no log keeps it.
export const isTicketBrief = (task: string) => /^(?:@\S+ )?Work on \S+: /.test(task) && task.includes("The ticket is attached: read it first.");
