// The meter at the message box's edge, a ring in a ring: how full this conversation's next turn will be, and how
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

// The figures that have a fraction, as rings one inside the other: the plan limit (or the budget)
// outside, the context inside, each in its level's colour. The middle says the fuller of them, in
// its ring's colour, so the figure nearest its end is the one you read. A figure with no fraction (a
// window that isn't known) has no ring: it stays as words beside it.
const OUTER = 12.5, INNER = 9;
const whole = (fraction: number) => Math.min(100, Math.round(fraction * 100));
export function MeterRing({ figures }: { figures: Figure[] }) {
  const ringed = figures.filter((f) => f.fraction != null).sort((a, b) => (a.key === "context" ? 1 : 0) - (b.key === "context" ? 1 : 0));
  if (!ringed.length) return null;
  const lead = ringed.reduce((a, b) => (b.fraction! > a.fraction! ? b : a));
  const n = whole(lead.fraction!);
  return (
    <svg className="meter-ring" viewBox="0 0 28 28" aria-hidden="true">
      {ringed.map((f, i) => {
        const r = i === 0 ? OUTER : INNER, used = whole(f.fraction!);
        return (
          <g key={f.key} className={cx("meter-arc", f.key === "context" && "inner", meterLevel(f.fraction))} data-key={f.key} data-level={meterLevel(f.fraction) || "ok"}>
            <circle className="meter-track" cx="14" cy="14" r={r} />
            {used > 0 && <circle className="meter-used" cx="14" cy="14" r={r} pathLength={100} strokeDasharray={`${used} 100`} transform="rotate(-90 14 14)" />}
          </g>
        );
      })}
      <text className={cx("meter-num", meterLevel(lead.fraction))} data-key={lead.key} x="14" y="14" dy="0.36em" textAnchor="middle" fontSize={n >= 100 ? 7 : 9.5}>{n}</text>
    </svg>
  );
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
        <MeterRing figures={figures} />
        {figures.filter((f) => f.fraction == null).map((f) => (
          <span key={f.key} className="meter-fig" data-level="ok">{f.short}</span>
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
