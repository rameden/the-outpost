// Remote mode: the star chart lives on another machine and reaches this one through a tunnel
// (an `ssh -L 4700:127.0.0.1:4700 …` kept up in the background), so the chart's port here is a
// window onto that machine's outposts. With it on, the app never starts a chart of its own: one
// started while the tunnel is down would take the port, the tunnel couldn't bind when it came
// back, and you'd be looking at this machine's outposts without knowing it. It waits instead.
//
// It's kept in remote.json in the app's own folder (beside windows.json), since Outpost.app opened
// from Finder gets no environment to be told in: Outpost → Star Chart on Another Machine turns it
// on and off, and "machine" (written by hand) names the machine for the waiting window.
//
//   { "remote": true, "machine": "OP-NUC" }
//
// Nothing here imports Electron, so `node --test` runs it (desktop/remote.test.ts). main.ts reads
// and writes the file, and does what chartPlan() and afterCheck() say.

export type Remote = { on: boolean; machine?: string };

export const LOCAL: Remote = { on: false };

// How often the chart's port is tried while waiting for it, and while watching it once it's open.
export const WAIT_EVERY = 2_000;
export const WATCH_EVERY = 3_000;

// The longest machine name the waiting window shows; past that it's cut short.
const LONGEST_NAME = 40;

// The file as kept. Missing, cut short or not what was written: remote mode is off, as it was
// before there was such a thing.
export function readRemote(text: string): Remote {
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { return LOCAL; }
  if (!raw || typeof raw !== "object") return LOCAL;
  const r = raw as { remote?: unknown; machine?: unknown };
  const machine = typeof r.machine === "string" ? r.machine.trim().slice(0, LONGEST_NAME) : "";
  return { on: r.remote === true, ...(machine ? { machine } : {}) };
}

// The file to write. The machine's name is kept when remote mode is turned off, so turning it on
// again needs no writing by hand.
export const remoteText = (r: Remote) => `${JSON.stringify({ remote: r.on, ...(r.machine ? { machine: r.machine } : {}) }, null, 2)}\n`;

// What to do about the chart, given whether it's up: open a window on it, start one here, or wait
// for it to come through the tunnel. In remote mode "up" is the chart answering, not only its port
// taking a connection: the tunnel holds this machine's end of the port whether or not anything
// answers at the other.
export type ChartPlan = "open" | "start" | "wait";
export function chartPlan(remote: Remote, up: boolean): ChartPlan {
  if (up) return "open";
  return remote.on ? "wait" : "start";
}

// The line under the mark while the app waits.
export const waitingLine = (r: Remote) => `Waiting for the star chart${r.machine ? ` on ${r.machine}` : ""}…`;

// The chart's port going away and coming back while its windows are open (the tunnel dropped and
// was made again). When it's back, the windows whose page didn't load are loaded again.
export type Change = "lost" | "back" | null;
export function afterCheck(wasUp: boolean, up: boolean): Change {
  if (wasUp === up) return null;
  return up ? "back" : "lost";
}
