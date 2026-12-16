// What a crew member is: their stats, personality, what they handle and don't, model, names,
// tools, skills and workspace. The About tab of their page (AgentDrawer.tsx), and the member's
// info in Settings.

import { money, took, when } from "../utils/format.ts";
import type { AgentDetail } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Facts, Stat, StatRow } from "../parts/parts.tsx";

export function About({ a }: { a: AgentDetail }) {
  const s = a.stats;
  return (
    <>
      <StatRow label="Their runs">
        <Stat label="Runs" value={s.runs} />
        <Stat label="Finished" value={s.successRate != null ? `${s.successRate}%` : "–"} />
        <Stat label="Spent" value={money(s.cost)} />
        <Stat label="Average run" value={s.avgSeconds != null ? took(s.avgSeconds) : "–"} />
      </StatRow>
      <Facts items={[
        ["Personality", a.personality],
        ["Handles", a.handles],
        ["Not theirs", a.notFor],
        ["Model", <>{a.model} · {a.effort}{a.overridden && <> <span className="meta">(default: {a.defaultModel} · {a.defaultEffort})</span></>}</>],
        ["Also called", a.aliases.map((x) => `@${x}`).join(", ") || "–"],
        ["Last active", s.lastActive ? when(s.lastActive) : "Not yet"],
        ["Tools", <span className="tool-chips">{a.tools.map((t, i) => <code key={i} className={t.startsWith("mcp__") ? "write" : ""}>{t}</code>)}</span>],
        ["Skills", a.skills.length ? a.skills.map((k) => <div key={`${k.owner}/${k.name}`}><b>{k.owner === "shared" ? "shared/" : ""}{k.name}</b>{k.always && <span className="pill live" title={`Its instructions are in every one of this ${w("crew")} member's prompts (set under Settings → Skills)`}>Always on</span>} <span className="meta">{k.description}</span></div>) : "None yet"],
        ["Workspace", <code>camp/agents/{a.id}/</code>],
      ]} />
    </>
  );
}
