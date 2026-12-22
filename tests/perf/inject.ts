// What the perf run puts into the page before the page's own scripts run
// (Page.addScriptToEvaluateOnNewDocument), so the app itself carries no measuring code:
//
//   - a React DevTools hook (__REACT_DEVTOOLS_GLOBAL_HOOK__): React reports every commit to it, in
//     the production build too. With `walk` on, each commit's tree is walked for the components
//     that rendered in it (the same test React DevTools uses: a component fiber that's new, or
//     whose PerformedWork flag is set; a subtree whose child is the one from last time is skipped).
//   - a MutationObserver on the whole document: records, nodes added and removed, attributes and
//     text changed. Until it has been seen, it also looks in what's added for the last row's mark.
//   - observers for long tasks, paints, the largest paint and event timing (input delay).
//   - a requestAnimationFrame loop, on when asked: frames, and frames that took over 50 ms.
//   - when the message box first takes typing, and when the last row is on screen.
//
// Everything is kept on window.__perf for the harness to read and reset.

import { LAST_ROW } from "./seed.ts";
import { COMPOSER } from "./selectors.ts";

export const INJECT = String.raw`(() => {
  if (window.__perf) return;
  const P = window.__perf = {
    injected: 0, commits: 0, rendered: 0, walk: false, walkMs: 0,
    mut: { records: 0, added: 0, removed: 0, attrs: 0, text: 0 },
    long: [], fcp: null, lcp: null, events: [],
    absent: {}, walkFailed: false, // what this browser doesn't report, and a tree that couldn't be read: neither is a 0
    frames: { on: false, n: 0, over50: 0, worst: 0, last: 0 },
    composerAt: 0, lastRowSeen: 0, lastRowAt: 0, lastRowEl: null,
    reset() { this.commits = 0; this.rendered = 0; this.walkFailed = false; this.walkMs = 0; this.mut = { records: 0, added: 0, removed: 0, attrs: 0, text: 0 }; this.events = []; this.long = []; this.inputs = []; },
  };
  const MARK = ${JSON.stringify(LAST_ROW)};
  const COMPOSER = ${JSON.stringify(COMPOSER)};

  // ---- React
  const COMPONENT = new Set([0, 1, 9, 11, 14, 15]); // function, class, context consumer, forwardRef, memo, simple memo
  const rendered = (root) => {
    let n = 0, seen = 0;
    const stack = [root.current];
    if (typeof root.current.tag !== "number" || typeof root.current.flags !== "number") throw new Error("not the tree this reads");
    while (stack.length && seen < 2000000) {
      const f = stack.pop(); seen++;
      const alt = f.alternate;
      if (COMPONENT.has(f.tag) && (!alt || (f.flags & 1))) n++;
      if (alt && f.child === alt.child) continue;
      for (let c = f.child; c; c = c.sibling) stack.push(c);
    }
    return n;
  };
  const renderers = new Map();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers, supportsFiber: true, isDisabled: false,
    inject(r) { const id = renderers.size + 1; renderers.set(id, r); P.injected++; return id; },
    onCommitFiberRoot(_id, root) {
      P.commits++;
      if (P.walk) { const t = performance.now(); try { P.rendered += rendered(root); } catch { P.walkFailed = true; } P.walkMs += performance.now() - t; }
    },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {}, setStrictMode() {}, checkDCE() {},
    on() {}, off() {}, sub() { return () => {}; }, emit() {},
  };

  // ---- The DOM
  const findMark = (node) => {
    if (node.nodeType === 3) return node.data.includes(MARK) ? node.parentElement : null;
    if (node.nodeType !== 1 || !node.textContent.includes(MARK)) return null;
    for (const c of node.querySelectorAll("code")) if (c.textContent === MARK) return c;
    return node;
  };
  const mo = new MutationObserver((records) => {
    const m = P.mut;
    m.records += records.length;
    for (const r of records) {
      if (r.type === "childList") {
        m.added += r.addedNodes.length; m.removed += r.removedNodes.length;
        if (!P.lastRowEl) for (const n of r.addedNodes) { const el = findMark(n); if (el) { P.lastRowEl = el; P.lastRowSeen = performance.now(); break; } }
      } else if (r.type === "attributes") m.attrs++;
      else m.text++;
    }
  });
  mo.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });

  // ---- Paints, long tasks, input
  const watch = (type, f, more = {}) => { if (!PerformanceObserver.supportedEntryTypes.includes(type)) { P.absent[type] = true; return; } try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...more }); } catch { P.absent[type] = true; } };
  watch("paint", (e) => { if (e.name === "first-contentful-paint") P.fcp = e.startTime; });
  watch("largest-contentful-paint", (e) => { P.lcp = e.startTime; });
  watch("longtask", (e) => { P.long.push({ start: e.startTime, dur: e.duration }); });
  watch("event", (e) => { P.events.push({ name: e.name, start: e.startTime, dur: e.duration, delay: e.processingStart - e.startTime }); }, { durationThreshold: 16 });
  watch("first-input", (e) => { P.events.push({ name: "first-input:" + e.name, start: e.startTime, dur: e.duration, delay: e.processingStart - e.startTime }); });
  // Every key and click, timed from the event's own stamp: delay is until the first handler runs
  // (this one, which listens first), paint until the frame after the page has handled it.
  P.inputs = [];
  const onInput = (e) => {
    const rec = { name: e.type, key: e.key || "", at: e.timeStamp, delay: performance.now() - e.timeStamp, paint: null };
    P.inputs.push(rec);
    requestAnimationFrame(() => setTimeout(() => { rec.paint = performance.now() - rec.at; }, 0));
  };
  for (const t of ["keydown", "pointerdown"]) addEventListener(t, onInput, { capture: true });

  // ---- Frames, and the two moments the page is ready. The loop runs only while it's wanted (the
  // first 60 s, until both moments are seen, and while frames are counted): a loop left running
  // would keep the page drawing every frame, and the idle numbers would be its own.
  let looping = false, until = 60000;
  const wanted = (t) => P.frames.on || ((!P.composerAt || !P.lastRowAt) && t < until);
  const frame = (t) => {
    const F = P.frames;
    if (F.on) { if (F.last) { const d = t - F.last; F.n++; if (d > 50) F.over50++; if (d > F.worst) F.worst = d; } F.last = t; } else F.last = 0;
    if (!P.composerAt) { const c = document.querySelector(COMPOSER); if (c && c.getClientRects().length) P.composerAt = performance.now(); }
    if (P.lastRowEl && !P.lastRowEl.isConnected && !P.lastRowAt) {
      // React put the row in again: find the mark where it is now.
      P.lastRowEl = null;
      const all = document.querySelectorAll("code");
      for (let i = all.length - 1; i >= 0; i--) if (all[i].textContent === MARK) { P.lastRowEl = all[i]; break; }
    }
    if (P.lastRowEl && !P.lastRowAt) {
      const r = P.lastRowEl.getBoundingClientRect();
      if (P.lastRowEl.isConnected && r.height > 0 && r.bottom > 0 && r.top < innerHeight) P.lastRowAt = performance.now();
    }
    if (wanted(t)) requestAnimationFrame(frame); else looping = false;
  };
  P.loop = () => { until = performance.now() + 30000; if (!looping) { looping = true; requestAnimationFrame(frame); } };
  P.countFrames = (on) => { Object.assign(P.frames, { on, n: 0, over50: 0, worst: 0, last: 0 }); if (on) P.loop(); };
  P.loop();
  until = 60000;
})();`;
