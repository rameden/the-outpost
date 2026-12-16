// Settings → Models → Runners: other companies' coding CLIs the outpost can run as crew (GitHub
// Copilot). Off until you switch one on. Each shows whether its CLI is installed and signed in,
// how it's connected (its own sign-in, or a key connected above), which of its models Auto may
// pick, and how it's kept to this outpost's approvals. Signing in happens in the CLI itself.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { forgetModelLists } from "../hooks/useModelList.ts";
import type { RunnerState } from "../../../src/providers/runners.provider.ts";
import { w } from "../utils/words.ts";

function status(r: RunnerState): { text: string; ok: boolean } {
  if (!r.on) return { text: "Off", ok: false };
  if (r.ready) return { text: `Ready · ${r.connect === "signin" ? "your sign-in (subscription)" : `your ${r.ways.find((x) => x.id === r.connect)?.label.replace(/^Your /, "") ?? "key"} (metered)`}`, ok: true };
  if (r.installed === false) return { text: "Not installed", ok: false };
  if (r.signedIn === false) return { text: "Not signed in", ok: false };
  return { text: "Can't be used", ok: false };
}

function Runner({ r, away, changed }: { r: RunnerState; away: boolean; changed: (next?: RunnerState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (path: string, body: object) => {
    setBusy(true); setError("");
    try { const out = await api<{ runner: RunnerState }>(path, body); forgetModelLists(); changed(out.runner); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const s = status(r);
  return (
    <section className="prov" aria-label={r.name}>
      <div className="prov-head">
        <h4>{r.name}</h4>
        <span className={s.ok ? "pill done" : "pill"}>{s.text}{r.version ? ` · ${r.version}` : ""}</span>
      </div>
      <p className="set-note">{r.held} This hasn't been tried against every version of the CLI, so it stays off until you switch it on.</p>
      <label className="switch">
        <input type="checkbox" checked={r.on} disabled={busy || away} aria-label={`Run ${r.name} as ${w("crew")}`} onChange={(ev) => void send("/api/runners/set", { id: r.id, on: ev.target.checked })} /> {r.on ? "On" : "Off"}
      </label>
      {away && <p className="set-note" role="note">A runner is switched on only from the {w("camp")}'s own machine: open Settings → Models in a browser there.</p>}
      {r.on && (
        <>
          <fieldset className="field" disabled={busy || away}>
            <legend>How it connects</legend>
            {r.ways.map((way) => (
              <label key={way.id} className="fb-keep">
                <input type="radio" name={`runner-${r.id}`} checked={r.connect === way.id} disabled={!way.available} onChange={() => void send("/api/runners/set", { id: r.id, connect: way.id })} />
                {way.label}
                <span className="field-hint">{way.note}</span>
                {way.heldBack && way.id !== r.connect && <span className="field-hint" role="status">Held back on this way of connecting until a check passes on it: {way.heldBack}</span>}
              </label>
            ))}
            {r.ways.length === 1 && <span className="field-hint">{r.name} can only use its own account.</span>}
          </fieldset>
          {!r.ready && (r.problem || r.hint) && <p className="set-note" role="status"><b>{r.problem}</b> {r.hint}</p>}
          {r.selfTest && !r.selfTest.unsafe && (r.selfTest.ran || r.ready) && (
            <p className="set-note" role="status">{r.selfTest.ran && !r.selfTest.ok ? "Not confirmed by the last check: " : "Last check: "}{r.selfTest.text}</p>
          )}
          {r.toldApart && <p className="set-note">{r.toldApart}</p>}
          {r.ready && (
            <div className="field">Its models
              <span className="field-hint">They're in every model picker under “{r.name} (CLI)”. Auto only picks the ones you tick{r.connect === "signin" ? ", and counts them as costing nothing" : ""}.</span>
              <div className="auto-pick-list">
                {r.models.map((m) => (
                  <label key={m.id} className="auto-pick-item">
                    <input type="checkbox" checked={m.auto} disabled={busy || away} aria-label={`Auto may use ${m.name} through ${r.name}`} onChange={(ev) => void send("/api/runners/set", { id: r.id, model: m.id, auto: ev.target.checked })} />
                    <span>{m.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="set-actions">
            <button type="button" className="btn small" disabled={busy || away} onClick={() => void send("/api/runners/check", { id: r.id })}>{busy ? "Checking…" : "Check again"}</button>
            <span className="field-hint">Checking starts the CLI and makes a real model request or two, {r.connect === "signin" ? `on your ${r.name} account` : "billed to that key"}.</span>
          </div>
        </>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
    </section>
  );
}

// stamp: changes when what's connected above does, so a key's availability is read again.
export function Runners({ stamp, away, refresh }: { stamp: string; away: boolean; refresh: () => void }) {
  const [list, setList] = useState<RunnerState[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ runners: RunnerState[] }>("/api/runners").then((r) => { setList(r.runners ?? []); setError(""); }, (e) => setError(errorText(e))), []);
  useEffect(() => { void load(); }, [load, stamp]);
  const changed = (next?: RunnerState) => { if (next) setList((was) => (was ?? []).map((r) => (r.id === next.id ? next : r))); refresh(); };
  return (
    <>
      <h4 className="set-sub">Runners</h4>
      <p className="set-note">A runner is another company's coding CLI, run on this machine as {w("crew")}. It uses the account you signed that CLI in with (your subscription there, so no dollar cost here), or, where the CLI allows it, an API key connected above, which is metered like any other key. Sign in to a CLI in the CLI itself: its credentials never pass through the {w("camp")}.</p>
      {list?.map((r) => <Runner key={r.id} r={r} away={away} changed={changed} />)}
      {!list && !error && <p className="set-note">Looking…</p>}
      {error && <div className="form-error" role="alert">{error}</div>}
    </>
  );
}
