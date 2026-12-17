// Triggers: work that starts when an issue or ticket arrives.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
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
      <h4>Triggers</h4>
      <p className="panel-note">Start a conversation when a GitHub issue gets a label, a Jira ticket or a Linear issue matches a filter, or one of your own pull requests gets new feedback. Nobody is at the page when one fires, so it runs as a scheduled job does: its plan goes ahead, and anything that would need your yes (a command outside the sandbox, a post on GitHub, a connector write) isn't done but said in its report, in the conversation. {cap(w("hq"))} checks every five minutes while it's open; what's already there when you add a trigger isn't started.</p>
      {list.length > 0 && (
        <ul className="list">
          {list.map((t) => (
            <li className="card" key={t.name}>
              <div className="card-top"><span className="who"><Icon name="flag" /> {t.name}</span>
                <span className="pill">{t.kind === "jira" ? `Jira${t.jql ? `: ${t.jql}` : ": your filter"}` : t.kind === "linear" ? `Linear: ${linearWords(S.linear?.filter, t.linear)}` : t.kind === "github-pr" ? `links/${t.link} · your pull requests${t.describe ? " · descriptions kept current" : ""}` : `links/${t.link} · label “${t.label}”`}</span></div>
              <div className="meta">{t.lastPoll ? `Checked ${when(t.lastPoll)}` : "Not checked yet"} · {t.seen} seen{t.worktree ? " · new worktree each time" : ""}{t.project ? ` · project ${t.project}` : ""}</div>
              {t.kind === "linear" && <div className="meta">{t.floor
                ? `An issue starts work once, when it comes to match. It keeps track of the latest few thousand, so one made before ${when(t.floor)} no longer starts work if it comes to match later.`
                : "An issue starts work once, when it comes to match: a new one, or an older one that gets the label, state or assignee later. What matched when the trigger was added isn't started."}</div>}
              {t.lastError && <div className="meta bad">Last check failed: {t.lastError}</div>}
              {t.startError && <div className="meta bad">{t.startError}</div>}
              {t.gaveUp?.length ? <div className="meta bad">
                <div>Couldn't be started, and no longer tried:</div>
                <ul>{t.gaveUp.map((g) => <li key={g.id}>{g.url ? <a href={g.url} target="_blank" rel="noreferrer">{g.id}</a> : g.id}{g.title && g.title !== g.id ? ` (${g.title})` : ""}, {when(g.at)}: {g.why}</li>)}</ul>
                <button className="btn small" type="button" onClick={() => act(t.name, "clear")}>Clear</button>
              </div> : null}
              <div className="clamp open">{t.task}</div>
              <div className="card-actions">
                <label className="switch"><input type="checkbox" checked={t.enabled} onChange={(ev) => act(t.name, ev.target.checked ? "enable" : "disable")} /> {t.enabled ? "On" : "Off"}</label>
                <button className="btn small" type="button" onClick={() => act(t.name, "check")}>Check now</button>
                <button className="btn small danger" type="button" onClick={async () => { if (await ask({ title: `Delete the trigger "${t.name}"?`, action: "Delete", danger: true })) void act(t.name, "delete"); }}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {adding ? <TriggerForm S={S} done={() => { setAdding(false); refresh(); }} /> : <button type="button" className="btn small" onClick={() => setAdding(true)}>Add a trigger…</button>}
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
      <div className="card trigger-form">
        <div className="meta">A trigger needs something to watch: link a GitHub repository (add its folder to a project) your Jira account or your Linear account (Connectors) first.</div>
        <div className="card-actions"><button type="button" className="btn small" onClick={done}>Close</button></div>
      </div>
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
    <form className="card trigger-form" onSubmit={save}>
      <label>Name <input id="trigger-name" value={name} placeholder="fix-labelled-issues" onChange={(ev) => setName(ev.target.value)} /></label>
      <label>Watch <select id="trigger-kind" value={kind} onChange={(ev) => pick(ev.target.value as typeof kind)}>
        <option value="github-issue" disabled={!repos.length}>GitHub issues with a label</option>
        <option value="github-pr" disabled={!repos.length}>Your pull requests: new review comments and failing checks</option>
        <option value="jira" disabled={!S.jira?.connected}>Jira tickets matching a filter{S.jira?.connected ? "" : " (link Jira first)"}</option>
        <option value="linear" disabled={!S.linear?.connected}>Linear issues matching a filter{S.linear?.connected ? "" : " (link Linear first)"}</option>
      </select></label>
      {kind !== "jira" && kind !== "linear" ? <>
        <label>Repository <select id="trigger-link" value={link} onChange={(ev) => setLink(ev.target.value)}>
          {repos.map((l) => <option key={l.name} value={l.name}>links/{l.name}</option>)}
        </select></label>
        {kind === "github-issue"
          ? <label>Label <input id="trigger-label" value={label} onChange={(ev) => setLabel(ev.target.value)} /></label>
          : <label className="switch"><input id="trigger-describe" type="checkbox" checked={describe} onChange={(ev) => setDescribe(ev.target.checked)} /> After new commits are pushed, have the {nameNow("Scribe")} draft an updated description, put in its report for you to post</label>}
      </> : kind === "linear" ? <>
        <div className="meta">Leave all four empty to use the {w("camp")}'s own filter (set under Connectors). Any you fill in replace its part; the rest stay as it has them. An issue starts work when it comes to match after the trigger is added, whenever it was made.</div>
        <label>Team <input id="trigger-linear-team" value={lin.team} placeholder="A team key like ENG" onChange={(ev) => setLin({ ...lin, team: ev.target.value })} /></label>
        <label>State <input id="trigger-linear-state" value={lin.state} placeholder="Not done" onChange={(ev) => setLin({ ...lin, state: ev.target.value })} /></label>
        <label>Assigned to <input id="trigger-linear-assignee" value={lin.assignee} placeholder="me, anyone, none, or a name or email" onChange={(ev) => setLin({ ...lin, assignee: ev.target.value })} /></label>
        <label>Label <input id="trigger-linear-label" value={lin.label} placeholder="Any" onChange={(ev) => setLin({ ...lin, label: ev.target.value })} /></label>
      </> : <label>JQL filter <input id="trigger-jql" value={jql} placeholder={`Empty: the ${w("camp")}'s own filter`} onChange={(ev) => setJql(ev.target.value)} /></label>}
      <label>{kind === "github-pr" ? "What to do with new feedback" : "What to do with each one"} <textarea id="trigger-task" value={task} onChange={(ev) => setTask(ev.target.value)} /></label>
      <label>Project <select id="trigger-project" value={project} onChange={(ev) => setProject(ev.target.value)}>
        <option value="">General</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      {writable && <label className="switch"><input id="trigger-worktree" type="checkbox" checked={worktree} onChange={(ev) => setWorktree(ev.target.checked)} /> Work in a new worktree each time</label>}
      <div className="card-actions"><button type="submit" className="btn small primary" disabled={busy}>Add trigger</button><button type="button" className="btn small" onClick={done}>Cancel</button></div>
    </form>
  );
}
