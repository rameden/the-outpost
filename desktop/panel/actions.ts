// What the panel's buttons do (desktop/panel/main.ts carries them out), and what each says while
// it goes. The app is every Outpost job the panel shows (state.ts) but the tunnel: stopping
// Outpost leaves the way in from elsewhere up, so it can be started again from afar. A job's own row starts, stops or restarts
// that job alone, the tunnel included.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/actions.test.ts).

import type { UpdateStatus } from "../../src/services/outposts/update.service.ts";
import type { Outpost, Unit } from "./state.ts";

export type Verb = "start" | "stop" | "restart";
export type Action =
  | Verb
  | "checkout" | "pull" | "pull-restart"
  | "open-chart" | "show-log" | "panel" | "quit"
  | `unit:${Verb}:${string}`;

const VERBS: readonly string[] = ["start", "stop", "restart"];
const PLAIN: readonly string[] = [...VERBS, "checkout", "pull", "pull-restart", "open-chart", "show-log", "panel", "quit"];

export const ACT_CHANNEL = "outpost-panel:act";
export const STATE_CHANNEL = "outpost-panel:state";
export const SIZE_CHANNEL = "outpost-panel:size";

// Only what the page may ask for: a plain action, or a verb on one of this machine's jobs.
export function actionFrom(raw: unknown, units: Unit[]): Action | null {
  if (typeof raw !== "string") return null;
  if (PLAIN.includes(raw)) return raw as Action;
  const m = /^unit:(start|stop|restart):(.+)$/.exec(raw);
  return m && units.some((u) => u.id === m[2]) ? (raw as Action) : null;
}

export const appUnits = (units: Unit[]) => units.filter((u) => u.role !== "tunnel");

// The systemctl arguments for a verb on some jobs.
export const systemctlArgs = (verb: Verb, ids: string[]) => ["--user", verb, ...ids];

// Said while it goes, and on the indicator.
export function doingLine(a: Action): string {
  if (a.startsWith("unit:")) {
    const [, verb, id] = a.split(":");
    return `${verb === "start" ? "Starting" : verb === "stop" ? "Stopping" : "Restarting"} ${id.replace(/\.service$/, "").split(".").pop()}…`;
  }
  return ({ start: "Starting Outpost…", stop: "Stopping Outpost…", restart: "Restarting Outpost…", checkout: "Checking out main…", pull: "Pulling…", "pull-restart": "Pulling…" } as Record<string, string>)[a] ?? "";
}

// Why main can't be checked out from here, or null when it can.
export function checkoutRefusal(code: UpdateStatus | null): string | null {
  if (!code) return "The checkout can't be read.";
  if (code.branch === "main") return "Already on main.";
  return null;
}

// Why a pull can't go now, or null when it can. (The chart, or the updater, says more if it fails.)
export function pullRefusal(code: UpdateStatus | null): string | null {
  if (!code) return "The checkout can't be read.";
  if (code.branch !== "main") return `On ${code.branch || "no branch"}: check out main first.`;
  if (code.blocked) return code.blocked;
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
