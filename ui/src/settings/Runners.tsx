// Settings → Models → a runner's panel: another company's coding CLI the outpost can run as crew
// (GitHub Copilot; Antigravity too where CAMP_ANTIGRAVITY_RUNNER=1), opened from its tile among the plans. Off until you switch it on. It shows
// whether its CLI is installed and signed in, how it's connected (its own sign-in, or a key
// connected on this page), which of its models Auto may pick, and how it's kept to this outpost's
// approvals. Signing in happens in the CLI itself.

import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { forgetModelLists } from "../hooks/useModelList.ts";
import type { RunnerState } from "../../../src/providers/runners.provider.ts";
import { Banner, Button, Choices, ProviderCard, SettingsActions, SettingsNote, Toggle } from "../parts/parts.tsx";
import { w } from "../utils/words.ts";

export function runnerStatus(r: RunnerState): { text: string; ok: boolean } {
  if (!r.on) return { text: "Off", ok: false };
  if (r.ready) return { text: `Ready · ${r.connect === "signin" ? "your sign-in (subscription)" : `your ${r.ways.find((x) => x.id === r.connect)?.label.replace(/^Your /, "") ?? "key"} (metered)`}`, ok: true };
  if (r.installed === false) return { text: "Not installed", ok: false };
  if (r.signedIn === false) return { text: "Not signed in", ok: false };
  return { text: "Can't be used", ok: false };
}

export function Runner({ r, away, changed }: { r: RunnerState; away: boolean; changed: (next?: RunnerState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (path: string, body: object) => {
    setBusy(true); setError("");
    try { const out = await api<{ runner: RunnerState }>(path, body); forgetModelLists(); changed(out.runner); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const s = runnerStatus(r);
  return (
    <ProviderCard name={r.name} ok={s.ok} status={`${s.text}${r.version ? ` · ${r.version}` : ""}`}
      note={<>A runner is another company's coding CLI, run on this machine as {w("crew")}. It uses the account you signed that CLI in with (your subscription there, so no dollar cost here), or, where the CLI allows it, an API key connected on this page, which is metered like any other key. Sign in to a CLI in the CLI itself: its credentials never pass through the {w("camp")}.</>}>
      <SettingsNote>{r.held} This hasn't been tried against every version of the CLI, so it stays off until you switch it on.</SettingsNote>
      <Toggle kind="switch" label={r.on ? "On" : "Off"} checked={r.on} disabled={busy || away} aria-label={`Run ${r.name} as ${w("crew")}`} onChange={(ev) => void send("/api/runners/set", { id: r.id, on: ev.target.checked })} />
      {away && <p className="pc-setnote" role="note">A runner is switched on only from the {w("camp")}'s own machine: open Settings → Models in a browser there.</p>}
      {r.on && (
        <>
          <fieldset className="runner-ways" disabled={busy || away}>
            <legend className="pc-label">How it connects</legend>
            <Choices name={`How ${r.name} connects`} value={r.connect} onChange={(connect) => void send("/api/runners/set", { id: r.id, connect })}
              options={r.ways.map((way) => {
                // A hold on a way that isn't the one chosen is said beside it; on the chosen one it's the problem shown below.
                const held = way.heldBack && way.id !== r.connect ? `Held back on this way of connecting until a check passes on it: ${way.heldBack}` : "";
                return {
                  id: way.id, label: way.label,
                  help: <>{way.note}{held && <span className="runner-held" role="status">{held}</span>}</>,
                  // One that can't be picked says why in place of its help: its note says what it needs.
                  disabled: way.available ? undefined : [way.note, held].filter(Boolean).join(" "),
                };
              })} />
            {r.ways.length === 1 && <span className="pc-hint">{r.name} can only use its own account.</span>}
          </fieldset>
          {!r.ready && (r.problem || r.hint) && <p className="pc-setnote" role="status"><b>{r.problem}</b> {r.hint}</p>}
          {r.selfTest && !r.selfTest.unsafe && (r.selfTest.ran || r.ready) && (
            <p className="pc-setnote" role="status">{r.selfTest.ran && !r.selfTest.ok ? "Not confirmed by the last check: " : "Last check: "}{r.selfTest.text}</p>
          )}
          {r.toldApart && <SettingsNote>{r.toldApart}</SettingsNote>}
          {r.ready && (
            <div className="pc-field"><span className="pc-label">Its models</span>
              <span className="pc-hint">They're in every model picker under “{r.name} (CLI)”. Auto only picks the ones you tick{r.connect === "signin" ? ", and counts them as costing nothing" : ""}.</span>
              <div className="auto-pick-list">
                {r.models.map((m) => (
                  <Toggle key={m.id} className="auto-pick-item" checked={m.auto} disabled={busy || away} aria-label={`Auto may use ${m.name} through ${r.name}`} onChange={(ev) => void send("/api/runners/set", { id: r.id, model: m.id, auto: ev.target.checked })} label={<span>{m.name}</span>} />
                ))}
              </div>
            </div>
          )}
          <SettingsActions>
            <Button small disabled={busy || away} onClick={() => void send("/api/runners/check", { id: r.id })}>{busy ? "Checking…" : "Check again"}</Button>
            <span className="pc-meta">Checking starts the CLI and makes a real model request or two, {r.connect === "signin" ? `on your ${r.name} account` : "billed to that key"}.</span>
          </SettingsActions>
        </>
      )}
      {error && <Banner tone="bad" title={error} />}
    </ProviderCard>
  );
}

// The runners and what changes them. stamp: changes when what's connected on the page does, so a
// key's availability is read again.
export function useRunners(stamp: string, refresh: () => void) {
  const [list, setList] = useState<RunnerState[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ runners: RunnerState[] }>("/api/runners").then((r) => { setList(r.runners ?? []); setError(""); }, (e) => setError(errorText(e))), []);
  useEffect(() => { void load(); }, [load, stamp]);
  const changed = (next?: RunnerState) => { if (next) setList((was) => (was ?? []).map((r) => (r.id === next.id ? next : r))); refresh(); };
  return { list, error, changed };
}
