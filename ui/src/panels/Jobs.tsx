// The scheduled jobs: each with its schedule, last report and switches, then the triggers.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { Banner, Button, CodeBlock, Disclosure, EmptyState, Plate, PlateBody, Stamp, Toggle } from "../parts/parts.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { leadName, when } from "../utils/format.ts";
import { Markdown } from "../components/Markdown.tsx";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";
import { JobForm } from "./JobForm.tsx";
import { BackgroundJobs } from "./BackgroundJobs.tsx";
import { Triggers } from "./Triggers.tsx";
import { plateNo } from "./plateNo.ts";

import { w } from "../utils/words.ts";
import type { Panel } from "./types.ts";

// onOpenConversation: opens the conversation a job's runs all happen in (a job set to "Same conversation each run").
// What a job's card says while its script has nothing for it. Printing nothing with no skip code
// is also what a broken script does, so that one says how to check; the skip code is the script saying so.
function skipsLine(s: { why: string; since: string; times: number }, noAgent: boolean): string {
  const runs = s.times === 1 ? "on its last run" : `on its last ${s.times} runs (since ${when(s.since)})`;
  const then = noAgent ? "so there was nothing to report" : "so no model was asked";
  return s.why === "no output" ? `Its script printed nothing ${runs} and gave no skip code, ${then}. If it should have had something, run the script by hand.`
    : `Its script said there was nothing to do ${runs} (${s.why}), ${then}.`;
}

export function Jobs({ S, refresh, onOpenConversation }: Panel & { onOpenConversation?: (id: string) => void }) {
  const act = (name: string, action: string) => (action === "run" ? sendOnce : api)("/api/jobs", { name, action }).then(refresh, (e) => complain(errorText(e)));
  const [editing, setEditing] = useState<string | null>(null); // a job's name, or "" for a new one
  const closeForm = () => { setEditing(null); refresh(); };
  return (
    <>
      <p className="panel-note">
        {S.jobsRunBy === "watch"
          ? `The background watcher is running the jobs right now, so ${w("hq")} is standing by.`
          : `Jobs run on schedule while ${w("hq")} is open.`}
        {" "}Quiet runs (nothing new) don't ping you.{S.pausedUntil && <> <b>Paused until your plan's limit resets.</b></>}
        {S.paused && <> <b>Everything is paused: no job runs until you resume.</b></>}
      </p>
      <BackgroundJobs />
      {!S.jobs.length ? editing === "" ? null : <EmptyState no="JOBS 00" title="No scheduled jobs">Ask the {leadName()} for something recurring, like “Every weekday at 08:00, summarize what's new in the wiki.”</EmptyState> : (
        <ul className="list">
          {S.jobs.map((j, i) => editing === j.name ? <li key={j.name}><JobForm S={S} job={j} done={closeForm} /></li> : (
            <li key={j.name}>
              <Plate className="rec" no={plateNo("JOB", i)} title={j.name}
                stamp={<Stamp tone={S.paused ? "wait" : j.enabled ? "run" : "idle"}>{S.paused && j.enabled ? "Paused" : j.enabled ? "On" : "Off"}</Stamp>}
                foot={<>
                  <Toggle kind="switch" label={j.enabled ? "On" : "Off"} checked={j.enabled} onChange={(ev) => act(j.name, ev.target.checked ? "enable" : "disable")} />
                  <Button small disabled={!!S.paused} title={S.paused ? "Everything is paused: resume to run it" : undefined} onClick={() => act(j.name, "run")}>Run now</Button>
                  {j.conversation === "same" && !j.noAgent && j.thread && onOpenConversation && (
                    <Button small title="The conversation every run of this job happens in" onClick={() => onOpenConversation(j.thread!)}>Open its conversation</Button>
                  )}
                  <Button small onClick={() => setEditing(j.name)}>Edit</Button>
                  <Button small variant="danger" onClick={async () => { if (await ask({ title: `Delete the job "${j.name}"?`, action: "Delete", danger: true })) void act(j.name, "delete"); }}>Delete</Button>
                </>}>
                <PlateBody>
                  <div className="meta">{j.schedule}{j.timezone ? ` · ${j.timezone}` : ""} · {j.lastRun ? `last ran ${when(j.lastRun)}` : "hasn't run yet"}{j.next ? ` · next ${Date.parse(j.next) <= Date.now() ? "run is due" : when(j.next)}` : ""}
                    {j.contextFrom?.length ? ` · starts from ${j.contextFrom.join(", ")}` : ""}{j.noAgent ? " · no model" : ""}{j.conversation === "same" && !j.noAgent ? " · same conversation each run" : ""}</div>
                  <p className="rec-text">{j.task}</p>
                  {j.script && <Disclosure summary="Script" meta={j.skipExit ? `exit ${j.skipExit}: nothing to do` : undefined}><div className="raw-code"><CodeBlock lang="Shell">{j.script}</CodeBlock></div></Disclosure>}
                  {j.problem && <Banner tone="bad" title="Something's wrong with this job's schedule.">{j.problem}</Banner>}
                  {j.failing && j.failing.times > 0 && (
                    <Banner tone="bad" title={j.failing.times === 1 ? "Its last run failed." : `Its last ${j.failing.times} runs failed.`}>
                      {j.failing.times === 1 ? `That was ${when(j.failing.since)}.` : `The first of them was ${when(j.failing.since)}.`} What went wrong each time is in the inbox. While it goes on failing you're notified once a day, not every run.
                    </Banner>
                  )}
                  {j.failing && !(j.failing.times > 0) && (j.failing.bad ?? 0) > 0 && (
                    <div className="meta">Its last run went well. {j.failing.bad === 1 ? "One run has" : `${j.failing.bad} runs have`} failed since {when(j.failing.first ?? j.failing.since)}: what went wrong is in the inbox.</div>
                  )}
                  {j.script && j.scriptSkips && j.scriptSkips.times > 0 && <div className="meta">{skipsLine(j.scriptSkips, !!j.noAgent)}</div>}
                  {j.script && j.scriptApproved === false && (
                    <Banner tone="bad" title="This script won't run." actions={<Button small onClick={() => act(j.name, "approve")}>Approve the script</Button>}>
                      It was added or changed outside this page, so neither it nor the job runs until you approve it as it reads above.
                    </Banner>
                  )}
                  {j.lastReport && <Disclosure summary="Last report"><Markdown text={j.lastReport} style={{ fontSize: 13.5 }} /><ReadAloud text={j.lastReport} markdown what={`Job report · ${j.name}`} /></Disclosure>}
                </PlateBody>
              </Plate>
            </li>
          ))}
        </ul>
      )}
      {editing === "" ? <JobForm S={S} done={closeForm} /> : <Button small icon="plus" className="rec-add" onClick={() => setEditing("")}>Add a job…</Button>}
      <Triggers S={S} refresh={refresh} />
    </>
  );
}
