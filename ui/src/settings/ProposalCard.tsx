import { useMemo, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { Proposal } from "../types/camp.ts";
import { PrSource } from "../components/PrSource.tsx";
import { RuleCard } from "./RuleCard.tsx";
import { ArchiveCard } from "./ArchiveCard.tsx";
import { HoldNote } from "./AutoChanges.tsx";
import { a } from "../utils/words.ts";
import { compareTexts, rowCounts } from "../utils/diff.ts";
import { diffLayout } from "../stores/prefs.store.ts";
import { DiffCounts, DiffLayoutTabs, DiffTable } from "../components/DiffTable.tsx";

// What a draft left out of the lines it replaces (lossless.service.ts), when it left anything out; a
// piece put back while editing the draft drops off the list.
function Lost({ missing: all, draft }: { missing?: string[]; draft: string }) {
  const missing = all?.filter((m) => !draft.includes(m));
  if (!missing?.length) return null;
  return <div className="mem-warn" role="status">The draft leaves out {missing.length === 1 ? "something" : `${missing.length} things`} the lines say: {missing.map((m, i) => <span key={i}>{i ? ", " : ""}<code>{m}</code></span>)}. Put {missing.length === 1 ? "it" : "them"} back before you approve, or keep the lines as they are.</div>;
}

// Specifics as the card shows them: each in code, with commas.
const Specifics = ({ list }: { list: string[] }) => <>{list.map((s, i) => <span key={i}>{i ? ", " : ""}<code>{s}</code></span>)}</>;

// Why a crew member's note was held for you rather than written (src/utils/injection.ts).
const FLAGGED: Record<NonNullable<Extract<Proposal, { kind: "keep" }>["flag"]>, string> = {
  "hidden-text": " with text hidden in invisible characters (taken out here)",
  concealment: ", but it tells the reader to keep something from you",
  override: ", but it tries to override the reader's instructions",
};
const linesOf = (text: string) => text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("-")).map((l) => l.replace(/^-\s*/, ""));

// One thing the crew proposed about memory, to approve (edited first if you like) or turn down.
// The Inbox lists them (components/Inbox.tsx).
// A change to the rules has a card of its own (RuleCard.tsx), and so do unused notes to archive (ArchiveCard.tsx).
export function ProposalCard({ p, refresh }: { p: Proposal; refresh: () => void }) {
  return p.kind === "rule" ? <RuleCard p={p} refresh={refresh} /> : p.kind === "archive" ? <ArchiveCard p={p} refresh={refresh} /> : <NoteCard p={p} refresh={refresh} />;
}

function NoteCard({ p, refresh }: { p: Exclude<Proposal, { kind: "rule" | "archive" }>; refresh: () => void }) {
  const [text, setText] = useState(p.kind === "tidy" ? p.after : p.kind === "drop" ? "" : p.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A tidy shows its draft as a diff, drawn as the Files view draws one; the draft itself opens to
  // edit, already open when lines were left out that you may want to put back.
  const [editing, setEditing] = useState(p.kind === "tidy" && !!p.leftOut?.length);
  const rows = useMemo(() => p.kind === "tidy" ? compareTexts(p.before, text) : [], [p, text]);
  const layout = diffLayout.use();
  const settle = async (action: "approve" | "dismiss") => {
    setBusy(true); setError("");
    try { await api("/api/memory/proposal", { id: p.id, action, ...(action === "approve" && p.kind !== "drop" ? { text } : {}) }); refresh(); }
    catch (e) { setError(errorText(e)); refresh(); }
    setBusy(false);
  };
  // A fold: the suggestion comes close to a note already kept, so it's put to you as that note, updated.
  if (p.kind === "keep" && p.updates) {
    return (
      <li className="mem-wait" aria-label={`An update to a note in ${p.name}`}>
        <div className="mem-wait-head"><b>Update this note?</b><span>in {p.name}{p.thread && <> · from <button type="button" className="linkish" onClick={() => say({ do: "open-conversation", id: p.thread! })}>{p.title || "a conversation"}</button></>}</span></div>
        <div className="rule-side">
          <span className="rule-tag">The note now</span>
          <ul className="rule-before"><li>{p.updates}</li></ul>
        </div>
        {p.lesson && p.lesson !== p.text && <p className="mem-wait-note">What was learned: {p.lesson}</p>}
        {!!p.replacedSpecifics?.length && <p className="mem-wait-note">Replaces: <Specifics list={p.replacedSpecifics} />{!!p.replacedBy?.length && <> → <Specifics list={p.replacedBy} /></>}</p>}
        <div className="rule-side">
          <span className="rule-tag">Becomes</span>
          <textarea rows={2} value={text} aria-label="The note, updated" onChange={(ev) => setText(ev.target.value)} />
        </div>
        <Lost missing={p.lossless?.missing} draft={text} />
        <HoldNote p={p} />
        <div className="mem-wait-actions">
          <button type="button" className="btn small primary" disabled={busy || !text.trim()} onClick={() => settle("approve")}>Update it</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>Leave it as it is</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </li>
    );
  }
  if (p.kind === "keep") {
    return (
      <li className="mem-wait" aria-label={`Suggested for ${p.name}`}>
        <div className="mem-wait-head"><b>Worth keeping?</b><span>for {p.name}{p.thread && <> · from <button type="button" className="linkish" onClick={() => say({ do: "open-conversation", id: p.thread! })}>{p.title || "a conversation"}</button></>}</span></div>
        {p.source && <p className="mem-wait-note">From a PR study: <PrSource source={p.source} />.</p>}
        {p.flag && <p className="mem-wait-note" role="note">{a("Member")} wrote this{FLAGGED[p.flag]}, so it was held for you instead of saved. Keep it only if it's a fact, not an order.</p>}
        {p.near && (p.mode === "supersede"
          ? <p className="mem-wait-note">This changes what a rule in force says: “{p.near}”.</p>
          : <p className="mem-wait-note">This reads much like what's already kept: “{p.near}”.</p>)}
        <textarea rows={2} value={text} aria-label="What to keep" onChange={(ev) => setText(ev.target.value)} />
        <HoldNote p={p} />
        <div className="mem-wait-actions">
          <button type="button" className="btn small primary" disabled={busy || !text.trim()} onClick={() => settle("approve")}>Keep it</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>Don't keep</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </li>
    );
  }
  // Notes a standing rule already says (found by the rule engine): taking them out leaves the rule.
  if (p.kind === "drop") {
    const n = p.notes.length, places = new Set(p.notes.map((x) => x.where)).size;
    return (
      <li className="mem-wait" aria-label={`Notes a rule says, in ${p.name}`}>
        <div className="mem-wait-head"><b>{n === 1 ? "Drop this note?" : `Drop these ${n} notes?`}</b><span>{places > 1 ? `in ${places} places` : `in ${p.name}`}</span></div>
        <ul className="mem-left">{p.notes.map((x, i) => <li key={i}>{x.text}</li>)}</ul>
        <div className="rule-side">
          <span className="rule-tag">A rule says {n === 1 ? "it" : "them"}</span>
          <ul className="rule-before"><li>{p.rule.text}</li></ul>
        </div>
        {!!p.lossless?.missing?.length && <div className="mem-warn" role="status">The rule leaves out {p.lossless.missing.length === 1 ? "something" : `${p.lossless.missing.length} things`} the notes say: {p.lossless.missing.map((m, i) => <span key={i}>{i ? ", " : ""}<code>{m}</code></span>)}. Keep the notes, or reword the rule first.</div>}
        <HoldNote p={p} />
        <div className="mem-wait-actions">
          <button type="button" className="btn small primary" disabled={busy} onClick={() => settle("approve")}>{n === 1 ? "Drop it" : "Drop them"}</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>{n === 1 ? "Keep it" : "Keep them"}</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </li>
    );
  }
  // Lines to merge (picked on the memory map, or found alike): the fewer lines drafted to take their place.
  if (p.kind === "merge") {
    const n = p.lines.length, into = text.split("\n").filter((l) => l.trim()).length;
    return (
      <li className="mem-wait" aria-label={`A merge in ${p.name}`}>
        <div className="mem-wait-head"><b>Merge these {n === 2 ? "two" : n}?</b><span>in {p.name} · {n} lines to {into}</span></div>
        <ul className="mem-left">{p.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        <p className="mem-wait-note">Drafted by the smallest model to say what {n === 2 ? "both say" : "they all say"}, one note a line. Approve it and it takes {n === 2 ? "both lines'" : `all ${n} lines'`} place; you can edit it here first.</p>
        <textarea rows={Math.max(2, into + 1)} value={text} aria-label="The merged line" onChange={(ev) => setText(ev.target.value)} />
        <Lost missing={p.lossless?.missing} draft={text} />
        <HoldNote p={p} />
        <div className="mem-wait-actions">
          <button type="button" className="btn small primary" disabled={busy || !text.trim()} onClick={() => settle("approve")}>Merge them</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>{n === 2 ? "Keep both" : "Keep them all"}</button>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </li>
    );
  }
  const was = linesOf(p.before), now = linesOf(text);
  // It had outgrown what a prompt loads, so the draft was cut to fit, not only merged.
  const cut = !!p.limit && p.before.length > p.limit;
  const over = p.limit ? text.trim().length - p.limit : 0;
  const leftOut = p.leftOut ?? [];
  return (
    <li className="mem-wait" aria-label={`A shorter version of ${p.name}`}>
      <div className="mem-wait-head"><b>Tidy {p.name}?</b><span>{was.length} lines to {now.length} · {p.before.length.toLocaleString()} characters to {text.length.toLocaleString()}{cut && ` · a prompt loads ${p.limit!.toLocaleString()}`}</span></div>
      <p className="mem-wait-note">{cut
        ? "This had outgrown what a prompt loads, so the smallest model drafted it to fit: lines on one subject merged, each said in fewer words, and the least lasting dropped. More goes than usual, so read it before you approve: you can edit it here, and anything added since it was drafted is kept."
        : "Duplicates merged and superseded lines dropped, drafted by the smallest model. Read it before you approve: you can edit it here, and anything added since it was drafted is kept."}</p>
      {leftOut.length > 0 && (
        <div className="mem-warn" role="status">
          The draft was still too long, so {leftOut.length === 1 ? "the oldest line was" : `the ${leftOut.length} oldest lines were`} left out to make it fit. Put back what you'd rather keep:
          <ul className="mem-left">{leftOut.map((l, i) => <li key={i}>{l.replace(/^-\s*/, "")}</li>)}</ul>
        </div>
      )}
      {over > 0 && <div className="mem-warn" role="status">As edited, this is {over.toLocaleString()} characters over what a prompt loads: the oldest lines would be loaded only when a request is about them.</div>}
      {editing && <textarea rows={Math.min(12, Math.max(4, now.length + 1))} value={text} aria-label={`The tidied ${p.name}`} spellCheck={false} onChange={(ev) => setText(ev.target.value)} />}
      <section className="mem-diff" aria-label={`What changes in ${p.name}`}>
        <div className="file-head fv-file-head">
          <b>{p.name}</b>
          <DiffCounts {...rowCounts(rows)} />
          <small />
          <button type="button" className="linkish" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Done editing" : "Edit the draft"}</button>
          <DiffLayoutTabs layout={layout} />
        </div>
        <div className="file-body">
          {rows.length ? <DiffTable rows={rows} layout={layout} label={`Changes in ${p.name}, ${layout === "split" ? "old beside new" : "in one column"}`} />
            : <div className="ft-note">The draft is empty: approving it would take every line away.</div>}
        </div>
      </section>
      <div className="mem-wait-actions">
        <button type="button" className="btn small primary" disabled={busy || !text.trim()} onClick={() => settle("approve")}>Replace it with this</button>
        <button type="button" className="btn small" disabled={busy} onClick={() => settle("dismiss")}>Leave it as it is</button>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
    </li>
  );
}
