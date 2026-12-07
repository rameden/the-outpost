// A change to the rules, waiting for your say (keeping.service.ts, the gate): the rule as it is and
// as it would be, where it came from, and the notes it would take the place of. Approve it as it
// is, edit it first, or turn it down with a reason (remembered, so it isn't proposed again).
// ProposalCard.tsx shows one of these for a rule proposal; the Inbox and the Memory page list them.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { RuleChangeKind, RuleProposal } from "../types/camp.ts";
import { HoldNote } from "./AutoChanges.tsx";
import { DraftDiff } from "./DraftDiff.tsx";

export const RULE_MAX = 200; // characters in one rule (rules.store.ts)

const TITLE: Record<RuleChangeKind, string> = {
  add: "Make this a rule?", reword: "Reword this rule?", merge: "Merge these rules?", move: "Move this rule?",
  split: "Split this rule?", retire: "Retire this rule?", trade: "Trade one rule for another?",
};
const APPROVE: Record<RuleChangeKind, string> = {
  add: "Make it a rule", reword: "Reword it", merge: "Merge them", move: "Move it", split: "Split it", retire: "Retire it", trade: "Trade them",
};
// Who asked: the crew member by name, you, or a pin from before there were rules.
const BY: Record<string, string> = { you: "you", pin: "a note you had pinned", engine: "the rule engine" };
const whereName = (where: string) => where === "about" ? "About you"
  : where.startsWith("agent:") ? `${where[6].toUpperCase()}${where.slice(7)}'s memory` : "the project's notes";

// Never retire on its own: a rule that guards against something can go quiet while it works, so you
// can keep it from being retired for going quiet (rules.store.ts, neverAutoRetire). Saved at once.
// then: what happens after it's saved (a retire card turns itself down).
export function NeverRetire({ id, on, then }: { id: string; on: boolean; then: (on: boolean) => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flip = async (next: boolean) => {
    setBusy(true); setError("");
    try { await api("/api/rules/never-retire", { id, on: next }); await then(next); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <>
      <label className="rule-never"><input type="checkbox" checked={on} disabled={busy} onChange={(ev) => void flip(ev.target.checked)} /> Never retire on its own</label>
      {error && <div className="form-error" role="alert">{error}</div>}
    </>
  );
}

export function RuleCard({ p, refresh }: { p: RuleProposal; refresh: () => void }) {
  const writes = p.change !== "retire" && p.change !== "move"; // a retire or a move changes no words
  const [text, setText] = useState(p.after);
  const [why, setWhy] = useState(p.why ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const settle = async (action: "approve" | "dismiss", because = reason.trim()) => {
    setBusy(true); setError("");
    try {
      await api("/api/memory/proposal", action === "approve"
        ? { id: p.id, action, ...(writes ? { text, why } : {}) }
        : { id: p.id, action, ...(because ? { reason: because } : {}) });
      refresh();
    } catch (e) { setError(errorText(e)); refresh(); }
    setBusy(false);
  };
  const long = writes && text.trim().length > RULE_MAX;
  const failed = error || p.failed;
  return (
    <li className="mem-wait rule-wait" aria-label={`${TITLE[p.change]} ${p.name}`}>
      <div className="mem-wait-head">
        <b>{TITLE[p.change]}</b>
        <span>{p.name}{p.to && <> to {p.toName === "everyone" ? "everyone's rules" : `${p.toName}'s rules`}</>}{p.by && <> · proposed by {BY[p.by] ?? p.by}</>}</span>
      </div>
      {writes && p.before.length > 0 ? (
        // A rewrite of rules already in force: shown as a diff against them.
        <div className="rule-side">
          <DraftDiff before={p.before.join("\n")} text={text} onText={setText} name={p.name} field="The rule" rows={2} />
          <span className={long ? "rule-count over" : "rule-count"}>{text.trim().length} of {RULE_MAX} characters{long && ": a rule is one short line. Put the reason in its why."}</span>
        </div>
      ) : (
        <>
          {p.before.length > 0 && (
            <div className="rule-side">
              <span className="rule-tag">{p.before.length > 1 ? "The rules now" : "The rule now"}</span>
              <ul className="rule-before">{p.before.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          )}
          <div className="rule-side">
            <span className="rule-tag">{p.change === "retire" ? "After" : p.change === "add" ? "The rule" : "Becomes"}</span>
            {writes ? (
              <>
                <textarea rows={2} value={text} aria-label="The rule" onChange={(ev) => setText(ev.target.value)} />
                <span className={long ? "rule-count over" : "rule-count"}>{text.trim().length} of {RULE_MAX} characters{long && ": a rule is one short line. Put the reason in its why."}</span>
              </>
            ) : p.change === "retire" ? <p className="rule-gone">No longer loaded. It waits a week in the archive in case it's needed again.</p>
              : <p className="rule-after">{p.after}</p>}
          </div>
        </>
      )}
      {writes && (
        <label className="rule-why">Why <span className="meta">(shown here, never in a prompt)</span>
          <input type="text" value={why} onChange={(ev) => setWhy(ev.target.value)} placeholder="The reason for it, in a sentence" />
        </label>
      )}
      {p.change === "retire" && p.rules?.length === 1 && <NeverRetire id={p.rules[0]} on={false} then={() => settle("dismiss", "You marked it never to retire on its own.")} />}
      {p.reason && <p className="mem-wait-note">Why {p.change === "trade" ? "retire the old one" : p.change === "reword" ? "reword it" : "retire it"}: {p.reason}</p>}
      {!writes && p.why && <p className="mem-wait-note">Its why: {p.why}</p>}
      {p.skill && (
        <div className="rule-side">
          <span className="rule-tag">{p.change === "split" ? "Approving moves its steps into a skill" : "Approving adds its steps as a skill too"}: {p.skill.owner}/{p.skill.name}</span>
          <pre className="mem-before">{p.skill.instructions}</pre>
        </div>
      )}
      {p.replaces.length > 0 && (
        <div className="rule-side">
          <span className="rule-tag">{p.replaces.length === 1 ? "Approving takes out this note" : `Approving takes out these ${p.replaces.length} notes`}</span>
          <ul className="mem-left">{p.replaces.map((n, i) => <li key={i}>{n.text} <span className="meta">({whereName(n.where)})</span></li>)}</ul>
        </div>
      )}
      {p.evidence.length > 0 && (
        <div className="rule-side">
          <span className="rule-tag">From</span>
          <ul className="mem-left rule-evidence">{p.evidence.map((e, i) => (
            <li key={i}>
              {e.thread ? <button type="button" className="linkish" title="Open that conversation" onClick={() => say({ do: "open-conversation", id: e.thread! })}>{e.title || "a conversation"}</button>
                : e.kind === "note" ? <>a note: {e.text}</> : <>{e.kind}{e.text ? `: ${e.text}` : ""}</>}
            </li>
          ))}</ul>
        </div>
      )}
      <HoldNote p={p} />
      {failed && <div className="form-error" role="alert">{failed}</div>}
      {refusing ? (
        <div className="mem-wait-actions">
          <input type="text" className="rule-reason" aria-label="Why not" value={reason} placeholder="Why not? (optional, so it isn't proposed again)" onChange={(ev) => setReason(ev.target.value)} />
          <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>Turn it down</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => { setRefusing(false); setReason(""); }}>Cancel</button>
        </div>
      ) : (
        <div className="mem-wait-actions">
          <button type="button" className="btn small primary" disabled={busy || (writes && (!text.trim() || long))} onClick={() => settle("approve")}>{APPROVE[p.change]}</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => setRefusing(true)}>Turn down…</button>
        </div>
      )}
    </li>
  );
}

// Approve several rule changes at once, each as it was written. Each is answered on its own: one a
// full place refuses stays, and says why on its card. Sent as bulk: one click on many isn't a look
// at each, so they don't count toward the trust that lets changes apply on their own.
export function ApproveRules({ list, refresh }: { list: RuleProposal[]; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (list.length < 2) return null;
  const run = async () => {
    setBusy(true); setError("");
    try {
      const { results } = await api<{ results: { id: string; ok: boolean }[] }>("/api/rules/settle", { ids: list.map((p) => p.id), action: "approve", bulk: true });
      const no = results.filter((r) => !r.ok).length;
      if (no) setError(`Approved ${results.length - no} of ${results.length}. The rest are still here, each saying why.`);
    } catch (e) { setError(errorText(e)); }
    setBusy(false); refresh();
  };
  return (
    <>
      <button type="button" className="btn small" disabled={busy} onClick={() => void run()}>{busy ? "Approving…" : `Approve all ${list.length} rule changes`}</button>
      {error && <div className="form-error" role="alert">{error}</div>}
    </>
  );
}
