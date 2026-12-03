// Replaying a bug report in a crew member's own tab, step by step, and saying where what happened
// stopped matching what was recorded.
//
// Each step is done the way the crew's own browser tools would do it (the same clicks and keys
// over CDP, in their tab, which you can watch and take over). What a step was done to is found
// again by its locator (locators.service.ts): test id, role and name, label, text, then CSS.
//
// It diverges when a step's element can't be found, or when the page is somewhere other than the
// recording was after a step. Both are given a few seconds first: a click that asks the server
// something and then goes to another page is still on the old one a moment after, and the page
// it goes to draws what's on it a moment after that. If every step goes through, what the
// replay's console and requests show is set against what the recording caught: the same failing
// request or error again means the bug is reproduced.
//
// The tab is given the size the recording was made at before the first step (a page that folds
// its menu away below some width has other things to click), and its own size back at the end.
//
// A masked step (a password) can't be replayed: the report doesn't hold it. Replay stops there
// and says so; it can be picked up from the next step once the user has typed it.
//
// A report that came from outside (report.from: a file someone handed over, or an upload link) is
// someone else's list of things to do in this outpost's browser, and where it came from is how far
// it's trusted, not a label: none of it is done until whoever is asked says so, once, told which
// sites it opens and acts on (`outside`). That holds on local pages too, where the crew otherwise
// acts freely: a stranger's steps against the app running on this machine are the case that
// matters. With nobody to ask it isn't replayed at all.
//
// What was named in the asking is then all it may act on. A step of such a report that doesn't say
// which page it's done on refuses the replay (there'd be no site to name); the first step's page
// is always opened, so it never starts on whatever the tab happened to be showing; and before each
// step the tab's own address is looked at, and a site that wasn't named stops it there.

import type { BrowserCrew } from "../../shared/browser.js";
import type { BugReport, StepLocator } from "../../shared/bugreport.js";
import { BrowserHeld, crewDriver, crewLogs, crewOpen, sensitiveField, type FieldInfo } from "./browser.service.js";
import { failuresOf, requestLine, stepLine } from "./bugreport.service.js";
import { actExpression, sayLocator, setFocusedExpression } from "./locators.service.js";

export type ReplayStep = { n: number; did: string; ok: boolean; said?: string };
export type ReplayResult = {
  steps: ReplayStep[];
  // Why it stopped before the end: behaviour diverged, a step it won't do (masked, or not allowed), or one that failed.
  stopped?: { n: number; kind: "diverged" | "masked" | "refused" | "failed"; why: string };
  reproduced: string[]; // what the recording caught going wrong that happened again
  missing: string[]; // …and what didn't
  extra: string[]; // what went wrong in the replay that the recording didn't have
  url: string; // where the tab ended
};

// Before a step that acts on the page: nothing to go ahead, or the words that say why not
// (the user didn't approve acting on this site). The crew's tool passes its own gate.
export type ReplayGate = (what: string) => Promise<string | undefined>;
// Before any step of a report that came from outside: nothing to go ahead, or the words that say
// why not. hosts: the sites its steps open and act on.
export type OutsideGate = (hosts: string[]) => Promise<string | undefined>;

const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return ""; } };
// Where a step is done: the page it opens, or the page it happened on.
const placeOf = (s: BugReport["steps"][number]): string => (s.kind === "navigate" ? s.to : s.url);

// The sites a report's steps (from..until) open and act on, as it tells it.
export function replayHosts(report: BugReport, from = 1, until = report.steps.length): string[] {
  const hosts = new Set<string>();
  for (const s of report.steps) if (s.n >= from && s.n <= until && s.kind !== "note") hosts.add(hostOf(placeOf(s)));
  hosts.delete("");
  return [...hosts];
}

// How long a step's page, and the thing a step is done to, are waited for before it's a divergence.
export const ARRIVE_MS = 4000, FIND_MS = 2000;
const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

type Driver = Awaited<ReturnType<typeof crewDriver>>;
// Give the tab the size the report was recorded at. Answers how to put back the size it had, or
// nothing if it was that size already (or the page couldn't say). Kept within what a window can
// be: a report from outside says what it likes. The tab's own scale is kept: layout goes by size.
export const REPLAY_SIDE = { min: 200, max: 4096 };
async function sizeAs(d: Driver, v: BugReport["viewport"]): Promise<(() => Promise<void>) | undefined> {
  const side = (n: unknown) => Math.max(REPLAY_SIDE.min, Math.min(REPLAY_SIDE.max, Math.round(Number(n))));
  const width = side(v?.width), height = side(v?.height);
  const now = (await d.send("Runtime.evaluate", { expression: "[innerWidth, innerHeight, devicePixelRatio]", returnByValue: true }))?.result?.value as unknown;
  if (!Number.isFinite(width + height) || !Array.isArray(now) || !now.every((n) => typeof n === "number" && n > 0)) return undefined;
  const [w, h, scale] = now as number[];
  if (w === width && h === height) return undefined;
  const set = (width: number, height: number) => d.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  await set(width, height);
  return async () => { await set(w, h); };
}

const MODS: Record<string, number> = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
const samePage = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, ""); } catch { return a === b; } };
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };

export async function replayReport(who: BrowserCrew, report: BugReport, o: { from?: number; until?: number; gate?: ReplayGate; outside?: OutsideGate } = {}): Promise<ReplayResult> {
  const from = Math.max(1, Math.round(o.from ?? 1)), until = Math.min(report.steps.length, Math.round(o.until ?? report.steps.length));
  const out: ReplayResult = { steps: [], reproduced: [], missing: [], extra: [], url: "" };
  const began = Date.now();
  const steps = report.steps.filter((s) => s.n >= from && s.n <= until);
  // Picked up partway, with no page open yet: start from the page that step was on.
  let opened = false;
  // The tab at the recording's size, from before the first step that's done. (A crew member with
  // no tab yet gets one from the first page opened: that page is opened again once it's sized.)
  let sized = false, unsize: (() => Promise<void>) | undefined;
  const size = async (): Promise<boolean> => {
    if (sized) return false;
    const d = await crewDriver(who).catch((e) => { if (e instanceof BrowserHeld) throw e; return null; });
    if (!d) return false;
    sized = true;
    unsize = await sizeAs(d, report.viewport).catch(() => undefined);
    return !!unsize;
  };
  const open = async (url: string) => {
    await size();
    const r = await crewOpen(who, url);
    return (await size()) ? crewOpen(who, url) : r;
  };

  // The sites named when a report from outside was allowed: all it may act on.
  let named: Set<string> | undefined;
  if (report.from && steps.length) {
    // (A step that doesn't say where it's done would be done wherever the tab is, which nobody was asked about.)
    const blind = steps.find((s) => s.kind !== "note" && !hostOf(placeOf(s)));
    const hosts = replayHosts(report, from, until);
    const no = blind ? `Step ${blind.n} of this report, which came from outside this outpost, doesn't say which page it's done on, so there's no saying to the user where it would act. It isn't replayed.`
      : o.outside ? await o.outside(hosts)
      : "This report came from outside this outpost, and nobody was asked whether its steps may be done here.";
    if (no) out.stopped = { n: (blind ?? steps[0]).n, kind: "refused", why: no };
    named = new Set(hosts);
  }

  try {
  for (const s of out.stopped ? [] : steps) {
    const did = stepLine(s);
    if (s.kind === "note") {
      // (What was done in a frame isn't among the steps, so from here the page may not be where the recording's was.)
      out.steps.push({ n: s.n, did, ok: true, ...(s.frame ? { said: "not replayed: what was done in the frame isn't in the report" } : s.closed ? { said: "not replayed: what was typed there isn't in the report" } : {}) });
      continue;
    }
    try {
      if (s.kind === "navigate") {
        const r = await open(s.to);
        opened = true;
        out.steps.push({ n: s.n, did, ok: true, ...(r.loaded ? {} : { said: "still loading after 10 seconds" }) });
        continue;
      }
      // (A report from outside always starts on its own first page, never on what the tab was showing.)
      if (!opened && (from > 1 || named)) { await open(s.url); opened = true; }
      const no = await o.gate?.(did);
      if (no) { out.stopped = { n: s.n, kind: "refused", why: no }; break; }
      const d = await crewDriver(who);
      opened = true;
      await size();
      if (named) {
        // Where the tab is, as Chrome has it (a page sent on somewhere else is there by now).
        const history = await d.send("Page.getNavigationHistory").catch(() => null);
        const at = hostOf(String(history?.entries?.[history.currentIndex]?.url ?? d.tab().url));
        if (!named.has(at)) {
          out.stopped = { n: s.n, kind: "refused", why: `The tab is at ${at || "a page that has no site"}, which isn't one of the sites the user was told this report acts on (${[...named].join(", ")}). The step wasn't done.` };
          break;
        }
      }
      type Acted = { found: boolean; by?: string; many?: number; moved?: boolean; x?: number; y?: number; shown?: boolean; field?: FieldInfo; value?: string; wrong?: string };
      const once = async (what: Parameters<typeof actExpression>[1], value?: unknown) => {
        const target = (s as { target?: StepLocator }).target;
        const r = await d.send("Runtime.evaluate", { expression: actExpression(target!, what, value), returnByValue: true, awaitPromise: true });
        return (r?.result?.value ?? { found: false }) as Acted;
      };
      // (Nothing is done to a thing that isn't found, so looking again does it once at most.)
      // showing: wait for it to be showing too, as a click needs (a button that fades in, or is
      // shown once the page has its data, is there before it can be clicked).
      const act = async (what: Parameters<typeof actExpression>[1], value?: unknown, showing = false) => {
        const until = Date.now() + FIND_MS;
        for (;;) {
          const r = await once(what, value).catch((e) => { if (Date.now() >= until) throw e; return { found: false } as Acted; }); // (a page between two documents can't answer)
          if ((r.found && (r.shown || !showing)) || Date.now() >= until) return r;
          await pause(100);
        }
      };
      const lost = () => { out.stopped = { n: s.n, kind: "diverged", why: `${sayLocator((s as { target?: StepLocator }).target)} isn't on the page (${pathOf(d.tab().url)}), so the step couldn't be done.` }; };
      let said = "";
      const found = (r: { by?: string; many?: number; moved?: boolean }) => {
        const t = (s as { target?: StepLocator }).target;
        const better = !!t && !!(t.testId || (t.role && t.name) || t.label || t.placeholder || t.text);
        said = r.by === "css" && better ? `found only by its CSS path: nothing there is ${sayLocator(t)} any more, so this may not be the same thing`
          : `found by ${r.by}${(r.many ?? 1) > 1 ? ` (${r.many} matched: the first was used)` : ""}` +
            (r.moved ? `, but not in the part of the page the recording had it in (${t?.hosts?.length ? "its component isn't where it was" : "it's inside a component now, or the recording didn't say which"}): this may not be the same thing` : "");
      };

      if (s.kind === "click") {
        const r = await act("point", undefined, true);
        if (!r.found) { lost(); break; }
        if (!r.shown) { out.stopped = { n: s.n, kind: "diverged", why: `${sayLocator(s.target)} is on the page but isn't showing, so it couldn't be clicked.` }; break; }
        if (r.field?.tag === "input" && r.field.type === "file") { out.stopped = { n: s.n, kind: "refused", why: "It's a file input: choosing a file for a page is left to the user." }; break; }
        found(r);
        await d.clickAt(r.x!, r.y!);
        await d.settle();
      } else if (s.kind === "type") {
        if (s.masked) { out.stopped = { n: s.n, kind: "masked", why: `What was typed into ${sayLocator(s.target)} is masked in the report (a password or card field). Ask the user to type it in your tab, then replay from step ${s.n + 1}.` }; break; }
        const r = await act("focus");
        if (!r.found) { lost(); break; }
        const sensitive = sensitiveField(r.field ?? null);
        if (sensitive) { out.stopped = { n: s.n, kind: "refused", why: `${sayLocator(s.target)} is ${sensitive}: that's left to the user to type.` }; break; }
        found(r);
        // What it held is selected, so this replaces it; a field that takes no typed text (a date, a range) is set outright.
        if (s.text) await d.send("Input.insertText", { text: s.text });
        else await d.press("Backspace", 0);
        const now = await act("point");
        if (now.found && now.field?.tag !== "div" && now.value !== undefined && now.value !== s.text && /^(input|textarea)$/.test(now.field?.tag ?? "")) {
          await d.send("Runtime.evaluate", { expression: setFocusedExpression(s.text) });
        }
      } else if (s.kind === "select") {
        const r = await act("select", s.value);
        if (!r.found) { lost(); break; }
        if (r.wrong || r.value !== s.value) { out.stopped = { n: s.n, kind: "diverged", why: `${sayLocator(s.target)} has no option ${JSON.stringify(s.option || s.value)} to choose.` }; break; }
        found(r);
      } else if (s.kind === "key") {
        if (s.target) { const r = await act("point"); if (!r.found) { lost(); break; } }
        const mods = s.modifiers.reduce((m, name) => m | (MODS[name] ?? 0), 0);
        await d.press(s.key, mods, s.code || undefined);
        if (s.key === "Enter") await d.settle();
      } else if (s.kind === "scroll") {
        if (s.target) { const r = await act("scroll", { x: s.x, y: s.y }); if (!r.found) { lost(); break; } }
        else await d.send("Runtime.evaluate", { expression: `window.scrollTo(${Number(s.x) || 0}, ${Number(s.y) || 0})` });
      }
      out.steps.push({ n: s.n, did, ok: true, ...(said ? { said } : {}) });

      // Where the recording was once this step had been done: where its next step happened.
      const next = report.steps.slice(s.n).find((x) => x.kind !== "note");
      const expected = next ? (next.kind === "navigate" ? undefined : next.url) : report.end.url;
      if (expected && !samePage(d.tab().url, expected)) {
        // Not there yet isn't somewhere else: a click that saves and then goes on gets there a moment later.
        const until = Date.now() + ARRIVE_MS;
        while (!samePage(d.tab().url, expected) && Date.now() < until) await pause(100);
        const here = d.tab().url;
        if (!samePage(here, expected)) {
          out.stopped = { n: s.n, kind: "diverged", why: `After it the page is at ${here}; in the recording it was at ${expected}.` };
          break;
        }
        await d.settle();
      }
    } catch (e) {
      // (BrowserHeld, the user having taken the tab, is for the tool to say in its own words.)
      if (e instanceof BrowserHeld) throw e;
      out.stopped = { n: s.n, kind: "failed", why: e instanceof Error ? e.message : String(e) };
      break;
    }
  }
  } finally {
    // (Whatever happened, the user having taken the tab over included.)
    await unsize?.().catch(() => {});
  }
  if (out.stopped) out.steps.push({ n: out.stopped.n, did: stepLine(report.steps[out.stopped.n - 1]), ok: false, said: out.stopped.why });

  // What went wrong this time, against what the recording caught. (A moment first, for a request the last step set off.)
  await new Promise((ok) => setTimeout(ok, 600));
  try {
    const logs = await crewLogs(who);
    out.url = logs.tab.url;
    const was = failuresOf(report);
    const bare = (method: string, url: string, status?: number, error?: string) => `${method} ${pathOf(url)} → ${status || error || "no answer"}`;
    const nowFailed = new Set(logs.failed.filter((f) => f.at >= began && !/\/favicon\.ico(\?|$)/.test(f.url)).map((f) => bare(f.method, f.url, f.status, f.error)));
    const nowErrors = logs.console.filter((l) => l.at >= began && l.level === "error" && !/^Failed to load resource:/.test(l.text)).map((l) => l.text);
    const seen = new Set<string>();
    for (const r of was.requests) {
      const key = bare(r.method, r.url, r.status, r.error);
      if (seen.has(key)) continue;
      seen.add(key);
      (nowFailed.has(key) ? out.reproduced : out.missing).push(requestLine(r));
    }
    for (const l of was.errors) {
      const key = `console: ${l.text.slice(0, 200)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      (nowErrors.some((t) => t.slice(0, 200) === l.text.slice(0, 200)) ? out.reproduced : out.missing).push(`Console error: ${l.text.slice(0, 300)}`);
    }
    for (const f of nowFailed) if (!seen.has(f)) out.extra.push(f);
    for (const t of new Set(nowErrors)) if (!seen.has(`console: ${t.slice(0, 200)}`)) out.extra.push(`Console error: ${t.slice(0, 300)}`);
  } catch { /* no tab was ever opened */ }
  return out;
}

// The replay in words, for the crew member who ran it.
export function replayText(report: BugReport, r: ReplayResult): string {
  const lines = r.steps.map((s) => `${s.ok ? "✓" : "✗"} ${s.n}. ${s.did}${s.said ? ` — ${s.said}` : ""}`);
  const done = r.steps.filter((s) => s.ok).length;
  const had = failuresOf(report);
  let verdict: string;
  if (r.stopped?.kind === "diverged") verdict = `Behaviour diverged at step ${r.stopped.n}: ${r.stopped.why}`;
  else if (r.stopped) verdict = `Stopped at step ${r.stopped.n}: ${r.stopped.why}`;
  else if (r.reproduced.length) verdict = `Reproduced: every step went through, and what the recording caught going wrong happened again.`;
  else if (had.requests.length || had.errors.length) verdict = `Not reproduced: every step went through, but what the recording caught going wrong didn't happen this time.`;
  else verdict = `Every step went through with nothing diverging. The recording caught no failing request or console error to compare against: look at the page (browser_read, browser_screenshot) against what the report says happened.`;
  const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.slice(0, 15).map((i) => `- ${i}`)] : []);
  return [
    `Replayed ${done} of ${report.steps.length} steps of ${report.id} in your tab${r.url ? `, now at ${r.url}` : ""}.`,
    ...lines, "", verdict,
    ...list("Happened again", r.reproduced), ...list("Didn't happen this time", r.missing), ...list("Went wrong in the replay only", r.extra),
  ].join("\n");
}
