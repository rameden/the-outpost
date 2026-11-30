// Your open pull requests in the linked repositories, then your teammates' open ones there, read
// from GitHub (as you, with the GitHub CLI). The camp asks GitHub every ten minutes while it watches
// pull requests, and again, behind its answer, when this list opens on something a few minutes old;
// Refresh asks now. The last list read is kept while the page is open, so coming back to the tab
// shows it at once. Each one says where it stands and opens on GitHub, or in the conversation that
// worked on it.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Empty } from "../components/bits.tsx";
import type { FeedStore } from "../feed/store.ts";
import type { View } from "../feed/conversation.ts";
import type { OpenPulls } from "../types/camp.ts";
import { plural, when } from "../utils/format.ts";

type Pull = OpenPulls["pulls"][number];
type TeamPull = OpenPulls["team"]["pulls"][number];
const tone = (p: Pull) => (p.waiting || p.failing ? "bad" : p.ready ? "done" : p.draft ? "" : "live");
const teamTone = (p: TeamPull) => (p.askedOfYou ? "live" : p.checks === "failing" || p.conflicts ? "bad" : p.review === "approved" ? "done" : "");

// The last list read, kept across visits to the tab.
let kept: OpenPulls | null = null;
export const forgetPulls = () => { kept = null; }; // for tests
const LOOK_AGAIN_MS = 5 * 60_000; // while the tab is open

export function PullRequests({ store, setView }: { store: FeedStore; setView: (v: View) => void }) {
  const [read, setRead] = useState<OpenPulls | null>(kept);
  const [note, setNote] = useState("");
  const [checking, setChecking] = useState(false);
  const load = useCallback((now = false) => {
    if (now) setChecking(true);
    return (now ? api<OpenPulls>("/api/pulls/check", {}, { timeoutMs: 120_000 }) : api<OpenPulls>("/api/pulls"))
      .then((r) => { kept = r; setRead(r); setNote(""); }, (e) => setNote(errorText(e)))
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), LOOK_AGAIN_MS);
    return () => clearInterval(t);
  }, [load]);
  // The camp read them again by itself (the ten-minute poll, or another page asked).
  useEffect(() => store.onEvent((e) => { if (e.type === "changed" && e.what === "prs") void load(); }), [store, load]);

  const pulls = read?.pulls ?? [];
  const waiting = pulls.filter((p) => p.waiting).length;
  const team = read?.team.pulls ?? [];
  const asked = team.filter((p) => p.askedOfYou).length;
  return (
    <div className="pulls-page">
      <p className="panel-note">
        {!read ? "Asking GitHub…" : <>
          {pulls.length ? `${pulls.length} open ${plural(pulls.length, "pull request")}` : "No open pull requests"}
          {read.login ? ` by ${read.login}` : ""} in your linked repositories{waiting ? `, ${waiting} waiting on you` : ""}.
          {read.fetched ? ` Checked ${when(read.fetched)}.` : ""}
        </>}
        {" "}<button type="button" className="pill pill-link" onClick={() => void load(true)} disabled={checking}>{checking ? "Checking…" : "Refresh"}</button>
      </p>
      {(note || read?.error) && <p className="panel-note pulls-error" role="alert">GitHub couldn't be read: {note || read?.error}</p>}
      <h3 className="pulls-head">Yours</h3>
      {read && !pulls.length ? <Empty title="Nothing open">Pull requests you open in a linked repository show here, with their checks and reviews.</Empty> : (
        <ul className="list">
          {pulls.map((p) => (
            <li className="card pull-card" key={p.url}>
              <div className="card-top">
                <a className="who" href={p.url} target="_blank" rel="noreferrer">{p.title}</a>
                <time dateTime={p.created} title="Opened">{when(p.created)}</time>
              </div>
              <div className="meta">{p.repo}#{p.number} · <code>{p.branch}</code>{p.draft ? " · draft" : ""}</div>
              <div className="pull-foot">
                <span className={`pill ${tone(p)}`}>{p.says}</span>
                {p.conversation && <button type="button" className="pill pill-link" onClick={() => setView({ kind: "conversation", id: p.conversation! })}>Open conversation</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <h3 className="pulls-head">Teammates'{read && team.length ? <span className="meta"> · {team.length} open{asked ? `, ${asked} asking for your review` : ""}</span> : null}</h3>
      {read?.team.error && <p className="panel-note pulls-error" role="alert">Your teammates' pull requests couldn't be read: {read.team.error}</p>}
      {read && !team.length ? <Empty title="Nothing open from teammates">Pull requests other people open in a linked repository show here.</Empty> : (
        <ul className="list">
          {team.map((p) => (
            <li className="card pull-card" key={p.url}>
              <div className="card-top">
                <a className="who" href={p.url} target="_blank" rel="noreferrer">{p.title}</a>
                <time dateTime={p.created} title="Opened">{when(p.created)}</time>
              </div>
              <div className="meta">{p.author} · {p.repo}#{p.number} · <code>{p.branch}</code>{p.draft ? " · draft" : ""}</div>
              <div className="pull-foot"><span className={`pill ${teamTone(p)}`}>{p.says}</span></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
