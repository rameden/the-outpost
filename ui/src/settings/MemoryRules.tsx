// One place's rules on the Memory page, apart from its notes: each rule with its why, how many the
// place holds against its cap, and a way to reword, move or retire one. None of those changes a
// rule: each puts a proposal in front of you (it shows right below, and in the Inbox), and only
// approving it does. The changes already waiting for this place are listed here too.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, MemoryPlace, Rule, RuleProposal } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { ApproveRules, RULE_MAX, RuleCard } from "./RuleCard.tsx";

// The rule places there are, by name: everyone's, each crew member's, each project's.
function placesOf(S: CampState): { place: string; name: string }[] {
  const crew = (S.characters ?? []).map((c) => ({ place: `agent:${c.id}`, name: c.name }));
  const projects = (S.history?.projects ?? []).filter((p) => p.id !== "general").map((p) => ({ place: `project:${p.id}`, name: p.name }));
  return [{ place: "camp", name: "Everyone (camp-wide)" }, ...crew, ...projects];
}

type Editing = { id: string; how: "reword" | "move" | "retire" } | null;

function RuleRow({ r, S, editing, setEditing, refresh }: { r: Rule; S: CampState; editing: Editing; setEditing: (e: Editing) => void; refresh: () => void }) {
  const open = editing?.id === r.id ? editing.how : null;
  const [text, setText] = useState(r.text);
  const [why, setWhy] = useState(r.why ?? "");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const others = placesOf(S).filter((p) => p.place !== r.place);
  const start = (how: "reword" | "move" | "retire") => { setText(r.text); setWhy(r.why ?? ""); setTo(others[0]?.place ?? ""); setReason(""); setError(""); setEditing({ id: r.id, how }); };
  const propose = async () => {
    setBusy(true); setError("");
    try {
      await api("/api/rules/propose", open === "reword" ? { change: "reword", rules: [r.id], text, why }
        : open === "move" ? { change: "move", rules: [r.id], to }
        : { change: "retire", rules: [r.id], ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setEditing(null); refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <li>
      <div>
        <span>{r.text}</span>
        <small>{r.why && <span className="rule-why-text">{r.why}</span>}{r.skill && <span>steps in the skill {r.skill}</span>}</small>
        {open && (
          <div className="rule-edit">
            {open === "reword" && <>
              <textarea rows={2} value={text} aria-label={`New words for: ${r.text}`} onChange={(ev) => setText(ev.target.value)} />
              <input type="text" value={why} aria-label="Why" placeholder="Why (shown here, never in a prompt)" onChange={(ev) => setWhy(ev.target.value)} />
              {text.trim().length > RULE_MAX && <span className="rule-count over">{text.trim().length} of {RULE_MAX} characters: a rule is one short line.</span>}
            </>}
            {open === "move" && (
              <label className="rule-to">Move to{" "}
                <select aria-label={`Where to move: ${r.text}`} value={to} onChange={(ev) => setTo(ev.target.value)}>
                  {others.map((p) => <option key={p.place} value={p.place}>{p.name}</option>)}
                </select>
              </label>
            )}
            {open === "retire" && <input type="text" value={reason} aria-label={`Why retire: ${r.text}`} placeholder="Why retire it? (optional)" onChange={(ev) => setReason(ev.target.value)} />}
            <div className="mem-wait-actions">
              <button type="button" className="btn small primary" disabled={busy || (open === "reword" && (!text.trim() || text.trim() === r.text && why === (r.why ?? "")))} onClick={() => void propose()}>Propose</button>
              <button type="button" className="btn small" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
          </div>
        )}
      </div>
      {!open && (
        <span className="rule-acts">
          <button type="button" className="linkish" aria-label={`Reword: ${r.text}`} onClick={() => start("reword")}>Reword</button>
          <button type="button" className="linkish" aria-label={`Move: ${r.text}`} disabled={!others.length} onClick={() => start("move")}>Move</button>
          <button type="button" className="linkish" aria-label={`Retire: ${r.text}`} onClick={() => start("retire")}>Retire</button>
        </span>
      )}
    </li>
  );
}

export function MemoryRules({ m, S, refresh }: { m: MemoryPlace; S: CampState; refresh: () => void }) {
  const [editing, setEditing] = useState<Editing>(null);
  const rules = m.rules ?? [];
  const cap = m.ruleCap ?? 0;
  const waiting = (S.memoryProposals ?? []).filter((p): p is RuleProposal => p.kind === "rule" && p.where === m.where);
  const full = cap > 0 && rules.length >= cap;
  return (
    <div className="mem-rules" aria-label={`Rules: ${m.name}`} role="group">
      <div className="mem-sub-head">
        <h5>Rules</h5>
        <span className={full ? "mem-meter over" : "mem-meter"} title={`A place holds at most ${cap} rules. Each is loaded in full ahead of the notes.`}>{rules.length} of {cap}</span>
      </div>
      {rules.length ? (
        <ul className="mem-lines" aria-label="Rules">{rules.map((r) => <RuleRow key={r.id} r={r} S={S} editing={editing} setEditing={setEditing} refresh={refresh} />)}</ul>
      ) : (
        <p className="meta">No rules {m.kind === "about" ? `for the whole ${w("crew")}` : "here"} yet. A rule is loaded in full, ahead of every note. {m.kind === "about" ? "Make one from a crew member's or a project's note, or" : "Make one from a note below, or"} the {w("crew")} may propose one for you to approve.</p>
      )}
      {waiting.length > 0 && (
        <>
          <div className="mem-wait-actions"><ApproveRules list={waiting} refresh={refresh} /></div>
          <ul className="mem-waiting">{waiting.map((p) => <RuleCard key={p.id} p={p} refresh={refresh} />)}</ul>
        </>
      )}
    </div>
  );
}
