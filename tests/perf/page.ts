// The page under measure: one Chrome tab on the throwaway outpost, with what the harness injected
// (inject.ts) and what the DevTools protocol says about its network, its metrics and its coverage.
// perf.ts walks the script; this file is how each step is taken and read.

import type { Browser, Page } from "./chrome.ts";
import { INJECT } from "./inject.ts";
import { COMPOSER } from "./selectors.ts";

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

// What the network did, as CDP tells it. Requests are kept from when the tab was opened; a step
// takes the ones from its own window by their index.
export type Req = {
  id: string; url: string; method: string; type: string; wall: number; // wall: epoch ms the request was sent
  status?: number; fromCache?: boolean; bytes?: number; body?: number; failed?: boolean; stream?: boolean;
};
export type Sse = { wall: number; type: string; bytes: number };

export type Tab = Awaited<ReturnType<typeof openTab>>;

// storage: what each origin's localStorage holds before its page's scripts run ({ origin: { key: value } }),
// set only where the key isn't there yet, so a page that changes it keeps its change.
export async function openTab(browser: Browser, storage: Record<string, Record<string, string>> = {}) {
  const page = await browser.newPage();
  const reqs: Req[] = [];
  const byId = new Map<string, Req>();
  const sse: Sse[] = [];
  const sheets = new Map<string, { url: string; length: number }>();
  const errors: string[] = []; // what the page threw that nothing caught
  page.on("Runtime.exceptionThrown", (p) => { errors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "").split("\n")[0]); });
  page.on("Network.requestWillBeSent", (p) => {
    if (p.redirectResponse) return;
    const r: Req = { id: p.requestId, url: p.request.url, method: p.request.method, type: p.type ?? "", wall: p.wallTime * 1000 };
    reqs.push(r); byId.set(p.requestId, r);
  });
  page.on("Network.responseReceived", (p) => {
    const r = byId.get(p.requestId); if (!r) return;
    r.status = p.response.status;
    r.fromCache = !!(r.fromCache || p.response.fromDiskCache || p.response.fromMemoryCache || p.response.fromServiceWorker || p.response.fromPrefetchCache);
    r.stream = /text\/event-stream/.test(p.response.mimeType ?? "") || p.type === "EventSource";
  });
  page.on("Network.requestServedFromCache", (p) => { const r = byId.get(p.requestId); if (r) r.fromCache = true; });
  page.on("Network.dataReceived", (p) => { const r = byId.get(p.requestId); if (r) r.body = (r.body ?? 0) + p.dataLength; });
  page.on("Network.loadingFinished", (p) => { const r = byId.get(p.requestId); if (r) r.bytes = p.encodedDataLength; });
  page.on("Network.loadingFailed", (p) => { const r = byId.get(p.requestId); if (r) r.failed = true; });
  page.on("Network.eventSourceMessageReceived", (p) => {
    let type = p.eventName || "message";
    try { const d = JSON.parse(p.data); if (typeof d?.type === "string") type = d.type; } catch { /* not JSON */ }
    sse.push({ wall: Date.now(), type, bytes: Buffer.byteLength(p.data ?? "") });
  });
  page.on("CSS.styleSheetAdded", (p) => { sheets.set(p.header.styleSheetId, { url: p.header.sourceURL, length: p.header.length }); });

  for (const d of ["Page", "Runtime", "Network", "Performance", "DOM", "CSS", "Profiler"]) await page.send(`${d}.enable`);
  await page.send("Performance.setTimeDomain", { timeDomain: "timeTicks" }).catch(() => {});
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: INJECT });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { try { const mine = (${JSON.stringify(storage)})[location.origin]; if (mine) for (const [k, v] of Object.entries(mine)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {} })();` });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  await page.send("Page.bringToFront");

  const loaded = () => new Promise<void>((ok) => { const off = page.on("Page.loadEventFired", () => { off(); ok(); }); setTimeout(() => { off(); ok(); }, 30_000); });

  const tab = {
    page, reqs, sse, sheets, errors,
    async go(url: string, waitLoad = true) {
      const done = waitLoad ? loaded() : Promise.resolve();
      await page.send("Page.navigate", { url });
      await done;
    },
    async metrics(): Promise<Record<string, number>> {
      const { metrics } = await page.send("Performance.getMetrics");
      return Object.fromEntries((metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));
    },
    perf: <T = any>(expr: string) => page.eval<T>(`(() => { const P = window.__perf; return ${expr}; })()`),
    // Key presses as the keyboard sends them (trusted events, with their own time stamps).
    async key(key: string, o: { code?: string; text?: string; keyCode?: number; modifiers?: number } = {}) {
      const base = { key, code: o.code ?? key, windowsVirtualKeyCode: o.keyCode, modifiers: o.modifiers ?? 0 };
      await page.send("Input.dispatchKeyEvent", { type: o.text ? "keyDown" : "rawKeyDown", ...base, ...(o.text ? { text: o.text, unmodifiedText: o.text } : {}) });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    async type(text: string, gapMs = 0) {
      for (const ch of text) {
        await tab.key(ch, { text: ch, code: /[a-z]/i.test(ch) ? `Key${ch.toUpperCase()}` : ch === " " ? "Space" : "" });
        if (gapMs) await wait(gapMs);
      }
    },
    enter: () => tab.key("Enter", { code: "Enter", text: "\r", keyCode: 13 }),
    escape: () => tab.key("Escape", { code: "Escape", keyCode: 27 }),
    async focusComposer(): Promise<boolean> {
      return page.eval(`(() => { const c = document.querySelector(${JSON.stringify(COMPOSER)}); if (!c) return false; c.focus(); const s = getSelection(); s.selectAllChildren(c); s.collapseToEnd(); return document.activeElement === c; })()`);
    },
    // Selected from the page: ⌘A is the menu bar's on a Mac, and sent this way it selects nothing.
    async clearComposer() {
      if (!(await tab.focusComposer())) throw new Error(`the message box, ${COMPOSER}, couldn't be focused`);
      await page.eval(`(getSelection().selectAllChildren(document.querySelector(${JSON.stringify(COMPOSER)})), 1)`);
      await tab.key("Backspace", { code: "Backspace", keyCode: 8 });
      const left = await page.eval<string>(`document.querySelector(${JSON.stringify(COMPOSER)})?.textContent ?? ""`);
      if (left.trim()) throw new Error(`the message box, ${COMPOSER}, wasn't cleared (it held "${left.slice(0, 40)}")`);
    },
    async click(x: number, y: number) {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    },
    // A promise that settles with the page's time when `check` (an expression) first holds, looked at
    // on every change to the document and every frame; 0 if it doesn't within ms.
    when(check: string, ms = 15_000): Promise<number> {
      return page.eval<number>(`new Promise((ok) => {
        const test = () => { try { return !!(${check}); } catch { return false; } };
        let done = false, mo;
        const finish = (v) => { if (done) return; done = true; mo && mo.disconnect(); ok(v); };
        const look = () => { if (done) return; if (test()) requestAnimationFrame(() => finish(performance.now())); else requestAnimationFrame(look); };
        mo = new MutationObserver(() => { if (!done && test()) requestAnimationFrame(() => finish(performance.now())); });
        mo.observe(document, { childList: true, subtree: true, attributes: true });
        look();
        setTimeout(() => finish(0), ${ms});
      })`, ms + 5000);
    },
    // Wait until nothing is fetched and React commits nothing for `quietMs`, at most `ms`.
    async settle(quietMs = 1000, ms = 15_000) {
      const end = Date.now() + ms;
      let last = -1, lastReqs = -1, since = Date.now();
      while (Date.now() < end) {
        const c = await tab.perf<number>("P.commits").catch(() => -1);
        const open = reqs.filter((r) => !r.stream && r.bytes === undefined && !r.failed && r.wall > Date.now() - 20_000).length;
        if (c !== last || reqs.length !== lastReqs || open > 0) { last = c; lastReqs = reqs.length; since = Date.now(); }
        if (Date.now() - since >= quietMs) return true;
        await wait(100);
      }
      return false;
    },
    close: () => browser.cdp.send("Target.closeTarget", { targetId: page.targetId }).catch(() => {}),
  };
  return tab;
}

// What changed on the page while `fn` ran: React commits (and the components they rendered),
// DOM mutations, layouts and style work and script time (Performance.getMetrics), requests, and
// the event stream's messages.
export type Window = {
  ms: number; commits: number; rendered: number; walkMs: number;
  mut: { records: number; added: number; removed: number; attrs: number; text: number };
  layouts: number; recalcs: number; layoutMs: number; recalcMs: number; scriptMs: number; taskMs: number;
  requests: Req[]; sse: Sse[];
};
// What Chrome or React didn't give is NaN here, never 0: put() makes it a failure by name.
export async function measure(tab: Tab, fn: () => Promise<void>, o: { walk?: boolean } = {}): Promise<Window> {
  await tab.perf(`(P.reset(), P.walk = ${o.walk !== false}, 1)`);
  const m0 = await tab.metrics();
  const r0 = tab.reqs.length, s0 = tab.sse.length, t0 = Date.now();
  await fn();
  const ms = Date.now() - t0;
  const m1 = await tab.metrics();
  const p = await tab.perf<{ commits: number | null; rendered: number | null; walkMs: number; mut: Window["mut"] }>("({ commits: P.injected ? P.commits : null, rendered: P.injected && !P.walkFailed ? P.rendered : null, walkMs: P.walkMs, mut: P.mut })");
  await tab.perf("(P.walk = false, 1)");
  const d = (k: string) => m1[k] - m0[k];
  return {
    ms, commits: p.commits ?? NaN, rendered: p.rendered ?? NaN, walkMs: p.walkMs, mut: p.mut,
    layouts: d("LayoutCount"), recalcs: d("RecalcStyleCount"), layoutMs: d("LayoutDuration") * 1000, recalcMs: d("RecalcStyleDuration") * 1000,
    scriptMs: d("ScriptDuration") * 1000, taskMs: d("TaskDuration") * 1000,
    requests: tab.reqs.slice(r0), sse: tab.sse.slice(s0),
  };
}

// The requests a page makes on its own: not the event streams it holds open.
export const ownRequests = (rs: Req[]) => rs.filter((r) => !r.stream && !/\/(events|stream)$/.test(new URL(r.url).pathname));
// What requests took on the wire. One still on its way, or that failed, adds nothing; when not one of
// them says, Chrome didn't tell, and that's NaN. No requests at all is a real 0.
export const wireBytes = (rs: Pick<Req, "bytes">[]) => (rs.length && rs.every((r) => r.bytes === undefined) ? NaN : rs.reduce((t, r) => t + (r.bytes ?? 0), 0));
// The same address asked for more than once (the sign-in token in it aside).
export function duplicates(rs: Req[]): string[] {
  const n = new Map<string, number>();
  for (const r of rs) {
    const u = new URL(r.url); u.searchParams.delete("t");
    const k = `${r.method} ${u.pathname}${u.search}`;
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].filter(([, c]) => c > 1).map(([k, c]) => `${k} ×${c}`);
}
