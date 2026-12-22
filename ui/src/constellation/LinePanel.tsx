// The star you picked, in words: the line itself, where it lives and came from, when it was used,
// and what you can do with it (make it a rule, forget it, merge it with another line of the same place).
import { useEffect, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { ask } from "../components/Confirm.tsx";
import { Icon } from "../components/bits.tsx";
import { Button, Facts, IconButton, LinkButton } from "../parts/parts.tsx";
import { cx, date, dayOrText, plural, when } from "../utils/format.ts";
import type { GraphEdge, GraphNode, Why } from "../types/camp.ts";
import { PrSource } from "../components/PrSource.tsx";

import { w } from "../utils/words.ts";
const HOW: Record<string, string> = { get remember() { return `the ${w("crew")} noted it`; }, feedback: "your feedback", suggestion: "a suggestion you approved", you: "you", tidy: "a shorter version you approved" };
const USED: Record<Why["how"], string> = { relevant: "Loaded: it bore on the request", recall: "Found with recall" };
const day = (iso: string) => date(iso);

// Merging takes a second line: "pick" while you choose it, then the draft is asked for, and it waits on the Memory page.
export type Merge = null | { step: "pick" } | { step: "drafting" } | { step: "drafted"; text: string } | { step: "failed"; error: string };

export function LinePanel({ node, cls, edges, nodes, merge, onClose, onSelect, onChanged, onMerge, onPick, onOpenConversation, onOpenMemory }: {
  node: GraphNode; cls: string; edges: GraphEdge[]; nodes: GraphNode[]; merge: Merge;
  onClose: () => void;
  onSelect: (id: string) => void;                 // go to another star
  onChanged: (gone?: boolean) => void;            // a rule was drafted from it, or (gone) it was forgotten
  onMerge: (to: Merge) => void;                   // start or stop picking
  onPick: (other: GraphNode) => void;             // the second line was chosen here, from the list
  onOpenConversation: (id: string) => void;
  onOpenMemory: () => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<Why[] | null>(null);
  const [unread, setUnread] = useState(""); // why its history couldn't be read: not the same as having none
  const [again, setAgain] = useState(0);
  const [drafted, setDrafted] = useState(false);
  useEffect(() => { setError(""); setBusy(""); setDrafted(false); }, [node.id]);
  // Its history is asked for when the star is picked, and again when it's been used since.
  useEffect(() => {
    let live = true;
    setHistory(null); setUnread("");
    api<{ history: Why[] }>(`/api/memory/why?where=${encodeURIComponent(node.where)}&line=${encodeURIComponent(node.text)}`)
      .then((r) => { if (live) setHistory(Array.isArray(r.history) ? r.history : []); }, (e) => { if (live) setUnread(errorText(e)); });
    return () => { live = false; };
  }, [node.id, node.where, node.text, node.recalls, again]);

  // A rule drafted from this line by the smallest model, waiting with that place's rules to edit and approve.
  const makeRule = async () => {
    setBusy("rule"); setError("");
    try { await api("/api/rules/from-note", { where: node.where, line: node.text }); setDrafted(true); onChanged(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const forget = async () => {
    if (!(await ask({ title: "Forget this line?", body: `It's taken out of ${node.place} for good: "${node.text.length > 160 ? node.text.slice(0, 160) + "…" : node.text}"`, action: "Forget", danger: true, look: "con-night" }))) return;
    setBusy("forget"); setError("");
    try { await api("/api/memory/forget", { where: node.where, line: node.text }); onChanged(true); } catch (e) { setError(errorText(e)); setBusy(""); }
  };

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const joined = (kind: GraphEdge["kind"]) => edges.flatMap((e) => (e.kind === kind && (e.a === node.id || e.b === node.id) ? [byId.get(e.a === node.id ? e.b : e.a)] : [])).filter((n): n is GraphNode => !!n);
  const alike = joined("alike"), together = joined("together");
  const others = nodes.filter((n) => n.where === node.where && n.id !== node.id);
  const o = node.origin;
  const picking = merge?.step === "pick";

  return (
    <aside className={cx("con-panel", cls)} aria-label="The line you picked">
      <header>
        <span className="con-dot" aria-hidden="true" />
        <h3>{node.place}</h3>
        <IconButton icon="x" label="Close this line" title="Close (Esc)" onClick={onClose} />
      </header>
      <div className="con-panel-body">
        <p className="con-text">{node.text}</p>
        {node.pinned && <span className="con-pinned" title="Pinned: it's in every prompt"><Icon name="pin" /> Pinned</span>}
        <Facts items={[
          ...(node.date ? [["Kept", dayOrText(node.date)] as [ReactNode, ReactNode]] : []),
          ["From", o ? <>{HOW[o.how] ?? o.how}{o.source && <>, from <PrSource source={o.source} /></>}{o.thread && <>, in <LinkButton icon={false} inherit title="Open that conversation" onClick={() => onOpenConversation(o.thread!)}>{o.title || "a conversation"}</LinkButton></>}</> : "not on record (written before origins were kept, or by hand)"],
          ["Used", node.recalls
            ? <>Recalled {node.recalls} {plural(node.recalls, "time")}, last on {day(node.lastRecalled!)}{node.lastThread && <>, in <LinkButton icon={false} inherit title="Open that conversation" onClick={() => onOpenConversation(node.lastThread!.id)}>{node.lastThread.title || "a conversation"}</LinkButton></>}</>
            : "Not recalled yet"],
        ]} />

        {merge?.step === "pick" && (
          <section className="con-merge" aria-label="Merge with another line">
            <p><b>Merge with which line?</b> Pick another star in {node.place}, or one from this list. A draft of the one line is written for you to approve: nothing changes until you do.</p>
            {others.length
              ? <ul className="con-list">{others.map((n) => <li key={n.id}><Button className="con-row" onClick={() => onPick(n)}>{n.text}</Button></li>)}</ul>
              : <p className="con-quiet">There's no other line in {node.place} to merge it with.</p>}
            <Button small onClick={() => onMerge(null)}>Cancel</Button>
          </section>
        )}
        {merge?.step === "drafting" && <p className="con-merge" role="status">Drafting the one line…</p>}
        {merge?.step === "drafted" && (
          <section className="con-merge" role="status">
            <p><b>Drafted, and waiting for you.</b> Nothing has changed yet: approve it on the Memory page and it takes both lines' place.</p>
            <p className="con-draft">{merge.text}</p>
            <Button small variant="primary" onClick={onOpenMemory}>Review it</Button>
          </section>
        )}
        {merge?.step === "failed" && <p className="con-error" role="alert">{merge.error}</p>}
        {error && <p className="con-error" role="alert">{error}</p>}

        {!picking && <>
          <h4>When it was used</h4>
          {unread ? <p className="con-quiet" role="alert">When it was used couldn't be read: {unread} <Button small variant="quiet" onClick={() => setAgain((n) => n + 1)}>Try again</Button></p>
            : history === null ? <p className="con-quiet">Looking…</p>
            : history.length === 0 ? <p className="con-quiet">Nothing on record yet. It's written down each time this line bears on a request or comes back from recall.</p>
            : <ol className="con-history">{history.map((h, i) => (
                <li key={`${h.time}${i}`}>
                  <time dateTime={h.time}>{when(h.time)}</time>
                  <span>{USED[h.how] ?? h.how}{h.score !== undefined && <small title="How strongly it matched"> · {h.score}</small>}</span>
                  {h.thread && <LinkButton icon={false} inherit title="Open that conversation" onClick={() => onOpenConversation(h.thread!)}>{h.title || "a conversation"}</LinkButton>}
                </li>
              ))}</ol>}
          {alike.length > 0 && <><h4>Lines like it</h4><ul className="con-list">{alike.map((n) => <li key={n.id}><Button className="con-row" onClick={() => onSelect(n.id)}>{n.text}<small>{n.where === node.where ? "" : n.place}</small></Button></li>)}</ul></>}
          {together.length > 0 && <><h4>Used with it</h4><ul className="con-list">{together.map((n) => <li key={n.id}><Button className="con-row" onClick={() => onSelect(n.id)}>{n.text}<small>{n.where === node.where ? "" : n.place}</small></Button></li>)}</ul></>}
        </>}
      </div>
      <footer>
        {/* The note about you is edited as written: a camp-wide rule is made from another place's line. */}
        {drafted ? <span className="con-drafted" role="status">A rule is drafted. <LinkButton icon={false} inherit onClick={onOpenMemory}>Approve it on the Memory page</LinkButton></span>
          : node.kind !== "about" && <Button small disabled={!!busy} title="Draft a rule from this line, to edit and approve. A rule is loaded in every prompt." onClick={makeRule}>{busy === "rule" ? "Drafting…" : "Make a rule"}</Button>}
        <Button small disabled={!!busy || merge?.step === "drafting"} aria-pressed={picking} onClick={() => onMerge(picking ? null : { step: "pick" })}>Merge with…</Button>
        <Button small variant="danger" disabled={!!busy} onClick={forget}>Forget</Button>
      </footer>
    </aside>
  );
}
