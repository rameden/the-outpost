// What a crew member is: their stats, personality, what they handle and don't, model, names,
// tools, skills and workspace. The About tab of their page (AgentDrawer.tsx), and the member's
// info in Settings.

import type { ReactNode } from "react";
import { money, took, when } from "../utils/format.ts";
import type { AgentDetail } from "../types/camp.ts";
import { w } from "../utils/words.ts";

export function About({ a }: { a: AgentDetail }) {
  const s = a.stats;
  const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="about-row"><span>{label}</span>{children}</div>;
  return (
    <>
      <div className="stat-grid">
        <div className="stat"><b>{s.runs}</b><span>Runs</span></div>
        <div className="stat"><b>{s.successRate != null ? `${s.successRate}%` : "–"}</b><span>Finished</span></div>
        <div className="stat"><b>{money(s.cost)}</b><span>Spent</span></div>
        <div className="stat"><b>{s.avgSeconds != null ? took(s.avgSeconds) : "–"}</b><span>Average run</span></div>
      </div>
      <Row label="Personality"><span>{a.personality}</span></Row>
      <Row label="Handles"><span>{a.handles}</span></Row>
      <Row label="Not theirs"><span>{a.notFor}</span></Row>
      <Row label="Model"><span>{a.model} · {a.effort}{a.overridden && <> <span className="meta">(default: {a.defaultModel} · {a.defaultEffort})</span></>}</span></Row>
      <Row label="Also called"><span>{a.aliases.map((x) => `@${x}`).join(", ") || "–"}</span></Row>
      <Row label="Last active"><span>{s.lastActive ? when(s.lastActive) : "Not yet"}</span></Row>
      <Row label="Tools"><span className="tool-chips" style={{ margin: 0 }}>{a.tools.map((t, i) => <code key={i} className={t.startsWith("mcp__") ? "write" : ""}>{t}</code>)}</span></Row>
      <Row label="Skills"><span>{a.skills.length ? a.skills.map((k) => <div key={`${k.owner}/${k.name}`}><b>{k.owner === "shared" ? "shared/" : ""}{k.name}</b>{k.always && <span className="pill live" title={`Its instructions are in every one of this ${w("crew")} member's prompts (set under Settings → Skills)`}>Always on</span>} <span className="meta">{k.description}</span></div>) : "None yet"}</span></Row>
      <Row label="Workspace"><span><code>camp/agents/{a.id}/</code></span></Row>
    </>
  );
}
