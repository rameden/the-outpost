import { useCallback, useEffect, useState } from "react";
import type { UpdateResult, UpdateStatus } from "../../../../src/services/outposts/update.service.ts";
import { goingFrom, type Going } from "../../../../src/shared/going.ts";
import type { Ask } from "./useReleases.ts";

export type Stop = { name: string; runs: number };

// The updater's status as the chart sends it: when it can't restart and a terminal isn't why (the
// desktop app that kept it has gone), it adds the reason (desktop/keeping.ts restartTold).
export type ChartStatus = UpdateStatus & { cantRestart?: string };

export type Updates = {
  status: ChartStatus | null;
  error: string;
  busy: "checking" | "updating" | "restarting" | null;
  result: UpdateResult | null;
  stops: Stop[];               // what restarting would stop, read when the chart can restart
  stopsUnread: string;         // why that couldn't be read ("" when it was): then nobody knows what a restart would stop
  going: Going[] | null;       // an update was asked for while this was going, and waits for the go-ahead
  check: (fresh?: boolean) => Promise<void>;
  update: (anyway?: boolean) => Promise<void>; // anyway: the go-ahead, once going has been shown
  notNow: () => void;          // the update that was asked for is let go
  restart: () => Promise<void>;
};

// How long a restart may take before the page stops waiting: a job waits 15 s to start the chart
// again, then it builds the page and starts its outposts.
const BACK_WITHIN = 5 * 60_000;
const LOOK_EVERY = 2000;

// The chart is back from a restart once its page answers with a mark other than the one it had
// (x-chart-boot, scripts/launch.ts). From another machine, a chart that's down just doesn't answer.
export async function backFrom(was: string, o: { within?: number; every?: number; look?: () => Promise<Response> } = {}): Promise<boolean> {
  const look = o.look ?? (() => fetch("/", { cache: "no-store" }));
  const until = Date.now() + (o.within ?? BACK_WITHIN);
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, o.every ?? LOOK_EVERY));
    try {
      const r = await look();
      const now = r.headers.get("x-chart-boot");
      if (r.ok && now && now !== was) return true;
    } catch { /* still down */ }
  }
  return false;
}

// What the chart says about updates (scripts/launch.ts, src/services/outposts/update.service.ts):
// asked as the page loads and on coming back to it (the chart fetches at most every half hour
// then), and afresh when the Updates panel opens.
export function useUpdates(ask: Ask, reload: () => void = () => window.location.reload()): Updates {
  const [status, setStatus] = useState<ChartStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Updates["busy"]>(null);
  const [result, setResult] = useState<UpdateResult | null>(null);
  const [stops, setStops] = useState<Stop[]>([]);
  const [stopsUnread, setStopsUnread] = useState("");
  const [going, setGoing] = useState<Going[] | null>(null);
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

  // What a restart would stop: the outposts the chart started, and the runs going in them.
  const loadStops = useCallback(() => {
    // A read that fails isn't "nothing is going": the last list stays, and the panel says it couldn't look.
    ask<{ stops: Stop[] }>("/api/quitting").then((r) => { setStops(r.stops ?? []); setStopsUnread(""); }, (e) => setStopsUnread(why(e)));
  }, [ask]);

  const check = useCallback(async (fresh = false) => {
    if (fresh) setBusy("checking");
    try {
      const s = await ask<ChartStatus>(fresh ? "/api/update?fresh=1" : "/api/update");
      setStatus(s); setError("");
      if (fresh && (s.canRestart || s.restart)) loadStops();
    }
    catch (e) { setError(why(e)); }
    finally { if (fresh) setBusy(null); }
  }, [ask, loadStops]);

  useEffect(() => {
    const quiet = () => void check();
    quiet();
    window.addEventListener("pageshow", quiet);
    return () => window.removeEventListener("pageshow", quiet);
  }, [check]);

  // Once a restart is due or can be asked for, what it would stop.
  const could = !!status?.restart || !!status?.canRestart;
  useEffect(() => { if (could) loadStops(); }, [could, loadStops]);

  // With work going in an outpost the chart moves nothing and says what's going: that's a question
  // for whoever asked, not an error.
  const update = async (anyway = false) => {
    setBusy("updating"); setError(""); setResult(null); setGoing(null);
    try { const r = await ask<UpdateResult>("/api/update", anyway ? { anyway: true } : {}); setResult(r); setStatus(r.status); }
    catch (e) {
      const work = goingFrom((e as { body?: unknown } | null)?.body);
      if (work) setGoing(work); else setError(why(e));
      void check();
    }
    finally { setBusy(null); }
  };

  // The desktop app closes this window as it starts again. In a browser (from another machine, say)
  // "Restarting…" stays until the chart is back, and then the page loads again from it.
  const restart = async () => {
    setBusy("restarting"); setError("");
    let was = "";
    try { was = (await ask<{ boot?: string }>("/api/restart", {})).boot ?? ""; }
    catch (e) { setError(why(e)); setBusy(null); return; }
    if (await backFrom(was)) return reload();
    setError("Outpost hasn't come back after five minutes. Its log on that machine says why (scripts/keep/keep.sh status).");
    setBusy(null);
  };

  return { status, error, busy, result, stops, stopsUnread, going, check, update, notNow: () => setGoing(null), restart };
}
