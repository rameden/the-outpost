// The system's Chrome, started on a profile of its own and driven over the DevTools protocol with
// Node's own WebSocket: no dependency, the way notes/hardening/baseline-scripts/cpusample.mjs does it.
// macOS and Linux only.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium",
];

export function findChrome(): string | null {
  const own = process.env.PERF_CHROME ?? process.env.CHROME_PATH;
  if (own) return existsSync(own) ? own : null;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

type Waiter = { ok: (v: any) => void; no: (e: Error) => void; method: string };
type Listener = (params: any, sessionId?: string) => void;

// One WebSocket to the browser; pages are reached through flat sessions on it (Target.attachToTarget).
export class Cdp {
  private ws: WebSocket;
  private id = 0;
  private waiting = new Map<number, Waiter>();
  private listeners = new Map<string, Set<Listener>>();
  readonly ready: Promise<void>;
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ready = new Promise((ok, no) => { this.ws.onopen = () => ok(); this.ws.onerror = () => no(new Error(`couldn't reach Chrome at ${url}`)); });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id !== undefined) {
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id);
        if (m.error) w.no(new Error(`${w.method}: ${m.error.message}`)); else w.ok(m.result);
        return;
      }
      for (const f of this.listeners.get(m.method) ?? []) f(m.params, m.sessionId);
    };
    this.ws.onclose = () => { for (const w of this.waiting.values()) w.no(new Error(`${w.method}: Chrome went away`)); this.waiting.clear(); };
  }
  send<T = any>(method: string, params: object = {}, sessionId?: string, ms = 60_000): Promise<T> {
    const id = ++this.id;
    return new Promise<T>((ok, no) => {
      const timer = setTimeout(() => { this.waiting.delete(id); no(new Error(`${method}: no answer in ${ms / 1000}s`)); }, ms);
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); }, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(method: string, f: Listener): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    set.add(f);
    return () => set!.delete(f);
  }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

// A page (tab) on its own session.
export class Page {
  constructor(readonly cdp: Cdp, readonly sessionId: string, readonly targetId: string) {}
  send<T = any>(method: string, params: object = {}, ms?: number) { return this.cdp.send<T>(method, params, this.sessionId, ms); }
  on(method: string, f: (params: any) => void) { return this.cdp.on(method, (p, s) => { if (s === this.sessionId) f(p); }); }
  // An expression's value in the page (awaited when it's a promise). Throws with the page's own error.
  async eval<T = any>(expression: string, ms = 60_000): Promise<T> {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, ms);
    if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value as T;
  }
}

export type Browser = { cdp: Cdp; version: string; process: ChildProcess; newPage(): Promise<Page>; close(): Promise<void> };

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

// A fresh profile each time (an empty cache, nothing signed in), a window of a fixed size, and
// Chrome's own throttling of covered and background pages off, so a window behind another still
// draws and a hidden page's timers run as the page set them.
export async function launchChrome(o: { path: string; headless?: boolean; width?: number; height?: number }): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "outpost-perf-chrome-"));
  const args = [
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-sync", "--disable-default-apps", "--disable-component-update", "--disable-background-networking", "--password-store=basic", "--use-mock-keychain",
    `--window-size=${o.width ?? 1280},${o.height ?? 800}`, "--window-position=40,40",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
    ...(o.headless ? ["--headless=new"] : []),
    "about:blank",
  ];
  const child = spawn(o.path, args, { stdio: ["ignore", "ignore", "pipe"] });
  child.stderr!.on("data", () => {}); // Chrome talks a lot; none of it is ours
  let port = 0;
  for (let i = 0; i < 600 && !port; i++) {
    try { port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch { await wait(100); }
  }
  if (!port) { child.kill("SIGKILL"); throw new Error("Chrome didn't open its DevTools port within 60s"); }
  const meta = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() as { webSocketDebuggerUrl: string; Browser: string };
  const cdp = new Cdp(meta.webSocketDebuggerUrl);
  await cdp.ready;
  return {
    cdp, version: meta.Browser, process: child,
    async newPage() {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      return new Page(cdp, sessionId, targetId);
    },
    async close() {
      try { await cdp.send("Browser.close", {}, undefined, 5000); } catch { /* going anyway */ }
      cdp.close();
      for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await wait(100);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    },
  };
}
