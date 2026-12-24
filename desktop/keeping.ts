// Who keeps the star chart running, and what follows when they've gone.
//
// A chart is started one of three ways (scripts/launch.ts): in a terminal (npm start), where
// nothing starts it again; as a job (launchd or systemd, OUTPOST_SUPERVISED=1), which always does;
// or by the desktop app (--in-app), which does for as long as the app lives. Restart in the Updates
// panel stops every outpost and exits, trusting whoever keeps the chart to start it again, so the
// chart has to know when nobody would.
//
// The app that started the chart holds the other end of the chart's input and never writes to it:
// when that app goes, however it goes (quit, crashed, kill -9), the system closes it and the chart
// reads the end. The chart then carries on, and so do its outposts: an app that crashed must not
// cut a run off. What changes is that it stops saying it can restart, and refuses a restart with a
// reason, until an app takes it over.
//
// Taking over: an app that opens and finds a chart already up on this machine asks to keep it
// (POST /api/keep), with a proof of the key in this checkout's camp/.chart-key and never the key
// (src/utils/keyedask.ts), so only this checkout's own chart can answer. The chart agrees only if it
// was started for an app and that app has gone; one in a terminal, a job's, or one whose app is
// still there says no, and the app leaves it alone as it always has. (In remote mode the app never
// asks: the chart is another machine's.) Agreed, the answer stays open for as long as both live:
// it's the pipe the first app's was. The chart says its pid on it, which the app tells to stop when
// it quits (and never kills: see stopOwn), and says "restarting" on it before it exits for a
// restart, so the app starts again as it does for a chart of its own. When the app goes, the system
// closes it and the chart is on its own again. An app that was told no, or nothing, as it opened
// asks again while it's open (asksAgain). One told that the chart is closing (the app before it let
// go of a chart that was slow to stop) opens no window on it: it waits until that chart has gone, and
// starts its own.
//
// Nothing here imports Electron or the server's own files, so `node --test` runs it
// (desktop/keeping.test.ts), and both the chart and the app go by it.

import type { ChildProcess } from "node:child_process";
import http from "node:http";
import { proofFor, unseal } from "../src/utils/keyedask.ts";
import type { Found } from "./remote.ts";

// ---------- The chart's side ----------

export type Keeper = "terminal" | "job" | "app";

// Who started this chart, from what it was started with. A job wins: it starts the chart again
// whatever else is said.
export function keeperOf(args: string[], env: Record<string, string | undefined>): Keeper {
  if (env.OUTPOST_SUPERVISED === "1") return "job";
  return args.includes("--in-app") ? "app" : "terminal";
}

// Whether the chart's input can tell it that the app has gone: a pipe or a socket whose other end
// the app holds. Anything else (a terminal, /dev/null from a shell built before the app held it)
// never ends that way, and such a chart goes on as if its app were there, as it did before.
export const tellsWhenGone = (input: { isFIFO(): boolean; isSocket(): boolean }) => input.isFIFO() || input.isSocket();

// held: whoever keeps the chart is there to start it again. Never in a terminal, always for a job,
// and for an app while the pipe from it (its input, or a taking-over app's ask) is open.
export type Keeping = { keeper: Keeper; held: boolean };
export const keepingFor = (keeper: Keeper): Keeping => ({ keeper, held: keeper !== "terminal" });

// The pipe from the app has closed: what the chart does. It never stops, and neither do its
// outposts; it only stops counting on being started again. `say` is for its log, null when nothing
// changed (it wasn't an app's, or it already knew).
export function appGone(k: Keeping): { keeping: Keeping; stop: false; say: string | null } {
  if (k.keeper !== "app" || !k.held) return { keeping: k, stop: false, say: null };
  return {
    keeping: { keeper: "app", held: false }, stop: false,
    say: "The desktop app that kept the star chart running has gone. The chart and its outposts carry on, but nothing would start them again, so Restart waits until Outpost is opened again and takes the chart over.",
  };
}

const IN_A_TERMINAL = "The star chart was started in a terminal: stop it there (Ctrl-C) and run npm start again.";
const APP_HAS_GONE = "The desktop app that started the star chart has gone, so nothing would start it and its outposts again. Open Outpost: it takes this chart over, and Restart works from there.";

// Why a restart is refused, or null when whoever keeps the chart will start it again.
export function restartRefusal(k: Keeping): string | null {
  if (k.keeper === "terminal") return IN_A_TERMINAL;
  return k.held ? null : APP_HAS_GONE;
}

// What the chart adds to the Updates panel's answer (src/services/outposts/update.service.ts's
// status): whether it can restart now, and when it can't and a terminal isn't why, the reason.
export function restartTold<S extends { canRestart: boolean }>(status: S, k: Keeping): S & { cantRestart?: string } {
  const why = restartRefusal(k);
  if (!why) return status;
  return { ...status, canRestart: false, ...(k.keeper === "app" ? { cantRestart: why } : {}) };
}

// Why an app asking to keep this chart is told no, or null when it may: asked from this machine
// with a proof of the key, of a chart started for an app whose app has gone, and that isn't closing.
// never: this chart won't ever say yes (it isn't an app's), so there's no use asking it again.
// Closing goes before still being kept: the app that took a chart over goes while that chart is still
// stopping, and it's then of no use to the next one whoever kept it.
export type KeepNo = { status: number; error: string; never: boolean };
const IS_CLOSING = "The star chart is closing."; // (the app knows this no by its words: keepChart)
export function keepRefusal(k: Keeping, ask: { here: boolean; proven: boolean; closing: boolean }): KeepNo | null {
  if (!ask.here || !ask.proven) return { status: 403, error: "The star chart is taken over only by the desktop app on its own machine.", never: true };
  if (k.keeper === "terminal") return { status: 409, error: "The star chart was started in a terminal, and stays that terminal's.", never: true };
  if (k.keeper === "job") return { status: 409, error: "The star chart is kept running as a job (launchd or systemd), and stays the job's.", never: true };
  if (ask.closing) return { status: 409, error: IS_CLOSING, never: false };
  if (k.held) return { status: 409, error: "The desktop app that keeps the star chart is still open.", never: false };
  return null;
}
export const takenOver = (k: Keeping): Keeping => ({ ...k, held: true });

// ---------- The app's side ----------

export const KEEP_PATH = "/api/keep";

// Whether the app asks a chart it found already up to be its keeper: never another machine's (remote
// mode on, or the windows on a chart that came through it), and never one whose page says it isn't
// this checkout's (remote.ts Found; "theirs"), or a port nothing answers on. One that doesn't say
// whose it is ("unknown": its page isn't built, say) is asked: only this checkout's own can answer
// the proof, and the key is never sent.
export const asksToKeep = (now: { remote: boolean; key: boolean; found: Found }) => !now.remote && now.key && (now.found === "ours" || now.found === "unknown");

// What the chart says on the open answer, each a line: first that it's kept, with its pid; later,
// if it's about to exit for a restart, that.
export type KeepLine = { kept: number } | { restarting: true } | null;
export function keepLineIn(body: unknown): KeepLine {
  const b = body as { kept?: unknown; pid?: unknown; restarting?: unknown } | null;
  if (b?.kept === true && typeof b.pid === "number" && Number.isInteger(b.pid) && b.pid > 1) return { kept: b.pid };
  if (b?.restarting === true) return { restarting: true };
  return null;
}

// The answer has closed: what the app does. Quitting, the quit that waited on the chart goes ahead.
// Told the chart was restarting, the app starts again (and with it the chart, on the new code).
// With the chart still answering, only the pipe went: the chart is left as one that isn't the
// app's. Otherwise the chart stopped by itself, and the app says so and closes, as for its own.
export type AfterKept = "quit" | "relaunch" | "leave" | "stopped";
export function afterKept(now: { quitting: boolean; restarting: boolean; answers: boolean }): AfterKept {
  if (now.quitting) return "quit";
  if (now.restarting) return "relaunch";
  return now.answers ? "leave" : "stopped";
}

// A chart the app has taken over: its pid (as the chart said, sealed), whether the pipe is still
// open (so the pid is still the chart's), and letting go of it (the chart is then on its own).
export type Kept = { pid: number; open: () => boolean; drop: () => void };
// The chart's answer: yes; no, with why, whether it ever would, and whether that's because it's
// closing; or nothing that holds the key answered.
export type KeepAnswer = { kept: Kept } | { refused: string; never: boolean; closing: boolean } | { down: true };

// The app opened on a chart that's still stopping: an app before it told it to and let go (stopOwn),
// and nothing starts it again. A window opened on it would be left with no chart, so the app waits
// for it to go and then starts one. Only a chart that was an app's says so: one in a terminal or a
// job's says whose it is, and is opened as it always was (a job's comes back by itself). Once it has
// said so (`stopping`), an ask nothing answers is most likely it going, so that's waited out too.
export const waitsOut = (a: KeepAnswer, stopping = false): boolean => "refused" in a ? a.closing : stopping && "down" in a;
export const STILL_STOPPING = {
  line: "Waiting for the star chart to finish stopping…",
  detail: "It's still stopping its outposts from before. A new one starts here once it has.",
};

// The app asks as it opens, and a miss then isn't the end of it: an app left open beside a chart
// that has nobody would have the chart saying "Open Outpost" to someone who has. So while its
// windows are on a chart that isn't its own it asks again, each time it looks at the chart
// (main.ts watchChart): for as long as the chart says "not now" (its app is still open, it's
// closing), and a few times when nothing that holds the key answered (it was busy; or it's another
// checkout's chart, which is then left in peace). Never again of one that says it isn't an app's.
// missed: how many times in a row nothing answered. A chart that went and came back is asked afresh.
// sure: the chart had said it's closing (waitsOut) and its page still says it's this checkout's, so
// it's asked until it answers or has gone, however many it misses. Anything less sure on the port
// has its few times and no more, or it might be waited on for ever.
export const ASK_TRIES = 3;
export function asksAgain(a: KeepAnswer, missed: number, sure = false): boolean {
  if ("kept" in a) return false;
  if ("refused" in a) return !a.never;
  return sure || missed < ASK_TRIES;
}

// Tell a chart the app took over to stop (SIGTERM, as the app quits), only while the answer is
// open: once it has closed the chart has gone, and its pid may be anything's. Whether it was told.
export function stopKept(k: Kept, kill: (pid: number, signal: "SIGTERM") => unknown = (pid, sig) => process.kill(pid, sig)): boolean {
  if (!k.open()) return false;
  try { kill(k.pid, "SIGTERM"); return true; } catch { return false; }
}

// The app's own chart while it's up, for a quit to stop: the one it started, told as its child, or
// the one it took over, told by the pid it gave while its answer is open. tell: whether it could be
// told. drop: let go of it. (One the app started is let go of by the app going: the chart reads the
// end of its input, which changes nothing for one already stopping, and what it still prints is lost.)
export type Own = { up: () => boolean; tell: () => boolean; drop: () => void };
type Started = Pick<ChildProcess, "exitCode" | "signalCode" | "kill">;
export function ownToStop(started: Started | null, held: Kept | null): Own | null {
  if (started) {
    const up = () => started.exitCode === null && started.signalCode === null;
    return up() ? { up, tell: () => started.kill("SIGTERM"), drop: () => {} } : null;
  }
  return held?.open() ? { up: held.open, tell: () => stopKept(held), drop: held.drop } : null;
}

// How long a quit waits for the chart to stop its outposts before it goes ahead without it.
export const STOP_WAIT = 20_000;

// Stop it as the app quits, the same way whichever it is. It's told once and never killed: a chart
// killed leaves the outposts it started running with nothing over them. One that's still up after
// `wait`, or that couldn't be told at all (its process isn't one this app may signal, or has just
// gone), is let go of, and `without` is called for the app to quit without it: a chart that was told
// goes on stopping its outposts, and ends, by itself.
export function stopOwn(own: Own, wait: number, without: (why: "slow" | "untold") => void): void {
  const leave = (why: "slow" | "untold") => { own.drop(); without(why); };
  if (own.tell()) setTimeout(() => { if (own.up()) leave("slow"); }, wait).unref();
  else setImmediate(() => leave("untold")); // (not from inside the quit that's asking)
}

// Ask the chart on this machine's port to be kept by this process, proving the key. Resolves once
// the chart has said yes (the answer then stays open, and `ended` is called when it closes, with
// whether the chart said it was restarting), said no, or shown it isn't this checkout's chart.
export function keepChart(o: { port: number; key: string; header: string; timeoutMs?: number; ended: (how: { restarting: boolean }) => void }): Promise<KeepAnswer> {
  const host = `localhost:${o.port}`;
  const { proof, sealKey } = proofFor(o.key, { method: "POST", path: KEEP_PATH, host, body: "{}" });
  return new Promise((done) => {
    let settled = false, open = false, restarting = false;
    const settle = (a: KeepAnswer) => { if (settled) return; settled = true; clearTimeout(timer); done(a); };
    const req = http.request({
      host: "127.0.0.1", port: o.port, method: "POST", path: KEEP_PATH, agent: false,
      headers: { host, [o.header]: proof, "content-type": "application/json", "content-length": 2 },
    }, (res) => {
      let text = "";
      const over = () => {
        if (open) { open = false; o.ended({ restarting }); return; }
        // Closed without a yes: a no (sealed, whole), or something that isn't this checkout's chart.
        let raw: unknown = null;
        try { raw = JSON.parse(text); } catch { /* not ours */ }
        const said = unseal(sealKey, raw);
        const no = said?.body as { error?: unknown; never?: unknown } | null;
        // (A chart from before it took this ask answers 404: asked again once it's a newer one.)
        settle(said ? { refused: typeof no?.error === "string" ? no.error : `The star chart answered ${said.status}.`, never: no?.never === true, closing: no?.error === IS_CLOSING } : { down: true });
      };
      res.setEncoding("utf8");
      res.on("data", (d: string) => {
        text += d;
        if (text.length > 100_000) return void res.destroy();
        if (res.statusCode !== 200) return;
        for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n")) {
          const line = text.slice(0, at); text = text.slice(at + 1);
          let raw: unknown = null;
          try { raw = JSON.parse(line); } catch { /* not ours */ }
          const said = keepLineIn(unseal(sealKey, raw)?.body);
          if (!said) continue;
          if ("restarting" in said) { restarting = true; continue; }
          if (open || settled) continue;
          open = true;
          settle({ kept: { pid: said.kept, open: () => open, drop: () => req.destroy() } });
        }
      });
      res.on("end", over);
      res.on("close", over);
      res.on("error", () => {});
    });
    // Until the chart has answered, it gets only so long; after that the answer may sit for days.
    const timer = setTimeout(() => { if (!settled) { settle({ down: true }); req.destroy(); } }, o.timeoutMs ?? 3_000);
    req.on("error", () => { if (open) { open = false; o.ended({ restarting }); } else settle({ down: true }); });
    req.end("{}");
  });
}
