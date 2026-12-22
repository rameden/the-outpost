// A conversation's Status tab (beside its Log): what its runs cost and took, who did
// the work and on which models, the tools they used, and what fills its latest run's context.
// The figures come from the quest log and the saved transcripts (src/services/reports/threadstats.service.ts).

import { guessNote } from "../../../src/shared/guess.ts";
import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { kTok as kOnly, money, plural, shortModel, took, when, moneyShort } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { ThreadStats, ContextPart } from "../types/camp.ts";
import { Plate, PlateBody, SpecTable, StackedBar, Stat, StatRow, Tag, TagList } from "../parts/parts.tsx";

const PART: Record<ContextPart["key"], { label: string; hint: string; color: string }> = {
  setup: { label: "Set-up", hint: "The system prompt, standing notes, memory, skills and tool definitions (estimated)", color: "var(--faint)" },
  request: { label: "Request", hint: "What you asked, with what came attached", color: "var(--accent)" },
  you: { label: "You, mid-run", hint: "What you said while it was working", color: "var(--accent-deep, var(--accent))" },
  replies: { label: "Its words", hint: "What it wrote and thought", color: "var(--good)" },
  calls: { label: "Tool calls", hint: "What it asked its tools to do", color: "var(--info)" },
  results: { label: "Tool results", hint: "What its tools sent back", color: "var(--bad)" },
};

const kTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : kOnly(n));
const pct = (n: number, of: number) => (of ? Math.round((100 * n) / of) : 0);

export function ThreadStatus({ thread, version }: { thread: string; version: string }) {
  const [stats, setStats] = useState<ThreadStats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<ThreadStats>(`/api/conversation/stats?id=${encodeURIComponent(thread)}`)
      .then((s) => { if (live) { setStats(s); setError(""); } })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [thread, version]);

  if (error) return <div className="feed pc-dock-feed thread-status"><p className="meta">Couldn't read this conversation's figures: {error}</p></div>;
  if (!stats) return <div className="feed pc-dock-feed thread-status"><p className="meta">Reading the figures…</p></div>;
  const { total, context } = stats;
  const inTok = total.usage.input + total.usage.cacheRead + total.usage.cacheWrite;
  const est = total.estimated ? " est." : "";
  const spend = stats.crew.reduce((s, c) => s + c.cost, 0);

  return (
    <div className="feed pc-dock-feed thread-status">
      <section className="ts-card">
        <StatRow label="This conversation's figures">
          <Stat value={`${money(total.cost)}${est}`} label="Cost" />
          <Stat value={took(total.seconds)} label="Working time" />
          <Stat value={total.runs} label={`${plural(total.runs, "run")} · ${total.quests} ${plural(total.quests, w("quest"), w("quests"))}`} />
          <Stat value={total.turns} label="Model calls" />
          <Stat value={kTok(inTok)} label={`In · ${pct(total.usage.cacheRead, inTok)}% cached`} />
          <Stat value={kTok(total.usage.output)} label="Out" />
        </StatRow>
        {total.guessed > 0 && <p className="meta">The cost {guessNote(money(total.guessed))}.</p>}
        {total.estimated && <p className="meta">On your Claude subscription these are estimates at API prices, not charges.</p>}
        {Object.entries(total.subscription ?? {}).map(([name, n]) => <p className="meta" key={name}>{n} {plural(n, "run")} here {n === 1 ? "was" : "were"} on your {name} subscription: no dollar cost, so not in the figure above.</p>)}
      </section>

      {context && (
        <Plate className="rec ts-card" title="Context of the latest run">
          <PlateBody>
            <p className="meta">About {kTok(context.tokens)} tokens at its end, over {context.messages} {plural(context.messages, "message")}. An average call read {kTok(context.perCall)} in.</p>
            <StackedBar label="What fills it" format={kTok} unit="tokens"
              parts={context.parts.filter((p) => p.tokens).map((p) => ({ label: PART[p.key].label, value: p.tokens, color: PART[p.key].color, hint: PART[p.key].hint }))} />
            {context.heaviest.length > 0 && (
              <p className="meta">Biggest tool results: {context.heaviest.map((h) => `${h.name} ${kTok(h.tokens)}`).join(" · ")}</p>
            )}
            <p className="meta">The set-up isn't saved with the transcript, so its size is worked out from what each call was billed for: a rough figure.</p>
          </PlateBody>
        </Plate>
      )}

      <div className="ts-card ts-split">
        <Plate className="rec" title="Who did the work">
          <PlateBody>
            <SpecTable columns={[{ key: "name", label: "Who", rowHead: true }, { key: "runs", label: "Runs", num: true }, { key: "tokens", label: "Tokens", num: true }, { key: "cost", label: "Cost", num: true }, { key: "share", label: "Share", num: true }]}
              rows={stats.crew.map((c) => ({ name: c.name, runs: c.runs, tokens: kTok(c.tokens), cost: moneyShort(c.cost, c.guessed), share: `${pct(c.cost, spend)}%` }))} />
          </PlateBody>
        </Plate>
        <Plate className="rec" title="Models">
          <PlateBody>
            <SpecTable columns={[{ key: "name", label: "Model", rowHead: true }, { key: "runs", label: "Runs", num: true }, { key: "tokens", label: "Tokens", num: true }, { key: "cost", label: "Cost", num: true }]}
              rows={stats.models.map((m) => ({ name: shortModel(m.name), runs: m.runs, tokens: kTok(m.tokens), cost: moneyShort(m.cost, m.guessed) }))} />
          </PlateBody>
        </Plate>
      </div>

      {stats.tools.length > 0 && (
        <Plate className="rec ts-card" title="Tools used">
          <PlateBody><TagList label="Tools used">{stats.tools.map((t) => <Tag key={t.name}>{t.name} × {t.calls}</Tag>)}</TagList></PlateBody>
        </Plate>
      )}

      <Plate className="rec ts-card" title="Runs">
        <PlateBody>
          <div className="ts-runs">
            <SpecTable columns={[{ key: "when", label: "When" }, { key: "task", label: "Asked" }, { key: "by", label: "By" }, { key: "took", label: "Took", num: true }, { key: "read", label: "In", num: true }, { key: "cost", label: "Cost", num: true }]}
              rows={stats.runs.map((r) => ({
                when: <time>{when(r.time)}</time>,
                task: <span className="ts-task" title={r.task}>{r.task}</span>,
                by: <>{r.by}{r.quests ? ` + ${r.quests}` : ""}</>,
                took: took(r.seconds),
                read: kTok(r.usage.input + r.usage.cacheRead + r.usage.cacheWrite),
                cost: moneyShort(r.cost, r.guessed),
              }))} />
          </div>
        </PlateBody>
      </Plate>
    </div>
  );
}
