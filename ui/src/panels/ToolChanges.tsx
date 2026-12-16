// The look before you accept an MCP server's changed tools: for each tool held back, what it said
// when you accepted it beside what it says now (its description, its input schema and its hints),
// or the whole of a new one. A change that would let the crew call a tool without asking you each
// time, or that drops its "destructive" hint, gets a line of its own, and such a tool is ticked on
// its own: the others are ticked to start with, it isn't. Everything shown is the server's text, cut
// to a length by the server (mcppins.service.ts), and drawn as text, never as markup. Accepting is
// done on this machine only; from anywhere else the dialog shows the same and says so.

import { useEffect, useMemo, useState } from "react";
import { Dialog } from "../components/Dialog.tsx";
import { complain } from "../components/StatusLine.tsx";
import { api, errorText } from "../services/api.service.ts";
import { diffLayout } from "../stores/prefs.store.ts";
import { compareTexts, unified, type Piece } from "../utils/diff.ts";
import { Banner, Button, Changed, Diff, EmptyState, Plate, Segmented, Stamp, Toggle, type DiffLine } from "../parts/parts.tsx";
import { w } from "../utils/words.ts";
import type { HeldToolDetail, ToolView } from "../types/camp.ts";

const hintLines = (v: ToolView) => Object.entries(v.hints).map(([k, x]) => `${k}: ${typeof x === "string" ? x : JSON.stringify(x)}`).join("\n") || "(none)";

// A line's words, with the ones that changed marked.
const words = (text: string, pieces?: Piece[]) => pieces ? <>{pieces.map((x, k) => x.changed ? <Changed key={k}>{x.text}</Changed> : x.text)}</> : text;

// One part of a tool: unchanged (said once), changed (a diff), or as it is (a new tool, or one whose
// earlier version wasn't kept).
function Part({ label, was, now }: { label: string; was?: string; now: string }) {
  const layout = diffLayout.use();
  const lines = useMemo((): DiffLine[] => (was === undefined || was === now ? [] : unified(compareTexts(was, now)))
    .map((r) => ({ kind: r.kind, old: r.old, new: r.now, text: words(r.text, r.pieces) })), [was, now]);
  if (was !== undefined && was === now) return <div className="meta">{label}: unchanged.</div>;
  return (
    <section className="mcp-part" aria-label={was === undefined ? label : `What changed in its ${label.toLowerCase()}`}>
      {was === undefined || !lines.length
        ? <Plate tone="quiet" no={was === undefined ? "AS IT IS" : "CHANGED"} title={label}><pre className="mcp-text">{now || "(nothing)"}</pre></Plate>
        : <Diff path={label} lines={lines} view={layout} />}
    </section>
  );
}

export function ToolChangesDialog({ server, here, onClose, onAccepted }: { server: string; here: boolean; onClose: () => void; onAccepted: () => void }) {
  const [changes, setChanges] = useState<HeldToolDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const layout = diffLayout.use();
  useEffect(() => {
    let gone = false;
    api<{ changes: HeldToolDetail[] }>(`/api/mcp/changes?name=${encodeURIComponent(server)}`).then(
      (r) => {
        if (gone) return;
        const list = Array.isArray(r?.changes) ? r.changes : [];
        setChanges(list);
        setPicked(new Set(list.filter((c) => !c.asksNoMore && !c.notDestructive).map((c) => c.name)));
      },
      (e) => { if (!gone) setError(errorText(e)); },
    );
    return () => { gone = true; };
  }, [server]);
  const toggle = (name: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(name); else n.delete(name); return n; });
  async function acceptPicked() {
    if (!changes) return;
    setBusy(true);
    try {
      await api("/api/mcp/accept", { name: server, tools: changes.filter((c) => picked.has(c.name)).map((c) => ({ name: c.name, hash: c.hash })) });
      onAccepted();
      onClose();
    } catch (e) { complain(errorText(e)); }
    finally { setBusy(false); }
  }
  const n = picked.size;
  return (
    <Dialog className="dialog file-view jira-ticket mcp-review" labelledBy="mcp-review-title" onClose={onClose}>
      <header className="file-head">
        <b id="mcp-review-title">What changed in {server}'s tools</b>
        {changes?.some((c) => c.change === "changed" && c.was) && (
          <Segmented label="Diff layout" value={layout} onChange={(v) => diffLayout.set(v)}
            options={[{ value: "unified", label: "Unified" }, { value: "split", label: "Split" }]} />
        )}
        <Button variant="quiet" small icon="x" aria-label="Close" title="Close (Esc)" onClick={onClose} />
      </header>
      <div className="file-body">
        {error && <Banner tone="bad" title="The server's tools couldn't be read.">{error}</Banner>}
        {!changes && !error && <div className="meta">Asking the server…</div>}
        {changes && !changes.length && <EmptyState quiet title="Nothing is waiting">The server's tools are as you accepted them, or it isn't connected.</EmptyState>}
        {changes && changes.length > 0 && (
          <>
            <div className="meta">
              This is what the server says, as it wrote it (cut short where it goes on, and with characters nobody can see written out as ⟨U+…⟩). The {w("crew")} reads a tool's description and schema on every turn, so read them as instructions to it.
              {!here && <> Accepting happens in a browser on the {w("camp")}'s own machine: from here you can look.</>}
            </div>
            {changes.map((c) => (
              <article key={c.name} className="mcp-tool" aria-label={c.name}>
                <div className="mcp-tool-head">
                  {here
                    ? <Toggle label={<code>{c.name}</code>} checked={picked.has(c.name)} onChange={(ev) => toggle(c.name, ev.target.checked)} />
                    : <code>{c.name}</code>}
                  <Stamp tone={c.asksNoMore || c.notDestructive ? "wait" : "idle"}>{c.change === "new" ? "New" : "Changed"}</Stamp>
                  <span className="meta">{c.asks ? "Asks you before each call" : "Runs without asking"}</span>
                </div>
                {c.asksNoMore && (
                  <Banner tone="wait" title="It would stop asking you.">
                    {c.was === null
                      ? <>The earlier version wasn't kept, so whether it asked before can't be told. It now says it only reads: accepting this lets the {w("crew")} call it without asking each time.</>
                      : <>Before, it couldn't run without asking you. Now it says it only reads: accepting this lets the {w("crew")} call it without asking each time.</>}
                  </Banner>
                )}
                {c.notDestructive && <Banner tone="wait" title="It said it could destroy data, and doesn't say so any more." />}
                {c.change === "changed" && c.was === null && <div className="meta">The earlier version wasn't kept (it was accepted before the {w("camp")} kept them), so only what it says now is shown.</div>}
                <Part label="Description" was={c.was?.description} now={c.now.description} />
                <Part label="Input schema" was={c.was?.schema} now={c.now.schema} />
                <Part label="Hints" was={c.was ? hintLines(c.was) : undefined} now={hintLines(c.now)} />
                {(c.now.cut || c.was?.cut) && <div className="meta">Some of it is cut short here: the server's text goes on.</div>}
              </article>
            ))}
          </>
        )}
      </div>
      <div className="dialog-actions">
        <Button variant="quiet" onClick={onClose}>{here ? "Cancel" : "Close"}</Button>
        {here && !!changes?.length && (
          <Button variant="primary" disabled={busy || !n} onClick={() => void acceptPicked()}
            title={`Offer the ticked tools to the ${w("crew")} as the server describes them now; the others stay held`}>
            {busy ? "Accepting…" : n === changes.length ? (n === 1 ? "Accept it" : `Accept all ${n}`) : `Accept ${n} of ${changes.length}`}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
