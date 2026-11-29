import { kTok, money, plural, shortModel, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";

// Usage: what the learning reviews cost, apart from the runs they looked at.
export function ReviewSpend({ S }: { S: CampState }) {
  const r = S.spend.reviews;
  const list = S.reviews ?? [];
  if (!r?.count) return null;
  return (
    <details className="review-spend">
      <summary>Learning reviews: <b>{money(r.today)}</b> today, <b>{money(r.week)}</b> in the last 7 days, <b>{money(r.total)}</b> in all ({r.count} {plural(r.count, "review")}). Counted in the totals above.</summary>
      <ul className="list">
        {list.map((e, i) => {
          const total = e.usage.input + e.usage.cacheRead + e.usage.cacheWrite;
          const cached = total ? Math.round((100 * e.usage.cacheRead) / total) : 0;
          const put = e.memory + e.skills;
          return (
            <li key={`${e.time}-${i}`} className="card">
              <div className="card-top"><span className="who">{S.characters.find((c) => c.id === e.agent)?.emoji ?? "🔎"} Review of {S.characters.find((c) => c.id === e.agent)?.name ?? e.agent}'s run</span>
                <span className={e.error ? "pill bad" : "pill"}>{e.error ? "failed" : put ? `${put} proposed` : "nothing to save"}</span><time>{when(e.time)}</time></div>
              <div className="meta"><b>{money(e.costUsd)}{e.runtime === "claude-code" ? " est." : ""}</b> · {e.turns} {plural(e.turns, "turn")} · {kTok(total)} in ({cached}% cached) · {kTok(e.usage.output)} out · {shortModel(e.model)}</div>
              {e.error && <div className="meta">{e.error}</div>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
