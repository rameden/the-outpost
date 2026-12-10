// The meter at the message box's edge: how full this conversation's next turn will be, and how
// much of your plan's tightest limit is used (on an API key: the latest run's spend against the
// budget). Off until you turn it on in Settings → Appearance. It asks the server for nothing of
// its own: the context comes with the conversation, the limits with the camp's state.
import { useState } from "react";
import type { CampState, Conversation } from "../types/camp.ts";
import { showMeter } from "../stores/prefs.store.ts";
import { say } from "../services/bus.service.ts";
import { cx, kTok, shortModel } from "../utils/format.ts";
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
    const top = tightest(known);
    if (top) out.push({
      key: "limit", fraction: used(top),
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
      out.push({
        key: "budget", fraction: spent / budget,
        short: `Budget ${money(spent)} of ${money(budget)}`,
        lines: [run
          ? `Budget: the latest run here spent ${money(spent)} of the ${money(budget)} a run may spend.`
          : `Budget: a run may spend ${money(budget)}.`],
      });
    }
  }
  return out;
}

export function ComposerMeter({ S, conversation }: { S: CampState | null; conversation?: MeterConversation }) {
  const shown = showMeter.use();
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  if (!shown || !S) return null;
  const figures = meterFigures(S, conversation);
  if (!figures.length) return null;
  const open = hover || pinned;
  const shut = () => { setPinned(false); setHover(false); };
  return (
    <span className="composer-meter" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onBlur={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setPinned(false); }}
      onKeyDown={(ev) => { if (ev.key === "Escape" && open) { ev.stopPropagation(); shut(); } }}>
      <button type="button" className="meter-btn" aria-label={`Context and limits: ${figures.map((f) => f.short).join("; ")}`} aria-expanded={open} onClick={() => setPinned((p) => !p)}>
        {figures.map((f) => (
          <span key={f.key} className={cx("meter-fig", meterLevel(f.fraction))} data-level={meterLevel(f.fraction) || "ok"}>
            <span>{f.short}</span>
            {f.fraction != null && <i className="meter-bar" aria-hidden="true"><i style={{ width: pct(f.fraction) }} /></i>}
          </span>
        ))}
      </button>
      {open && (
        <div className="popover meter-tip" role="group" aria-label="Context and limits">
          {figures.flatMap((f) => f.lines.map((line, i) => <p key={f.key + i} className={cx("meter-line", f.lines.length === 1 && meterLevel(f.fraction))}>{line}</p>))}
          <button type="button" className="linkish" onClick={() => { shut(); say({ do: "open-activity", tab: "usage" }); }}>Open Usage</button>
        </div>
      )}
    </span>
  );
}
