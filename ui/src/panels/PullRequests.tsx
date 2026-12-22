// Your open pull requests in the linked repositories, then your teammates' open ones there, read
// from GitHub (as you, with the GitHub CLI). The camp asks GitHub every minute while it watches
// pull requests, and again, behind its answer, when this list opens on something a minute old;
// Refresh asks now. The last list read is kept while the page is open, so coming back to the tab
// shows it at once. Each one says where it stands and opens on GitHub, or in the conversation that
// worked on it.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Banner, Button, EmptyState, Plate, PlateBody, Stamp, type StampProps } from "../parts/parts.tsx";
import type { FeedStore } from "../feed/store.ts";
import type { View } from "../feed/conversation.ts";
import type { OpenPulls } from "../types/camp.ts";
import { plural, when } from "../utils/format.ts";
import { tryAgainIn } from "../hooks/useRead.ts";

type Pull = OpenPulls["pulls"][number];
type TeamPull = OpenPulls["team"]["pulls"][number];
type Tone = StampProps["tone"];
const tone = (p: Pull): Tone => (p.failing ? "fail" : p.waiting ? "wait" : p.ready ? "done" : p.draft ? "idle" : "run");
const teamTone = (p: TeamPull): Tone => (p.askedOfYou ? "wait" : p.checks === "failing" || p.conflicts ? "fail" : p.review === "approved" ? "done" : "idle");

// The last list read, kept across visits to the tab.
let kept: OpenPulls | null = null;
export const forgetPulls = () => { kept = null; }; // for tests
const LOOK_AGAIN_MS = 5 * 60_000; // while the tab is open

export function PullRequests({ store, setView }: { store: FeedStore; setView: (v: View) => void }) {
  const [read, setRead] = useState<OpenPulls | null>(kept);
  const [note, setNote] = useState("");
  const [checking, setChecking] = useState(false);
  // (Try again asks the camp again when it was the camp that didn't answer, and has the camp ask
  // GitHub now when it was GitHub that couldn't be read.)
  // A read that failed is tried again by itself, a little later each time, not left until the
  // five-minute look: the panel would say "Asking GitHub…" beside the error until then.
  const fails = useRef(0);
  const again = useRef<ReturnType<typeof setTimeout>>(undefined);
  const left = useRef(false); // the panel is closed: a read still out then sets nothing going again
  const load = useCallback((now = false) => {
    if (now) setChecking(true);
    clearTimeout(again.current);
    return (now ? api<OpenPulls>("/api/pulls/check", {}, { timeoutMs: 120_000 }) : api<OpenPulls>("/api/pulls"))
      .then((r) => { fails.current = 0; kept = r; setRead(r); setNote(""); }, (e) => {
        if (left.current) return;
        setNote(errorText(e));
        clearTimeout(again.current);
        again.current = setTimeout(() => void load(), tryAgainIn(++fails.current));
      })
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    left.current = false;
    void load();
    const t = setInterval(() => void load(), LOOK_AGAIN_MS);
    return () => { left.current = true; clearInterval(t); clearTimeout(again.current); };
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
        {!read ? (note ? "Your pull requests haven't been read yet." : "Asking GitHub…") : <>
          {pulls.length ? `${pulls.length} open ${plural(pulls.length, "pull request")}` : "No open pull requests"}
          {read.login ? ` by ${read.login}` : ""} in your linked repositories{waiting ? `, ${waiting} waiting on you` : ""}.
          {read.fetched ? ` Checked ${when(read.fetched)}.` : ""}
        </>}
        {" "}<Button small variant="quiet" icon="refresh" onClick={() => void load(true)} disabled={checking}>{checking ? "Checking…" : "Refresh"}</Button>
      </p>
      {(note || read?.error) && <Banner tone="bad" title="GitHub couldn't be read:" actions={<Button small disabled={checking} onClick={() => void load(!note)}>Try again</Button>}>{note || read?.error}</Banner>}
      <h3 className="pulls-head">Yours</h3>
      {read && !pulls.length ? <EmptyState title="Nothing open">Pull requests you open in a linked repository show here, with their checks and reviews.</EmptyState> : (
        <ul className="list">
          {pulls.map((p) => (
            <li key={p.url}>
              <Plate className="rec pull-plate" no={`#${p.number}`} title={<a href={p.url} target="_blank" rel="noreferrer">{p.title}</a>}
                stamp={<Stamp tone={tone(p)}>{p.says}</Stamp>}
                foot={p.conversation && <Button small onClick={() => setView({ kind: "conversation", id: p.conversation! })}>Open conversation</Button>}>
                <PlateBody>
                  <div className="meta">{p.repo}#{p.number} · <code>{p.branch}</code>{p.draft ? " · draft" : ""} · opened <time dateTime={p.created}>{when(p.created)}</time></div>
                </PlateBody>
              </Plate>
            </li>
          ))}
        </ul>
      )}
      <h3 className="pulls-head">Teammates'{read && team.length ? <span className="meta"> · {team.length} open{asked ? `, ${asked} asking for your review` : ""}</span> : null}</h3>
      {read?.team.error && <Banner tone="bad" title="Your teammates' pull requests couldn't be read:">{read.team.error}</Banner>}
      {read && !team.length ? <EmptyState title="Nothing open from teammates">Pull requests other people open in a linked repository show here.</EmptyState> : (
        <ul className="list">
          {team.map((p) => (
            <li key={p.url}>
              <Plate className="rec pull-plate" no={`#${p.number}`} title={<a href={p.url} target="_blank" rel="noreferrer">{p.title}</a>}
                stamp={<Stamp tone={teamTone(p)}>{p.says}</Stamp>}>
                <PlateBody>
                  <div className="meta">{p.author} · {p.repo}#{p.number} · <code>{p.branch}</code>{p.draft ? " · draft" : ""} · opened <time dateTime={p.created}>{when(p.created)}</time></div>
                </PlateBody>
              </Plate>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
