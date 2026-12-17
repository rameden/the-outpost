import { useEffect, useState } from "react";
import type { CampState } from "../types/camp.ts";
import type { PlanRecord } from "../../../src/services/run/plan-agent.service.ts";
import type { PlanSelection } from "../../../src/shared/chatgpt-plan.ts";
import { api, unlockPlan } from "../services/api.service.ts";
import { chatgptPlan } from "../services/chatgpt-plan.service.ts";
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
  // Locked, it's a card beside OpenAI's on the Models page; unlocked, the plan's own panel takes its place.
  const locked = (available || signOutOnly) && !open ? <section className="prov plan-card" aria-label="ChatGPT plan">
    <div className="prov-head"><h4>ChatGPT plan</h4><span className="pill">Locked</span></div>
    <p className="set-note">{signOutOnly ? "The ChatGPT plan is off, but an account may still be signed in on this outpost."
      : "Unlocking asks for a yes on this machine's desktop, so only someone at it can sign in or change the plan."}</p>
    <div className="set-actions">
      <button type="button" className="btn small" disabled={!!code} onClick={() => void unlock()}>{signOutOnly ? "Unlock to sign out of ChatGPT plan" : "Unlock ChatGPT plan"}</button>
    </div>
    {code && <p>Check the local desktop prompt for {code}. Only allow a matching code.</p>}
    {error && <p role="alert">Access denied. Use the local browser and desktop confirmation.</p>}
  </section> : undefined;
  return <ModelsPage S={S} refresh={refresh} locked={locked} plan={(available || signOutOnly) && open ? chatgptPlan : undefined} />;
}

export function PlanPilot() {
  const [open, show] = useState(false);
  return <><button type="button" className="btn small" onClick={() => show(true)}>Plan pilot</button>
    {open && <PilotWindow close={() => show(false)} />}</>;
}
const base = "/api/chatgpt-plan/";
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
    const read = async () => {
      try {
        const records = await api<PlanRecord[]>(base + "runs");
        if (gone) return;
        setRuns(records);
        timer = window.setTimeout(read, 2000);
      } catch { if (!gone) warn("Unlock ChatGPT plan in Settings → Models, then reopen the pilot."); }
    };
    void chatgptPlan.status().then(s => {
      if (!gone && s.enabled && s.connection.planPermission === "granted") {
        setChoices(s.connection.tested); pick(s.connection.tested[0]?.model ?? "");
      }
    }).catch(() => { /* read reports a locked session */ });
    void read();
    return () => { gone = true; clearTimeout(timer); };
  }, []);
  async function change(body: object) {
    wait(true); warn("");
    try {
      await api(base + "run", body);
      setRuns(await api<PlanRecord[]>(base + "runs"));
    } catch { warn("No confirmation. Check recent runs before trying again. Use only a top-level .txt or .md fixture."); throw new Error("Not confirmed"); }
    finally { wait(false); }
  }
  function start() {
    if (!target || !question.trim() || busy) return;
    void change({ action: "start", ...target, question, id, file: file || undefined, required: file ? ["text", "read_file"] : ["text"] })
      .then(() => { ask(""); approve(""); follow(undefined); }).catch(() => {});
  }
  return <dialog ref={el => { if (el && !el.open) el.showModal(); }} onCancel={close} className="plan-pilot">
    <button type="button" className="btn small" onClick={close}>Close</button>
    <h3>Navigator · plan pilot</h3>
    <p>Text only. No hosted tools, images, audio or video. Runs share your ChatGPT allowance and may use credits.</p>
    {error && <p role="alert">{error}</p>}
    {!choices.length ? <p>Unlock and test a model in Settings → Models first.</p> : <>
      <select aria-label="Tested plan model" value={model} onChange={e => { pick(e.target.value); follow(undefined); }}>
        {choices.map(x => <option key={x.model}>{x.model}</option>)}
      </select> <ChatGPTPlanLabel enabled selection={target} />
      <textarea aria-label="Ask Navigator" value={question} onKeyDown={e => e.stopPropagation()} onChange={e => ask(e.target.value)} />
      <label>Optional: approve reading and sending this local file to ChatGPT
        <input placeholder="project.txt" value={file} onKeyDown={e => e.stopPropagation()} onChange={e => approve(e.target.value)} />
      </label>
      {id && <p>Following up: {runs.find(r => r.id === id)?.question} <button type="button" onClick={() => follow(undefined)}>Start fresh</button></p>}
      <button type="button" className="btn small primary" disabled={busy || !question.trim()} onClick={start}>{file ? "Approve read and send" : "Send on plan"}</button>
    </>}
    {runs.map(r => <article key={r.id}>
      <h4>{r.question}</h4><ChatGPTPlanLabel enabled selection={r.selection} /> {r.selection.model} · {r.state}
      <p>{r.text}</p>
      {r.state === "paused" && <ChatGPTPlanPaused enabled selection={r.selection} issue={r.issue ?? "unknown"} resume={() => change({ action: "resume", id: r.id })} />}
      {r.state === "completed" && r.selection.model === model && <button type="button" className="btn small" onClick={() => follow(r.id)}>Follow up</button>}
      {(r.state === "queued" || r.state === "running") && <button type="button" className="btn small" onClick={() => void change({ action: "cancel", id: r.id }).catch(() => {})}>Stop</button>}
    </article>)}
  </dialog>;
}
