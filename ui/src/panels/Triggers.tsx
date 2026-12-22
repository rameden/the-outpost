// Triggers: work that starts when an issue or ticket arrives.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Banner, Button, Field, Input, Plate, PlateBody, Select, SettingsSub, Stamp, Tag, TextArea, Toggle } from "../parts/parts.tsx";
import { plateNo } from "./plateNo.ts";
import { nameNow, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";

import { w, cap } from "../utils/words.ts";
import { filterWords, overFilter } from "../../../src/shared/linearfilter.ts";
import type { Panel } from "./types.ts";

// What a Linear trigger watches, in words: its own parts over the camp's filter, as the server reads it.
const LINEAR_DEFAULT = { team: "", state: "", assignee: "me", label: "" };
const linearWords = (saved: typeof LINEAR_DEFAULT | undefined, own?: { team?: string; state?: string; assignee?: string; label?: string }) =>
  `${filterWords(overFilter(saved ?? LINEAR_DEFAULT, own))}${Object.values(own ?? {}).some((v) => v?.trim()) ? "" : " (your filter)"}`;

export function Triggers({ S, refresh }: Panel) {
  const act = (name: string, action: string) => api("/api/triggers", { name, action }).then(refresh, (e) => complain(errorText(e)));
  const [adding, setAdding] = useState(false);
  const list = S.triggers ?? [];
  return (
    <div className="wiki-group">
      <SettingsSub>Triggers</SettingsSub>
      <p className="panel-note">Start a conversation when a GitHub issue gets a label, a Jira ticket or a Linear issue matches a filter, or one of your own pull requests gets new feedback. On GitHub, only what you or the repository's owner, members and collaborators write starts anything; an issue or a comment from anyone else is listed on the trigger for you to read. On Jira and Linear, only a ticket that you or the people you've listed wrote starts anything (Connectors, under each: Whose tickets count; nobody but you until you add someone), and only what you and they wrote in it is read; any other is listed on the trigger with why. Nobody is at the page when one fires, so it runs as a scheduled job does: its plan goes ahead, and anything that would need your yes (a command outside the sandbox, a post on GitHub, a connector write) isn't done but said in its report, in the conversation. {cap(w("hq"))} checks every five minutes while it's open; what's already there when you add a trigger isn't started.</p>
      {list.length > 0 && (
        <ul className="list">
          {list.map((t, i) => (
            <li key={t.name}>
              <Plate className="rec" no={plateNo("TRIGGER", i)} title={t.name}
                stamp={<Stamp tone={t.lastError ? "fail" : t.enabled ? "run" : "idle"}>{t.lastError ? "Failing" : t.enabled ? "On" : "Off"}</Stamp>}
                foot={<>
                  <Toggle kind="switch" label={t.enabled ? "On" : "Off"} checked={t.enabled} onChange={(ev) => act(t.name, ev.target.checked ? "enable" : "disable")} />
                  <Button small onClick={() => act(t.name, "check")}>Check now</Button>
                  <Button small variant="danger" onClick={async () => { if (await ask({ title: `Delete the trigger "${t.name}"?`, action: "Delete", danger: true })) void act(t.name, "delete"); }}>Delete</Button>
                </>}>
                <PlateBody>
                  <div><Tag>{t.kind === "jira" ? `Jira${t.jql ? `: ${t.jql}` : ": your filter"}` : t.kind === "linear" ? `Linear: ${linearWords(S.linear?.filter, t.linear)}` : t.kind === "github-pr" ? `links/${t.link} · your pull requests${t.describe ? " · descriptions kept current" : ""}` : `links/${t.link} · label “${t.label}”`}</Tag></div>
                  <div className="meta">{t.lastPoll ? `Checked ${when(t.lastPoll)}` : "Not checked yet"} · {t.seen} seen{t.worktree ? " · new worktree each time" : ""}{t.project ? ` · project ${t.project}` : ""}</div>
                  {t.kind === "linear" && <div className="meta">{t.floor
                    ? `An issue starts work once, when it comes to match. It keeps track of the latest few thousand, so one made before ${when(t.floor)} no longer starts work if it comes to match later.`
                    : "An issue starts work once, when it comes to match: a new one, or an older one that gets the label, state or assignee later. What matched when the trigger was added isn't started."}</div>}
                  {t.lastError && <Banner tone="bad" title="Last check failed:">{t.lastError}</Banner>}
                  {t.startError && <Banner tone="bad" title={t.startError} />}
                  {t.gaveUp?.length ? <Banner tone="bad" title="Couldn't be started, and no longer tried:"
                    actions={<Button small onClick={() => act(t.name, "clear")}>Clear</Button>}>
                    <ul>{t.gaveUp.map((g) => <li key={g.id}>{g.url ? <a href={g.url} target="_blank" rel="noreferrer">{g.id}</a> : g.id}{g.title && g.title !== g.id ? ` (${g.title})` : ""}, {when(g.at)}: {g.why}</li>)}</ul>
                  </Banner> : null}
                  {t.outside?.length && (t.kind === "jira" || t.kind === "linear") ? <Banner title={`Left alone, since only what you and the people you've listed for ${t.kind === "jira" ? "Jira" : "Linear"} wrote starts work:`}
                    actions={<Button small onClick={() => act(t.name, "clear")}>Clear</Button>}>
                    <ul>{t.outside.map((o) => <li key={o.id}><a href={o.url} target="_blank" rel="noreferrer">{o.on}</a>{o.why ? `: ${o.why}` : ""}{o.at ? `, ${when(o.at)}` : ""}</li>)}</ul>
                    <div className="meta">Ask for one yourself if you want the work. To have someone's count from now on, add them under Connectors → {t.kind === "jira" ? "Jira" : "Linear"} → Whose {t.kind === "jira" ? "tickets" : "issues"} count.</div>
                  </Banner> : t.outside?.length ? <Banner title="From outside the repository, so not acted on:"
                    actions={<Button small onClick={() => act(t.name, "clear")}>Clear</Button>}>
                    <ul>{t.outside.map((o) => <li key={o.id}><a href={o.url} target="_blank" rel="noreferrer">{o.what === "issue" ? `Issue ${o.on}` : o.n && o.n > 1 ? `${o.n} comments on ${o.on}` : `A comment on ${o.on}`}</a>{o.n && o.n > 1 ? ", the latest" : ""} by {o.who}{o.at ? `, ${when(o.at)}` : ""}</li>)}</ul>
                  </Banner> : null}
                  <p className="rec-text">{t.task}</p>
                </PlateBody>
              </Plate>
            </li>
          ))}
        </ul>
      )}
      {adding ? <TriggerForm S={S} done={() => { setAdding(false); refresh(); }} /> : <Button small icon="plus" className="rec-add" onClick={() => setAdding(true)}>Add a trigger…</Button>}
    </div>
  );
}

function TriggerForm({ S, done }: { S: CampState; done: () => void }) {
  const repos = S.links;
  const [kind, setKind] = useState<"github-issue" | "github-pr" | "jira" | "linear">(repos.length ? "github-issue" : S.jira?.connected || !S.linear?.connected ? "jira" : "linear");
  const [describe, setDescribe] = useState(true);
  const [name, setName] = useState("");
  const [link, setLink] = useState(repos[0]?.name ?? "");
  const [label, setLabel] = useState("outpost");
  const [jql, setJql] = useState("");
  const [lin, setLin] = useState({ team: "", state: "", assignee: "", label: "" });
  const ISSUE_TASK = "Fix what this describes. Plan first; keep the change small and add a test.";
  const PR_TASK = "Address this feedback on my pull request. Plan first: say what you'd change for each comment, and which comments you'd answer without changing anything. Run the project's checks after the changes. Don't commit, push, or reply on GitHub: say in your report what you would.";
  const [task, setTask] = useState(ISSUE_TASK);
  // Changing what's watched swaps the suggested wording, unless you've written your own.
  const pick = (k: typeof kind) => { setKind(k); setTask((was) => (was === ISSUE_TASK || was === PR_TASK ? (k === "github-pr" ? PR_TASK : ISSUE_TASK) : was)); };
  const [project, setProject] = useState("");
  const [worktree, setWorktree] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!repos.length && !S.jira?.connected && !S.linear?.connected) {
    return (
      <Plate className="rec" no="NEW TRIGGER" title="Nothing to watch yet" foot={<Button small onClick={done}>Close</Button>}>
        <PlateBody>A trigger needs something to watch: link a GitHub repository (add its folder to a project) your Jira account or your Linear account (Connectors) first.</PlateBody>
      </Plate>
    );
  }
  const writable = kind === "github-pr" ? false : kind === "github-issue" ? S.links.find((l) => l.name === link)?.access === "write" : true; // a pull request is worked on where its branch is
  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    try {
      await api("/api/triggers", { action: "add", trigger: { name, kind, link, label, jql, linear: lin, task, project, worktree: worktree && writable, describe: kind === "github-pr" && describe } });
      done();
    } catch (e) { complain(errorText(e)); }
    setBusy(false);
  }
  const projects = (S.history?.projects ?? []).filter((p) => p.id !== "general");
  return (
    <form className="rec-form" onSubmit={save} aria-label="A new trigger">
      <Plate className="rec" no="NEW TRIGGER" title="A new trigger" tone="wait"
        foot={<><Button type="submit" small variant="primary" disabled={busy}>Add trigger</Button><Button small variant="quiet" onClick={done}>Cancel</Button></>}>
        <PlateBody>
          <Field label="Name"><Input id="trigger-name" value={name} placeholder="fix-labelled-issues" onChange={(ev) => setName(ev.target.value)} /></Field>
          <Field label="Watch"><Select id="trigger-kind" value={kind} onChange={(ev) => pick(ev.target.value as typeof kind)}>
            <option value="github-issue" disabled={!repos.length}>GitHub issues with a label</option>
            <option value="github-pr" disabled={!repos.length}>Your pull requests: new review comments and failing checks</option>
            <option value="jira" disabled={!S.jira?.connected}>Jira tickets matching a filter{S.jira?.connected ? "" : " (link Jira first)"}</option>
            <option value="linear" disabled={!S.linear?.connected}>Linear issues matching a filter{S.linear?.connected ? "" : " (link Linear first)"}</option>
          </Select></Field>
          {kind !== "jira" && kind !== "linear" ? <>
            <Field label="Repository"><Select id="trigger-link" value={link} onChange={(ev) => setLink(ev.target.value)}>
              {repos.map((l) => <option key={l.name} value={l.name}>links/{l.name}</option>)}
            </Select></Field>
            {kind === "github-issue"
              ? <Field label="Label"><Input id="trigger-label" value={label} onChange={(ev) => setLabel(ev.target.value)} /></Field>
              : <Toggle kind="switch" id="trigger-describe" checked={describe} onChange={(ev) => setDescribe(ev.target.checked)} label={`After new commits are pushed, have the ${nameNow("Scribe")} draft an updated description, put in its report for you to post`} />}
          </> : kind === "linear" ? <>
            <div className="meta">Leave all four empty to use the {w("camp")}'s own filter (set under Connectors). Any you fill in replace its part; the rest stay as it has them. An issue starts work when it comes to match after the trigger is added, whenever it was made.</div>
            <Field label="Team"><Input id="trigger-linear-team" value={lin.team} placeholder="A team key like ENG" onChange={(ev) => setLin({ ...lin, team: ev.target.value })} /></Field>
            <Field label="State"><Input id="trigger-linear-state" value={lin.state} placeholder="Not done" onChange={(ev) => setLin({ ...lin, state: ev.target.value })} /></Field>
            <Field label="Assigned to"><Input id="trigger-linear-assignee" value={lin.assignee} placeholder="me, anyone, none, or a name or email" onChange={(ev) => setLin({ ...lin, assignee: ev.target.value })} /></Field>
            <Field label="Label"><Input id="trigger-linear-label" value={lin.label} placeholder="Any" onChange={(ev) => setLin({ ...lin, label: ev.target.value })} /></Field>
          </> : <Field label="JQL filter"><Input id="trigger-jql" value={jql} placeholder={`Empty: the ${w("camp")}'s own filter`} onChange={(ev) => setJql(ev.target.value)} /></Field>}
          <Field label={kind === "github-pr" ? "What to do with new feedback" : "What to do with each one"}><TextArea id="trigger-task" value={task} onChange={(ev) => setTask(ev.target.value)} /></Field>
          <Field label="Project"><Select id="trigger-project" value={project} onChange={(ev) => setProject(ev.target.value)}>
            <option value="">General</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select></Field>
          {writable && <Toggle kind="switch" id="trigger-worktree" checked={worktree} onChange={(ev) => setWorktree(ev.target.checked)} label="Work in a new worktree each time" />}
        </PlateBody>
      </Plate>
    </form>
  );
}
