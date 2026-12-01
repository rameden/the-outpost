import { useCallback, useEffect, useState } from "react";
import type { UpdateResult, UpdateStatus } from "../../../../src/services/outposts/update.service.ts";
import type { Ask } from "./useReleases.ts";

export type Stop = { name: string; runs: number };

export type Updates = {
  status: UpdateStatus | null;
  error: string;
  busy: "checking" | "updating" | "restarting" | null;
  result: UpdateResult | null;
  stops: Stop[];               // what restarting would stop, read when a restart is due
  check: (fresh?: boolean) => Promise<void>;
  update: () => Promise<void>;
  restart: () => Promise<void>;
};

// What the chart says about updates (scripts/launch.ts, src/services/outposts/update.service.ts):
// asked as the page loads and on coming back to it (the chart fetches at most every half hour
// then), and afresh when the Updates panel opens.
export function useUpdates(ask: Ask): Updates {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Updates["busy"]>(null);
  const [result, setResult] = useState<UpdateResult | null>(null);
  const [stops, setStops] = useState<Stop[]>([]);
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const check = useCallback(async (fresh = false) => {
    if (fresh) setBusy("checking");
    try { setStatus(await ask<UpdateStatus>(fresh ? "/api/update?fresh=1" : "/api/update")); setError(""); }
    catch (e) { setError(why(e)); }
    finally { if (fresh) setBusy(null); }
  }, [ask]);

  useEffect(() => {
    const quiet = () => void check();
    quiet();
    window.addEventListener("pageshow", quiet);
    return () => window.removeEventListener("pageshow", quiet);
  }, [check]);

  // Once a restart is due, what it would stop: the outposts the chart started, and the runs going in them.
  const due = !!status?.restart;
  useEffect(() => {
    if (!due) return;
    ask<{ stops: Stop[] }>("/api/quitting").then((r) => setStops(r.stops ?? []), () => setStops([]));
  }, [due, ask]);

  const update = async () => {
    setBusy("updating"); setError(""); setResult(null);
    try { const r = await ask<UpdateResult>("/api/update", {}); setResult(r); setStatus(r.status); }
    catch (e) { setError(why(e)); void check(); }
    finally { setBusy(null); }
  };

  // The desktop app closes this window as it starts again, so "Restarting…" stays until it does.
  const restart = async () => {
    setBusy("restarting"); setError("");
    try { await ask("/api/restart", {}); }
    catch (e) { setError(why(e)); setBusy(null); }
  };

  return { status, error, busy, result, stops, check, update, restart };
}
