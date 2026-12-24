// The perf run: how fast the page opens, how much of it each thing redraws, how often it asks the
// server and what it downloads, measured the same way every time.   npm run perf
//
// A throwaway outpost (tests/smoke/throwaway.ts) seeded with the same three conversations (50, 500
// and 5,000 rows: seed.ts), a stand-in model that streams one fixed reply at a fixed pace
// (model.ts), and the system's Chrome on a fresh profile, driven over the DevTools protocol
// (chrome.ts). The page is the production build in ui/dist, served by the outpost as `npm start`
// serves it. One fixed script of the page (pass() below) is walked five times; each number keeps
// its median and its spread. The run is written to notes/hardening/perf/<date>-<commit>.json.
//
//   npm run perf                          five passes and a five-minute soak (about half an hour)
//   npm run perf -- --passes 3            fewer passes
//   npm run perf -- --soak 60             a shorter soak, in seconds (0: none)
//   npm run perf -- --quick               two passes, short idles and soak: to try the script, not to compare
//   npm run perf -- --headless            Chrome without a window (frame and paint numbers are less like a person's)
//   npm run perf -- --no-build            measure ui/dist as it is (it's built from this tree otherwise)
//   npm run perf -- --wait 20             how many minutes to wait, before each pass, for the load to drop to 5 (30)
//   npm run perf -- --out <dir>           where the run's file goes
//   npm run perf -- --compare a.json b.json [--moved] [--anyway]
//                                         before, after, the change, and whether it's past the spread (--moved: only those that are).
//                                         A run with a failed step is said at the top, and ends it with 1 (--anyway: with 0)
//
// Each pass waits for the machine's load (1 minute) to be 5 or under before it starts; a run with a
// pass that started over 5 anyway is written with "comparable": false. A step that can't find what it
// measures (selectors.ts), or that took no number, fails by name: the rest of the run goes on, the
// failures are listed last and kept in the run's file, and the command ends with 1. A number Chrome
// or the probe didn't give is such a failure, never a 0. After each step the page is put back as
// the next one expects it; when it can't be, the rest of that pass isn't run (steps.ts). Nothing here changes the app: what's measured inside the page is put there
// by the harness (inject.ts), and inside the server by a probe loaded through NODE_OPTIONS (probe.mjs).

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, loadavg, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { makeThrowaway, type Throwaway } from "../smoke/throwaway.ts";
import { findChrome, launchChrome, type Browser } from "./chrome.ts";
import { DELTAS, startPerfModel } from "./model.ts";
import { duplicates, measure, openTab, ownRequests, wireBytes, type Req, type Tab, type Window } from "./page.ts";
import { runId, seed, SIZES, titleOf, type Size } from "./seed.ts";
import { COMPOSER, DECOR, FEED, LOADING, PANEL, VIEWS, drawn } from "./selectors.ts";
import { steps } from "./steps.ts";
import { LOAD_LIMIT, comparableLoad, compareReport, failureLine, formatRun, median, quantile, routeOf, summarize, unusedCssBytes, unusedJsBytes, type Better, type Metric, type Run } from "./stats.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const has = (f: string) => args.includes(f);
const opt = (f: string, d: number) => (has(f) ? Number(args[args.indexOf(f) + 1]) : d);
const quick = has("--quick");
const PASSES = opt("--passes", quick ? 2 : 5);
const SOAK_S = opt("--soak", quick ? 30 : 300);
const IDLE_S = quick ? 15 : 60;
const CPU_S = quick ? 10 : 30;
const say = (s: string) => console.log(`perf: ${s}`);
const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const KB = (b: number) => b / 1024;
const MB = (b: number) => b / 1024 / 1024;

// ---------- What each pass gives: name → one value per pass ----------
type Spec = { unit: string; better: Better; note?: string };
const specs = new Map<string, Spec>();
const samples = new Map<string, (number | null)[]>();
let passNo = 0;
function put(key: string, value: number | null | undefined, unit: string, better: Better = "lower", note?: string) {
  if (!specs.has(key)) specs.set(key, { unit, better, note });
  const list = samples.get(key) ?? [];
  list[passNo] = typeof value === "number" && Number.isFinite(value) ? value : null;
  if (list[passNo] === null) walked.empty(key);
  samples.set(key, list);
}
const notes: string[] = [];
const noteOnce = (s: string) => { if (!notes.includes(s)) notes.push(s); };
// Each step by name, and what failed (steps.ts): any failure at all, and the command ends with 1.
const walked = steps(say);
const { step, fail, failures } = walked;

// ---------- The bundles: what index.html loads up front, raw, gzip -9 and the brotli copy that's served ----------
function bundles() {
  const dist = join(ROOT, "ui", "dist");
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const named = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  const size = (rel: string) => {
    const raw = readFileSync(join(dist, rel));
    const br = existsSync(join(dist, rel + ".br")) ? statSync(join(dist, rel + ".br")).size : NaN;
    return { raw: raw.length, gz: gzipSync(raw, { level: 9 }).length, br };
  };
  // None of a kind named by index.html is a number that wasn't found, not 0 KB.
  const sum = (ext: string) => { const s = named.filter((f) => f.endsWith(ext)).map(size), of = (k: "raw" | "gz" | "br") => (s.length ? s.reduce((t, x) => t + x[k], 0) : NaN); return { raw: of("raw"), gz: of("gz"), br: of("br") }; };
  const js = sum(".js"), css = sum(".css");
  const index = named.find((f) => /assets\/index-[^/]+\.js$/.test(f));
  // This build's own scripts, by its record: those of the build before are kept beside them (builds.service.ts).
  const { outputs } = JSON.parse(readFileSync(join(dist, "built-from.json"), "utf8")) as { outputs: string[] };
  const all = outputs.filter((f) => /^assets\/[^/]+\.js$/.test(f));
  return { named, js, css, index: index ? size(index) : null, chunks: all.length };
}

// ---------- One page open: cold (cache emptied) or warm ----------
let firstLoad: string[] = []; // what index.html names (assets/…), set once the build is read
type OpenResult = { usable: number; reqs: Req[] };
async function openPage(tab: Tab, url: string, label: string, o: { cold: boolean; coverage?: string[]; ready?: string; size?: Size }) {
  await tab.go("about:blank");
  if (o.cold) await tab.page.send("Network.clearBrowserCache");
  const r0 = tab.reqs.length;
  const m0 = await tab.metrics();
  if (o.coverage) {
    await tab.page.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    await tab.page.send("CSS.startRuleUsageTracking");
  }
  tab.sheets.clear();
  await tab.go(url, false);
  // Ready: the message box takes typing and the conversation's last row is on screen (or, for the chart, `ready`).
  const ready = o.ready ?? "P.composerAt && P.lastRowAt ? Math.max(P.composerAt, P.lastRowAt) : 0";
  let usable = 0;
  for (const end = Date.now() + 90_000; !usable && Date.now() < end; await wait(100)) usable = await tab.perf<number>(ready).catch(() => 0);
  if (!usable) throw new Error(`${label}: the page wasn't ready in 90s (${JSON.stringify(await tab.perf("({ composer: P.composerAt, lastRowSeen: P.lastRowSeen, lastRow: P.lastRowAt, commits: P.commits, root: document.getElementById('root')?.childElementCount ?? null })").catch(() => null))})`);
  const p = await tab.perf<{ origin: number; ttfb: number | null; fcp: number | null; lcp: number | null; composer: number; lastRow: number; long: { start: number; dur: number }[] | null; commits: number | null; elements: number }>(
    "({ origin: performance.timeOrigin, ttfb: performance.getEntriesByType('navigation')[0]?.responseStart || null, fcp: P.fcp, lcp: P.lcp, composer: P.composerAt, lastRow: P.lastRowAt, long: P.absent.longtask ? null : P.long, commits: P.injected ? P.commits : null, elements: document.getElementsByTagName('*').length })");
  let coverage: { js: { url: string; length: number; unused: number }[]; css: { url: string; length: number; unused: number }[] } | null = null;
  if (o.coverage) {
    const cov = await tab.page.send("Profiler.takePreciseCoverage");
    await tab.page.send("Profiler.stopPreciseCoverage");
    const rules = await tab.page.send("CSS.stopRuleUsageTracking");
    const first = new Set(o.coverage);
    const js = (cov.result as { url: string; functions: any[] }[]).filter((s) => first.has(new URL(s.url, url).pathname.slice(1))).map((s) => {
      const length = Math.max(0, ...s.functions.flatMap((f: any) => f.ranges.map((r: any) => r.endOffset)));
      return { url: s.url, length, unused: unusedJsBytes(length, s.functions) };
    });
    const css = [...tab.sheets].filter(([, s]) => s.url && first.has(new URL(s.url, url).pathname.slice(1))).map(([id, s]) => ({
      url: s.url, length: s.length, unused: unusedCssBytes(s.length, (rules.ruleUsage as any[]).filter((r) => r.styleSheetId === id)),
    }));
    coverage = { js, css };
  }
  await tab.settle(1000, 20_000);
  // Chrome tells of a paint a little after it's on screen, so a page usable at its first one can be
  // read before it's told: those two are read again now that it's settled. Still none is a failure.
  if (p.fcp === null || p.lcp === null) {
    await tab.when("window.__perf.fcp !== null && window.__perf.lcp !== null", 5000);
    const late = await tab.perf<{ fcp: number | null; lcp: number | null }>("({ fcp: P.fcp, lcp: P.lcp })");
    p.fcp ??= late.fcp; p.lcp ??= late.lcp;
  }
  const m1 = await tab.metrics();
  const reqs = tab.reqs.slice(r0);
  const before = ownRequests(reqs.filter((r) => r.wall <= p.origin + usable));
  const long = p.long?.filter((l) => l.start < usable); // none is a real 0; null is a Chrome that doesn't report them
  const k = label;
  put(`load.${k}.ttfb`, p.ttfb, "ms");
  put(`load.${k}.fcp`, p.fcp, "ms");
  put(`load.${k}.lcp`, p.lcp, "ms");
  if (!o.ready) { put(`load.${k}.composerReady`, p.composer, "ms"); put(`load.${k}.lastRowOnScreen`, p.lastRow, "ms"); }
  else put(`load.${k}.ready`, usable, "ms");
  put(`load.${k}.longTasks`, long?.length, "count");
  put(`load.${k}.blockedMs`, long?.reduce((t, l) => t + Math.max(0, l.dur - 50), 0), "ms");
  put(`api.${k}.requestsBeforeUsable`, before.length, "count");
  put(`api.${k}.apiBeforeUsable`, before.filter((r) => new URL(r.url).pathname.startsWith("/api/")).length, "count");
  put(`api.${k}.kbBeforeUsable`, KB(wireBytes(before)), "KB");
  const dups = duplicates(before);
  put(`api.${k}.duplicatesBeforeUsable`, dups.length, "count");
  if (dups.length) noteOnce(`${k}: the same address asked for twice before the page was usable: ${dups.join(", ")}`);
  const own = ownRequests(reqs);
  const fonts = before.filter((r) => /\.(woff2?|ttf|otf)$/.test(new URL(r.url).pathname));
  put(`assets.${k}.fontsBeforeUsable`, fonts.length, "count");
  put(`assets.${k}.fontKbBeforeUsable`, KB(wireBytes(fonts)), "KB");
  if (o.cold && o.size) {
    const named = new Set(o.coverage ?? firstLoad);
    const files = own.filter((r) => named.has(new URL(r.url).pathname.slice(1)));
    put(`assets.${k}.firstLoadWireKB`, files.length ? KB(wireBytes(files)) : null, "KB", "lower", "what index.html's own scripts and styles took on the wire (brotli, with headers)");
  }
  put(`assets.${k}.requests`, own.length, "count");
  put(`assets.${k}.kb`, KB(wireBytes(own)), "KB");
  if (!o.cold) {
    const again = own.filter((r) => /\/assets\/.+-[\w-]{6,}\.(js|css|woff2|png|svg|webp)$/.test(new URL(r.url).pathname) && !r.fromCache);
    put(`assets.${k}.hashedRefetched`, again.length, "count");
    if (again.length) noteOnce(`${k}: a warm open fetched hashed files again: ${again.map((r) => new URL(r.url).pathname).join(", ")}`);
  }
  if (o.cold) {
    put(`react.${k}.commits`, p.commits, "count");
    put(`dom.${k}.elements`, p.elements, "count");
    put(`dom.${k}.nodes`, m1.Nodes, "count");
    const d = (n: string) => m1[n] - m0[n]; // NaN when Chrome doesn't give it
    put(`dom.${k}.layouts`, d("LayoutCount"), "count");
    put(`dom.${k}.recalcs`, d("RecalcStyleCount"), "count");
    put(`dom.${k}.layoutMs`, d("LayoutDuration") * 1000, "ms");
    put(`dom.${k}.recalcMs`, d("RecalcStyleDuration") * 1000, "ms");
    put(`dom.${k}.scriptMs`, d("ScriptDuration") * 1000, "ms");
    put(`dom.${k}.heapMB`, MB(m1.JSHeapUsedSize), "MB");
  }
  if (coverage) {
    const js = coverage.js.reduce((t, s) => ({ l: t.l + s.length, u: t.u + s.unused }), { l: 0, u: 0 });
    const css = coverage.css.reduce((t, s) => ({ l: t.l + s.length, u: t.u + s.unused }), { l: 0, u: 0 });
    put("assets.coverage.unusedJsKB", js.l ? KB(js.u) : null, "KB", "lower", "first-load JS no function ran by the time the page was usable (CDP precise coverage, characters)");
    put("assets.coverage.unusedJsPct", js.l ? (js.u / js.l) * 100 : null, "%");
    put("assets.coverage.unusedCssKB", css.l ? KB(css.u) : null, "KB", "lower", "first-load CSS no matched rule covers when the page was usable (CDP rule usage)");
    put("assets.coverage.unusedCssPct", css.l ? (css.u / css.l) * 100 : null, "%");
    if (passNo === 0) noteOnce(`unused when first usable (pass 1), per first-load file: ${[...coverage.js, ...coverage.css].sort((x, y) => y.unused - x.unused).map((f) => `${new URL(f.url).pathname.replace("/assets/", "")} ${KB(f.unused).toFixed(0)} of ${KB(f.length).toFixed(0)} KB`).join(", ")}`);
  }
  return { usable, reqs } as OpenResult;
}

// ---------- The streamed reply, its deltas and the server meanwhile ----------
function perDelta(prefix: string, w: Window, deltas: number) {
  const per = (x: number) => (deltas ? x / deltas : null);
  put(`react.${prefix}.commitsPerDelta`, per(w.commits), "/delta");
  put(`react.${prefix}.renderedPerDelta`, per(w.rendered), "/delta", "lower", "components that rendered, from walking each commit's tree");
  put(`dom.${prefix}.addedPerDelta`, per(w.mut.added), "/delta");
  put(`dom.${prefix}.removedPerDelta`, per(w.mut.removed), "/delta");
  put(`dom.${prefix}.changedPerDelta`, per(w.mut.attrs + w.mut.text), "/delta");
  put(`dom.${prefix}.layoutsPerDelta`, per(w.layouts), "/delta");
  put(`dom.${prefix}.recalcsPerDelta`, per(w.recalcs), "/delta");
  put(`dom.${prefix}.scriptMs`, w.scriptMs, "ms");
  put(`dom.${prefix}.layoutMs`, w.layoutMs + w.recalcMs, "ms", "lower", "layout and style recalculation time over the whole reply");
}

let probeFile = "";
type Tick = { t: number; eld: { p50: number; p99: number; max: number }; rss: number; heap: number };
type Served = { t: number; m: string; u: string; s: number; ms: number; b: number; ct: string };
function probeLines(): { ticks: Tick[]; reqs: Served[] } {
  const lines = existsSync(probeFile) ? readFileSync(probeFile, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
  return { ticks: lines.filter((l) => l.k === "tick"), reqs: lines.filter((l) => l.k === "req") };
}

class NeverRendered extends Error {}

// ---------- One pass of the script ----------
async function pass(t: Throwaway, chrome: string, first: string[], threads: Record<Size, string>, o: { soak: boolean }) {
  const passStart = Date.now(), firstEvent = t.outpost.events.length;
  // A fresh start of the outpost, on the same seeded conversations.
  if (t.outpost.pid()) await t.outpost.stop();
  seed(t.outpost.dir);
  const s0 = Date.now();
  const launched = await t.outpost.launch();
  if (launched.status !== 200) throw new Error(`the outpost didn't launch: ${JSON.stringify(launched.body)}`);
  put("load.serverStart", Date.now() - s0, "ms", "lower", "Launch on the chart until the outpost has answered its sign-in and opened its event stream");
  await wait(1500);

  const base = t.outpost.base;
  // Signed in the way a browser that has been here before is: each key in its own origin's storage,
  // put there by a script that runs before the page's own, so nothing is opened beforehand. No decoration.
  const storage: Record<string, Record<string, string>> = { [base]: { "camp-key": t.outpost.token, "camp-season": "" }, [t.chart.url]: { "chart-key": t.chart.key } };
  const fresh = async () => {
    const browser = await launchChrome({ path: chrome, headless: has("--headless") });
    if (!machine.chrome) machine.chrome = browser.version;
    return { browser, tab: await openTab(browser, storage) };
  };

  // ---- Load: each conversation opened cold in a browser of its own (nothing compiled or kept yet), then warm
  for (const size of SIZES) {
    const { browser, tab } = await fresh();
    try {
      let opened = false;
      await step(`open ${size} cold`, async () => {
        await openPage(tab, `${base}/c/${threads[size]}`, `c${size}.cold`, { cold: true, coverage: size === 50 ? first : undefined, size });
        opened = true;
      });
      // A page that never drew (a build that bundled React twice serves a blank one: baseline.md §2) makes every number here meaningless.
      if (passNo === 0 && size === 50 && samples.get("load.c50.cold.composerReady")?.[0] == null) {
        throw new NeverRendered(`the page never became usable on its first open, so nothing was measured${tab.errors.length ? `. It threw: ${tab.errors.slice(0, 3).join(" | ")}` : ""}. Build ui/dist from a clean tree (a worktree whose node_modules links another checkout's can bundle React twice) and run again`);
      }
      await step(`open ${size} warm`, async () => {
        if (!opened) throw new Error("the cold open before it didn't finish, so there was no telling what the cache held");
        await openPage(tab, `${base}/c/${threads[size]}`, `c${size}.warm`, { cold: false, size });
      });
      if (passNo === 0 && size === 50 && !(await tab.perf<number>("P.injected").catch(() => 0))) fail("react hook", "React never handed itself to the injected DevTools hook, so no commit was counted");
      for (const e of new Set(tab.errors)) noteOnce(`the page threw (c${size}): ${e}`);
    } finally { await browser.close(); }
  }

  // ---- The star chart, the same way
  {
    const { browser, tab } = await fresh();
    try {
      await step("star chart", async () => {
        const name = JSON.stringify(t.outpost.name);
        for (const cold of [true, false]) await openPage(tab, t.chart.url + "/", `chart.${cold ? "cold" : "warm"}`, { cold, ready: `document.body && document.body.innerText.includes(${name}) ? performance.now() : 0` });
      });
    } finally { await browser.close(); }
  }

  // ---- The rest of the script, on the 500-row conversation opened and settled
  const { browser, tab } = await fresh();
  try {
    await tab.go(`${base}/c/${threads[500]}`);
    let there = 0;
    for (let i = 0; i < 300 && !there; i++) { there = await tab.perf<number>("P.composerAt && P.lastRowAt").catch(() => 0); if (!there) await wait(100); }
    if (!there) throw new Error(`the 500-row conversation wasn't open in 30s: ${COMPOSER} or its last row never showed`);
    await tab.settle(2000, 20_000);

    // The page as the next step expects it: no reply on its way, no view or pane over it, no
    // decoration, the conversation it was on, and an empty message box. After a step that failed it's
    // loaded afresh with the storage it began with, since a view that opened under a name the run
    // doesn't know can't be seen to be open; after one that went well it's only looked at, and loaded
    // afresh if something is off. What that doesn't put right is thrown, and steps.ts ends the pass there.
    const stored = await tab.page.eval<[string, string][][]>("[localStorage, sessionStorage].map((s) => Object.entries(s))");
    const off = async (size: Size): Promise<string> => {
      if ((await tab.page.eval<string>("location.pathname")) !== `/c/${threads[size]}` || !(await tab.perf<number>("P.composerAt"))) return `the ${size}-row conversation wasn't open`;
      for (const sel of [LOADING, PANEL.sel, ...VIEWS.map((v) => v.sel)]) if (await tab.page.eval<boolean>(drawn(sel))) return `${sel} was still open`;
      return (await tab.page.eval<string>(`document.querySelector(${JSON.stringify(COMPOSER)})?.textContent ?? ""`)).trim() ? "the message box wasn't empty" : "";
    };
    const back = (size: Size) => async (ok: boolean) => {
      await tab.page.send("Page.bringToFront");
      const replying = () => { const seen = t.outpost.events.slice(firstEvent); return seen.some((e) => e.type === "expedition_start" && !seen.some((x) => x.type === "expedition_end" && x.id === e.id)); };
      for (const end = Date.now() + 60_000; replying() && Date.now() < end;) await wait(250);
      if (replying()) throw new Error("a reply was still being streamed a minute later");
      if (ok && !(await off(size))) return;
      await tab.page.eval(`${JSON.stringify(stored)}.forEach((kept, i) => { const s = [localStorage, sessionStorage][i]; s.clear(); for (const [k, v] of kept) s.setItem(k, v); }), 1`);
      await tab.go(`${base}/c/${threads[size]}`);
      await tab.settle(2000, 20_000);
      let wrong = await off(size);
      if (wrong.startsWith("the message box")) { await tab.clearComposer(); wrong = await off(size); } // a draft the page kept
      if (wrong) throw new Error(wrong);
    };
    // A command typed into the message box: the first Enter picks it from the / menu, the second
    // sends it, and what's measured starts there.
    const command = async (name: string, fn: () => Promise<void>) => {
      await tab.clearComposer();
      await tab.type(`/${name}`);
      await wait(250);
      await tab.enter();
      await wait(250);
      const left = await tab.page.eval<string>(`document.querySelector(${JSON.stringify(COMPOSER)})?.textContent ?? ""`);
      if (!left.trim().startsWith(`/${name}`)) throw new Error(`/${name} wasn't in the message box after the / menu (it held "${left.slice(0, 40)}")`);
      if (!(await tab.focusComposer())) throw new Error("the message box lost the keyboard and couldn't be focused again");
      await fn();
    };

    // Idle, in front.
    await step("idle in front", async () => {
      const w = await measure(tab, () => wait(IDLE_S * 1000));
      const perMin = 60_000 / w.ms;
      put("react.idle.commitsPerMin", w.commits * perMin, "/min");
      put("react.idle.renderedPerMin", w.rendered * perMin, "/min");
      put("dom.idle.mutationsPerMin", (w.mut.added + w.mut.removed + w.mut.attrs + w.mut.text) * perMin, "/min");
      put("dom.idle.layoutsPerMin", w.layouts * perMin, "/min");
      put("dom.idle.recalcsPerMin", w.recalcs * perMin, "/min");
      put("dom.idle.scriptMsPerMin", w.scriptMs * perMin, "ms/min");
      put("api.idle.front.requestsPerMin", ownRequests(w.requests).length * perMin, "/min");
      put("api.idle.front.kbPerMin", KB(wireBytes(ownRequests(w.requests))) * perMin, "KB/min");
      if (passNo === 0) {
        const by = new Map<string, number>();
        for (const r of ownRequests(w.requests)) { const p = new URL(r.url).pathname; by.set(p, (by.get(p) ?? 0) + 1); }
        noteOnce(`idle in front (${IDLE_S}s): ${[...by].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ×${n}`).join(", ") || "no requests"}`);
      }
    }, back(500));

    // Idle, hidden: another tab in front, right after the same idle in front.
    await step("idle hidden", async () => {
      const other = await browser.newPage();
      let w: Window | null = null;
      try {
        await browser.cdp.send("Target.activateTarget", { targetId: other.targetId });
        await other.send("Page.bringToFront");
        await wait(1000);
        if (await tab.page.eval<boolean>("document.hidden")) w = await measure(tab, () => wait(IDLE_S * 1000), { walk: false });
      } finally {
        await browser.cdp.send("Target.closeTarget", { targetId: other.targetId }).catch(() => {});
        await tab.page.send("Page.bringToFront");
        await wait(1000);
      }
      if (!w) throw new Error("the page didn't report itself hidden behind another tab");
      const perMin = 60_000 / w.ms;
      put("api.idle.hidden.requestsPerMin", ownRequests(w.requests).length * perMin, "/min");
      put("react.idle.hidden.commitsPerMin", w.commits * perMin, "/min");
      if (passNo === 0) {
        const by = new Map<string, number>();
        for (const r of ownRequests(w.requests)) { const p = new URL(r.url).pathname; by.set(p, (by.get(p) ?? 0) + 1); }
        noteOnce(`idle hidden (${IDLE_S}s): ${[...by].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ×${n}`).join(", ") || "no requests"}`);
      }
    }, back(500));

    // Typing: 20 keys into the message box, then cleared.
    await step("typing", async () => {
      if (!(await tab.focusComposer())) throw new Error("the message box couldn't be focused");
      const text = "measuring each key ty";
      const w = await measure(tab, async () => { await tab.type(text, 60); await wait(500); });
      const typed = await tab.page.eval<string>(`document.querySelector(${JSON.stringify(COMPOSER)})?.textContent ?? ""`);
      if (!typed.replace(/\u00a0/g, " ").includes(text)) throw new Error(`the keys didn't land in the message box, ${COMPOSER} (it held "${typed.slice(0, 40)}")`);
      const inputs = await tab.perf<{ name: string; delay: number; paint: number }[]>("P.inputs");
      const keys = inputs.filter((i) => i.name === "keydown");
      put("react.key.commitsPerKey", w.commits / text.length, "/key");
      put("react.key.renderedPerKey", w.rendered / text.length, "/key");
      put("dom.key.mutationsPerKey", (w.mut.added + w.mut.removed + w.mut.attrs + w.mut.text) / text.length, "/key");
      put("dom.input.keyDelay", median(keys.map((k) => k.delay)), "ms");
      put("dom.input.keyToPaint", median(keys.flatMap((k) => k.paint ?? [])), "ms", "lower", "a key's time stamp to the frame after the page handled it");
      await tab.clearComposer();
      await wait(300);
    }, back(500));

    // Switching conversations: a click on the 50 in the list, then back to the 500 (before any reply
    // is streamed into either, so each one's last row is still the marked one).
    for (const [to, label] of [[50, "to50"], [500, "to500"]] as const) {
      await step(`switch ${label}`, async () => {
        const where = await tab.page.eval<{ x: number; y: number } | null>(`(() => {
          const want = ${JSON.stringify(titleOf(to))};
          const el = [...document.querySelectorAll("button, a, [role=button], [role=link]")].find((e) => e.textContent.trim().startsWith(want) && e.getClientRects().length);
          if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
        })()`);
        if (!where) throw new Error(`"${titleOf(to)}" isn't in the list on the page`);
        await tab.perf("(P.lastRowEl = null, P.lastRowAt = 0, P.lastRowSeen = 0, P.loop(), 1)");
        const w = await measure(tab, async () => {
          await tab.click(where.x, where.y);
          for (let i = 0; i < 300 && !(await tab.perf<number>("P.lastRowAt")); i++) await wait(50);
          await tab.settle(800, 10_000);
        });
        const p = await tab.perf<{ at: number; inputs: { name: string; at: number; delay: number; paint: number }[] }>("({ at: P.lastRowAt, inputs: P.inputs })");
        if (!p.at) throw new Error(`"${titleOf(to)}" was clicked in the list, and its last row never showed`);
        const click = p.inputs.find((i) => i.name === "pointerdown");
        put(`load.switch.${label}.lastRowOnScreen`, click && p.at ? p.at - click.at : null, "ms", "lower", "the click to the conversation's last row on screen");
        put(`dom.input.switch.${label}.toPaint`, click?.paint, "ms");
        put(`react.switch.${label}.commits`, w.commits, "count");
        put(`react.switch.${label}.rendered`, w.rendered, "count");
        put(`dom.switch.${label}.mutations`, w.mut.added + w.mut.removed + w.mut.attrs + w.mut.text, "count");
        put(`api.switch.${label}.requests`, ownRequests(w.requests).length, "count");
      }, back(to));
    }

    // A streamed reply in the conversation that's open: Send, then every delta.
    await step("stream, open conversation", async () => {
      if (!(await tab.focusComposer())) throw new Error("the message box couldn't be focused");
      await tab.type("Perf: stream the fixed reply here.");
      const at = t.outpost.events.length;
      await tab.perf("(P.countFrames(true), 1)");
      const t0 = Date.now();
      let run = "";
      const w = await measure(tab, async () => {
        await tab.enter();
        const start = await t.event("the reply's start", (e) => e.type === "expedition_start" && String(e.thread ?? "") === threads[500], at, 30_000);
        run = String(start.id);
        await t.event("the reply's end", (e) => e.type === "expedition_end" && e.id === run, at, 60_000);
        await wait(500);
      });
      const frames = await tab.perf<{ n: number; over50: number; worst: number }>("({ ...P.frames })");
      await tab.perf("(P.countFrames(false), 1)");
      const inputs = await tab.perf<{ name: string; key: string; delay: number; paint: number }[]>("P.inputs");
      const send = inputs.find((i) => i.name === "keydown" && i.key === "Enter");
      put("dom.input.sendDelay", send?.delay, "ms");
      put("dom.input.sendToPaint", send?.paint, "ms");
      const deltas = w.sse.filter((e) => e.type === "text_delta").length;
      if (!deltas) throw new Error("no text_delta reached the page's event stream while the reply streamed");
      put("api.stream.open.deltasOnStream", deltas, "count", "lower", `the stand-in sends ${DELTAS.length} deltas a reply`);
      perDelta("delta.open", w, deltas);
      put("dom.stream.framesOver50", frames.n ? frames.over50 : null, "count");
      put("dom.stream.worstFrameMs", frames.n ? frames.worst : null, "ms");
      const secs = w.ms / 1000;
      put("api.stream.eventsPerSec", w.sse.length / secs, "/s");
      put("api.stream.kbPerSec", KB(w.sse.reduce((x, e) => x + e.bytes, 0)) / secs, "KB/s");
      put("api.stream.requestsDuringReply", ownRequests(w.requests).length, "count");
      const ticks = probeLines().ticks.filter((k) => k.t >= t0 && k.t <= Date.now());
      put("server.eventLoop.streamP99", ticks.length ? median(ticks.map((k) => k.eld.p99)) : null, "ms", "lower", "the event loop's delay, 99th percentile of each second while a reply streams (median of those seconds)");
      put("server.eventLoop.streamMax", ticks.length ? Math.max(...ticks.map((k) => k.eld.max)) : null, "ms");
      await tab.settle(1000, 10_000);
    }, back(500));

    // A streamed reply in a different conversation (the 50) while the 500 is open.
    await step("stream, other conversation", async () => {
      const at = t.outpost.events.length;
      const w = await measure(tab, async () => {
        const a = await t.outpost.post("/api/send", { text: "Perf: stream the fixed reply over there.", replyTo: runId(50, 49) });
        if (a.status !== 200) throw new Error(`the send was refused: ${JSON.stringify(a.body)}`);
        const start = await t.event("the other reply's start", (e) => e.type === "expedition_start" && String(e.thread ?? "") === threads[50], at, 30_000);
        await t.event("the other reply's end", (e) => e.type === "expedition_end" && e.id === start.id, at, 60_000);
        await wait(500);
      });
      const deltas = w.sse.filter((e) => e.type === "text_delta").length;
      if (!deltas) throw new Error("no text_delta reached the page's event stream while the other reply streamed");
      perDelta("delta.other", w, deltas);
      await tab.settle(1000, 10_000);
    }, back(500));

    // Scrolling the feed: up for 2.5 s, then down again.
    await step("scroll", async () => {
      const box = await tab.page.eval<{ x: number; y: number } | null>(`(() => { const f = document.querySelector(${JSON.stringify(FEED)}); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.left + r.width / 2, y: Math.min(innerHeight - 100, r.top + r.height / 2) }; })()`);
      if (!box) throw new Error(`no feed on the page: ${FEED}`);
      const top = () => tab.page.eval<number>(`document.querySelector(${JSON.stringify(FEED)}).scrollTop + scrollY`);
      const from = await top();
      let up = from;
      await tab.perf("(P.countFrames(true), 1)");
      const w = await measure(tab, async () => {
        for (const dy of [-240, 240]) {
          for (let i = 0; i < 150; i++) { await tab.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: dy }); await wait(16); }
          if (dy < 0) up = await top();
        }
        await wait(300);
      }, { walk: false });
      const f = await tab.perf<{ n: number; over50: number; worst: number }>("({ ...P.frames })");
      await tab.perf("(P.countFrames(false), 1)");
      if (up >= from) throw new Error(`the wheel didn't scroll the feed, ${FEED} (at ${from}, then ${up})`);
      put("dom.scroll.framesOver50", f.n ? f.over50 : null, "count");
      put("dom.scroll.worstFrameMs", f.n ? f.worst : null, "ms");
      put("dom.scroll.frames", f.n || null, "count", "higher", "frames drawn while the feed scrolled for 5 s");
      put("react.scroll.commits", w.commits, "count");
      await tab.settle(1000, 10_000);
    }, back(500));

    // A panel opened and closed: the notes pane.
    await step("panel", async () => {
      for (const way of ["open", "close"]) {
        await command(PANEL.command, async () => {
          const w = await measure(tab, async () => { await tab.enter(); await wait(1200); });
          const there = await tab.page.eval<boolean>(drawn(PANEL.sel));
          if (there !== (way === "open")) throw new Error(`${PANEL.sel} ${there ? "was still there after the /command that closes it" : `didn't show after /${PANEL.command}`}`);
          put(`react.panel.${way}.commits`, w.commits, "count");
          put(`react.panel.${way}.rendered`, w.rendered, "count");
          put(`dom.panel.${way}.mutations`, w.mut.added + w.mut.removed + w.mut.attrs + w.mut.text, "count");
        });
        await tab.clearComposer();
      }
    }, back(500));

    // Each view that's a script of its own, the first time it's opened: Enter to drawn.
    for (const { command: name, sel, close } of VIEWS) {
      await step(`view ${name}`, async () => {
        if (await tab.page.eval<boolean>(drawn(sel))) throw new Error(`${sel} was on the page before /${name} was sent`);
        let at = 0;
        await command(name, async () => {
          await tab.perf("(P.inputs = [], 1)");
          const shown = tab.when(`${drawn(sel)} && !document.querySelector(${JSON.stringify(LOADING)})`);
          await tab.enter();
          at = await shown;
          const enter = (await tab.perf<{ name: string; key: string; at: number }[]>("P.inputs")).find((i) => i.key === "Enter");
          if (at) put(`load.view.${name}.firstOpen`, enter ? at - enter.at : null, "ms", "lower", "Enter on its /command to the view drawn (the views are fetched ahead a moment after the page opens)");
        });
        if (!at) throw new Error(`${sel} didn't show within 15s of /${name}`);
        // Closed as a person would, and it has to work: when it doesn't, `back` loads the page afresh for the next step.
        // Settled first: the terminal takes the keyboard once it's ready, which on a busy machine is well after it's drawn.
        await wait(800);
        await tab.settle(500, 10_000);
        if (close === "escape") await tab.escape(); else await command(name, () => tab.enter());
        if (!(await tab.when(`!document.querySelector(${JSON.stringify(sel)})`, 5000))) throw new Error(`${sel} didn't close within 5s of ${close === "escape" ? "Escape" : `/${name} again`}`);
        await tab.clearComposer();
        await wait(500);
      }, back(500));
    }

    // The decoration's CPU, reported (area 9 owns it): every Chrome process's CPU over CPU_S, winter on and off.
    await step("decoration cpu", async () => {
      for (const [mode, set] of [["decor", { "camp-season": "winter", "camp-decor-piles": "1" }], ["nodecor", { "camp-season": "" }]] as const) {
        await tab.page.eval(`${Object.entries(set).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(" ")} 1`);
        await tab.go(`${base}/c/${threads[50]}`);
        await wait(8000);
        if (!(await tab.perf<number>("P.composerAt"))) throw new Error(`the 50-row conversation didn't open: ${COMPOSER} never showed`);
        for (const sel of DECOR) {
          const there = await tab.page.eval<boolean>(drawn(sel));
          if (there !== (mode === "decor")) throw new Error(`${sel} ${there ? "was still drawn with the decoration off" : "wasn't drawn with the winter decoration on"}`);
        }
        const snap = async () => (await browser.cdp.send("SystemInfo.getProcessInfo")).processInfo as { id: number; type: string; cpuTime: number }[];
        const a = await snap(); const t0 = Date.now();
        await wait(CPU_S * 1000);
        const z = await snap(); const secs = (Date.now() - t0) / 1000;
        const by: Record<string, number> = {};
        for (const q of z) { const s = a.find((x) => x.id === q.id); if (s) by[q.type] = (by[q.type] ?? 0) + (q.cpuTime - s.cpuTime); }
        put(`cpu.${mode}.renderer`, (by.renderer / secs) * 100, "% core", "lower", `CPU of Chrome's renderers over ${CPU_S}s on the 50-row conversation (100 = one core)`);
        put(`cpu.${mode}.gpu`, ((by.GPU ?? by.gpu) / secs) * 100, "% core");
      }
    }, back(50));

    // The server: time per route, the biggest answers, memory.
    await step("server", async () => {
      const { reqs, ticks } = probeLines();
      const mine = reqs.filter((r) => r.t >= passStart && !/event-stream/.test(r.ct));
      const by = new Map<string, Served[]>();
      for (const r of mine) { const k = routeOf(r.m, r.u); by.set(k, [...(by.get(k) ?? []), r]); }
      for (const [route, rs] of by) {
        if (rs.length < 2 && !/conversation/.test(route)) continue;
        const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
        put(`server.route.${route}.p50`, quantile(ms, 0.5), "ms");
        put(`server.route.${route}.p95`, quantile(ms, 0.95), "ms");
        put(`server.route.${route}.calls`, rs.length, "count");
      }
      for (const size of SIZES) {
        const c = mine.filter((r) => r.u.startsWith("/api/conversation?") && r.u.includes(threads[size]));
        put(`api.conversation.c${size}.kb`, c.length ? KB(Math.max(...c.map((r) => r.b))) : null, "KB", "lower", "the biggest answer to /api/conversation for that conversation");
        put(`server.conversation.c${size}.ms`, c.length ? median(c.map((r) => r.ms)) : null, "ms");
      }
      if (passNo === 0) {
        const top = [...mine].filter((r) => !r.u.startsWith("/assets/")).sort((a, b) => b.b - a.b).filter((r, i, all) => all.findIndex((x) => routeOf(x.m, x.u) === routeOf(r.m, r.u)) === i).slice(0, 8);
        noteOnce(`biggest answers (pass 1): ${top.map((r) => `${routeOf(r.m, r.u)} ${KB(r.b).toFixed(1)} KB`).join(", ")}`);
      }
      const last = ticks.filter((k) => k.t >= passStart).at(-1);
      put("server.heapMB", last ? MB(last.heap) : null, "MB");
      put("server.rssMB", last ? MB(last.rss) : null, "MB");
    });

    if (o.soak && SOAK_S > 0) await step("soak", () => soak(t, tab, threads));
  } finally {
    await browser.close();
  }
}

// ---------- The soak: replies streamed back to back into the open conversation ----------
async function soak(t: Throwaway, tab: Tab, threads: Record<Size, string>) {
  await tab.go(`${t.outpost.base}/c/${threads[500]}`);
  await tab.settle(2000, 30_000);
  if (!(await tab.perf<number>("P.composerAt")) || !(await tab.page.eval<boolean>(drawn(FEED)))) throw new Error(`the 500-row conversation didn't open: ${COMPOSER} or ${FEED} never showed`);
  const heard = tab.sse.length;
  const read = async () => {
    const collected = await tab.page.send("HeapProfiler.collectGarbage").then(() => true, () => false); // without it the heap isn't the number its name says
    const m = await tab.metrics();
    const tick = probeLines().ticks.filter((k) => k.t > Date.now() - 15_000).at(-1); // an older one says nothing of now
    let detached: number | null = null;
    try { detached = ((await tab.page.send("DOM.getDetachedDomNodes")).detachedNodes as unknown[]).length; } catch { /* not in this Chrome: the number fails by name below */ }
    return { heap: collected ? m.JSHeapUsedSize : NaN, nodes: m.Nodes, elements: await tab.page.eval<number>("document.getElementsByTagName('*').length"), server: tick?.heap ?? NaN, rss: tick?.rss ?? NaN, detached };
  };
  const a = await read();
  const end = Date.now() + SOAK_S * 1000;
  let replies = 0, last = runId(500, 499);
  while (Date.now() < end) {
    const at = t.outpost.events.length;
    const r = await t.outpost.post("/api/send", { text: `Perf soak ${replies + 1}.`, replyTo: last });
    if (r.status !== 200) throw new Error(`soak send refused: ${JSON.stringify(r.body)}`);
    const start = await t.event("a soak reply's start", (e) => e.type === "expedition_start" && String(e.thread ?? "") === threads[500], at, 30_000);
    await t.event("a soak reply's end", (e) => e.type === "expedition_end" && e.id === start.id, at, 60_000);
    last = String(start.id);
    replies++;
  }
  await wait(3000);
  if (!tab.sse.slice(heard).some((e) => e.type === "text_delta")) throw new Error("no text_delta reached the page's event stream during the soak");
  const z = await read();
  const minutes = SOAK_S / 60;
  const n = `a soak of ${minutes.toFixed(1)} min: ${replies} replies streamed back to back into the open 500-row conversation`;
  put("soak.replies", replies, "count", "higher", n);
  put("soak.page.heapBeforeMB", MB(a.heap), "MB");
  put("soak.page.heapAfterMB", MB(z.heap), "MB", "lower", "after a forced garbage collection");
  put("soak.page.nodesBefore", a.nodes, "count");
  put("soak.page.nodesAfter", z.nodes, "count");
  put("soak.page.elementsAfter", z.elements, "count");
  put("soak.page.detachedNodesAfter", z.detached, "count");
  put("soak.server.heapBeforeMB", MB(a.server), "MB");
  put("soak.server.heapAfterMB", MB(z.server), "MB", "lower", "not after a collection: the server's heap as its last second reported it");
  put("soak.server.rssAfterMB", MB(z.rss), "MB");
  noteOnce(n);
}

const machine: Record<string, unknown> = {};

// Waits (up to --wait minutes, 30 by default) for the 1-minute load to be at or under the limit, and
// says what it was when the wait ended. Every reading taken is kept in `seen`.
async function quiet(seen: number[]): Promise<number> {
  for (const end = Date.now() + opt("--wait", 30) * 60_000; ;) {
    const l = Math.round(loadavg()[0] * 100) / 100;
    seen.push(l);
    if (l <= LOAD_LIMIT || Date.now() > end) return l;
    say(`the machine's load is ${l.toFixed(2)}, over ${LOAD_LIMIT}: waiting for it to drop`);
    await wait(30_000);
  }
}

async function compare() {
  const [a, b] = args.filter((x) => x.endsWith(".json"));
  if (!a || !b) { console.error("perf: --compare needs two run files: npm run perf -- --compare before.json after.json"); return 2; }
  const read = (file: string) => ({ file, run: JSON.parse(readFileSync(file, "utf8")) as Run });
  const { text, code } = compareReport(read(a), read(b), { onlyMoved: has("--moved"), anyway: has("--anyway") });
  console.log(text);
  return code;
}

async function main(): Promise<number> {
  if (has("--compare")) return compare();
  const chrome = findChrome();
  if (!chrome) { console.error("perf: no Chrome or Chromium found (set PERF_CHROME to its path)"); return 2; }

  // The machine's load first: a run taken above 5 can't be compared with another.
  const before: number[] = [];
  await quiet(before);

  const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
  const commit = git("rev-parse", "--short=8", "HEAD");
  const scriptCommit = git("log", "-1", "--format=%h", "--abbrev=8", "--", "tests/perf");
  const dirty = git("status", "--porcelain", "--", "src", "ui", "scripts").length > 0;
  if (dirty) notes.push("the tree had uncommitted changes under src/, ui/ or scripts/ when this was run");

  if (!has("--no-build")) {
    say("building the page (npm run ui:build)…");
    const b = spawnSync("npm", ["run", "ui:build"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
    if (b.status !== 0) { console.error("perf: the page didn't build"); return 1; }
  }
  if (!existsSync(join(ROOT, "ui", "dist", "index.html"))) { console.error("perf: ui/dist hasn't been built"); return 1; }
  const b = bundles();
  firstLoad = b.named;
  // Taken once (a file's size doesn't vary), and put on every pass so it reads like the rest.
  const bundleNumbers = () => {
    put("assets.firstLoad.jsRawKB", KB(b.js.raw), "KB");
    put("assets.firstLoad.jsGzipKB", KB(b.js.gz), "KB", "lower", "zlib level 9, as the 12/10 baseline measured it");
    put("assets.firstLoad.jsBrKB", KB(b.js.br), "KB", "lower", "the .br copy the outpost sends");
    put("assets.firstLoad.cssRawKB", KB(b.css.raw), "KB");
    put("assets.firstLoad.cssGzipKB", KB(b.css.gz), "KB");
    put("assets.firstLoad.cssBrKB", KB(b.css.br), "KB");
    put("assets.firstLoad.files", b.named.length, "count");
    put("assets.indexChunk.rawKB", b.index ? KB(b.index.raw) : null, "KB");
    put("assets.chunks", b.chunks, "count", "lower", "every .js file the build made");
  };

  Object.assign(machine, { platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, cores: cpus().length, memGB: Math.round(totalmem() / 2 ** 30), node: process.version, headless: has("--headless") });
  say(`commit ${commit}${dirty ? " (with changes)" : ""}, ${PASSES} passes, load ${before.at(-1)}`);

  const scratch = mkdtempSync(join(tmpdir(), "outpost-perf-"));
  probeFile = join(scratch, "probe.jsonl");
  const model = await startPerfModel();
  let t: Throwaway | null = null;
  const passLoad: { start: number; end: number }[] = [];
  let ending = false;
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => {
    if (ending) return; ending = true;
    say(`${sig}: stopping the outpost and removing it`);
    void (async () => { await t?.close(); await model.close(); rmSync(scratch, { recursive: true, force: true }); process.exit(130); })();
  });
  const started = new Date();
  try {
    const nodeOptions = [process.env.NODE_OPTIONS ?? "", `--import=${pathToFileURL(join(ROOT, "tests", "perf", "probe.mjs")).href}`].join(" ").trim();
    t = await makeThrowaway({ name: "Perf", env: { ...model.env, CAMP_CODEMAP: "off", NODE_OPTIONS: nodeOptions, PERF_PROBE_OUT: probeFile }, patience: 2 });
    const signedIn = await t.chart.signIn();
    if (signedIn.status !== 200) throw new Error(`couldn't sign in to the chart: ${JSON.stringify(signedIn.body)}`);
    const { threads } = seed(t.outpost.dir);
    say(`outpost on :${t.outpost.port}, chart on :${t.chart.port}, in ${t.tmp}`);
    // A first start that isn't measured: what an outpost does once (its first files, the day's
    // brief) is done before pass 1, so pass 1 starts like the others.
    const warm = await t.outpost.launch();
    if (warm.status !== 200) throw new Error(`the outpost didn't launch: ${JSON.stringify(warm.body)}`);
    await wait(8000);
    for (passNo = 0; passNo < PASSES; passNo++) {
      // Each pass starts on a quiet machine: the last pass's own work is still in the 1-minute load for a while.
      const start = await quiet(before);
      say(`pass ${passNo + 1} of ${PASSES} (load ${start})…`);
      const t0 = Date.now();
      walked.begin(passNo + 1);
      await step("bundle sizes", async () => bundleNumbers());
      try { await pass(t, chrome, b.named, threads, { soak: passNo === PASSES - 1 }); }
      catch (e) {
        if (e instanceof NeverRendered) throw e;
        // One pass that broke (Chrome didn't start, the outpost didn't come up) is noted, and the next one goes on.
        fail("the rest of the pass", e instanceof Error ? e.message : String(e));
      }
      const end = Math.round(loadavg()[0] * 100) / 100;
      passLoad.push({ start, end });
      say(`pass ${passNo + 1} done in ${Math.round((Date.now() - t0) / 1000)}s (load ${end})`);
    }
  } catch (e) {
    console.error(`perf: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    for (const l of t?.said(15) ?? []) console.error(`  | ${l}`);
    fail("the run", `it stopped here: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    const closed = await t?.close();
    await model.close();
    rmSync(scratch, { recursive: true, force: true });
    for (const l of closed?.left ?? []) console.error(`perf: left behind: ${l}`);
  }

  // What decides "comparable" is the load each pass started at; the load at a pass's end has the pass's own work in it.
  const readings = passLoad.map((p) => p.start);
  const metrics: Record<string, Metric> = {};
  for (const [k, spec] of specs) {
    const m = summarize(samples.get(k) ?? [], spec.unit, spec.better, spec.note);
    if (m.samples.length) metrics[k] = m;
  }
  const run: Run = {
    version: 1, date: started.toISOString(), commit, scriptCommit, dirty, passes: passLoad.length, machine,
    load: { before, passes: passLoad, max: Math.max(...readings, 0) },
    comparable: comparableLoad(readings), notes, failures, metrics,
  };
  if (!run.comparable) notes.unshift(`NOT COMPARABLE: a pass started with the machine's load (1 minute) at ${run.load.max}, over ${LOAD_LIMIT}`);
  const out = has("--out") ? resolve(args[args.indexOf("--out") + 1]) : join(ROOT, "notes", "hardening", "perf");
  mkdirSync(out, { recursive: true });
  const file = join(out, `${started.toISOString().slice(0, 10)}-${commit}.json`);
  writeFileSync(file, JSON.stringify(run, null, 2) + "\n");
  console.log("\n" + formatRun(run));
  if (notes.length) console.log("\n" + notes.map((n) => `- ${n}`).join("\n"));
  say(`${Object.keys(metrics).length} numbers from ${run.passes} passes${run.comparable ? "" : " (NOT COMPARABLE: load over 5)"}, written to ${file}`);
  if (failures.length) console.error(`\nperf: ${failures.length} step${failures.length === 1 ? "" : "s"} FAILED, so this run is missing what they measure:\n${failures.map((f) => `  ${failureLine(f)}`).join("\n")}`);
  return run.passes === PASSES && !failures.length ? 0 : 1;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
