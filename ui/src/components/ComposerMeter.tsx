// The meter at the message box's edge, a ring in a ring: how full this conversation's next turn will be, and how
// much of your plan's weekly limit is used (on an API key: the latest run's spend against the
// budget). Off until you turn it on in Settings → Appearance. It asks the server for nothing of
// its own: the context comes with the conversation, the limits with the camp's state.
import type { CampState, Conversation } from "../types/camp.ts";
import { showMeter } from "../stores/prefs.store.ts";
import { say } from "../services/bus.service.ts";
import { kTok, shortModel, moneyShort } from "../utils/format.ts";
import { ContextMeter } from "../parts/parts.tsx";
import { shortDate, timeOfDay } from "../../../src/shared/dates.ts";

// Where a figure turns amber, and where it turns red.
export const AMBER = 0.8, RED = 0.95;
export type MeterLevel = "" | "warn" | "full";
export const meterLevel = (fraction: number | null | undefined): MeterLevel =>
  fraction == null ? "" : fraction >= RED ? "full" : fraction >= AMBER ? "warn" : "";

const pct = (fraction: number) => `${Math.min(100, Math.round(fraction * 100))}%`;
const money = (n: number) => `$${n.toFixed(2)}`;
const windowSize = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}K`);
// "3:40 PM" for a reset later today, "12/14 3:40 PM" for one on another day.
export function resetAt(ms: number, now = Date.now()): string {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString();
  return sameDay ? timeOfDay(ms) : `${shortDate(ms)} ${timeOfDay(ms)}`;
}

type Limit = CampState["limits"][number];
const used = (l: Limit): number | null => (l.status === "rejected" ? 1 : l.utilization ?? null);
// The plan limit nearest to used up, among those whose figure is known.
export function tightest(limits: Limit[]): Limit | null {
  let top: Limit | null = null;
  for (const l of limits) if (used(l) != null && (!top || used(l)! > used(top)!)) top = l;
  return top;
}
// The limit the ring is for: your plan's weekly one. Until that's known, the nearest to used up of those
// that hold everything; never one model's own ("weekly Fable limit"), which would read as the whole plan's.
const oneModels = (l: Limit) => /^(model:|seven_day_)/.test(l.type);
export const ringLimit = (limits: Limit[]): Limit | null =>
  limits.find((l) => l.type === "seven_day" && used(l) != null) ?? tightest(limits.filter((l) => !oneModels(l)));
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export type MeterConversation = Pick<Conversation, "context" | "expeditions" | "project">;
type Figure = { key: string; short: string; fraction: number | null; lines: string[] };

// What the meter shows, from what the page already has. Empty: nothing to show yet.
export function meterFigures(S: CampState, conversation?: MeterConversation, now = Date.now()): Figure[] {
  const out: Figure[] = [];
  const c = conversation?.context;
  if (c) {
    const fraction = c.window ? c.tokens / c.window : null;
    out.push({
      key: "context", fraction,
      short: `Context ${fraction == null ? kTok(c.tokens) : pct(fraction)}`,
      lines: [fraction == null
        ? `Context: ${kTok(c.tokens)} tokens at the end of the last run, on ${shortModel(c.model)} (its window isn't known here).`
        : `Context: ${kTok(c.tokens)} of ${windowSize(c.window!)} tokens (${pct(fraction)}) at the end of the last run, on ${shortModel(c.model)}. The next turn starts from there.`],
    });
  }
  if (S.runtime === "claude-code") {
    const known = (S.limits ?? []).filter((l) => used(l) != null);
    // One model's limits alone are said in words, with no ring.
    const ring = ringLimit(known), top = ring ?? tightest(known);
    if (top) out.push({
      key: "limit", fraction: ring && used(ring),
      short: `${capital(top.label)} ${pct(used(top)!)}${top.resetsAt ? `, resets ${resetAt(top.resetsAt, now)}` : ""}`,
      lines: known.map((l) => `${capital(l.label)}: ${l.status === "rejected" ? "used up" : `${pct(used(l)!)} used`}${l.resetsAt ? `, resets ${resetAt(l.resetsAt, now)}` : ""}.`),
    });
  } else {
    // On an API key there's no plan window: the budget each run may spend, and what the latest run has.
    const project = conversation && S.history?.projects.find((p) => p.id === conversation.project);
    const budget = project?.settings?.budgetUsd ?? S.budgetUsd;
    if (budget) {
      const run = conversation?.expeditions.at(-1);
      const spent = run ? (S.quests ?? []).reduce((sum, q) => sum + (q.expedition === run ? q.cost : 0), 0) : 0;
      const part = run ? (S.quests ?? []).reduce((sum, q) => sum + (q.expedition === run ? q.guessedUsd ?? 0 : 0), 0) : 0;
      out.push({
        key: "budget", fraction: spent / budget,
        short: `Budget ${moneyShort(spent, part)} of ${money(budget)}`,
        lines: [run
          ? `Budget: the latest run here spent ${money(spent)} of the ${money(budget)} a run may spend.`
          : `Budget: a run may spend ${money(budget)}.`],
      });
    }
  }
  return out;
}

// The figures as the Parts Catalog's ContextMeter draws them: the plan limit (or the budget) as the outer
// ring, the context as the inner, each in its level's colour, and the fuller of them in the middle. A figure
// with no fraction (a window that isn't known) has no ring: it stays as words beside it.
export function ComposerMeter({ S, conversation }: { S: CampState | null; conversation?: MeterConversation }) {
  const shown = showMeter.use();
  if (!shown || !S) return null;
  const figures = meterFigures(S, conversation);
  if (!figures.length) return null;
  const context = figures.find((f) => f.key === "context");
  const limit = figures.find((f) => f.key !== "context");
  return (
    <ContextMeter context={context?.fraction} limit={limit?.fraction} warn={AMBER} full={RED}
      figure={figures.filter((f) => f.fraction == null).map((f) => f.short).join(" · ") || undefined}
      label={figures.map((f) => f.short).join("; ")}
      lines={figures.flatMap((f) => f.lines.map((text) => ({ text, level: (f.lines.length === 1 && meterLevel(f.fraction)) || undefined })))}
      onOpenUsage={() => say({ do: "open-activity", tab: "usage" })} />
  );
}
