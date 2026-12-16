// The form for a scheduled job: a new one, or an edit of one that's there. Saving it is your
// say-so for its script (jobs.ts keeps a note of what you approved), so a script only ever runs as
// you last saw it here or on the crew's "schedule this?" card.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Banner, Button, Field, Input, Plate, PlateBody, Select, TextArea, Toggle } from "../parts/parts.tsx";

export type JobRow = CampState["jobs"][number];

// The zones a browser knows, for the field's suggestions. An old browser offers none: any name can still be typed.
const ZONES: string[] = (() => {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; }
})();

export function JobForm({ S, job, done }: { S: CampState; job?: JobRow; done: () => void }) {
  const [name, setName] = useState(job?.name ?? "");
  const [schedule, setSchedule] = useState(job?.schedule ?? "");
  const [timezone, setTimezone] = useState(job?.timezone ?? "");
  const [task, setTask] = useState(job?.task ?? "");
  const [script, setScript] = useState(job?.script ?? "");
  const [noAgent, setNoAgent] = useState(!!job?.noAgent);
  const [skipExit, setSkipExit] = useState(job?.skipExit ? String(job.skipExit) : "");
  const [conversation, setConversation] = useState<"each" | "same">(job?.conversation === "same" ? "same" : "each");
  const [contextFrom, setContextFrom] = useState<string[]>(job?.contextFrom ?? []);
  const [watch, setWatch] = useState((job?.watch ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const others = S.jobs.filter((j) => j.name !== (job?.name ?? name));
  const hasScript = !!script.trim();

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/jobs", { action: "save", job: {
        name: name.trim(), schedule: schedule.trim(), timezone: timezone.trim(), task: task.trim(), script: script.trim(),
        noAgent: hasScript && noAgent, skipExit: hasScript ? skipExit.trim() : "",
        conversation: hasScript && noAgent ? "each" : conversation,
        contextFrom: contextFrom.filter((n) => others.some((j) => j.name === n)),
        watch: watch.split(",").map((p) => p.trim()).filter(Boolean),
      } });
      done();
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }

  return (
    <form className="rec-form job-form" onSubmit={save} aria-label={job ? `Edit the job ${job.name}` : "A new job"}>
      <Plate className="rec" no={job ? "JOB" : "NEW JOB"} title={job ? job.name : "A new job"} tone="wait"
        foot={<><Button type="submit" small variant="primary" disabled={busy}>{job ? "Save" : "Add job"}</Button><Button small variant="quiet" onClick={done}>Cancel</Button></>}>
        <PlateBody>
          <Field label="Name"><Input id="job-name" value={name} placeholder="morning-digest" disabled={!!job} onChange={(ev) => setName(ev.target.value)} /></Field>
          <Field label="When" hint={<>every 30m · every 2h · daily 08:00 · weekdays 08:00 · or a cron line, like <code>*/15 9-17 * * 1-5</code> (minute hour day month weekday). At most every 5 minutes.</>}>
            <Input id="job-schedule" value={schedule} placeholder="weekdays 08:00" spellCheck={false} onChange={(ev) => setSchedule(ev.target.value)} />
          </Field>
          <Field label="Time zone" hint="Where a time of day is read, like Europe/London. Empty: this machine's own.">
            <Input id="job-timezone" value={timezone} list="job-zones" placeholder="This machine's" spellCheck={false} onChange={(ev) => setTimezone(ev.target.value)} />
          </Field>
          <datalist id="job-zones">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
          <Field label="What to do"><TextArea id="job-task" value={task} placeholder={hasScript && noAgent ? "Nothing: the script is the whole job" : "Summarize what's new in the wiki since the last run."} onChange={(ev) => setTask(ev.target.value)} /></Field>
          <Field label="Script (optional)" hint={`A shell command that runs first, in this ${w("camp")}'s folder (two minutes at most). What it prints is added to the task. If it prints nothing, the run is skipped and no model is called. Saving the job approves the script as written here.`}>
            <TextArea id="job-script" className="job-script" value={script} spellCheck={false} placeholder="gh pr list --search 'review-requested:@me' --json title,url" onChange={(ev) => setScript(ev.target.value)} />
          </Field>
          {hasScript && <>
            <Toggle kind="switch" id="job-no-agent" checked={noAgent} onChange={(ev) => setNoAgent(ev.target.checked)} label="No model: what the script prints is the report" />
            <Field label={`Exit code that means "nothing to do"`} hint="When the script exits with this code the run is skipped quietly. Any other failure is reported.">
              <Input id="job-skip-exit" type="number" min={1} max={255} value={skipExit} placeholder="None" onChange={(ev) => setSkipExit(ev.target.value)} />
            </Field>
          </>}
          {!(hasScript && noAgent) && (
            <Field label="Runs in" hint={conversation === "same"
              ? "Every run is a reply in one conversation, so each has the earlier runs to build on. You can open it from the job and answer in it."
              : "Each run starts fresh, with only its last report carried over."}>
              <Select id="job-conversation" value={conversation} onChange={(ev) => setConversation(ev.target.value === "same" ? "same" : "each")}>
                <option value="each">New conversation each run</option>
                <option value="same">Same conversation each run</option>
              </Select>
            </Field>
          )}
          {others.length > 0 && (
            <fieldset className="job-from">
              <legend>Start from the latest report of</legend>
              {others.map((j) => (
                <Toggle key={j.name} label={j.name} checked={contextFrom.includes(j.name)}
                  onChange={(ev) => setContextFrom((was) => (ev.target.checked ? [...was, j.name] : was.filter((n) => n !== j.name)))} />
              ))}
            </fieldset>
          )}
          <Field label="Only when these have changed (optional)" hint="Files or folders, comma-separated. A run is skipped while nothing in them has changed since the last one.">
            <Input id="job-watch" value={watch} placeholder="camp/wiki, links/web/CHANGELOG.md" spellCheck={false} onChange={(ev) => setWatch(ev.target.value)} />
          </Field>
          {error && <Banner tone="bad" title="Not saved.">{error}</Banner>}
        </PlateBody>
      </Plate>
    </form>
  );
}
