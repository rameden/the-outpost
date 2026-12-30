// Usage: what the camp has spent and your plan's limits (the budget and how many run at once
// are changed in Settings), then the log of every expedition and job run.

import { costWords } from "../../../src/shared/runners.ts";
import { useState } from "react";
import { GuessedSpend, ReviewSpend, SmallSpend } from "../components/ReviewSpend.tsx";
import { api, errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { Clamp } from "../components/bits.tsx";
import { Banner, BillOfMaterials, Button, EmptyState, Gauge, Plate, PlateBody, Stamp } from "../parts/parts.tsx";
import { autoName, cash, cClass, date, dateTime, kTok, money, plural, resetIn, shortModel, spaced, timeOfDay, took, when, moneySaid } from "../utils/format.ts";
import { MarkdownLine } from "../components/Markdown.tsx";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { tryIt } from "../components/StatusLine.tsx";

// Your plan's usage windows, as Claude Code last reported them.
function Limits({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  if (S.runtime !== "claude-code") return null;
  // Ask Claude Code for the plan's own figures now. It sends no message, so it uses none of the plan.
  const read = async () => {
    setReading(true); setError("");
    try { await api("/api/limits/refresh", {}); refresh(); } catch (e) { setError(errorText(e)); }
    setReading(false);
  };
  return (
    <>
      <div className="limits">
        {!S.limits.length && <div className="meta">Your plan's usage hasn't been read yet.</div>}
        {S.limits.map((l) => {
          const full = l.status === "rejected";
          const pct = l.utilization == null ? null : Math.min(100, Math.round(l.utilization * 100));
          const label = l.label[0].toUpperCase() + l.label.slice(1);
          const resets = l.resetsAt ? ` · resets in ${resetIn(l.resetsAt)}` : "";
          const value = full ? 1 : (pct ?? 0) / 100;
          if (pct == null && !full) return <div className="meta" key={l.type}><b>{label}</b> · OK{resets}</div>;
          // The plan can warn before 80%: the gauge turns where the plan says it does.
          return <Gauge key={l.type} label={label} value={value} warn={l.status === "allowed_warning" ? Math.min(0.8, value) : 0.8}
            figure={`${full ? "used up" : `${pct}% used`}${resets}`} />;
        })}
        <Credit S={S} />
        <div className="limit-as-of">
          <span className="meta">{S.limitsMeasured ? `Your plan's own figures, as of ${date(S.limitsMeasured) === date(Date.now()) ? timeOfDay(S.limitsMeasured) : dateTime(S.limitsMeasured)}.` : "These are from what the last run reported; they haven't been read from your plan yet."}</span>
          <Button small variant="quiet" icon="refresh" disabled={reading} title="Read your plan's usage now. It sends no message, so it uses none of your plan." onClick={read}>{reading ? "Reading…" : "Refresh"}</Button>
        </div>
        {error && <Banner tone="bad" title="Couldn't read your plan's usage.">{error}</Banner>}
      </div>
      {S.pausedUntil && (
        <Banner tone="wait" title={`${S.pauseMessage ?? ""} Queued work and scheduled jobs wait until then.`}
          actions={<Button small onClick={() => tryIt(() => sendOnce("/api/limits/resume", {}, SAME_TWICE), refresh)}>Try anyway</Button>} />
      )}
    </>
  );
}

// Extra usage: what's left of this month's credit, and whether the crew is drawing on it now.
function Credit({ S }: { S: CampState }) {
  const c = S.credit;
  if (!c) return null;
  const pct = c.limit ? Math.min(100, Math.round(((c.used ?? 0) / c.limit) * 100)) : null;
  const level = c.out ? "full" : c.inUse || (pct ?? 0) >= 80 ? "warn" : "";
  const left = c.out ? "used up" : c.left != null ? `${cash(c.left, c.currency)} left of ${cash(c.limit!, c.currency)}`
    : c.used != null ? `${cash(c.used, c.currency)} used · no monthly cap` : "on";
  const label = "Extra usage (credit)";
  return (
    <>
      {pct != null
        ? <Gauge label={label} value={c.out ? 1 : pct / 100} warn={c.inUse ? Math.min(0.8, pct / 100) : 0.8} figure={left} note={c.inUse && !c.out ? "In use now" : undefined} />
        : <div className="meta"><b>{label}</b> · {left}{c.inUse ? " · in use" : ""}</div>}
      {c.inUse && !c.out && <div className="meta">Your plan's limit is used up, so the {w("crew")} is carrying on with credit{c.until ? ` until it resets in ${resetIn(c.until)}` : ""}. This is charged.</div>}
      {c.out && <div className="meta">Your extra-usage credit is used up for this month.</div>}
    </>
  );
}

function SpendCard({ S, refresh, onOpenSettings }: { S: CampState; refresh: () => void; onOpenSettings?: () => void }) {
  const sub = S.runtime === "claude-code";
  return (
    <Plate className="rec spend-plate" no="SPEND" title="What it has cost"
      foot={<>
        <span className="meta">{S.budgetUsd ? `Budget ${money(S.budgetUsd)} per ${w("expedition")}` : "No budget"} · up to {S.parallel} at once</span>
        {onOpenSettings && <Button small onClick={onOpenSettings}>Change limits</Button>}
      </>}>
      <PlateBody>
        <BillOfMaterials no="ESTIMATE" rows={[
          { item: "Today", qty: money(S.spend.today) },
          { item: "Last 7 days", qty: money(S.spend.week) },
        ]} total={{ item: "All time", qty: money(S.spend.total) }} />
        {sub && <div className="meta">{S.credit?.inUse
          ? `On your Claude subscription these are estimates at API prices. Right now the ${w("crew")} is running on credit, which is charged: see Extra usage below.`
          : "On your Claude subscription these are estimates at API prices, not charges; your plan's usage limits apply."}</div>}
        <Limits S={S} refresh={refresh} />
      </PlateBody>
    </Plate>
  );
}

export function Usage({ S, refresh, onOpenSettings }: { S: CampState; refresh: () => void; onOpenSettings?: () => void }) {
  // By who they are, not what they were called then: the log keeps the name each had at the time.
  return (
    <>
      <SpendCard S={S} refresh={refresh} onOpenSettings={onOpenSettings} />
      <ReviewSpend S={S} />
      <SmallSpend S={S} />
      <GuessedSpend S={S} />
      {!S.quests.length ? <EmptyState no="LOG 00" title={`Nothing in the ${w("log")} yet`}>Every {w("expedition")}, {w("quest")} and job run is logged here with its time and cost.</EmptyState> : (
        <>
          <p className="panel-note">Newest first. Costs are estimates from token counts. Click a line to expand it.</p>
          <ul className="list">
            {S.quests.map((q, i) => {
              const u = q.usage;
              const total = u.input + u.cacheRead + u.cacheWrite;
              const cached = total ? Math.round((100 * u.cacheRead) / total) : 0;
              return (
                <li key={`${q.time}-${i}`} className={cClass(q.character)}>
                  <Plate className="rec run-plate" no={when(q.time)} title={`${q.character}${q.job ? ` · ${q.job}` : ""}`}
                    stamp={<Stamp tone={q.status === "done" ? "done" : "fail"}>{spaced(q.status)}</Stamp>}>
                    <PlateBody>
                      <div className="meta">
                        <b>{costWords(q.runtime, moneySaid(q.cost, q.guessedUsd))}</b> · {took(q.seconds)} · {q.turns} {plural(q.turns, "turn")} · {kTok(total)} in ({cached}% cached) · {kTok(u.output)} out · {shortModel(q.model)} · {q.effort ?? "default"}
                      </div>
                      {q.route && <Clamp><b>{autoName(q.route.choice)}</b> {q.route.steps.map((st) => `${shortModel(st.model)}${st.effort ? ` · ${st.effort}` : ""}: ${st.reason}`).join(" → ")}</Clamp>}
                      <Clamp><b>Asked</b> <MarkdownLine text={q.task} /></Clamp>
                      <Clamp><b>Result</b> <MarkdownLine text={q.result} /></Clamp>
                    </PlateBody>
                  </Plate>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
