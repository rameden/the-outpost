import { kTok, money, plural, shortModel, when, moneySaid, moneyShort } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { Disclosure, Pill, Plate, PlateBody, SpecTable } from "../parts/parts.tsx";

// Usage: what the learning reviews cost, apart from the runs they looked at.
export function ReviewSpend({ S }: { S: CampState }) {
  const r = S.spend.reviews;
  const list = S.reviews ?? [];
  if (!r?.count) return null;
  return (
    <Disclosure summary={<>Learning reviews: <b>{money(r.today)}</b> today, <b>{money(r.week)}</b> in the last 7 days, <b>{money(r.total)}</b> in all ({r.count} {plural(r.count, "review")}). Counted in the totals above.</>}>
      <ul className="list">
        {list.map((e, i) => {
          const total = e.usage.input + e.usage.cacheRead + e.usage.cacheWrite;
          const cached = total ? Math.round((100 * e.usage.cacheRead) / total) : 0;
          const put = e.memory + e.skills;
          const who = S.characters.find((c) => c.id === e.agent);
          return (
            <li key={`${e.time}-${i}`}>
              <Plate className="rec" no={when(e.time)} title={`Review of ${who?.name ?? e.agent}'s run`}
                stamp={<Pill tone={e.error ? "bad" : "plain"}>{e.error ? "failed" : put ? `${put} proposed` : "nothing to save"}</Pill>}>
                <PlateBody>
                  <div className="meta"><b>{moneySaid(e.costUsd, e.guessedUsd)}{e.runtime === "claude-code" ? " est." : ""}</b> · {e.turns} {plural(e.turns, "turn")} · {kTok(total)} in ({cached}% cached) · {kTok(e.usage.output)} out · {shortModel(e.model)}</div>
                  {e.error && <div className="meta">{e.error}</div>}
                </PlateBody>
              </Plate>
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
}

// What was used on models whose price wasn't known, back when that was counted at the dearest price listed
// (costs.service.ts): it's still in the totals, so it's said how much of them it is.
export function GuessedSpend({ S }: { S: CampState }) {
  const g = S.spend.guessed;
  if (!g?.total) return null;
  return <p className="panel-note">On models whose price wasn't known: <b>{money(g.today)}</b> today, <b>{money(g.week)}</b> in the last 7 days, <b>{money(g.total)}</b> in all. That's a guess, from when such models were counted at the dearest price listed, and is still in the totals above. It may have cost less, or nothing on a free tier. They count as $0 now.</p>;
}

// Usage: what the camp's own small jobs cost (naming a conversation, tidying notes, the brief), by what each was.
export function SmallSpend({ S }: { S: CampState }) {
  const r = S.spend.small;
  if (!r?.count) return null;
  return (
    <Disclosure summary={<>Small jobs: <b>{money(r.today)}</b> today, <b>{money(r.week)}</b> in the last 7 days, <b>{money(r.total)}</b> in all ({r.count} {plural(r.count, "job")}). Counted in the totals above.</>}>
      {r.jobs.length ? (
        <SpecTable columns={[{ key: "what", label: "In the last 7 days", rowHead: true }, { key: "count", label: "Times", num: true }, { key: "cost", label: "Cost", num: true }]}
          rows={r.jobs.map((j) => ({ what: j.what, count: j.count, cost: moneyShort(j.cost, j.guessed) }))} />
      ) : <div className="meta">None in the last 7 days.</div>}
    </Disclosure>
  );
}
