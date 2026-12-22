import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CampState } from "../types/camp.ts";
import type { PlanRecord } from "../../../src/services/run/plan-agent.service.ts";
import type { PlanSelection } from "../../../src/shared/chatgpt-plan.ts";
import { api, errorText, onPlanUnlock, planUnlocked, refused, statusOf, unlockPlan } from "../services/api.service.ts";
import { MaybeSent, sendOnce } from "../services/sendonce.service.ts";
import { chatgptPlan } from "../services/chatgpt-plan.service.ts";
import { Layer } from "../components/Dialog.tsx";
import { Button, Dialog, Field, Input, ProviderCard, Select, SettingsActions, Stamp, TextArea } from "../parts/parts.tsx";
import { ModelsPage } from "./ModelsPage.tsx";
import { ChatGPTPlanLabel, ChatGPTPlanPaused } from "./ChatGPTPlanRun.tsx";

export function OwnerModels({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  async function unlock() {
    const value = crypto.randomUUID().slice(0, 8);
    setCode(value); setError(false);
    try { await unlockPlan(value); setOpen(true); }
    catch { setError(true); } finally { setCode(""); }
  }
  const available = !!(S.planAvailable && S.here);
  // Plan off, but a sign-in is kept on this machine: the same unlock, for sign-out only.
  const signOutOnly = !available && !!(S.planSignOut && S.here);
  // Locked, it's a tile among the plans on the Models page; unlocked, the plan's own panel takes its place.
  const locked = (available || signOutOnly) && !open ? <ProviderCard name="ChatGPT plan" status="Locked"
    note={signOutOnly ? "The ChatGPT plan is off, but an account may still be signed in on this outpost."
      : "Unlocking asks for a yes on this machine's desktop, so only someone at it can sign in or change the plan."}>
    <SettingsActions>
      <Button small disabled={!!code} onClick={() => void unlock()}>{signOutOnly ? "Unlock to sign out of ChatGPT plan" : "Unlock ChatGPT plan"}</Button>
    </SettingsActions>
    {code && <p>Check the local desktop prompt for {code}. Only allow a matching code.</p>}
    {error && <p role="alert">Access denied. Use the local browser and desktop confirmation.</p>}
  </ProviderCard> : undefined;
  return <ModelsPage S={S} refresh={refresh} locked={locked} plan={(available || signOutOnly) && open ? chatgptPlan : undefined} />;
}

// The composer's button: only once this tab is unlocked and the plan is signed in, granted and has a tested model,
// since until then the pilot can only say to go to Settings → Models. Checked again every half minute (the lease runs out).
export function PlanPilot() {
  const [open, show] = useState(false);
  const ready = usePlanReady();
  if (!ready && !open) return null;
  return <><Button small onClick={() => show(true)}>Plan pilot</Button>
    {open && <PilotWindow close={() => show(false)} />}</>;
}
function usePlanReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    let timer: number | undefined;
    const check = async () => {
      clearTimeout(timer);
      if (!planUnlocked()) { setReady(false); return; }
      try {
        const s = await chatgptPlan.status();
        if (!gone) setReady(s.enabled && s.connection.planPermission === "granted" && s.connection.tested.length > 0);
      } catch { if (!gone) setReady(false); }
      if (!gone) timer = window.setTimeout(() => void check(), 30000);
    };
    void check();
    const off = onPlanUnlock(() => void check());
    return () => { gone = true; clearTimeout(timer); off(); };
  }, []);
  return ready;
}
const base = "/api/chatgpt-plan/";
const READ_EVERY_MS = 2000;
const READ_SLOWEST_MS = 30_000;
const LOCKED = "Unlock ChatGPT plan in Settings → Models, then reopen the pilot.";
function PilotWindow({ close }: { close: () => void }) {
  const [runs, setRuns] = useState<PlanRecord[]>([]);
  const [choices, setChoices] = useState<readonly PlanSelection[]>([]);
  const [model, pick] = useState("");
  const [question, ask] = useState("");
  const [file, approve] = useState("");
  const [id, follow] = useState<string>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const target = choices.find(x => x.model === model);
  useEffect(() => {
    let gone = false;
    let timer: number;
    let every = READ_EVERY_MS;
    let failing = false;
    // A read that fails is asked again, a little later each time: the runs shown would otherwise
    // stay as they were when the camp was last heard from. It says what went wrong, and blames the
    // lock only when the plan is locked.
    const read = async () => {
      clearTimeout(timer);
      try {
        const records = await api<PlanRecord[]>(base + "runs");
        if (gone) return;
        setRuns(records);
        if (failing) { failing = false; warn(""); }
        every = READ_EVERY_MS;
      } catch (e) {
        if (gone) return;
        failing = true;
        warn(statusOf(e) === 403 || !planUnlocked() ? LOCKED : `The runs couldn't be read: ${errorText(e)} Trying again by itself.`);
        every = Math.min(every * 2, READ_SLOWEST_MS);
      }
      timer = window.setTimeout(read, every);
    };
    const off = onPlanUnlock(() => void read()); // unlocked again: read now
    void chatgptPlan.status().then(s => {
      if (!gone && s.enabled && s.connection.planPermission === "granted") {
        setChoices(s.connection.tested); pick(s.connection.tested[0]?.model ?? "");
      }
    }).catch(() => { /* read reports a locked session */ });
    void read();
    return () => { gone = true; clearTimeout(timer); off(); };
  }, []);
  async function change(body: object) {
    wait(true); warn("");
    try {
      // (Sent once: pressed again after an answer that got lost, it's the same request, not a second run.)
      await sendOnce(base + "run", body);
    } catch (e) {
      // Turned down: it says why. No answer: it may have gone through all the same.
      warn(e instanceof MaybeSent ? `${e.message} The runs are listed below.` : statusOf(e) === 403 ? LOCKED : refused(e) ? `${errorText(e)} Use only a top-level .txt or .md file.` : `No answer came back (${errorText(e)}), so it may have gone through all the same. Check the runs below before trying again.`);
      wait(false);
      throw new Error("Not confirmed");
    }
    // It's done; a failed read of the list afterwards isn't a failure of the request, and the next read brings it.
    try { setRuns(await api<PlanRecord[]>(base + "runs")); } catch { /* the list is read again in a moment */ }
    wait(false);
  }
  function start() {
    if (!target || !question.trim() || busy) return;
    void change({ action: "start", ...target, question, id, file: file || undefined, required: file ? ["text", "read_file"] : ["text"] })
      .then(() => { ask(""); approve(""); follow(undefined); }).catch(() => {});
  }
  // The catalog's Dialog: it shares Settings' modal stack, so Escape here closes this and not Settings too.
  // Put on the page itself: inside the composer it sat under the page's own bars, which drew across its header.
  return createPortal(<Layer><Dialog wide title="Navigator · plan pilot" onClose={close} foot={<Button variant="quiet" onClick={close}>Close</Button>}>
    <div className="plan-pilot">
      <p className="pc-hint">Text only. No hosted tools, images, audio or video. Runs share your ChatGPT allowance and may use credits.</p>
      {error && <p role="alert">{error}</p>}
      {!choices.length ? <p>Unlock and test a model in Settings → Models first.</p> : <>
        <div className="plan-pilot-pick">
          <Select aria-label="Tested plan model" value={model} onChange={e => { pick(e.target.value); follow(undefined); }}>
            {choices.map(x => <option key={x.model}>{x.model}</option>)}
          </Select> <ChatGPTPlanLabel enabled selection={target} />
        </div>
        <TextArea aria-label="Ask Navigator" value={question} onKeyDown={e => e.stopPropagation()} onChange={e => ask(e.target.value)} />
        <Field label="Optional: approve reading and sending this local file to ChatGPT">
          <Input placeholder="project.txt" value={file} onKeyDown={e => e.stopPropagation()} onChange={e => approve(e.target.value)} />
        </Field>
        {id && <p>Following up: {runs.find(r => r.id === id)?.question} <Button small variant="quiet" onClick={() => follow(undefined)}>Start fresh</Button></p>}
        <Button small variant="primary" disabled={busy || !question.trim()} onClick={start}>{file ? "Approve read and send" : "Send on plan"}</Button>
      </>}
      {runs.map(r => <article key={r.id}>
        <h4>{r.question}</h4><ChatGPTPlanLabel enabled selection={r.selection} /> {r.selection.model} <Stamp tone={r.state === "completed" ? "done" : r.state === "running" ? "run" : r.state === "paused" ? "wait" : "idle"}>{r.state}</Stamp>
        <p>{r.text}</p>
        {r.state === "paused" && <ChatGPTPlanPaused enabled selection={r.selection} issue={r.issue ?? "unknown"} resume={() => change({ action: "resume", id: r.id })} />}
        {r.state === "completed" && r.selection.model === model && <Button small onClick={() => follow(r.id)}>Follow up</Button>}
        {(r.state === "queued" || r.state === "running") && <Button small onClick={() => void change({ action: "cancel", id: r.id }).catch(() => {})}>Stop</Button>}
      </article>)}
    </div>
  </Dialog></Layer>, document.body);
}
