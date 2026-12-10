// A small client for the Chrome DevTools Protocol: the way the server talks to the headless Chrome
// that the in-app browser runs (chrome.service.ts starts it, browser.service.ts uses this).
//
// One connection to Chrome's browser endpoint carries everything: calls to the browser itself, and
// calls to each tab over a "flat" session (Target.attachToTarget with flatten: true), told apart
// by the sessionId on each message. A call is a promise for Chrome's answer; events are handed to
// whoever listens for their method. No call waits for ever: when the socket closes, every call
// still waiting fails at once; when a tab's session ends (the tab closed, or its page crashed), the
// calls to that tab do; and a call Chrome hasn't answered in half a minute fails saying so. A page
// can hold its tab still for as long as it likes (a dialog left open, a script that never ends),
// and whatever asked would otherwise wait with it.
//
// The camp's own Chrome is reached over a pipe (pipeSocket: Chrome's file descriptors 3 and 4,
// --remote-debugging-pipe), so no other process on this machine can connect to it; a Chrome that
// listens on a port is reached with Node's own WebSocket (connect), so there's no package for
// either. The socket can be handed in, which is how its test drives it with a fake.

// What this needs of a socket: the parts of the standard WebSocket it uses.
export interface CdpSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error" | "open", fn: (ev: unknown) => void): void;
}

// Chrome's end of --remote-debugging-pipe as a socket: what's written to `out` (its fd 3) is a
// call, what comes from `input` (its fd 4) is an answer or an event, each message ended by a NUL
// byte. It's open from the start; it closes when either end does, or when Chrome goes.
export function pipeSocket(out: NodeJS.WritableStream, input: NodeJS.ReadableStream): CdpSocket {
  const fns = { message: new Set<(ev: any) => void>(), close: new Set<(ev: any) => void>(), error: new Set<(ev: any) => void>(), open: new Set<(ev: any) => void>() };
  let part: Buffer[] = [];
  let over = false;
  const end = (type: "close" | "error") => {
    if (over) return;
    over = true;
    for (const fn of fns[type]) fn({});
  };
  input.on("data", (chunk: Buffer | string) => {
    const b = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    let at = 0;
    for (let nul = b.indexOf(0); nul !== -1; nul = b.indexOf(0, at)) {
      part.push(b.subarray(at, nul));
      const data = Buffer.concat(part).toString("utf8");
      part = [];
      at = nul + 1;
      for (const fn of fns.message) fn({ data });
    }
    if (at < b.length) part.push(b.subarray(at));
  });
  input.on("end", () => end("close"));
  input.on("close", () => end("close"));
  input.on("error", () => end("error"));
  out.on("error", () => end("error")); // (Chrome gone: the write that found it so)
  const destroy = (s: NodeJS.ReadableStream | NodeJS.WritableStream) => { try { (s as unknown as { destroy?: () => void }).destroy?.(); } catch { /* already */ } };
  return {
    send(data) {
      if (over) throw new Error("Chrome's connection closed");
      out.write(data + "\0");
    },
    close() { destroy(out); destroy(input); end("close"); },
    addEventListener(type: "message" | "close" | "error" | "open", fn: (ev: any) => void) { fns[type].add(fn); },
  };
}

export type CdpListener = (params: any, sessionId: string | undefined) => void;

// What Chrome answered with an error: its message, and the method it was for. late: it didn't
// answer in time (the call may still be done, later).
export class CdpError extends Error {
  constructor(readonly method: string, message: string, readonly code?: number, readonly late = false) {
    super(`${method}: ${message}`);
  }
}

// How long a call waits for its answer, unless it says otherwise.
export const CDP_TIMEOUT_MS = 30_000;

type Waiting = { method: string; sessionId?: string; timer?: NodeJS.Timeout; resolve: (v: any) => void; reject: (e: Error) => void };

export class Cdp {
  private next = 1;
  private waiting = new Map<number, Waiting>();
  private listeners = new Map<string, Set<CdpListener>>();
  private closers = new Set<(why: string) => void>();
  private gone: string | null = null;

  constructor(private socket: CdpSocket, private timeoutMs = CDP_TIMEOUT_MS) {
    socket.addEventListener("message", (ev) => this.receive(ev.data));
    socket.addEventListener("close", () => this.ended("Chrome's connection closed"));
    socket.addEventListener("error", () => this.ended("Chrome's connection failed"));
  }

  // Open a socket to the address and wait for it to be open. make is for a test's own socket.
  static connect(url: string, make: (url: string) => CdpSocket = (u) => new WebSocket(u) as unknown as CdpSocket, timeoutMs = 10_000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const socket = make(url);
      const cdp = new Cdp(socket);
      const giveUp = setTimeout(() => { reject(new Error("Chrome didn't answer on its debugging port")); try { socket.close(); } catch { /* never opened */ } }, timeoutMs);
      socket.addEventListener("open", () => { clearTimeout(giveUp); resolve(cdp); });
      cdp.onClose((why) => { clearTimeout(giveUp); reject(new Error(why)); });
    });
  }

  get closed() { return this.gone !== null; }

  // Call a method, on the browser or (with a sessionId) on one tab, and wait for its answer, for
  // timeoutMs at most (0: for as long as it takes).
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = this.timeoutMs): Promise<T> {
    if (this.gone) return Promise.reject(new CdpError(method, this.gone));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const w: Waiting = { method, ...(sessionId ? { sessionId } : {}), resolve, reject };
      this.waiting.set(id, w);
      if (timeoutMs > 0) {
        w.timer = setTimeout(() => {
          if (this.waiting.delete(id)) reject(new CdpError(method, `Chrome didn't answer in ${Math.round(timeoutMs / 1000)} seconds`, undefined, true));
        }, timeoutMs);
        w.timer.unref?.();
      }
      try { this.socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
      catch (e) { this.settle(id); reject(new CdpError(method, e instanceof Error ? e.message : String(e))); }
    });
  }

  // A tab's session has ended, or its page can't answer any more: the calls waiting on it fail now.
  failSession(sessionId: string, why: string): void {
    for (const [id, w] of [...this.waiting]) {
      if (w.sessionId !== sessionId) continue;
      this.settle(id);
      w.reject(new CdpError(w.method, why));
    }
  }

  private settle(id: number): Waiting | undefined {
    const w = this.waiting.get(id);
    if (w) { this.waiting.delete(id); clearTimeout(w.timer); }
    return w;
  }

  // Listen for an event ("Page.screencastFrame"…). Gives back what stops listening.
  on(method: string, fn: CdpListener): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    set.add(fn);
    return () => { set!.delete(fn); };
  }

  // Told once, when the socket closes (or right away if it already has).
  onClose(fn: (why: string) => void): void {
    if (this.gone) fn(this.gone);
    else this.closers.add(fn);
  }

  close(): void {
    try { this.socket.close(); } catch { /* already closed */ }
    this.ended("Chrome's connection closed");
  }

  private receive(data: unknown) {
    let msg: { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message?: string; code?: number } };
    try { msg = JSON.parse(typeof data === "string" ? data : Buffer.from(data as ArrayBuffer).toString("utf8")); }
    catch { return; } // not something Chrome would send
    if (typeof msg.id === "number") {
      const w = this.settle(msg.id);
      if (!w) return; // (answered too late, or not ours)
      if (msg.error) w.reject(new CdpError(w.method, msg.error.message ?? "failed", msg.error.code));
      else w.resolve(msg.result ?? {});
      return;
    }
    if (typeof msg.method !== "string") return;
    // (Chrome answers nothing more on a session it has detached: what was asked of it would wait for ever.)
    const ended = msg.method === "Target.detachedFromTarget" ? (msg.params as { sessionId?: unknown } | undefined)?.sessionId : undefined;
    if (typeof ended === "string") this.failSession(ended, "the tab closed");
    for (const fn of this.listeners.get(msg.method) ?? []) {
      try { fn(msg.params ?? {}, msg.sessionId); }
      catch (e) { console.error(`browser: a listener for ${msg.method} failed:`, e); }
    }
  }

  private ended(why: string) {
    if (this.gone) return;
    this.gone = why;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new CdpError(w.method, why)); }
    this.waiting.clear();
    for (const fn of this.closers) fn(why);
    this.closers.clear();
    this.listeners.clear();
  }
}
