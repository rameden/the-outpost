// Remote mode: the star chart lives on another machine and reaches this one through an SSH
// tunnel, so the chart's port here is a window onto that machine's outposts. With it on, the app
// never starts a chart of its own: one started while the tunnel is down would take the port, the
// tunnel couldn't bind when it came back, and you'd be looking at this machine's outposts without
// knowing it. It waits instead.
//
// The tunnel is the app's: given "tunnel", an alias in ~/.ssh/config whose LocalForward lines carry
// the chart's and the outposts' ports, the app runs `ssh -N <alias>` while it's open (keeping it up,
// and starting it again a little later each time it goes) and stops it when it quits. Something
// already answering on the chart's port as the app opens (a tunnel started by hand) is used as it
// is, with no second one, unless it's this checkout's own chart: that's told by the id its page
// carries (sessions.ts whoseChart), and is waited out. Without "tunnel" the app only waits, for a
// tunnel kept up some other way.
//
// It's kept in remote.json in the app's own folder (beside windows.json), since Outpost.app opened
// from Finder gets no environment to be told in: Outpost → Star Chart on Another Machine turns it
// on and off; "machine" names the machine for the waiting window and "tunnel" is the alias, both
// written by hand.
//
//   { "remote": true, "machine": "OP-NUC", "tunnel": "op-nuc-pages" }
//
// Nothing here imports Electron, so `node --test` runs it (desktop/remote.test.ts). main.ts reads
// and writes the file, and does what chartPlan() and afterCheck() say.

export type Remote = { on: boolean; machine?: string; tunnel?: string };

export const LOCAL: Remote = { on: false };

// How often the chart's port is tried while waiting for it, and while watching it once it's open.
export const WAIT_EVERY = 2_000;
export const WATCH_EVERY = 3_000;

// The longest machine name the app shows; past that it's cut short. Only what's shown: the name is
// kept whole, since it also says which machine's storage the pages have (sessions.ts).
const LONGEST_NAME = 40;
const named = (r: Remote) => (r.machine && r.machine.length > LONGEST_NAME ? `${r.machine.slice(0, LONGEST_NAME - 1)}…` : r.machine);

// An ssh alias, as ssh would take it from the command line: a host name's letters, nothing that
// could be read as one of its options (a leading "-") or as a user or a port.
const ALIAS = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

// The file as kept. Missing, cut short or not what was written: remote mode is off, as it was
// before there was such a thing.
export function readRemote(text: string): Remote {
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { return LOCAL; }
  if (!raw || typeof raw !== "object") return LOCAL;
  const r = raw as { remote?: unknown; machine?: unknown; tunnel?: unknown };
  const machine = typeof r.machine === "string" ? r.machine.trim() : "";
  const tunnel = typeof r.tunnel === "string" && ALIAS.test(r.tunnel.trim()) ? r.tunnel.trim() : "";
  return { on: r.remote === true, ...(machine ? { machine } : {}), ...(tunnel ? { tunnel } : {}) };
}

// The file to write. The machine's name and the tunnel are kept when remote mode is turned off, so
// turning it on again needs no writing by hand.
export const remoteText = (r: Remote) => `${JSON.stringify({ remote: r.on, ...(r.machine ? { machine: r.machine } : {}), ...(r.tunnel ? { tunnel: r.tunnel } : {}) }, null, 2)}\n`;

// What's on the chart's port: nothing; something that takes a connection and doesn't answer ("mute":
// a tunnel holds this machine's end of the port whether or not anything answers at the other); this
// checkout's own chart; one that isn't (another machine's, or another checkout's); or something
// that answers without saying which it is ("unknown": a chart from before they did, or one whose
// page isn't built). sessions.ts, whoseChart, tells the last three apart.
export type Found = "nothing" | "mute" | "ours" | "theirs" | "unknown";

// What to do about it: open a window on it, start a chart here, or wait. In remote mode this
// checkout's own chart is never opened, and with it off one that isn't this checkout's never is: its
// pages would have the wrong machine's storage (sessions.ts). The app waits for the port instead,
// and says so (heldBy). One that doesn't say which it is goes by the setting.
export type ChartPlan = "open" | "start" | "wait";
export function chartPlan(remote: Remote, found: Found): ChartPlan {
  if (found === "nothing") return remote.on ? "wait" : "start";
  if (found === "mute" || found === (remote.on ? "ours" : "theirs")) return "wait";
  return "open";
}

// The line under the mark while the app waits: contacting the machine through its tunnel, or (with
// no tunnel of the app's) waiting for the chart to come through one.
export const waitingLine = (r: Remote) =>
  r.tunnel ? `Contacting ${r.machine ? `${named(r)} (ssh ${r.tunnel})` : `ssh ${r.tunnel}`}…` : `Waiting for the star chart${r.machine ? ` on ${named(r)}` : ""}…`;

// The line and the smaller one under it while the app waits for something to let go of the chart's
// port: the wrong chart, or (remote mode off) something that doesn't answer. Null when that isn't
// what it's waiting for.
export function heldBy(r: Remote, found: Found, port: number): { line: string; detail: string } | null {
  if (r.on) {
    return found !== "ours" ? null : {
      line: "Waiting for this machine's own star chart to stop…",
      detail: `It has port ${port}, which the one ${r.machine ? `on ${named(r)}` : "on the other machine"} needs. Stop it where it was started, or turn off Star Chart on Another Machine to open it.`,
    };
  }
  if (found === "theirs") {
    return {
      line: `Waiting for port ${port}…`,
      detail: "The star chart there isn't this checkout's: a tunnel to another machine, or another checkout's. Stop it, or turn on Star Chart on Another Machine to open it.",
    };
  }
  return found !== "mute" ? null : {
    line: `Waiting for port ${port}…`,
    detail: "Something has it and isn't answering: a tunnel whose other end is away, perhaps. The star chart starts here once it's free.",
  };
}

// What the app says once a remote chart is open: on the waiting page as it hands over, and after
// the chart's own title in its window's title bar.
export const OFF_WORLD = "Star Chart loaded from off world";
export const offWorldTitle = (title: string) => (title.trim() ? `${title.trim()} · ${OFF_WORLD}` : OFF_WORLD);

// Each page asks this as it opens (desktop/preload.ts), and main.ts answers whether the chart it
// came from is another machine's. If so, the preload marks the page (data-off-world on its root,
// read by ui/src/hooks/useOffWorld.ts) so its header can name the machine: through the tunnel its
// address is localhost, as this machine's own would be.
export const OFF_WORLD_CHANNEL = "outpost:off-world";

// What to say after remote mode is turned on or off (r is as it is now), when the change waits for
// the next start, so the box can offer to restart now; null when there's nothing to wait for.
// While the app waits for the chart there's nothing to say: the wait goes on by the new setting
// (main.ts findChart).
// Turned on with the app's own chart up, that chart stays until the app starts again; turned off
// with the windows on another machine's chart, they stay on it until then. A chart or a tunnel the
// app didn't start goes on having the port after a restart, so there it has to be stopped first,
// and `restart` is false: Later is the button to have ready, not Restart Now.
// `open` is what was found on the port when its chart was opened there (null: none open yet, or the
// app started it), and `ownTunnel` whether the tunnel is the app's.
export type AppState = { waiting: boolean; ownChart: boolean; fromAfar: boolean; open: Found | null; ownTunnel: boolean };
export function afterToggle(r: Remote, now: AppState): { message: string; detail: string; restart: boolean } | null {
  if (now.waiting) return null;
  const there = r.machine ? `on ${named(r)}` : "on the other machine";
  if (r.on && now.ownChart) {
    return {
      message: "Remote mode is on from the next start",
      detail: `The star chart this app started stays up until Outpost starts again. Restart now to stop it and open the star chart ${there} instead.`,
      restart: true,
    };
  }
  if (r.on && now.open && !now.fromAfar) {
    return {
      message: "Remote mode is on from the next start",
      detail: now.open === "ours"
        ? `The star chart open now is this machine's own, and Outpost didn't start it, so it stays up when Outpost restarts. Stop it where it was started, then restart to open the star chart ${there}.`
        : `The star chart open now was already running when Outpost opened, and doesn't say whose it is. If it's this machine's own, stop it first. Then restart to open the star chart ${there}.`,
      restart: false,
    };
  }
  if (!r.on && now.fromAfar) {
    return {
      message: "Remote mode is off from the next start",
      detail: `The windows stay on the star chart ${there} until Outpost starts again. ${now.ownTunnel ? "Restart now to start one on this machine instead." : "Outpost didn't start the tunnel to it, which has the port this machine's own needs: stop that, then restart to start one here."}`,
      restart: now.ownTunnel,
    };
  }
  return null;
}

// ---------- The tunnel ----------

// Whether the app runs the tunnel: in remote mode with an alias, while the chart doesn't answer.
export const wantsTunnel = (r: Remote, up: boolean) => r.on && !!r.tunnel && !up;

// The ssh command line. BatchMode: never a prompt (there's no one to answer it), so a key that
// isn't loaded fails at once and says so. ExitOnForwardFailure: a port another tunnel holds is a
// failure, not a tunnel that forwards nothing. ServerAlive: a machine gone quiet (asleep, out of
// reach) is given up on within a minute and a half, and the tunnel started again.
export const SSH = "/usr/bin/ssh";
export const tunnelArgs = (alias: string) => [
  "-N", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=3", "-o", "ExitOnForwardFailure=yes", alias,
];

// How long to wait before starting the tunnel again, after it has gone `failures` times running:
// 2s, 4s, 8s, 16s, then every 30s.
export const retryAfter = (failures: number) => Math.min(30_000, 2_000 * 2 ** Math.max(0, failures - 1));
// A tunnel that stayed up this long wasn't failing: the count starts again.
export const STAYED_UP = 30_000;

// Whether ssh says it couldn't listen on one of the ports. That isn't always the end of it: a
// LocalForward on "localhost" listens on both 127.0.0.1 and ::1, and ssh counts the forward as made
// if either one works (ExitOnForwardFailure or not), leaving a tunnel the chart can't be reached
// through at 127.0.0.1. So the app stops it, and it's started again once the port is free.
export const forwardFailed = (line: string) => /Address already in use|cannot listen to port|Could not request local forwarding/i.test(line);

// A line ssh printed, said plainly for the waiting window (and kept as it was in the log), or
// nothing for the lines that are only talk. Long ones are cut short to fit the window.
const LONGEST_TROUBLE = 160;
export function troubleLine(line: string, r: Remote): string | null {
  const said = line.trim();
  if (!said || /^(Warning: Permanently added|debug\d?:|Authenticated to|Transferred:|Bytes per second)/.test(said)) return null;
  const where = named(r) ?? r.tunnel ?? "the other machine";
  if (forwardFailed(said)) return "Another tunnel already holds the star chart's port here. Stop it, or quit Outpost and use that one.";
  if (/Permission denied|Too many authentication failures|no such identity/i.test(said)) return `${where} refused the key. Is it loaded (ssh-add)?`;
  if (/Could not resolve hostname|Name or service not known|nodename nor servname/i.test(said)) return `No such host for ${r.tunnel ? `ssh ${r.tunnel}` : "the tunnel"}: check ~/.ssh/config.`;
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(said)) return `${where}'s host key isn't the one known here: connect once by hand to check it.`;
  if (/open failed: connect failed/i.test(said)) return `Connected, but nothing answers there yet. Is the star chart running on ${where}?`;
  if (/Connection refused|timed out|No route to host|Network is unreachable|Host is down|Connection closed|Connection reset|Broken pipe|Timeout, server/i.test(said)) return `${where} isn't answering (asleep, or out of reach?). Trying again…`;
  return said.length > LONGEST_TROUBLE ? `${said.slice(0, LONGEST_TROUBLE - 1)}…` : said;
}

// The chart's port going away and coming back while its windows are open (the tunnel dropped and
// was made again). When it's back, the windows whose page didn't load are loaded again.
export type Change = "lost" | "back" | null;
export function afterCheck(wasUp: boolean, up: boolean): Change {
  if (wasUp === up) return null;
  return up ? "back" : "lost";
}
