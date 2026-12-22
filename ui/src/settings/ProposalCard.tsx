import { useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { Proposal } from "../types/camp.ts";
import { Banner, Button, Plate, PlateBody, Stamp, TextArea } from "../parts/parts.tsx";
import { PrSource } from "../components/PrSource.tsx";
import { RuleCard } from "./RuleCard.tsx";
import { ArchiveCard } from "./ArchiveCard.tsx";
import { HoldNote } from "./AutoChanges.tsx";
import { a } from "../utils/words.ts";
import { DraftDiff } from "./DraftDiff.tsx";
import { MemWarn } from "./MemoryLines.tsx";

// What a draft left out of the lines it replaces (lossless.service.ts), when it left anything out; a
// piece put back while editing the draft drops off the list.
function Lost({ missing: all, draft }: { missing?: string[]; draft: string }) {
  const missing = all?.filter((m) => !draft.includes(m));
  if (!missing?.length) return null;
  return <MemWarn>The draft leaves out {missing.length === 1 ? "something" : `${missing.length} things`} the lines say: {missing.map((m, i) => <span key={i}>{i ? ", " : ""}<code>{m}</code></span>)}. Put {missing.length === 1 ? "it" : "them"} back before you approve, or keep the lines as they are.</MemWarn>;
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

// One card: a plate that waits for you, its words under the title, what it asks in the foot.
function Card({ label, title, meta, foot, error, children }: { label: string; title: ReactNode; meta?: ReactNode; foot: ReactNode; error?: string; children?: ReactNode }) {
  return (
    <li aria-label={label}>
      <Plate tone="wait" title={title} stamp={<Stamp tone="wait">Needs you</Stamp>} foot={foot}>
        <PlateBody>
          <div className="mem-card">
            {meta && <p className="pc-meta">{meta}</p>}
            {children}
            {error && <Banner tone="bad" title={error} />}
          </div>
        </PlateBody>
      </Plate>
    </li>
  );
}

function NoteCard({ p, refresh }: { p: Exclude<Proposal, { kind: "rule" | "archive" }>; refresh: () => void }) {
  const [text, setText] = useState(p.kind === "tidy" ? p.after : p.kind === "drop" ? "" : p.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const settle = async (action: "approve" | "dismiss") => {
    setBusy(true); setError("");
    try { await api("/api/memory/proposal", { id: p.id, action, ...(action === "approve" && p.kind !== "drop" ? { text } : {}) }); refresh(); }
    catch (e) { setError(errorText(e)); refresh(); }
    setBusy(false);
  };
  const from = (p: { thread?: string; title?: string }) => p.thread && <> · from <Button variant="quiet" small onClick={() => say({ do: "open-conversation", id: p.thread! })}>{p.title || "a conversation"}</Button></>;
  const approve = (label: string, extra?: boolean) => <Button small variant="primary" disabled={busy || !!extra} onClick={() => settle("approve")}>{label}</Button>;
  const dismiss = (label: string) => <Button small disabled={busy} onClick={() => settle("dismiss")}>{label}</Button>;
  // A fold: the suggestion comes close to a note already kept, so it's put to you as that note, updated.
  if (p.kind === "keep" && p.updates) {
    return (
      <Card label={`An update to a note in ${p.name}`} title="Update this note?" meta={<>in {p.name}{from(p)}</>} error={error}
        foot={<>{approve("Update it", !text.trim())}{dismiss("Leave it as it is")}</>}>
        <HoldNote p={p}>
          {p.lesson && p.lesson !== p.text && <p className="mem-wait-note">What was learned: {p.lesson}</p>}
          {!!p.replacedSpecifics?.length && <p className="mem-wait-note">Replaces: <Specifics list={p.replacedSpecifics} />{!!p.replacedBy?.length && <> → <Specifics list={p.replacedBy} /></>}</p>}
          {p.flag && <p className="mem-wait-note" role="note">This draft was flagged{FLAGGED[p.flag]}, so it was held for you. Check the diff before you approve.</p>}
          <DraftDiff before={p.updates} text={text} onText={setText} name={p.name} field="The note, updated" rows={3} open={!!p.lossless?.missing?.length} />
          <Lost missing={p.lossless?.missing} draft={text} />
        </HoldNote>
      </Card>
    );
  }
  if (p.kind === "keep") {
    return (
      <Card label={`Suggested for ${p.name}`} title="Worth keeping?" meta={<>for {p.name}{from(p)}</>} error={error}
        foot={<>{approve("Keep it", !text.trim())}{dismiss("Don't keep")}</>}>
        <HoldNote p={p}>
          {p.source && <p className="mem-wait-note">From a PR study: <PrSource source={p.source} />.</p>}
          {p.flag && <p className="mem-wait-note" role="note">{a("Member")} wrote this{FLAGGED[p.flag]}, so it was held for you instead of saved. Keep it only if it's a fact, not an order.</p>}
          {p.near && (p.mode === "supersede"
            ? <p className="mem-wait-note">This changes what a rule in force says: “{p.near}”.</p>
            : <p className="mem-wait-note">This reads much like what's already kept: “{p.near}”.</p>)}
          <TextArea rows={2} value={text} aria-label="What to keep" onChange={(ev) => setText(ev.target.value)} />
        </HoldNote>
      </Card>
    );
  }
  // Notes a standing rule already says (found by the rule engine): taking them out leaves the rule.
  if (p.kind === "drop") {
    const n = p.notes.length, places = new Set(p.notes.map((x) => x.where)).size;
    return (
      <Card label={`Notes a rule says, in ${p.name}`} title={n === 1 ? "Drop this note?" : `Drop these ${n} notes?`} meta={places > 1 ? `in ${places} places` : `in ${p.name}`} error={error}
        foot={<>{approve(n === 1 ? "Drop it" : "Drop them")}{dismiss(n === 1 ? "Keep it" : "Keep them")}</>}>
        <HoldNote p={p}>
          <ul className="mem-left">{p.notes.map((x, i) => <li key={i}>{x.text}</li>)}</ul>
          <div className="rule-side">
            <span className="pc-label">A rule says {n === 1 ? "it" : "them"}</span>
            <ul className="rule-before"><li>{p.rule.text}</li></ul>
          </div>
          {!!p.lossless?.missing?.length && <MemWarn>The rule leaves out {p.lossless.missing.length === 1 ? "something" : `${p.lossless.missing.length} things`} the notes say: {p.lossless.missing.map((m, i) => <span key={i}>{i ? ", " : ""}<code>{m}</code></span>)}. Keep the notes, or reword the rule first.</MemWarn>}
        </HoldNote>
      </Card>
    );
  }
  // Lines to merge (picked on the memory map, or found alike): the fewer lines drafted to take their place.
  if (p.kind === "merge") {
    const n = p.lines.length, into = text.split("\n").filter((l) => l.trim()).length;
    return (
      <Card label={`A merge in ${p.name}`} title={`Merge these ${n === 2 ? "two" : n}?`} meta={`in ${p.name} · ${n} lines to ${into}`} error={error}
        foot={<>{approve("Merge them", !text.trim())}{dismiss(n === 2 ? "Keep both" : "Keep them all")}</>}>
        <HoldNote p={p}>
          <p className="mem-wait-note">Drafted by the smallest model to say what {n === 2 ? "both say" : "they all say"}, one note a line. Approve it and it takes {n === 2 ? "both lines'" : `all ${n} lines'`} place; you can edit it here first.</p>
          {p.flag && <p className="mem-wait-note" role="note">This draft was flagged{FLAGGED[p.flag]}, so it was held for you. Check the diff before you approve.</p>}
          <DraftDiff before={p.lines.join("\n")} text={text} onText={setText} name={p.name} field="The merged line" rows={Math.max(2, into + 1)} open={!!p.lossless?.missing?.length} />
          <Lost missing={p.lossless?.missing} draft={text} />
        </HoldNote>
      </Card>
    );
  }
  const was = linesOf(p.before), now = linesOf(text);
  // It had outgrown what a prompt loads, so the draft was cut to fit, not only merged. Not when it was
  // too long to read in one go: then the newest lines were merged, and nothing was cut.
  const unread = p.unread ?? 0, prose = p.prose ?? [], lost = p.lost ?? [];
  const outgrown = !!p.limit && p.before.length > p.limit;
  const cut = outgrown && !unread;
  const over = p.limit ? text.trim().length - p.limit : 0;
  const leftOut = p.leftOut ?? [];
  return (
    <Card label={`A shorter version of ${p.name}`} title={`Tidy ${p.name}?`} error={error}
      meta={`${was.length} lines to ${now.length} · ${p.before.length.toLocaleString()} characters to ${text.length.toLocaleString()}${outgrown ? ` · a prompt loads ${p.limit!.toLocaleString()}` : ""}`}
      foot={<>{approve("Replace it with this", !text.trim())}{dismiss("Leave it as it is")}</>}>
      <p className="mem-wait-note">{cut
        ? "This had outgrown what a prompt loads, so the smallest model drafted it to fit: lines on one subject merged, each said in fewer words, and the least lasting dropped. More goes than usual, so read it before you approve: you can edit it here, and anything added since it was drafted is kept."
        : "Duplicates merged and superseded lines dropped, drafted by the smallest model. Read it before you approve: you can edit it here, and anything added since it was drafted is kept."}</p>
      {p.flag && <p className="mem-wait-note" role="note">This draft was flagged{FLAGGED[p.flag]}, so it was held for you. Check the diff before you approve.</p>}
      {leftOut.length > 0 && (
        <MemWarn>
          The draft was still too long, so {leftOut.length === 1 ? "the oldest line was" : `the ${leftOut.length} oldest lines were`} left out to make it fit. Put back what you'd rather keep:
          <ul className="mem-left">{leftOut.map((l, i) => <li key={i}>{l.replace(/^-\s*/, "")}</li>)}</ul>
        </MemWarn>
      )}
      {unread > 0 && (
        <MemWarn>
          This was too long to read in one go, so only the newest lines were tidied, and nothing was cut to fit. The {unread === 1 ? "oldest line wasn't read and stays as it is" : `${unread.toLocaleString()} oldest lines weren't read and stay as they are`}, above the tidied ones.
          {over > 0 && ` It would still be ${over.toLocaleString()} characters over what a prompt loads: tidy again afterwards to go on.`}
        </MemWarn>
      )}
      {lost.length > 0 && (
        <MemWarn>
          {lost.length === 1 ? "This note names" : `These ${lost.length} notes name`} something (a path, a command, a number) that the draft no longer has. Put back what you'd rather keep:
          <ul className="mem-left">{lost.map((l, i) => <li key={i}>{l.replace(/^-\s*/, "")}</li>)}</ul>
        </MemWarn>
      )}
      {prose.length > 0 && (
        <MemWarn>
          A tidied version is dated notes only, so {prose.length === 1 ? "this line, which isn't one, is" : `these ${prose.length} lines, which aren't notes, are`} not in it. Put back what you'd rather keep:
          <ul className="mem-left">{prose.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </MemWarn>
      )}
      {over > 0 && !unread && <MemWarn>As edited, this is {over.toLocaleString()} characters over what a prompt loads: the oldest lines would be loaded only when a request is about them.</MemWarn>}
      <DraftDiff before={p.before} text={text} onText={setText} name={p.name} field={`The tidied ${p.name}`} rows={Math.min(12, Math.max(4, now.length + 1))} open={leftOut.length > 0 || prose.length > 0 || lost.length > 0} />
    </Card>
  );
}
