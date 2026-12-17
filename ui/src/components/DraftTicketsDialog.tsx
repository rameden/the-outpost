import { useEffect, useState } from "react";
import { errorText } from "../services/api.service.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState, OutpostTicket, TicketDraft } from "../types/camp.ts";
import { closeDrafting, createTickets, draftTickets, type DraftAsk } from "../stores/tickets.store.ts";
import { Layer } from "./Dialog.tsx";
import { Banner, Button, Dialog, DraftList, Select, Spinner } from "../parts/parts.tsx";

// Turn a note or a plan into tickets: the small model splits it into pieces of work, you choose
// which to keep (and can retitle them), and they're filed together.
export function DraftTicketsDialog({ S, ask, onFiled }: { S: CampState; ask: DraftAsk; onFiled?: (made: OutpostTicket[]) => void }) {
  const [drafts, setDrafts] = useState<(TicketDraft & { keep: boolean })[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const [project, setProject] = useState(ask.project && ask.project !== "general" ? ask.project : "");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    setDrafts(null); setError("");
    draftTickets(ask.text, ask.kind, ask.title, project || undefined)
      .then((d) => { if (!gone) setDrafts(d.map((x) => ({ ...x, keep: true }))); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
    // Drafted once per ask (and on Try again): changing the project afterwards only says where they're filed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, tries]);
  const kept = drafts?.filter((d) => d.keep && d.title.trim()) ?? [];
  async function file() {
    setBusy(true); setError("");
    try {
      const made = await createTickets(kept.map(({ keep: _k, ...d }) => d), project || undefined, ask.from);
      closeDrafting();
      onFiled?.(made);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  const change = (i: number, d: Partial<TicketDraft & { keep: boolean }>) => setDrafts((all) => all && all.map((x, j) => (j === i ? { ...x, ...d } : x)));
  const what = ask.kind === "plan" ? "the plan" : "the note";
  const go = () => { if (!busy && kept.length) void file(); };
  return (
    <Layer>
      <Dialog wide title={<>Turn {ask.title ? <>“{ask.title}”</> : what} into tickets</>} onClose={closeDrafting} onSubmit={go}
        foot={<>
          {projects.length > 0 && (
            <span className="pc-filefoot">File under
              <Select aria-label="File under" value={project} onChange={(ev) => setProject(ev.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </span>
          )}
          <Button variant="quiet" onClick={closeDrafting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !kept.length}>
            {busy ? "Filing…" : kept.length ? `File ${kept.length} ${kept.length === 1 ? "ticket" : "tickets"}` : "File tickets"}
          </Button>
        </>}>
        {error && <Banner tone="bad" title={error} actions={drafts ? undefined : <Button small onClick={() => setTries((n) => n + 1)}>Try again</Button>} />}
        {!drafts && !error && <Spinner label={`Reading ${what} and splitting it into pieces of work…`} />}
        {drafts && (
          <>
            <p className="pc-ticket__from">Untick any you don't want, and change a title if it's off. Nothing is filed until you say.</p>
            <DraftList drafts={drafts.map((d) => ({ ...d, description: d.description ? <Markdown text={d.description} /> : undefined }))}
              onChange={(i, patch) => change(i, { ...("keep" in patch ? { keep: patch.keep } : {}), ...("title" in patch ? { title: patch.title } : {}) })} />
          </>
        )}
      </Dialog>
    </Layer>
  );
}
