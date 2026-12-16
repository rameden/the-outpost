// One place's rules on the Memory page, apart from its notes: each rule with its why, how many the
// place holds against its cap, and a way to reword, move or retire one. None of those changes a
// rule: each puts a proposal in front of you (it shows right below, and in the Inbox), and only
// approving it does. The changes already waiting for this place are listed here too. Under each
// rule, one quiet line on how it has fared: the runs it bore on in the last 30 days, held or broke
// when the learning review answered, when it last bore on one, and its evidence. Above everyone's
// rules, the weekly Rules report once there is one (RulesReport.tsx).

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, MemoryPlace, PlaceHealth, Rule, RuleHealth, RuleProposal } from "../types/camp.ts";
import { date } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import { ApproveRules, NeverRetire, RULE_MAX, RuleCard } from "./RuleCard.tsx";
import { RulesReport } from "./RulesReport.tsx";

// The rule places there are, by name: everyone's, each crew member's, each project's.
function placesOf(S: CampState): { place: string; name: string }[] {
  const crew = (S.characters ?? []).map((c) => ({ place: `agent:${c.id}`, name: c.name }));
  const projects = (S.history?.projects ?? []).filter((p) => p.id !== "general").map((p) => ({ place: `project:${p.id}`, name: p.name }));
  return [{ place: "camp", name: "Everyone" }, ...crew, ...projects];
}

type Editing = { id: string; how: "reword" | "move" | "retire" } | null;

const runs = (n: number) => `${n} run${n === 1 ? "" : "s"}`;

// One rule's health in a line. Held and broke show only when the review answered for a run.
function HealthLine({ h }: { h: RuleHealth }) {
  const last = h.lastRelevant ? `last ${date(h.lastRelevant)}` : "";
  const evidence = `${h.evidence} piece${h.evidence === 1 ? "" : "s"} of evidence`;
  if (!h.boreOn) {
    return <small className="rule-health">{h.lastRelevant ? <span>No runs in the last 30 days</span> : <span>Hasn't borne on a run yet</span>}{last && <span>{last}</span>}<span>{evidence}</span></small>;
  }
  return (
    <small className="rule-health">
      <span>Bore on {runs(h.boreOn)} in 30 days</span>
      {h.held + h.broke > 0 && <span>{h.held} held{h.broke > 0 ? <>, <span className="rule-broke-count">{h.broke} broke</span></> : ""}</span>}
      {last && <span>{last}</span>}
      <span>{evidence}</span>
    </small>
  );
}

function RuleRow({ r, S, health, editing, setEditing, refresh }: { r: Rule; S: CampState; health?: RuleHealth; editing: Editing; setEditing: (e: Editing) => void; refresh: () => void }) {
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
        <span>{health && health.broke > 0 && <span className="rule-broke" role="img" aria-label={`Broken in ${runs(health.broke)}`} title={`The learning review saw it broken in ${runs(health.broke)} in the last 30 days`} />}{r.text}</span>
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
        {health && <HealthLine h={health} />}
        {!open && <NeverRetire id={r.id} on={!!r.neverAutoRetire} then={refresh} />}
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
  const [adding, setAdding] = useState(false);
  const [addText, setAddText] = useState("");
  const [addWhy, setAddWhy] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const rules = m.rules ?? [];
  const cap = m.ruleCap ?? 0;
  const rulePlace = m.where === "about" ? "camp" : m.where;
  const waiting = (S.memoryProposals ?? []).filter((p): p is RuleProposal => p.kind === "rule" && p.where === m.where);
  const full = cap > 0 && rules.length >= cap;
  // Health is asked for once per place; a failed ask leaves the rules as they were, with no line.
  const place = rules[0]?.place;
  const [health, setHealth] = useState<Record<string, RuleHealth>>({});
  useEffect(() => {
    if (!place) return;
    let live = true;
    api<PlaceHealth>(`/api/memory/rule-health?place=${encodeURIComponent(place)}`)
      .then((r) => { if (live) setHealth(Object.fromEntries((r.rules ?? []).map((h) => [h.id, h]))); })
      .catch(() => { if (live) setHealth({}); });
    return () => { live = false; };
  }, [place]);
  const startAdd = () => { setEditing(null); setAddText(""); setAddWhy(""); setAddError(""); setAdding(true); };
  const setRowEditing = (e: Editing) => { if (e) setAdding(false); setEditing(e); };
  const proposeAdd = async () => {
    setAddBusy(true); setAddError("");
    try {
      await api("/api/rules/propose", {
        change: "add",
        place: rulePlace,
        text: addText.trim(),
        ...(addWhy.trim() ? { why: addWhy.trim() } : {}),
      });
      setAdding(false); setAddText(""); setAddWhy("");
      refresh();
    } catch (e) { setAddError(errorText(e)); }
    setAddBusy(false);
  };
  return (
    <div className="mem-rules" aria-label={`Rules: ${m.name}`} role="group">
      <div className="mem-sub-head">
        <h5>Rules</h5>
        <span className={full ? "mem-meter over" : "mem-meter"} title={`A place holds at most ${cap} rules. Each is loaded in full ahead of the notes.`}>{rules.length} of {cap}</span>
        {!adding && <button type="button" className="btn small" onClick={startAdd}>Add rule</button>}
      </div>
      {adding && (
        <div className="rule-edit">
          <textarea rows={2} value={addText} aria-label={`New rule for ${m.name}`} placeholder="One short line saying what to do" onChange={(ev) => setAddText(ev.target.value)} />
          <input type="text" value={addWhy} aria-label="Why" placeholder="Why (shown here, never in a prompt)" onChange={(ev) => setAddWhy(ev.target.value)} />
          {addText.trim().length > RULE_MAX && <span className="rule-count over">{addText.trim().length} of {RULE_MAX} characters: a rule is one short line.</span>}
          <div className="mem-wait-actions">
            <button type="button" className="btn small primary" disabled={addBusy || !addText.trim()} onClick={() => void proposeAdd()}>Propose</button>
            <button type="button" className="btn small" disabled={addBusy} onClick={() => setAdding(false)}>Cancel</button>
          </div>
          {addError && <div className="form-error" role="alert">{addError}</div>}
        </div>
      )}
      {m.kind === "about" && <RulesReport />}
      {rules.length ? (
        <ul className="mem-lines" aria-label="Rules">{rules.map((r) => <RuleRow key={r.id} r={r} S={S} health={health[r.id]} editing={editing} setEditing={setRowEditing} refresh={refresh} />)}</ul>
      ) : (
        <p className="meta">No rules {m.kind === "about" ? `for the whole ${w("crew")}` : "here"} yet. A rule is loaded in full, ahead of every note. Add one above, make one from a note below, or the {w("crew")} may propose one for you to approve.</p>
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
