// A small client for the Chrome DevTools Protocol: the way the server talks to the headless Chrome
// that the in-app browser runs (chrome.service.ts starts it, browser.service.ts uses this).
//
// One WebSocket to Chrome's browser endpoint carries everything: calls to the browser itself, and
// calls to each tab over a "flat" session (Target.attachToTarget with flatten: true), told apart
// by the sessionId on each message. A call is a promise for Chrome's answer; events are handed to
// whoever listens for their method. When the socket closes, every call still waiting fails at once
// rather than hanging.
//
// It uses Node's own WebSocket, so there's no package for it. The socket can be handed in, which
// is how its test drives it with a fake.

// What this needs of a socket: the parts of the standard WebSocket it uses.
export interface CdpSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error" | "open", fn: (ev: unknown) => void): void;
}

export type CdpListener = (params: any, sessionId: string | undefined) => void;

// What Chrome answered with an error: its message, and the method it was for.
export class CdpError extends Error {
  constructor(readonly method: string, message: string, readonly code?: number) {
    super(`${method}: ${message}`);
  }
}

type Waiting = { method: string; resolve: (v: any) => void; reject: (e: Error) => void };

export class Cdp {
  private next = 1;
  private waiting = new Map<number, Waiting>();
  private listeners = new Map<string, Set<CdpListener>>();
  private closers = new Set<(why: string) => void>();
  private gone: string | null = null;

  constructor(private socket: CdpSocket) {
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

  // Call a method, on the browser or (with a sessionId) on one tab, and wait for its answer.
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (this.gone) return Promise.reject(new CdpError(method, this.gone));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { method, resolve, reject });
      try { this.socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
      catch (e) { this.waiting.delete(id); reject(new CdpError(method, e instanceof Error ? e.message : String(e))); }
    });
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
      const w = this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      if (msg.error) w.reject(new CdpError(w.method, msg.error.message ?? "failed", msg.error.code));
      else w.resolve(msg.result ?? {});
      return;
    }
    if (typeof msg.method !== "string") return;
    for (const fn of this.listeners.get(msg.method) ?? []) {
      try { fn(msg.params ?? {}, msg.sessionId); }
      catch (e) { console.error(`browser: a listener for ${msg.method} failed:`, e); }
    }
  }

  private ended(why: string) {
    if (this.gone) return;
    this.gone = why;
    for (const w of this.waiting.values()) w.reject(new CdpError(w.method, why));
    this.waiting.clear();
    for (const fn of this.closers) fn(why);
    this.closers.clear();
    this.listeners.clear();
  }
}
