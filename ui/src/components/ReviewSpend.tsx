import { kTok, money, plural, shortModel, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { Disclosure, Pill, Plate, PlateBody } from "../parts/parts.tsx";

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
              <Plate className="rec" no={when(e.time)} title={`${who?.emoji ?? "🔎"} Review of ${who?.name ?? e.agent}'s run`}
                stamp={<Pill tone={e.error ? "bad" : "plain"}>{e.error ? "failed" : put ? `${put} proposed` : "nothing to save"}</Pill>}>
                <PlateBody>
                  <div className="meta"><b>{money(e.costUsd)}{e.runtime === "claude-code" ? " est." : ""}</b> · {e.turns} {plural(e.turns, "turn")} · {kTok(total)} in ({cached}% cached) · {kTok(e.usage.output)} out · {shortModel(e.model)}</div>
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
