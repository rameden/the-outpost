// What a smoke run stands on: a star chart and an outpost of its own, made in a temp folder and
// gone when the run ends, however it ends.
//
// Nothing here is a stand-in for the product. The chart is the one `npm start` runs (startHub in
// scripts/launch.ts), the outpost is made the way `npm run outpost -- new` makes one and started
// by that chart, the way its page's Launch does, and everything asked of either goes over HTTP and
// the event stream, as the page asks it. What is the run's own is where they live: the outposts'
// folder (OUTPOSTS_DIR) and the chart's key are in the temp folder, the chart and the outpost take
// free ports, and secrets go to a file there, never the keychain. So an outpost already running on
// this machine is neither read nor written, and nothing is left in ~/Outposts.
//
// Clean-up is done three ways, so that none of them has to be the one that works:
//   - close() stops the outpost and the chart and removes the folder (run in a finally);
//   - Ctrl-C and `kill` do the same before the process goes (smoke.ts);
//   - a small watcher process holds the other end of a pipe, and when this process is gone without
//     having closed (killed outright, a crash) it stops whatever the folder's door notes name and
//     removes the folder.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// One thing the server sent on its event stream (src/services/run/events.service.ts), and which start of the outpost sent it.
export type Seen = { type: string; seq: number; expeditionId?: string; boot: number; [more: string]: unknown };
export type Ask = { id: string; kind: string; title: string; body: string };
export type Answer<T = any> = { status: number; body: T };

export class SmokeFailure extends Error {}

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise<number>((ok, no) => {
  const s = createServer();
  s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
export const listening = (port: number) => new Promise<boolean>((done) => {
  const s = createConnection({ host: "127.0.0.1", port });
  s.setTimeout(400);
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.once("timeout", () => { s.destroy(); done(false); });
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The watcher: when its input ends (this process is gone), whatever the door notes in the outposts'
// folder name is stopped, and the temp folder removed. After a clean close it finds nothing to do.
const WATCHER = `
const fs = require("node:fs"), path = require("node:path");
const [tmp, home, parent] = process.argv.slice(1);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pids = () => { try { return fs.readdirSync(path.join(home, ".doors")).flatMap((n) => { try { const p = JSON.parse(fs.readFileSync(path.join(home, ".doors", n), "utf8")).pid; return Number.isInteger(p) && p !== Number(parent) && alive(p) ? [p] : []; } catch { return []; } }); } catch { return []; } };
const tidy = async () => {
  for (const p of pids()) { try { process.kill(p, "SIGTERM"); } catch {} }
  for (let i = 0; i < 40 && pids().length; i++) await new Promise((ok) => setTimeout(ok, 250));
  for (const p of pids()) { try { process.kill(p, "SIGKILL"); } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  process.exit(0);
};
process.stdin.on("end", tidy); process.stdin.on("error", tidy); process.stdin.resume();
`;

export type Options = {
  name?: string;                       // the outpost's name (one of its own is made up otherwise)
  env?: Record<string, string>;        // more for the outpost's server (the model's address, say)
  log?: (line: string) => void;        // what the chart and the outpost print, as it comes
  patience?: number;                   // every wait is this many times longer (a real model takes its time)
};

export type Throwaway = Awaited<ReturnType<typeof makeThrowaway>>;

// A chart and an outpost, made but not started: the chart is listening and signed in to, and the
// outpost is on its list, stopped.
export async function makeThrowaway(o: Options = {}) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-smoke-")));
  const home = join(tmp, "outposts");
  mkdirSync(home, { recursive: true });
  const watcher = spawn(process.execPath, ["-e", WATCHER, tmp, home, String(process.pid)], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
  watcher.stdin!.on("error", () => {});
  watcher.unref();

  // The outposts' folder is read from the environment each time it's asked for, here and in the
  // outpost's own server (which is started with this process's environment).
  const before = { ...process.env };
  Object.assign(process.env, {
    OUTPOSTS_DIR: home,
    OUTPOST_SECRETS: "file",   // secrets in the outpost's own folder, never the keychain
    CAMP_SEMANTIC: "off",      // no embedding model is fetched for an outpost that lives a minute
    CAMP_NOTIFY: "off",        // its jobs' reports don't reach your screen
    ...o.env,
  });
  // Settings from the shell this was started in that would change what the run is: LAN mode, plans that skip approval.
  for (const k of ["CAMP_LAN", "OUTPOST_LAN", "HUB_LAN", "CAMP_HOST", "OUTPOST_HOST", "CAMP_NAMES", "OUTPOST_NAMES", "CAMP_APPROVE_PLANS", "OUTPOST_APPROVE_PLANS", "CAMP_PORT", "OUTPOST_PORT", "CAMP_UI_PORT"]) delete process.env[k];

  const patience = o.patience ?? 1;
  const said: string[] = [];
  const log = (line: string) => { said.push(line); if (said.length > 400) said.shift(); o.log?.(line); };

  const { create } = await import("../../scripts/outpost.ts");
  const { startHub } = await import("../../scripts/launch.ts");

  const name = o.name ?? `Smoke ${Math.random().toString(36).slice(2, 6)}`;
  const place = create(name, await freePort(), "A throwaway outpost for the smoke run. Safe to delete.");
  const id = place.dir.split("/").pop()!;

  const hub = startHub({ port: 0, mode: "src", root: join(tmp, "chart"), log, lan: {} });
  const chartUrl = (await hub.listen()).replace("localhost", "127.0.0.1").replace(/\/$/, "");
  const chartPort = Number(new URL(chartUrl).port);

  let chartKey = "";
  let token = "";
  let boot = 0;
  let stream: AbortController | null = null;
  let hello: { running?: string[]; missed?: unknown } | null = null; // what the event stream opened with, the last time it was opened
  const events: Seen[] = [];
  const had = new Set<string>();
  const base = `http://127.0.0.1:${place.port}`;
  let closed = false;

  const json = async (r: Response): Promise<Answer> => {
    const text = await r.text();
    try { return { status: r.status, body: text ? JSON.parse(text) : null }; } catch { return { status: r.status, body: text }; }
  };

  // ---------- The chart, asked the way its page asks ----------
  const chart = {
    url: chartUrl,
    port: chartPort,
    // The page's sign-in: the one-time link whoever started the chart hands its browser, traded for the key.
    async signIn(): Promise<Answer> {
      const code = hub.signInLink().split("#k=")[1];
      const a = await json(await fetch(`${chartUrl}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }));
      if (a.status === 200) chartKey = String(a.body.key);
      return a;
    },
    // The key signIn() was given (the perf run puts it in its browser's storage, as the chart's page keeps it).
    get key() { return chartKey; },
    get: async (path: string) => json(await fetch(chartUrl + path, { headers: { "x-hub-token": chartKey } })),
    post: async (path: string, body: object = {}) => json(await fetch(chartUrl + path, { method: "POST", headers: { "x-hub-token": chartKey, "content-type": "application/json" }, body: JSON.stringify(body) })),
    // This outpost's line on the chart.
    async entry(): Promise<{ id: string; name: string; port: number; dir: string; running: boolean; ours: boolean } | undefined> {
      return ((await chart.get("/api/outposts")).body?.outposts ?? []).find((x: { id: string }) => x.id === id);
    },
  };

  // ---------- The outpost, asked the way its page asks ----------
  const readStream = async (res: Response, mine: number) => {
    const reader = res.body!.getReader();
    const text = new TextDecoder();
    let pending = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += text.decode(value, { stream: true });
        const blocks = pending.split("\n\n");
        pending = blocks.pop() ?? "";
        for (const b of blocks) {
          const data = b.split("\n").find((l) => l.startsWith("data: "));
          if (data && /^event: hello$/m.test(b)) { try { hello = JSON.parse(data.slice(6)); } catch { /* not one this reads */ } }
          if (!data || /^event: (hello|ping|replay_done)$/m.test(b)) continue;
          let e: Seen;
          try { e = { ...JSON.parse(data.slice(6)), boot: mine }; } catch { continue; }
          // A new stream opens with a replay of what the outpost still holds (after a restart, read
          // back from its feed on disk): the page starts its feed over from that, and this list
          // keeps what it has. Numbers alone don't say which is which (a restarted outpost counts
          // on from the last event it saved, which may not be the last it sent), so the time it
          // was sent goes with the number.
          const key = `${e.seq}|${e.time}|${e.type}`;
          if (had.has(key)) continue;
          had.add(key);
          events.push(e);
        }
      }
    } catch { /* the stream was closed: by us, or by the outpost stopping */ }
  };

  const outpost = {
    id, name, port: place.port, dir: place.dir, base,
    events,
    // How many times it has been started: events carry the start that sent them.
    get boot() { return boot; },
    get token() { return token; },
    // Launch on the chart, then the sign-in link it answers with, then the event stream: what the page does on Launch.
    async launch(): Promise<Answer> {
      if (await listening(place.port)) throw new SmokeFailure(`something else is already on port ${place.port}, which was free when the outpost was made`);
      const a = await chart.post("/api/launch", { id });
      if (a.status !== 200) return a;
      const code = String(a.body.url ?? "").split("#k=")[1] ?? "";
      const login = await json(await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }));
      if (login.status !== 200) return { status: login.status, body: { ...login.body, url: a.body.url } };
      token = String(login.body.token);
      boot++;
      stream?.abort();
      stream = new AbortController();
      const res = await fetch(`${base}/events`, { headers: { "x-camp-token": token }, signal: stream.signal });
      if (res.status !== 200) return { status: res.status, body: { error: "the event stream didn't open" } };
      void readStream(res, boot);
      return { status: 200, body: { url: a.body.url } };
    },
    get: async (path: string) => json(await fetch(base + path, { headers: { "x-camp-token": token } })),
    post: async (path: string, body: object = {}) => json(await fetch(base + path, { method: "POST", headers: { "x-camp-token": token, "content-type": "application/json" }, body: JSON.stringify(body) })),
    state: async () => (await outpost.get("/api/state?full=0")).body as { running: { id: string; task: string }[]; queued: { id: string }[]; cutOff?: { id: string }[]; asks: Ask[] },
    // A file in the outpost's folder, or null when there's none.
    read(rel: string): string | null { try { return readFileSync(join(place.dir, rel), "utf8"); } catch { return null; } },
    lines(rel: string): any[] { return (outpost.read(rel) ?? "").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); },
    list(rel: string): string[] { try { return readdirSync(join(place.dir, rel)); } catch { return []; } },
    // The process the outpost's door note names (it leaves one as it starts), if that is still running.
    pid(): number | null {
      try { const p = JSON.parse(readFileSync(join(home, ".doors", `${place.port}.json`), "utf8")).pid; return Number.isInteger(p) && alive(p) ? p : null; } catch { return null; }
    },
    // The page's connection dropped: its event stream is closed, and nothing else changes.
    drop() { stream?.abort(); stream = null; },
    // And brought back, as the page brings it back: a new stream, saying how far the old one had
    // got (?since=). The outpost replays what it holds, and what this list already has is skipped.
    // Answers with what the stream opened with (the runs still going).
    async reconnect(): Promise<Answer<{ running?: string[]; missed?: unknown; since: number }>> {
      stream?.abort();
      stream = new AbortController();
      hello = null;
      const since = events.filter((e) => e.boot === boot).at(-1)?.seq ?? 0;
      const res = await fetch(`${base}/events?since=${since}`, { headers: { "x-camp-token": token }, signal: stream.signal });
      if (res.status !== 200) return { status: res.status, body: { since } };
      void readStream(res, boot);
      for (let i = 0; i < 100 && !hello; i++) await wait(20);
      return { status: hello ? 200 : 504, body: { ...(hello ?? {}), since } };
    },
    // Stopped on the chart, as its page's Stop does: the chart ends the outpost's server and answers when it has gone.
    async stop(): Promise<Answer> {
      stream?.abort(); stream = null;
      return chart.post("/api/stop", { id });
    },
  };

  // Waits for something to be true, looking every few milliseconds. What it's told it waits for is what a failure says.
  async function until<T>(what: string, look: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 30_000): Promise<T> {
    for (const end = Date.now() + ms * patience; ;) {
      const got = await look();
      if (got) return got;
      if (Date.now() > end) throw new SmokeFailure(`waited ${Math.round((ms * patience) / 1000)}s for ${what}`);
      await wait(40);
    }
  }
  // The first event (from `after` on, by its place in the list) that fits.
  const event = (what: string, fits: (e: Seen) => boolean, after = 0, ms?: number) => until(what, () => events.slice(after).find(fits), ms);

  // Everything stopped and removed. Safe to call twice, and after a failure anywhere above.
  const pids = new Set<number>();
  async function close(keep = false): Promise<{ left: string[] }> {
    if (closed) return { left: [] };
    closed = true;
    const pid = outpost.pid();
    if (pid) pids.add(pid);
    stream?.abort();
    await hub.close().catch(() => {});
    // The chart stops what it started (SIGTERM, then SIGKILL after 8s). Anything it didn't get to:
    for (const p of pids) if (alive(p)) { try { process.kill(p, "SIGKILL"); } catch { /* gone */ } }
    for (let i = 0; i < 50 && ((await listening(place.port)) || (await listening(chartPort)) || [...pids].some(alive)); i++) await wait(100);
    const left: string[] = [];
    if (await listening(place.port)) left.push(`the outpost's port ${place.port} still answers`);
    if (await listening(chartPort)) left.push(`the chart's port ${chartPort} still answers`);
    for (const p of pids) if (alive(p)) left.push(`process ${p} is still running`);
    if (!keep) {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      if (existsSync(tmp)) left.push(`${tmp} is still there`);
    }
    // The watcher finds nothing left to do; told to keep the folder, it isn't given the chance to remove it.
    if (keep) watcher.kill("SIGKILL"); else watcher.stdin!.end();
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
    return { left };
  }

  return {
    tmp, home, chart, outpost, until, event, close,
    notePid: (pid: number | null) => { if (pid) pids.add(pid); },
    // The last things the chart and the outpost printed, for a failure's report.
    said: (n = 25) => said.slice(-n),
    watcherPid: watcher.pid ?? null,
  };
}
