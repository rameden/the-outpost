// What the panel's buttons do (desktop/panel/main.ts carries them out), and what each says while
// it goes. The app is every Outpost job the panel shows (state.ts). A job's own row starts, stops
// or restarts that job alone.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/actions.test.ts).

import type { UpdateStatus } from "../../src/services/outposts/update.service.ts";
import { CHECKOUT_UNDER_WORK, UPDATE_UNDER_WORK, goingLine, type Going } from "../../src/shared/going.ts";
import { roleOf, type PanelState, type Outpost, type Unit } from "./state.ts";

export type Verb = "start" | "stop" | "restart";
export type Action =
  | Verb
  | "checkout" | "pull" | "pull-restart" | "refresh"
  | "open-chart" | "show-log" | "panel" | "quit"
  | "confirm" | "cancel" // the answers to a question on the kiosk's screen (askingFor)
  | `unit:${Verb}:${string}`;

const VERBS: readonly string[] = ["start", "stop", "restart"];
const PLAIN: readonly string[] = [...VERBS, "checkout", "pull", "pull-restart", "refresh", "open-chart", "show-log", "panel", "quit", "confirm", "cancel"];

export const ACT_CHANNEL = "outpost-panel:act";
export const STATE_CHANNEL = "outpost-panel:state";
export const SIZE_CHANNEL = "outpost-panel:size";
export const PICTURE_CHANNEL = "outpost-panel:picture"; // the kiosk frame's picture, as a data: address, and its scene's name if it has one

// Only what the page may ask for: a plain action, or a verb on one of this machine's jobs.
export function actionFrom(raw: unknown, units: Unit[]): Action | null {
  if (typeof raw !== "string") return null;
  if (PLAIN.includes(raw)) return raw as Action;
  const m = /^unit:(start|stop|restart):(.+)$/.exec(raw);
  return m && units.some((u) => u.id === m[2]) ? (raw as Action) : null;
}

export const appUnits = (units: Unit[]) => units;

// The systemctl arguments for a verb on some jobs.
export const systemctlArgs = (verb: Verb, ids: string[]) => ["--user", verb, ...ids];

// Said while it goes, and on the indicator.
export function doingLine(a: Action): string {
  if (a.startsWith("unit:")) {
    const [, verb, id] = a.split(":");
    return `${verb === "start" ? "Starting" : verb === "stop" ? "Stopping" : "Restarting"} ${id.replace(/\.service$/, "").split(".").pop()}…`;
  }
  return ({ start: "Starting Outpost…", stop: "Stopping Outpost…", restart: "Restarting Outpost…", checkout: "Checking out main…", pull: "Pulling…", "pull-restart": "Pulling…", refresh: "Checking main…" } as Record<string, string>)[a] ?? "";
}

// What Refresh found when it looked at main just now: how far behind, or why it couldn't look.
export function refreshedLine(code: UpdateStatus | null): { ok: boolean; text: string } {
  if (!code) return { ok: false, text: "The checkout can't be read." };
  if (code.error) return { ok: false, text: `Couldn't fetch ${code.upstream || "main"}: ${code.error}` };
  if (code.unfinished) return { ok: false, text: code.unfinished };
  if (!code.behind) return { ok: true, text: `Up to date with ${code.upstream || "main"}.` };
  return { ok: true, text: `${code.behind} new ${code.behind === 1 ? "commit" : "commits"} on ${code.upstream || "main"}.` };
}

// Why main can't be checked out from here, or null when it can.
export function checkoutRefusal(code: UpdateStatus | null): string | null {
  if (!code) return "The checkout can't be read.";
  if (code.branch === "main") return "Already on main.";
  if (code.underway) return code.unfinished ?? "An update is under way.";
  return null;
}

// Why a pull can't go now, or null when it can. (The chart, or the updater, says more if it fails.)
export function pullRefusal(code: UpdateStatus | null): string | null {
  if (!code) return "The checkout can't be read.";
  if (code.branch !== "main") return `On ${code.branch || "no branch"}: check out main first.`;
  if (code.underway) return code.unfinished ?? "An update is under way.";
  if (code.blocked && !code.unfinished) return code.blocked; // (what an update left can be finished all the same)
  return null;
}

// What to ask before stopping or restarting while runs are going, or null when none are.
export function cutWarning(verb: "stop" | "restart", outposts: Outpost[]): { message: string; detail: string } | null {
  const busy = outposts.filter((o) => o.runs.length);
  if (!busy.length) return null;
  const n = busy.reduce((t, o) => t + o.runs.length, 0);
  const names = busy.map((o) => o.name);
  const where = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return {
    message: `${n === 1 ? "A run is" : `${n} runs are`} going in ${where}`,
    detail: `${verb === "stop" ? "Stopping" : "Restarting"} Outpost cuts ${n === 1 ? "it" : "them"} off. ${n === 1 ? "It stays" : "They stay"} on record: Resume picks ${n === 1 ? "it" : "each"} up where it stopped.`,
  };
}

// A question before an action goes: what's asked, why, and the word on the button that goes ahead.
// anyway: it names everything that's going (goingAsk), so a yes is the go-ahead to move the code under it.
export type Asking = { action: Action; message: string; detail: string; go: string; anyway?: true };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What to ask before an action, or null when it goes straight away. From the indicator, stopping
// or restarting Outpost asks only when it would cut runs off (cutWarning). On the kiosk's touch
// screen, where a tap can be a stray one, everything that stops something or changes the code asks
// every time: stop, restart, pull and restart, check out main, and stopping or restarting one job.
// going: what was found going just before pulling and restarting or checking out main, which both
// ask about it wherever they're asked for from. (A pull may have nothing to move, so it asks once
// it's refused.)
export function askingFor(a: Action, s: PanelState, kiosk: boolean, going: Going[] = []): Asking | null {
  const cutStop = cutWarning("stop", s.outposts), cutRestart = cutWarning("restart", s.outposts);
  const cut = (w: { message: string; detail: string } | null, go: string, plain: Omit<Asking, "action" | "go">): Asking | null =>
    w ? { action: a, ...w, go } : kiosk ? { action: a, ...plain, go } : null;
  if (a.startsWith("unit:")) {
    if (!kiosk) return null;
    const [, verb, id] = a.split(":") as [string, Verb, string];
    if (verb === "start") return null;
    const role = roleOf(id);
    const what = verb === "stop" ? "Stop" : "Restart";
    // A job's outposts run in its control group, so stopping the chart's job stops them too.
    const w = role === "chart" ? cutWarning(verb, s.outposts) : null;
    return { action: a, message: w?.message ?? `${what} ${role}?`, detail: w?.detail ?? (verb === "stop" ? `The ${role} job stops until it's started again.` : `The ${role} job stops and starts again.`), go: `${what} ${role}` };
  }
  switch (a) {
    case "stop": return cut(cutStop, "Stop Outpost", { message: "Stop Outpost?", detail: "The star chart and the outposts it started stop until Outpost is started again." });
    case "restart": return cut(cutRestart, "Restart Outpost", { message: "Restart Outpost?", detail: "The star chart is back in about 15 seconds, with the outposts it had started." });
    case "pull-restart": {
      if (going.length) return goingAsk(a, going);
      const n = s.code?.behind ?? 0;
      return cut(null, "Pull and restart", { message: "Pull and restart?", detail: n ? `Pulls ${plural(n, "commit")} into main, then restarts Outpost to run ${n === 1 ? "it" : "them"}.` : "Finishes the last update, then restarts Outpost to run it." });
    }
    case "checkout":
      if (going.length) return goingAsk(a, going);
      return kiosk ? { action: a, message: "Check out main?", detail: `The checkout goes from ${s.code?.branch || "where it is"} to main. Outpost runs what it runs now until it's restarted.`, go: "Check out main" } : null;
    default: return null;
  }
}

// What to ask before the code is moved under work that's going in an outpost: nothing has moved,
// and a yes goes ahead all the same. It names all of it, whatever the yes covers: the runs, the
// requests waiting, and the outposts where it can't be told.
export function goingAsk(a: "pull" | "pull-restart" | "checkout", going: Going[]): Asking {
  return {
    action: a, message: goingLine(going), anyway: true,
    ...(a === "pull" ? { detail: UPDATE_UNDER_WORK, go: "Pull anyway" }
      : a === "checkout" ? { detail: CHECKOUT_UNDER_WORK, go: "Check out anyway" }
      : { detail: "Pulling and restarting Outpost cuts off any run that's going. It stays on record: Resume picks it up where it stopped. Requests that are waiting start once Outpost is back.", go: "Pull and restart" }),
  };
}
