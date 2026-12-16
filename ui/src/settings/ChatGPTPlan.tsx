import { useMemo, useState, useSyncExternalStore } from "react";
import type { PlanConnection, PlanModel, PlanResult, PlanSignOut, PlanStatus } from "../../../src/shared/chatgpt-plan.ts";
import { astra, messages, planQuery, type PlanClient } from "../services/chatgpt-plan.service.ts";
import { Confirm } from "../components/Confirm.tsx";
import { ChatGPTPlanLabel, ManageUsage } from "./ChatGPTPlanRun.tsx";
import "../styles/chatgpt-plan.css";

export function usePlanSettings(client?: PlanClient) {
  const query = useMemo(() => client && planQuery(client), [client]);
  const data = useSyncExternalStore(query?.subscribe ?? idle, query?.read ?? empty);
  return client && query && data ? { client, query, data } : undefined;
}
const idle = () => () => {};
const empty = () => undefined;
type Panel = NonNullable<ReturnType<typeof usePlanSettings>>;
type Granted = Extract<PlanConnection, { planPermission: "granted" }>;

function State({ name, value, done }: { name: string; value: string; done: boolean }) {
  return <div><dt>{name}</dt><dd className={done ? "plan-yes" : undefined}>{done ? "✓ " : ""}{value}</dd></div>;
}

// Only a first-use acknowledgement, not authorization. Store no account or credential data.
const consent = "outpost-plan-confirmed-v1";
function confirmed() {
  try { return localStorage.getItem(consent) === "yes"; } catch { return false; }
}
function TestModel({ panel, account, models }: { panel: Panel; account: Granted; models: readonly PlanModel[] }) {
  const { client, query, data } = panel;
  const [choice, choose] = useState<string>();
  const [asking, ask] = useState(false);
  const selected = models.find(m => m.slug === (choice ?? astra));
  const registrationRef = account.profile.registrationRef;
  const tested = account.tested.find(t => t.registrationRef === registrationRef && t.model === selected?.slug
    && (t.model !== astra || account.astraVerified));
  const test = () => {
    ask(false);
    if (!selected) return;
    void query.load("Testing connection…", async () => {
      const result = await client.test({ provider: "chatgpt_plan", registrationRef, model: selected.slug });
      if (result.ok && result.value.enabled) {
        const c = result.value.connection;
        if (c.planPermission === "granted" && c.profile.registrationRef === registrationRef &&
          c.tested.some(t => t.registrationRef === registrationRef && t.model === selected.slug)) {
          try { localStorage.setItem(consent, "yes"); } catch { /* ask again if storage is blocked */ }
        }
      }
      return result;
    });
  };
  return <>
    <div className="set-actions">
      <label className="plan-picker">Plan model
        <select disabled={!!data.busy} value={selected?.slug ?? ""} onChange={e => choose(e.target.value)}>
          <option value="" disabled>Choose a listed model</option>
          {models.map(m => <option key={m.slug} value={m.slug}>{m.display_name}</option>)}
        </select>
      </label>
      <ChatGPTPlanLabel enabled selection={tested} />
    </div>
    <div className="set-actions">
      <button className="btn small primary" type="button" disabled={!selected || !!data.busy} onClick={() => confirmed() ? test() : ask(true)}>Test connection</button>
      <span>Each test sends one request that counts toward your plan usage.</span>
    </div>
    {asking && selected ? <Confirm title="Use your ChatGPT plan?" action="Confirm and test" onConfirm={test} onCancel={() => ask(false)}>
      Test {selected.display_name} for {account.profile.label} and enable it if the test succeeds. Tests and runs share your ChatGPT allowance. ChatGPT may charge for credits depending on your settings. Outpost won’t switch to an API key.
    </Confirm> : null}
  </>;
}

function PlanLog({ panel }: { panel: Panel }) {
  const { data: { log, busy }, query } = panel;
  return <div className="plan-log">
    <div className="set-actions"><strong>Plan usage log</strong>
      <button className="btn small" type="button" disabled={!!busy} onClick={() => void query.log()}>{log ? "Refresh log" : "View log"}</button>
    </div>
    <span>Plan activity is separate from API dollar totals.</span>
    {log && !log.ok ? <div role="alert">{messages[log.issue]}</div> : null}
    {log?.ok && !log.value.length ? <p>No plan activity yet.</p> : null}
    {log?.ok ? <ol>{log.value.map((r, i) => <li key={`${r.runId}-${i}`}>
      <strong>{r.model} · {r.terminal}</strong> · {r.latencyMs} ms {r.errorCode ? `· ${r.errorCode}` : null}
      <div>{r.provider} · Profile {r.registrationRef} · Run {r.runId}{r.parentId ? ` · Parent ${r.parentId}` : null}</div>
      {r.usage ? `${r.usage.input_tokens} input · ${r.usage.output_tokens} output tokens` : "Tokens not reported"}
    </li>)}</ol> : null}
  </div>;
}

const unconfirmedWarning = "Signed out locally. Remote revocation could not be confirmed. Review your ChatGPT account permissions.";

// The plan is off (or can't be used here) but a sign-in is kept: sign-out is all a lease allows.
function SignOutOnly({ panel, signOut }: { panel: Panel; signOut: PlanSignOut }) {
  const { data: { busy, error }, query, client } = panel;
  const refs = signOut.registrationRefs;
  // Every account in one go. Any unconfirmed revocation along the way keeps the warning.
  const signOutAll = async (): Promise<PlanResult<PlanStatus>> => {
    let unconfirmed = false;
    let last: PlanResult<PlanStatus> = { ok: false, issue: "unknown" };
    for (const registrationRef of refs) {
      last = await client.signout({ registrationRef });
      if (!last.ok) return last;
      if (!last.value.enabled && last.value.signOut?.revocationUnconfirmed) unconfirmed = true;
    }
    if (!last.ok || last.value.enabled || !last.value.signOut) return last;
    return { ok: true, value: { enabled: false, signOut: { ...last.value.signOut, revocationUnconfirmed: unconfirmed || last.value.signOut.revocationUnconfirmed } } };
  };
  return <section className="prov plan-card" aria-label="ChatGPT plan">
    <div className="prov-head"><h4>ChatGPT plan</h4></div>
    <p className="set-note">The ChatGPT plan is turned off or not allowed on this setup, so nothing can use it. You can still sign out.</p>
    {refs.length ? <p>{refs.length === 1 ? "An account is" : `${refs.length} accounts are`} still signed in on this outpost. Sign out to delete {refs.length === 1 ? "its" : "their"} tokens from this machine and revoke Outpost’s access.</p>
      : <p role="status">Signed out. No ChatGPT plan account is signed in on this outpost.</p>}
    {signOut.revocationUnconfirmed ? <div role="alert">{unconfirmedWarning}</div> : null}
    {error ? <div role="alert">{messages[error]}</div> : null}
    {busy ? <div role="status">{busy}</div> : null}
    {refs.length ? <div className="set-actions">
      <button type="button" className="btn small" disabled={!!busy} onClick={() => void query.load("Signing out…", signOutAll)}>Sign out</button>
    </div> : null}
  </section>;
}

export function ChatGPTPlan({ panel }: { panel: Panel }) {
  const { data: { status, busy, error, models, notice }, query, client } = panel;
  if (!status) return error ? <div role="alert">{notice ?? "Could not check plan settings."} <button type="button" className="btn small" onClick={() => void query.load()}>Retry</button></div> : null;
  if (!status.enabled) return status.signOut ? <SignOutOnly panel={panel} signOut={status.signOut} /> : null;
  const { connection: c, profiles, attempt } = status;
  const pending = attempt.state === "pending";
  const granted = c.planPermission === "granted";
  const paused = granted && c.usage === "paused";
  const missing = granted && (models ? !models.some(m => m.slug === astra) : c.astraListed === false);
  const verified = c.astraVerified && !missing;
  const change = (action: () => Promise<PlanResult<PlanStatus>>) => void query.load("Updating account…", action);
  const ref = c.signedIn ? c.profile.registrationRef : undefined;
  const problem = error ?? (attempt.state === "failed" ? attempt.issue : undefined);
  return <section className="prov plan-card" aria-label="ChatGPT plan">
    <div className="prov-head"><h4>ChatGPT plan</h4><ManageUsage /></div>
    {c.signedIn ? <strong>{c.profile.label}</strong> : null}
    <dl className="plan-states">
      <State name="Signed in" value={c.signedIn ? "Yes" : "No"} done={c.signedIn} />
      <State name="Plan permission" value={granted ? "Granted" : c.signedIn ? "Disabled" : "Unknown"} done={granted} />
      <State name="Astra verified" value={verified ? "Yes" : missing ? "Unavailable" : "Not verified"} done={verified} />
    </dl>
    {c.planPermission === "disabled" ? <strong>Plan access disabled</strong> : null}
    {missing ? <strong>Astra unavailable for this account</strong> : null}
    {paused ? <div role="status">{messages.usage_limit}</div> : null}
    {status.revocationUnconfirmed ? <div role="alert">{unconfirmedWarning}</div> : null}
    {problem && !(paused && problem === "usage_limit") ? <div role="alert">{messages[problem]}</div> : null}
    {busy ? <div role="status">{busy}</div> : null}
    {pending ? <div className="set-actions"><span role="status">Finish signing in in your browser.</span>
      <button type="button" className="btn small" disabled={!!busy} onClick={() => change(() => client.cancel())}>Cancel</button></div> : <>
      {granted && !paused && models?.length ? <TestModel key={c.profile.registrationRef} panel={panel} account={c} models={models} /> : null}
      {models?.length === 0 ? <span>No models listed. Refresh models to check again.</span> : null}
      <div className="set-actions">
        {granted && !paused ? <button type="button" className="btn small" disabled={!!busy} onClick={() => void query.load("Refreshing models…", undefined, true)}>Refresh models</button> : null}
        {c.signedIn ? <>
          <button type="button" className="btn small" disabled={!!busy} onClick={() => change(() => client.connect({ registrationRef: c.profile.registrationRef }))}>{granted ? "Reconnect" : "Reauthorize"}</button>
          <button type="button" className="btn small" disabled={!!busy} onClick={() => change(() => client.signout({ registrationRef: c.profile.registrationRef }))}>Sign out</button>
        </> : <button type="button" className="btn small primary" disabled={!!busy} onClick={() => change(() => client.connect({}))}>Continue with ChatGPT</button>}
        {profiles.filter(p => p.registrationRef !== ref).map(p => <button key={p.registrationRef} type="button" className="btn small" disabled={!!busy}
          onClick={() => change(() => c.signedIn ? client.select({ registrationRef: p.registrationRef }) : client.connect({ registrationRef: p.registrationRef }))}>
          {c.signedIn ? "Select" : "Reconnect"} {p.label}</button>)}
      </div>
    </>}
    <p className="set-note">Tests and runs share your ChatGPT allowance. To avoid unexpected charges, turn off app credit use and automatic credit purchases in ChatGPT. Outpost can’t control those settings.</p>
    <PlanLog panel={panel} />
  </section>;
}
