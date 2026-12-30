// A project's page shows everything the crew is given about it (your description, the survey of
// its folders, the notes the crew has kept, your pinned references), what it has cost, the
// worktrees and files its conversations have touched, its scheduled jobs, and every conversation
// filed under it. Sending from here starts a new conversation in the project.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRead } from "../hooks/useRead.ts";
import { api, errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { activityOf, type View } from "../feed/conversation.ts";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { WorkspaceBox } from "../feed/Workspaces.tsx";
import { MergedWork } from "../feed/context/MergedWork.tsx";
import { crewName, cx, money, nameNow, plural, shortModel, spaced, when, guessLine } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState, Conversation, History, Project, ProjectPageData, SendResult } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { LinkCommands, LinkHooks } from "../panels/Connectors.tsx";
import { Confirm } from "./Confirm.tsx";
import { ChronicleSection } from "./Chronicle.tsx";
import { PayoffSection } from "./Payoff.tsx";
import { Presence } from "./Presence.tsx";
import { complain } from "./StatusLine.tsx";
import { doneLast, doneSays, ofProject } from "../utils/projects.ts";
import { w } from "../utils/words.ts";
import { Button, ChangedFiles, Count, LinkButton, Pill, SpecTable, Stat, StatRow, Tag, TagList, TextArea, Toggle } from "../parts/parts.tsx";

// The project's defaults, as short labels.
function defaultsOf(p: Project): string[] {
  const s = p.settings ?? {};
  return [
    s.workIn === "worktree" ? "New worktree per conversation" : "",
    s.web === "careful" ? "Confidential web searches" : s.web === "off" ? "Web off" : "",
    s.web === "careful" && s.connectors && Object.keys(s.connectors).length ? `Connectors: ${Object.keys(s.connectors).join(", ")}` : "",
    s.approval ? `Shell: ${s.approval === "ask" ? "ask every time" : s.approval === "sandbox" ? "sandboxed" : s.approval === "god" ? "god mode" : "read-only runs"}` : "",
    s.budgetUsd ? `Budget ${money(s.budgetUsd)} per ${w("expedition")}` : "",
    s.review ? `Changes reviewed before reporting: ${s.review === "on" ? "always" : "never"}` : "",
    ...Object.entries(s.agents ?? {}).map(([id, a]) => `${id}: ${shortModel(a.model ?? "")}${a.effort ? ` · ${a.effort}` : ""}`),
  ].filter(Boolean);
}

function Folder({ S, name, refresh }: { S: CampState; name: string; refresh: () => void }) {
  const link = S.links.find((l) => l.name === name);
  if (!link) return <div className="proj-folder"><Icon name="folder" /> <code>links/{name}/</code><span>This folder isn't linked any more.</span></div>;
  return (
    <div className="proj-folder" title={link.path}>
      <Icon name="folder" /> <code>links/{name}/</code><span>{link.path} · {link.access === "write" ? `the ${w("crew")} can edit` : "read-only"}</span>
      <LinkCommands link={link} kind="verify" refresh={refresh} open={false} />
      <LinkCommands link={link} kind="setup" refresh={refresh} open={false} />
      <LinkHooks link={link} refresh={refresh} open={false} />
    </div>
  );
}

// Text the crew keeps (or you edit by hand): shown formatted, with an Edit that turns it into a box.
// unread: the text hasn't been read from the camp (yet, or the read failed): said in its place, and
// there's no Edit, since the box would open empty over what's really there and Save would replace it.
function Editable({ label, hint, text, empty, onSave, unread }: { label: string; hint: string; text: string; empty: React.ReactNode; onSave: (text: string) => Promise<void>; unread?: React.ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <section className="proj-about">
      <div className="proj-section-head">
        <div className="section-label">{label}</div>
        {draft === null
          ? !unread && <LinkButton icon={false} onClick={() => setDraft(text)}>Edit</LinkButton>
          : <span className="proj-edit-actions">
              <LinkButton icon={false} onClick={() => setDraft(null)}>Cancel</LinkButton>
              <Button small variant="primary" onClick={async () => { try { await onSave(draft); setDraft(null); } catch (e) { complain(errorText(e)); } }}>Save</Button>
            </span>}
      </div>
      {draft !== null
        ? <><TextArea className="proj-edit" aria-label={label} value={draft} onChange={(ev) => setDraft(ev.target.value)} /><div className="pc-hint">{hint}</div></>
        : unread ? <div className="meta">{unread}</div>
        : text ? <Markdown text={text} /> : <div className="meta">{empty}</div>}
    </section>
  );
}

export function ProjectPage({ S, store, project, setView, refresh, patch, onEdit, onDelete }: {
  S: CampState; store: FeedStore; project: Project; setView: (v: View) => void; refresh: () => void;
  patch: (fn: (s: CampState) => CampState) => void; onEdit: (p: Project) => void; onDelete: (p: Project) => void;
}) {
  const activity = useFeed(store, activityOf);
  const list = doneLast(ofProject(S, project.id));
  const general = project.id === "general";
  // What the camp keeps about the project. A read that fails says so and is tried again; what was
  // read before stays on the page meanwhile, and "nothing yet" is only said of a read that came back.
  const read = useRead(() => api<ProjectPageData>(`/api/project?id=${encodeURIComponent(project.id)}`), [project.id]);
  const page = read.value;
  const unread = page ? undefined
    : read.error ? <span role="alert">This couldn't be read: {read.error} <LinkButton icon={false} inherit onClick={read.again}>Try again</LinkButton></span>
    : "Reading…";
  const [surveying, setSurveying] = useState(false);
  // Reloaded when anything about the project's conversations changes (a run ends, a note is saved).
  const stamp = `${list.length}:${list[0]?.updated ?? ""}:${list[0]?.status ?? ""}`;
  const [saves, setSaves] = useState(0);
  // Worktrees whose pull request is merged: no "Pull request…" for those. There's no strip under a
  // title here to offer "Remove the worktree", so the box keeps that one.
  const mergedWork = useMemo(() => ({ paths: new Set((S.prs ?? []).filter((p) => p.state === "MERGED").map((p) => p.path)), strip: false }), [S.prs]);
  const readAgain = read.again;
  const seen = useRef(`${project.id}\u0000${stamp}\u0000${saves}`);
  useEffect(() => {
    const now = `${project.id}\u0000${stamp}\u0000${saves}`;
    if (seen.current === now) return; // (the first read, and a move to another project, are the hook's own)
    const moved = !seen.current.startsWith(`${project.id}\u0000`);
    seen.current = now;
    if (!moved) readAgain();
  }, [project.id, stamp, saves, readAgain]);

  const save = (action: "project.notes" | "project.brief", body: object) => async (text: string) => {
    const r = await api<{ history: History }>("/api/history", { action, id: project.id, ...body, [action === "project.notes" ? "notes" : "brief"]: text });
    patch((s) => ({ ...s, history: r.history }));
    setSaves((n) => n + 1);
  };
  // Surveying is asked about first: it sends the Scout through the project's folders, which uses some of your plan.
  const [askSurvey, setAskSurvey] = useState(false);
  async function survey() {
    setAskSurvey(false);
    setSurveying(true);
    try {
      const r = await sendOnce<SendResult>("/api/project/survey", { id: project.id });
      refresh();
      setView({ kind: "conversation", id: r.thread });
    } catch (e) { complain(errorText(e)); setSurveying(false); }
  }
  const defaults = defaultsOf(project);
  const hasFolders = !!project.links?.length;
  // The project new chats start in (Today's and the sidebar's New chat), or not: one project at most.
  const isDefault = S.history.defaultProject === project.id;
  const [settingDefault, setSettingDefault] = useState(false);
  async function toggleDefault(on: boolean) {
    setSettingDefault(true);
    try {
      const r = await api<{ history: History }>("/api/history", { action: "project.default", id: on ? project.id : "" });
      patch((s) => ({ ...s, history: r.history }));
    } catch (e) { complain(errorText(e)); }
    setSettingDefault(false);
  }

  return (
    <div className="feed pc-dock-feed proj-page">
      <Presence>{askSurvey && (
        <Confirm title={page?.brief ? `Survey ${project.name} again?` : `Survey ${project.name}?`} action={page?.brief ? "Survey again" : "Survey"} busy={surveying}
          onConfirm={survey} onCancel={() => setAskSurvey(false)}>
          <p>The {nameNow("Scout")} reads through {(project.links ?? []).map((l) => `links/${l}/`).join(", ") || "the project's folders"} and writes up the stack, the layout and the commands that work.
            The {w("crew")} is given that at the start of every conversation here, so it stops rediscovering them.</p>
          {page?.brief ? <p><b>The survey you have now is replaced</b> when the new one comes back.</p> : null}
          <p className="meta">It runs as a conversation with the {nameNow("Scout")}, which opens when you start it, and uses some of your plan.</p>
        </Confirm>
      )}</Presence>
      <header className="proj-head">
        <div>
          <h2>{project.pinned && <><Icon name="pin" /> </>}{project.name}</h2>
          <div className="meta">{list.length} {plural(list.length, "conversation")}{general ? " · anything not filed under a project" : ""}</div>
        </div>
        <div className="proj-actions">
          {!general && (
            <Toggle kind="switch" className="proj-default" label="Default project" checked={isDefault} disabled={settingDefault} onChange={(ev) => void toggleDefault(ev.target.checked)}
              title={isDefault ? `New chats start in ${project.name}. Turn off to start them outside any project.` : `Start new chats in ${project.name}${S.history.defaultProject ? " instead of the current default" : ""}`} />
          )}
          <Button small variant="primary" onClick={() => setView({ kind: "new", project: general ? undefined : project.id })}>New conversation</Button>
          {hasFolders && <Button small disabled={surveying} title={`The ${nameNow("Scout")} reads through the project's folders and writes a brief for the ${w("crew")}`} onClick={() => setAskSurvey(true)}>{page?.brief ? "Survey again" : "Survey this project"}</Button>}
          <Button small onClick={() => onEdit(project)}>Edit…</Button>
          {!general && <Button small variant="danger" onClick={() => onDelete(project)}>Delete</Button>}
        </div>
      </header>

      {(project.links ?? []).map((l) => <Folder key={l} S={S} name={l} refresh={refresh} />)}
      {defaults.length > 0 && <div className="proj-defaults"><TagList label="This project's defaults">{defaults.map((d) => <Tag key={d}>{d}</Tag>)}</TagList></div>}

      <section className="proj-about">
        <div className="proj-section-head"><div className="section-label">What you've told the {w("crew")}</div><LinkButton icon={false} onClick={() => onEdit(project)}>Edit</LinkButton></div>
        {project.description
          ? <Markdown text={project.description} />
          : <div className="meta">Nothing yet. Add a description and the {w("crew")} will have it at the start of every conversation here.</div>}
        {!!project.pins?.length && (
          <div className="proj-pins"><b>Pinned references</b>{project.pins.map((p) => /^https?:\/\//i.test(p)
            ? <a key={p} href={p} target="_blank" rel="noopener noreferrer">{p}</a>
            : <code key={p}>{p}</code>)}</div>
        )}
      </section>

      {!general && hasFolders && (
        <Editable label="Survey of the project" text={page?.brief ?? ""} unread={unread} onSave={save("project.brief", {})}
          hint={`Markdown. The ${w("crew")} sees this in every conversation in the project.`}
          empty={<>Not surveyed yet. <LinkButton icon={false} inherit disabled={surveying} onClick={() => setAskSurvey(true)}>Survey this project</LinkButton> and the {nameNow("Scout")} will write up its stack, layout, and commands, so the {w("crew")} stops rediscovering them.</>} />
      )}
      {!general && (
        <Editable label={`What the ${w("crew")} has learned here`} text={page?.notes ?? ""} unread={unread} onSave={save("project.notes", {})}
          hint={`One lesson per line. The ${w("crew")} adds to this with project_remember; it's loaded only in this project.`}
          empty={`Nothing yet. As the ${w("crew")} works here they keep what's worth remembering about this project: its layout, the commands that work, how you like things done.`} />
      )}

      {!general && <ChronicleSection project={project} reloadKey={stamp} onOpen={(thread) => { refresh(); setView({ kind: "conversation", id: thread }); }} />}

      {page && page.usage.runs > 0 && (
        <section>
          <div className="section-label">Usage</div>
          <StatRow label="Usage">
            <Stat value={money(page.usage.week)} label={`last 7 days${S.runtime === "claude-code" ? " (est.)" : ""}`} />
            <Stat value={money(page.usage.cost)} label={`all time${S.runtime === "claude-code" ? " (est.)" : ""}`} foot={guessLine(page.usage.guessed) || undefined} />
            <Stat value={page.usage.runs} label={`${plural(page.usage.runs, "run")}${page.usage.lastRun ? ` · last ${when(page.usage.lastRun)}` : ""}`} />
          </StatRow>
        </section>
      )}

      <PayoffSection project={project} reloadKey={stamp} estimated={S.runtime === "claude-code"} />

      {page && page.workspaces.length > 0 && (
        <section>
          <div className="section-label">Worktrees and branches</div>
          <div className="proj-box"><MergedWork.Provider value={mergedWork}><WorkspaceBox workspaces={page.workspaces} task={project.name} /></MergedWork.Provider></div>
        </section>
      )}

      {page && page.changed.length > 0 && (
        <section>
          <div className="section-label">Files changed recently</div>
          <ChangedFiles files={page.changed.map((f) => ({
            path: f.path, state: f.change === "created" ? "added" : f.change === "deleted" ? "removed" : "changed",
            label: `${f.path}, ${f.change === "modified" ? "changed" : f.change}: open ${f.title || "the conversation"}`, title: f.title,
            after: f.title ? <span className="pc-meta proj-file-from">{f.title}</span> : null, // (null still lines the row up with the others)
          }))} onOpen={(path) => { const f = page.changed.find((x) => x.path === path); if (f) setView({ kind: "conversation", id: f.conversation }); }} />
        </section>
      )}

      {page && page.jobs.length > 0 && (
        <section>
          <div className="section-label">Scheduled jobs</div>
          <SpecTable columns={[{ key: "name", label: "Job" }, { key: "on", label: "On" }, { key: "schedule", label: "Runs" }, { key: "last", label: "Last ran" }]}
            rows={page.jobs.map((j) => ({ name: <code>{j.name}</code>, on: j.enabled ? "on" : "off", schedule: j.schedule, last: j.lastRun ? when(j.lastRun) : "hasn't run yet" }))} />
        </section>
      )}

      <section>
        <div className="section-label">Conversations</div>
        {list.length === 0
          ? <div className="meta">None yet. <LinkButton icon={false} inherit onClick={() => setView({ kind: "new", project: general ? undefined : project.id })}>Start one</LinkButton></div>
          : <ul className="proj-list">{list.map((c) => <ConversationRow key={c.id} c={c} activity={activity[c.id]} onOpen={() => setView({ kind: "conversation", id: c.id })} />)}</ul>}
      </section>
    </div>
  );
}

function ConversationRow({ c, activity, onOpen }: { c: Conversation; activity?: { running: boolean; needs: number }; onOpen: () => void }) {
  const running = activity?.running;
  const ok = c.status === "done";
  return (
    <li className={cx(c.done && "done")}>
      <Button className="proj-row" onClick={onOpen}>
        {c.done && <span className="done-check" title={doneSays(c.done)}><Icon name="check" /><span className="sr-only">{doneSays(c.done)}</span></span>}
        <span className="proj-row-title">{c.direct ? `${crewName(c.agent)} · ` : ""}{c.title}</span>
        {activity?.needs ? <span title={`${activity.needs} waiting for your decision`}><Count needs>{activity.needs}</Count></span> : null}
        {running ? <Pill tone="live">Running</Pill> : !ok && <Pill tone="bad">{spaced(c.status === "running" ? "interrupted" : c.status)}</Pill>}
        <span className="pc-meta">{c.expeditions.length > 1 ? `${c.expeditions.length} ${w("expeditions")} · ` : ""}{when(c.updated)}</span>
      </Button>
    </li>
  );
}
