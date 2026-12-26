// Picking up a ticket, step by step: which ticket, what "done" means, where the work happens,
// who does it, and a last look before it starts.
//
// Each step is filled in already with what the camp can work out (the ticket's own acceptance
// criteria, the project you used last, a branch named after the ticket, the Quartermaster), so
// most of the time it's Next, Next, Next, Start. Anything can be changed on the way, and the
// brief on the last step is yours to edit: nothing is sent until you press Start there.
//
// The ticket is an Outpost ticket (OP-3, tickets.store.ts) or, with Jira or Linear connected, one of theirs (a picked ticket carries its
// tracker: Linear's keys look like Jira's). An Outpost
// ticket's details are its own; starting work on it moves it to In progress.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bone, Skeleton } from "./Skeleton.tsx";
import { cached, setCached } from "../services/cache.service.ts";
import { api, errorText, storeGet, storeSet } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { BUILT_IN, cClass, crewName, cx, nameNow, plural, takesQuests } from "../utils/format.ts";
import { aboutTime, readEstimate, type TimeEstimate } from "../../../src/shared/forecast.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState, TicketDetail, PendingAttachment, SendResult, TicketAttached } from "../types/camp.ts";
import { linkAttachment, uploadFile } from "../services/upload.service.ts";
import { AttachmentChip } from "./AttachmentChip.tsx";
import { Avatar, Button, Choices, CriteriaList, Disclosure, Facts, Field, FileDrop, Input, LinkButton, PickList, Pill, TextArea, Toggle, Wizard, WorkCard, WorkChoices, WorkPick, type Crew as PartCrew } from "../parts/parts.tsx";
import { markFor } from "./CrewPicture.tsx";
import { Layer } from "./Dialog.tsx";
import { startBrief, ticketBranch } from "./JiraPage.tsx";
import { STATUS_NAMES, isOutpostKey, useTickets } from "../stores/tickets.store.ts";
import { useJiraSearch } from "../hooks/useJiraSearch.ts";
import { useRepos } from "../hooks/useRepos.ts";
import { useHeldUploads } from "../hooks/useHeldUploads.ts";
import { w } from "../utils/words.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";
export const WIZARD_STEPS = ["Ticket", "Details", "Where", "Who", "Start"] as const;
// The camp's own seven, drawn with their own mark and colour; anyone added is "other" in a colour of their own.
const CREW_SIX = new Set<string>(BUILT_IN);
// The one crew member whose usual time the last step shows (forecast.service.ts, SHOWN_FOR): the
// camp's backtest holds for their quests, and has too few of anyone else's to say.
const TIMED = "artificer";
type Criterion = { text: string; on: boolean };
// What the details step shows: a Jira ticket's, or an Outpost ticket's made to look the same.
type Detail = Pick<TicketDetail, "summary" | "description" | "criteria" | "type" | "status" | "priority" | "assignee" | "epic">;

// What the wizard sends: everything /api/send needs to start the work (the ticket itself is attached first).
export function kickoff(o: { key: string; tracker?: Tracker; brief: string; who: string; project: string; repos: string[]; branch: string; without?: string[]; review: boolean | null; attachment: { name: string; path: string; images?: { name: string; path: string }[] }; // the ticket, and its screenshots
  extras?: { kind: string; name: string; path?: string; url?: string }[] }) { // what you added for context: designs, files, links
  return {
    text: (o.who === "quartermaster" ? "" : `@${o.who} `) + o.brief.trim(),
    attachments: [{ kind: "file", name: o.attachment.name, path: o.attachment.path }, ...(o.attachment.images ?? []).map((i) => ({ kind: "file", name: i.name, path: i.path })), ...(o.extras ?? [])],
    ...(o.tracker === "linear" ? { linear: o.key } : isOutpostKey(o.key) ? { ticket: o.key } : { jira: o.key }),
    ...(o.project === "general" ? {} : { project: o.project }),
    ...(o.repos.length ? { workspaces: Object.fromEntries(o.repos.map((l) => [l, { mode: "new", branch: o.branch }])) } : {}),
    ...(o.without?.length ? { without: o.without } : {}), // the project's folders switched off for this ticket
    ...(o.who === "quartermaster" && o.review !== null ? { review: o.review } : {}),
  };
}

// start: a ticket already chosen (from its page): the wizard opens on its details.
export function TicketWizard({ S, start, onClose, onStarted }: {
  S: CampState; start?: { key: string; summary: string; tracker?: Tracker }; onClose: () => void; onStarted: (thread: string) => void;
}) {
  const [step, setStep] = useState(start ? 1 : 0);
  const [reached, setReached] = useState(start ? 1 : 0);
  const go = (n: number) => { setStep(n); setReached((r) => Math.max(r, n)); setError(""); };
  const [error, setError] = useState("");

  // ---------- 1: the ticket ----------
  const [query, setQuery] = useState("");
  const [ticket, setTicket] = useState<{ key: string; summary: string; tracker?: Tracker } | null>(start ?? null);
  const jiraOn = !!S.jira?.connected;
  const linearOn = !!S.linear?.connected;
  const tracker: Tracker = ticket?.tracker ?? "jira";
  const isOwn = !!ticket && !ticket.tracker && isOutpostKey(ticket.key);
  const { tickets: own } = useTickets();
  const mine = isOwn && ticket ? own.find((t) => t.key === ticket.key) : undefined;
  // The Outpost's own tickets that aren't done, narrowed by what's typed: To do first, then In progress.
  const ownShown = useMemo(() => {
    const w = query.toLowerCase().split(/\s+/).filter(Boolean);
    return own.filter((t) => t.status !== "done" && w.every((x) => `${t.key} ${t.title} ${t.labels.join(" ")}`.toLowerCase().includes(x)))
      .sort((a, b) => (a.status === b.status ? 0 : a.status === "todo" ? -1 : 1)).slice(0, 30);
  }, [own, query]);
  const { issues } = useJiraSearch(query, step === 0 && jiraOn, setError);
  const { issues: linearIssues } = useJiraSearch(query, step === 0 && linearOn, setError, "linear");

  // ---------- 2: its details ----------
  const [detail, setDetail] = useState<Detail | null>(null);
  const [criteria, setCriteria] = useState<Criterion[]>([]);
  const [notes, setNotes] = useState("");
  useEffect(() => {
    if (!ticket) return;
    if (isOwn) {
      if (!mine) { setDetail(null); return; } // not read yet (or deleted since)
      setDetail({ summary: mine.title, description: mine.description, criteria: mine.criteria, type: "Your ticket", status: STATUS_NAMES[mine.status], priority: mine.priority ?? null, assignee: null, epic: null });
      setCriteria(mine.criteria.map((text) => ({ text, on: true })));
      setBrief(null);
      return;
    }
    // A Jira or Linear ticket read before (opened, or picked here) is used as it was; otherwise it's read now, and kept.
    let gone = false;
    const url = `${TRACKERS[tracker].api}/ticket?key=${encodeURIComponent(ticket.key)}`;
    const use = (d: TicketDetail) => { setDetail(d); setCriteria(d.criteria.map((text) => ({ text, on: true }))); setBrief(null); };
    const kept = cached<TicketDetail>(url);
    if (kept) { use(kept); return; }
    setDetail(null);
    api<TicketDetail>(url).then((d) => { setCached(url, d); if (!gone) use(d); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
  }, [ticket?.key, tracker, !!mine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Extra context: files, images (a design, a screenshot) and links (a Figma page) to go with the
  // ticket. They're uploaded as you add them, into one batch the ticket itself joins at the end.
  const [extras, setExtras] = useState<PendingAttachment[]>([]);
  useHeldUploads(extras.map((a) => a.path));
  const batch = useRef<string | undefined>(undefined);
  const nextKey = useRef(0);
  const [linkTyped, setLinkTyped] = useState("");
  const [dragging, setDragging] = useState(false);
  const putExtra = (a: Omit<PendingAttachment, "key">) => { const key = nextKey.current++; setExtras((l) => [...l, { ...a, key }]); setBrief(null); return key; };
  async function addFiles(files: File[]) {
    setError("");
    for (const f of files) {
      const key = putExtra({ kind: "file", name: f.name, status: "uploading", image: (f.type || "").startsWith("image/") });
      try {
        const r = await uploadFile(f, batch.current);
        batch.current = r.batch;
        setExtras((l) => l.map((a) => (a.key === key ? { ...a, path: r.path, name: r.name, status: "ready" } : a)));
      } catch (e) { setExtras((l) => l.map((a) => (a.key === key ? { ...a, status: "error" } : a))); setError(errorText(e)); }
    }
  }
  function addLink() {
    const made = linkAttachment(linkTyped);
    if (!made) return setError("That doesn't look like a link.");
    setError("");
    if (!extras.some((a) => a.url === made.url)) putExtra({ ...made, status: "ready" });
    setLinkTyped("");
  }
  const ready = extras.filter((a) => a.status === "ready");
  const uploading = extras.some((a) => a.status === "uploading");

  // ---------- 3: where ----------
  const projects = S.history.projects;
  const [project, setProject] = useState(() => { const last = storeGet("camp-jira-project"); return projects.some((p) => p.id === last) ? last! : projects.find((p) => p.links?.length)?.id ?? projects[0]?.id ?? "general"; });
  const { repos, unread, failed: reposFailed, reload: reloadRepos } = useRepos(S.links);
  // An Outpost ticket filed under a project is worked on there, unless you choose otherwise.
  useEffect(() => { if (mine?.project && projects.some((p) => p.id === mine.project)) setProject(mine.project); }, [mine?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = projects.find((p) => p.id === project);
  // The project's repositories the crew may change: each can have a worktree of its own for this.
  const links = chosen?.links ?? [];
  const repoOf = (l: string) => repos.find((r) => r.link === l);
  // The project's folders switched off for this ticket: the crew is given nothing from them.
  const [left, setLeft] = useState<string[]>([]);
  const [picking, setPicking] = useState(false); // the project card unfolded to its list
  const pickProject = (id: string) => { setProject(id); setLeft([]); setPicking(false); };
  // The project's repositories the crew may change and that are switched on: each gets a worktree of its own for this.
  const editable = links.filter((l) => !left.includes(l) && repoOf(l)?.access === "write");
  // A folder in use that no read has told us about: there's no telling yet where the work would happen, so it doesn't start.
  const unsure = links.some((l) => !left.includes(l) && unread(l));
  const unsureSays = reposFailed ? "The list of your folders couldn't be read, so there's no telling where this would run." : "Looking at the folders…";
  const always = chosen?.settings?.workIn === "worktree"; // the project does this for every conversation anyway
  const [ownBranch, setOwnBranch] = useState(true);
  const [branchTyped, setBranchTyped] = useState("");
  const branch = branchTyped.trim() || (ticket ? ticketBranch(ticket.key, detail?.summary ?? ticket.summary) : "");
  const inWorktree = editable.length > 0 && (ownBranch || always);

  // ---------- 4: who ----------
  const [who, setWho] = useState("quartermaster");
  const reviewDefault = chosen?.settings?.review ? chosen.settings.review === "on" : !!S.settings?.reviewChanges;
  const [reviewPick, setReviewPick] = useState<boolean | null>(null); // null: as the project and camp are set
  const review = reviewPick ?? reviewDefault;
  const member = S.characters.find((c) => c.id === who);

  // What one of the Engineer's quests usually takes, by the quest log (GET /api/forecast: no model
  // is asked). The last step shows it when the Engineer does the ticket, and when the lead does:
  // there's no plan yet then, so it's said as each quest's time and never as the ticket's. Nobody
  // else's is shown. With too little history, or no answer, there is nothing: Start never waits on it.
  const timeFor = who === TIMED || who === "quartermaster" ? project : null;
  const [usualTime, setUsualTime] = useState<{ project: string; estimate: TimeEstimate } | null>(null);
  useEffect(() => {
    if (step !== 4 || timeFor === null) return;
    let gone = false;
    api<{ estimate?: unknown }>(`/api/forecast?who=${TIMED}&project=${encodeURIComponent(timeFor)}`).then(
      (r) => { const estimate = readEstimate(r?.estimate); if (!gone) setUsualTime(estimate ? { project: timeFor, estimate } : null); },
      () => { if (!gone) setUsualTime(null); });
    return () => { gone = true; };
  }, [step, timeFor]);
  const time = timeFor !== null && usualTime?.project === timeFor ? usualTime.estimate : null;
  const timed = S.characters.find((c) => c.id === TIMED)?.name ?? crewName(TIMED);

  // ---------- 5: the brief ----------
  const drafted = ticket ? startBrief({ key: ticket.key, summary: detail?.summary ?? ticket.summary, criteria: criteria.filter((c) => c.on && c.text.trim()).map((c) => c.text.trim()) }, notes, ready.map((a) => a.name)) : "";
  const [brief, setBrief] = useState<string | null>(null); // null: as drafted from the steps before
  const [busy, setBusy] = useState(false);

  const close = useCallback(() => { if (!busy) onClose(); }, [busy, onClose]);

  async function startWork() {
    if (!ticket || !(brief ?? drafted).trim()) return;
    if (uploading) return setError("Still uploading. It'll be ready in a moment.");
    if (unsure) return setError(reposFailed ? unsureSays : "Still reading your folders. Try again in a moment.");
    setBusy(true); setError("");
    try {
      const attachment = await api<TicketAttached>(isOwn ? "/api/tickets/attach" : `${TRACKERS[tracker].api}/attach`, { key: ticket.key, batch: batch.current });
      // (Kept, so another press attaches it to the same place: the send is then the same one to the camp, not a new one.)
      batch.current = attachment.batch ?? batch.current;
      storeSet("camp-jira-project", project);
      const r = await sendOnce<SendResult>("/api/send", kickoff({ key: ticket.key, tracker: ticket.tracker, brief: brief ?? drafted, who, project, repos: inWorktree ? editable : [], branch, without: left, review: reviewPick, attachment,
        extras: ready.map(({ kind, name, path, url }) => ({ kind, name, path, url })) }));
      onStarted(r.thread);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  const canNext = step === 0 ? !!ticket : step === 1 ? !!detail : step === 2 ? !unsure : true;
  const included = criteria.filter((c) => c.on && c.text.trim()).length;

  const ownRows = ownShown.map((t) => ({ id: t.key, code: t.key, title: t.title, meta: [STATUS_NAMES[t.status], t.priority].filter(Boolean).join(" · ") }));
  const trackerRows = (list: typeof issues, prefix: string) => (list ?? []).map((i) => ({ id: `${prefix}${i.key}`, code: i.key, title: i.summary, meta: [i.type, i.status].filter(Boolean).join(" · ") }));
  const lookup = (rows: typeof issues) => (id: string) => rows?.find((i) => i.key === id);
  // Each row's id says whose it is: an Outpost ticket's is its key, a Jira or Linear one's is "jira:" or "linear:" and its key.
  const pick = (id: string) => {
    const linear = id.startsWith("linear:") ? lookup(linearIssues)(id.slice(7)) : undefined;
    const jira = id.startsWith("jira:") ? lookup(issues)(id.slice(5)) : undefined;
    const own = !linear && !jira ? ownShown.find((t) => t.key === id) : undefined;
    if (linear) setTicket({ key: linear.key, summary: linear.summary, tracker: "linear" });
    else if (own) setTicket({ key: own.key, summary: own.title });
    else if (jira) setTicket({ key: jira.key, summary: jira.summary });
    else return;
    go(1);
  };
  const picked = ticket ? (ticket.tracker === "linear" ? `linear:${ticket.key}` : isOwn ? ticket.key : `jira:${ticket.key}`) : undefined;
  const asking = (on: boolean, list: unknown[] | null, words: string) => (on && list === null && !error ? words : undefined);
  const noneYet = query.trim() ? null : "Your filter matches nothing right now. Type a key or some words.";
  const toggleCopy = (l: string, on: boolean) => (on ? `In use. Turn off to give the ${w("crew")} nothing from links/${l}.` : `Not used. Turn on to use links/${l}.`);

  return (
    <Layer>
      <Wizard title={ticket ? `Start a ticket: ${ticket.key}` : "Start a ticket"} sub={ticket ? detail?.summary ?? ticket.summary : undefined}
        steps={[...WIZARD_STEPS]} step={step} reached={reached} onStep={go} onClose={close} busy={busy} error={error || undefined}
        canNext={step === 4 ? !uploading && !!(brief ?? drafted).trim() : canNext}
        finishLabel={busy ? "Starting…" : uploading ? "Uploading…" : "Start the work"} onFinish={() => void startWork()}>
        {step === 0 && (
          <section aria-label="Choose a ticket" className="ticket-step">
            <PickList label="Tickets" value={picked} onPick={pick} query={query} onQuery={setQuery} searchLabel="Find a ticket"
              placeholder={jiraOn || linearOn ? "A key like OP-3 or APP-123, or words…" : "A key like OP-3, or words…"}
              groups={[
                { label: jiraOn || linearOn ? "Yours" : undefined, rows: ownRows, empty: query.trim() ? "None of your tickets match." : "None of your tickets waiting. Make one on the Tickets page, or turn a note or a plan into some." },
                ...(jiraOn ? [{ label: "Jira", rows: trackerRows(issues, "jira:"), loading: asking(jiraOn, issues, "Asking Jira…"), empty: error ? undefined : noneYet ?? "No Jira tickets match." }] : []),
                ...(linearOn ? [{ label: "Linear", rows: trackerRows(linearIssues, "linear:"), loading: asking(linearOn, linearIssues, "Asking Linear…"), empty: error ? undefined : noneYet ?? "No Linear issues match." }] : []),
              ]} />
          </section>
        )}

        {step === 1 && (
          <section aria-label="The ticket's details" className={cx("ticket-step", dragging && "ticket-step--drop")}
            onDragOver={(ev) => { if ([...ev.dataTransfer.types].includes("Files")) { ev.preventDefault(); setDragging(true); } }}
            onDragLeave={() => setDragging(false)}
            onDrop={(ev) => { ev.preventDefault(); setDragging(false); void addFiles([...ev.dataTransfer.files].filter((f) => f.type || f.size > 0)); }}
            onPaste={(ev) => { const files = [...ev.clipboardData.files]; if (files.length) { ev.preventDefault(); void addFiles(files); } }}>
            {!detail ? (error ? null : <Skeleton label="Reading the ticket…"><Bone w="55%" /><Bone w="35%" /><Bone w="90%" /><Bone w="80%" /><Bone w="85%" /></Skeleton>) : (
              <>
                <p className="pc-setnote">{[detail.type, detail.status, detail.priority, mine ? null : detail.assignee ?? "Unassigned"].filter(Boolean).join(" · ")}{detail.epic ? ` · in ${detail.epic.key} ${detail.epic.summary}` : ""}</p>
                <Disclosure summary="What the ticket says">{detail.description ? <Markdown text={detail.description} /> : <p className="pc-setnote">It has no description.</p>}</Disclosure>
                <h3 className="pc-wizard__h">What "done" means</h3>
                <p className="pc-setnote">{detail.criteria.length ? `From the ticket's acceptance criteria. Untick, reword or add to them: the ${w("crew")} is asked to go through these one by one at the end.` : `The ticket lists no acceptance criteria. Add your own, or leave it and the ${w("crew")} is asked to say what it takes "done" to mean before changing anything.`}</p>
                <CriteriaList items={criteria} onChange={(l) => { setCriteria(l); setBrief(null); }} />
                <Field label={`Anything else the ${w("crew")} should know`}>
                  <TextArea rows={3} value={notes} placeholder="Where to look, what to leave alone, how you want it done… (optional)" onChange={(ev) => { setNotes(ev.target.value); setBrief(null); }} />
                </Field>
                <h3 className="pc-wizard__h">Extra context</h3>
                <p className="pc-setnote">Designs, screenshots, a spec, a link to the Figma page: anything the ticket doesn't carry. The {w("crew")} gets them with the ticket and is told to look before it plans. Drop files here, paste an image, or:</p>
                <div className="pc-wizard__row">
                  <FileDrop compact buttonLabel="Files or images…" onFiles={(files) => void addFiles(files)} />
                  <Input aria-label="A link to attach" placeholder="…or paste a link (Figma, a doc)" value={linkTyped} spellCheck={false} autoCapitalize="off"
                    onChange={(ev) => setLinkTyped(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); addLink(); } }} />
                  <Button small disabled={!linkTyped.trim()} onClick={addLink}>Add link</Button>
                </div>
                {extras.length > 0 && (
                  <div className="pc-wizard__row" aria-label="Attached for context">
                    {extras.map((a) => <AttachmentChip key={a.key} a={a} big status={a.status} onRemove={() => { setExtras((l) => l.filter((x) => x.key !== a.key)); setBrief(null); }} />)}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {step === 2 && (
          <section aria-label="Where the work happens" className="ticket-step ticket-step--where">
            {/* The project, as a card: folded to its name, it opens to the list. Under it, how the work is done in its repositories. */}
            <WorkCard lead icon="folder" name={chosen?.name ?? "General"} open={picking} onFold={() => setPicking((o) => !o)}
              title={`The conversation is filed there, and the ${w("crew")} sees that project's folders, notes and defaults. Click to pick another.`}
              now={picking ? undefined : links.length ? `${links.length} ${plural(links.length, "folder")} · its notes and defaults come with it` : "no folders"}
              note={!picking && unsure ? unsureSays : !picking && !editable.length ? (!links.length ? `This project has no folder. The ${w("crew")} can still read the ticket and answer, but has no code to work in.`
                : left.length === links.length ? `Every folder is switched off: the ${w("crew")} can read the ticket and answer, but has no code to work in.`
                : `None of the folders in use is a git repository the ${w("crew")} may edit, so there's no branch to make.`) : undefined}>
              {picking ? (
                <WorkChoices label="Project">
                  {projects.map((p) => <WorkPick key={p.id} on={p.id === project} name={p.name} title={p.links?.length ? p.links.map((l) => `links/${l}`).join(", ") : "No folders"} onPick={() => pickProject(p.id)} />)}
                </WorkChoices>
              ) : unsure ? (reposFailed ? <Button small onClick={() => void reloadRepos()}>Try again</Button> : null) : editable.length > 0 ? (
                <WorkChoices label="How the work is done">
                  <WorkPick on={!inWorktree} name="Your checkout, as it stands" onPick={() => { if (!always) setOwnBranch(false); }}
                    title={always ? "This project starts every conversation in its own worktree." : `The ${w("crew")} works in your own checkout, on the branch it's on.`} />
                  <WorkPick on={inWorktree} name="New worktree on" onPick={() => setOwnBranch(true)} title="A fresh branch in a folder of its own: your checkout isn't touched, and the work can become a pull request."
                    after={<Input aria-label="Branch" spellCheck={false} autoCapitalize="off" value={branchTyped} disabled={!inWorktree}
                      placeholder={ticket ? ticketBranch(ticket.key, detail?.summary ?? ticket.summary) : ""} onChange={(ev) => setBranchTyped(ev.target.value)} />} />
                </WorkChoices>
              ) : null}
            </WorkCard>
            {/* The project's folders, each a card with a switch: on, it's worked in as chosen above; off, it's left out. */}
            {!picking && links.map((l) => {
              const r = repoOf(l);
              const on = !left.includes(l);
              const branched = on && inWorktree && editable.includes(l);
              const now = !on ? "not used" : branched ? branch : r ? r.branch : unread(l) ? "" : "used as it is";
              return (
                <WorkCard key={l} icon={r || unread(l) ? "branch" : "folder"} name={l} tag={r && r.access !== "write" ? "read-only" : undefined}
                  on={on} onUse={(v) => setLeft((x) => (v ? x.filter((y) => y !== l) : [...x, l]))} useTitle={toggleCopy(l, on)} changed={branched}
                  now={now ? <span title={branched ? "A new worktree on this branch" : r && on ? "Your checkout, on the branch it's on" : undefined}>{r && on ? <code>{now}</code> : now}</span> : undefined} />
              );
            })}
            {!picking && links.length > 1 && (
              <div className="pc-wizard__row">
                <Button small variant="quiet" onClick={() => setLeft(left.length === links.length ? [] : [...links])}>{left.length === links.length ? "Use all" : "Use none"}</Button>
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section aria-label="Who does it" className="ticket-step">
            <Choices name="Who does it" value={who} onChange={setWho} options={S.characters.filter(takesQuests).map((c) => {
              const six = CREW_SIX.has(c.id);
              const mark = markFor(c.id, c.emoji);
              return {
                id: c.id,
                label: <span className="pc-crewpick"><Avatar crew={six ? c.id as PartCrew : "other"} size={22} className={cClass(c.name) || undefined}
                  {...(mark ? { mark } : six ? { picture: <span className="pc-avatar__emoji">{c.emoji}</span> } : { emoji: c.emoji })} />{c.name}{c.id === "quartermaster" && <Pill>Usual</Pill>}</span>,
                help: c.id === "quartermaster" ? "Plans it, shows you the plan, and sends whoever each part needs." : `Straight to ${c.name}, with no plan first. ${c.role}`,
              };
            })} />
            {who === "quartermaster" ? (
              <Toggle checked={review} onChange={(ev) => setReviewPick(ev.target.checked)}
                label={<>Have the {nameNow("Warden")} review the changes before it reports{reviewPick === null ? ` (${reviewDefault ? "on" : "off"} for this project)` : ""}</>} />
            ) : <p className="pc-setnote">A review isn't part of a direct chat. When {member?.name ?? "they"} has finished, "Review changes…" on the answer asks someone else to read the diff.</p>}
          </section>
        )}

        {step === 4 && ticket && (
          <section aria-label="Check and start" className="ticket-step">
            <Facts items={([] as Array<[string, React.ReactNode] | false | undefined | null>).concat([
              ["Ticket", <><code>{ticket.key}</code> {detail?.summary ?? ticket.summary} <span className="pc-meta">· attached as it stands now</span></>],
              ready.length > 0 && ["Also attached", ready.map((a) => a.name).join(", ")],
              ["Done means", included ? `${included} ${plural(included, "criterion").replace("criterions", "criteria")}` : `the ${w("crew")} says what it takes "done" to mean first`],
              ["Where", <>{chosen?.name ?? "General"}{inWorktree ? <> · a new worktree on <code>{branch}</code></> : editable.length ? " · your own checkout" : ""}{left.length ? ` · without ${left.join(", ")}` : ""}</>],
              ["Who", `${member?.name ?? who}${who === "quartermaster" ? (review ? ` · the ${nameNow("Warden")} reviews the changes before it reports` : " · no review before it reports") : ""}`],
              time && [`Time per ${w("quest")}`, who === "quartermaster"
                ? <>{aboutTime(time.seconds)} for each of the {timed}'s <span className="pc-meta">· not a time for the whole ticket: {member?.name ?? "the lead"} plans it first, and a plan can send several {w("quests")}</span></>
                : <>{aboutTime(time.seconds)} <span className="pc-meta">· what the {timed}'s {w("quests")} usually take{time.from === "project" ? " in this project" : ""}, going by their last {time.quests}</span></>],
              mine && ["Ticket", "moves to In progress as the work starts, and to Done when its pull request merges"],
              !mine && ((write) => write?.on && write.moments?.start !== false && [TRACKERS[tracker].name as string, `a comment says work has started${write.startStatus ? `, and the ticket moves to ${write.startStatus}` : ""}`])(S.settings?.[TRACKERS[tracker].write]),
            ]).filter((x): x is [string, React.ReactNode] => !!x)} />
            <Field label="The brief" hint={<>This is what's sent, word for word. {brief !== null && brief !== drafted
              ? <LinkButton inherit onClick={() => setBrief(null)}>Put back the one drafted from your choices</LinkButton>
              : "Change anything."}</>}>
              <TextArea rows={11} value={brief ?? drafted} spellCheck={false} onChange={(ev) => setBrief(ev.target.value)} />
            </Field>
          </section>
        )}
      </Wizard>
    </Layer>
  );
}
