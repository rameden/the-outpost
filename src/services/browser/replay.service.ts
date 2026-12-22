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
// its menu away below some width has other things to click), and at the end the size the browser
// has it down as then: the panel may have been resized meanwhile.
//
// A step is done only to a thing that's showing, as whoever recorded it must have had it: a click
// also waits for nothing to be in front of it. A thing that's there and hidden stops the replay
// with the step undone, never with the keys gone to whatever had the keyboard instead.
//
// A replay ends: a step that hasn't finished in half a minute stops it (a page stuck in a dialog
// of its own answers nothing), so does a quarter of an hour of steps, the crew member's run being
// stopped, and their tab being closed.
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
// step the tab's own address is looked at, and a site that wasn't named stops it there. A frame
// on a named page is another page, of whatever site, and the page isn't asked about it: before a
// step, before the click or the keys of it and after it, every frame the tab holds is read from
// Chrome (framesOf), and one at a site that wasn't named stops the replay, saying which. Nor is
// such a report's step done to a frame itself, its click done where it would land in one, or its
// keys pressed while the keyboard is in one. (A recording never has a step done inside a frame,
// so nothing recorded is lost by it.)
//
// What's asked of the page (where a thing is, whether it's showing, what has the keyboard) is
// asked in a world of the replay's own (Page.createIsolatedWorld): the same document, and none of
// what the page's script has put in place of document.elementFromPoint or activeElement.
//
// A step that's stopped part-way says whether it was done. Once a click or a key has been sent it
// is let land (a few seconds) before the replay answers, so "stopped" never comes back with the
// click still on its way: picking up from that step would click twice.

import type { BrowserCrew } from "../../shared/browser.js";
import type { BugReport, StepLocator } from "../../shared/bugreport.js";
import { maskCards, maskText, maskUrl } from "../../shared/masking.js";
import { redact } from "../../utils/redact.js";
import { BrowserHeld, crewDriver, crewLogs, crewOpen, crewPage, crewSpot, sensitiveField, tabDriver, type CrewAim, type FieldInfo } from "./browser.service.js";
import { failuresOf, requestLine, stepLine } from "./bugreport.service.js";
import { actExpression, focusInFrameExpression, sayLocator, setFocusedExpression } from "./locators.service.js";

export type ReplayStep = { n: number; did: string; ok: boolean; said?: string };
export type ReplayResult = {
  steps: ReplayStep[];
  // Why it stopped before the end: behaviour diverged, a step it won't do (masked, or not allowed), or one that failed.
  // ran (when it was cut short): whether that step had been done by then, if that can be told.
  stopped?: { n: number; kind: "diverged" | "masked" | "refused" | "failed"; why: string; ran?: "yes" | "no" | "unknown" };
  reproduced: string[]; // what the recording caught going wrong that happened again
  missing: string[]; // …and what didn't
  extra: string[]; // what went wrong in the replay that the recording didn't have
  url: string; // where the tab ended
  cut?: true; // stopped by its own limit, by the run being stopped or by the tab closing: the page may not answer
};

// Before a step that acts on the page: nothing to go ahead, or the words that say why not
// (the user didn't approve acting on this site). The crew's tool passes its own gate. on: where a
// click or a key would land, when that's in a frame from another site, which is asked about too.
export type ReplayGate = (what: string, on?: CrewAim) => Promise<string | undefined>;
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

// How long a replay's steps may take in all, and one step of it. Time spent waiting for someone
// to say a step may be done isn't counted.
export const REPLAY_MS = 15 * 60_000, STEP_MS = 30_000;
// How long a click or a key already sent is given to land when the replay is stopped under it.
export const LAND_MS = 5000;
// Why a replay was cut short: said as the step's failure.
class Cut extends Error {}
// A step refused part-way, with why already said (out.stopped).
class Halt extends Error {}
const within = <T>(ms: number, p: Promise<T>): Promise<T | undefined> => new Promise((ok, no) => {
  const t = setTimeout(() => ok(undefined), ms);
  p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); });
});

type Driver = Awaited<ReturnType<typeof crewDriver>>;
type Send = Driver["send"];

// Every frame a tab's page holds, as Chrome has them and not as the page says: the ones drawn in
// the page's own process (Page.getFrameTree, which lists no others), and the ones Chrome runs
// apart (a frame of another site is a target of its own, as is one inside it that's back on the
// first site: Target.getTargets, each saying which frame it's in by parentFrameId, and being that
// frame's id itself). far: run apart, so the frames inside it in its own process can't be read
// through the tab's session.
export type FrameSeen = { url: string; far?: true };
const WORKER = /worker|worklet/;
// top: where the tab's own page is, read in the same answer as its frames.
export async function framesOf(send: Send): Promise<{ top: string; frames: FrameSeen[] }> {
  type Tree = { frame: { id: string; url: string; unreachableUrl?: string }; childFrames?: Tree[] };
  const { frameTree } = (await send("Page.getFrameTree")) as { frameTree: Tree };
  const ids = new Set<string>(), frames: FrameSeen[] = [];
  const walk = (t: Tree, top: boolean) => {
    ids.add(t.frame.id);
    if (!top) frames.push({ url: t.frame.unreachableUrl || t.frame.url });
    for (const c of t.childFrames ?? []) walk(c, false);
  };
  walk(frameTree, true);
  type Target = { targetId: string; type: string; url: string; parentFrameId?: string };
  const { targetInfos } = (await send("Target.getTargets")) as { targetInfos: Target[] };
  const apart = targetInfos.filter((t) => !WORKER.test(t.type) && t.type !== "page" && t.type !== "tab" && t.type !== "browser" && t.type !== "browser_ui" && !ids.has(t.targetId));
  for (let grew = true; grew;) {
    grew = false;
    for (const t of apart) {
      // (One that doesn't say where it is could be here: an older Chrome says nothing, and it counts.)
      if (ids.has(t.targetId) || (t.parentFrameId !== undefined && !ids.has(t.parentFrameId)) || (t.parentFrameId === undefined && t.type !== "iframe")) continue;
      ids.add(t.targetId);
      frames.push({ url: t.url, far: true });
      grew = true;
    }
  }
  return { top: frameTree.frame.unreachableUrl || frameTree.frame.url, frames };
}
// The site a frame is at, if it's at one: a frame the page wrote itself (about:blank, srcdoc,
// data:) is at none, and a blob is at the site that made it.
const frameHost = (url: string): string => {
  try {
    const u = new URL(url.startsWith("blob:") ? url.slice(5) : url);
    return /^(https?|wss?|ftp|file):$/.test(u.protocol) ? u.host || u.protocol : "";
  } catch { return ""; }
};
// The size a replay gives its tab: the recording's, kept within what a window can be (a report
// from outside says what it likes).
export const REPLAY_SIDE = { min: 200, max: 4096 };
const sideOf = (n: unknown) => Math.max(REPLAY_SIDE.min, Math.min(REPLAY_SIDE.max, Math.round(Number(n))));
const metrics = (v: { width: number; height: number; scale: number }) => ({ width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: false });

const MODS: Record<string, number> = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
const samePage = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, ""); } catch { return a === b; } };
// (Masked as the recording was, which is also what makes the two compare.)
const pathOf = (address: string) => { const url = maskUrl(address); try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };

export type ReplayOptions = {
  from?: number; until?: number; gate?: ReplayGate; outside?: OutsideGate;
  signal?: AbortSignal; // the crew member's run was stopped: so is the replay
  limits?: { whole?: number; step?: number; land?: number }; // (REPLAY_MS, STEP_MS and LAND_MS, unless a test says)
};
export async function replayReport(who: BrowserCrew, report: BugReport, o: ReplayOptions = {}): Promise<ReplayResult> {
  const from = Math.max(1, Math.round(o.from ?? 1)), until = Math.min(report.steps.length, Math.round(o.until ?? report.steps.length));
  const out: ReplayResult = { steps: [], reproduced: [], missing: [], extra: [], url: "" };
  const began = Date.now();
  const steps = report.steps.filter((s) => s.n >= from && s.n <= until);
  // Picked up partway, with no page open yet: start from the page that step was on.
  let opened = false;
  // What cuts it short, asked before every call to the tab and five times a second while one is
  // waited for: a page that never answers can't hold the replay.
  const limits = { whole: o.limits?.whole ?? REPLAY_MS, step: o.limits?.step ?? STEP_MS, land: o.limits?.land ?? LAND_MS };
  let asking = 0, stepBegan = began, hadTab = !!crewPage(who.id);
  const cutWhy = (): string | undefined =>
    o.signal?.aborted ? "The replay was stopped."
    : hadTab && !crewPage(who.id) ? "The tab was closed, so the replay stopped."
    : Date.now() - stepBegan > limits.step ? `This step hadn't finished after ${Math.round(limits.step / 1000)} seconds, so the replay stopped: the page may be stuck (in a dialog of its own, for one).`
    : Date.now() - began - asking > limits.whole ? `The replay's steps had taken ${Math.round(limits.whole / 60_000)} minutes, which is as long as a replay may run, so it stopped.`
    : undefined;
  // land: the call does the step (a click, keys), so once it's begun a cut waits for it to land,
  // and if it does in time the call answers as it would have: the next call is the one refused.
  const guard = <T>(op: () => Promise<T>, land = false): Promise<T> => {
    const no = cutWhy();
    if (no) return Promise.reject(new Cut(no));
    return new Promise<T>((ok, fail) => {
      let cut: Cut | undefined, timer: NodeJS.Timeout | undefined;
      const check = () => {
        const no = cutWhy();
        if (!no || cut) return;
        cut = new Cut(no);
        clearInterval(watch); o.signal?.removeEventListener("abort", check);
        if (land) timer = setTimeout(() => fail(cut), limits.land);
        else fail(cut);
      };
      const watch = setInterval(check, 200);
      const done = () => { clearInterval(watch); clearTimeout(timer); o.signal?.removeEventListener("abort", check); };
      o.signal?.addEventListener("abort", check);
      op().then((v) => { done(); ok(v); }, (e) => { done(); fail(cut ?? e); });
    });
  };
  // Whether the step in hand has been done: not yet, sent and not known to have landed, or done.
  let ran: "no" | "unknown" | "yes" = "no";
  const acts = async <T>(op: () => Promise<T>): Promise<T> => { ran = "unknown"; const v = await guard(op, true); ran = "yes"; return v; };
  // (Someone being asked whether a step may be done takes as long as they take.)
  const asked = async <T>(p: Promise<T>): Promise<T> => {
    const t = Date.now();
    try { return await p; } finally { asking += Date.now() - t; stepBegan += Date.now() - t; }
  };
  const wait = (ms: number) => guard(() => pause(ms));
  // The site the step in hand was allowed at (gate). A step waits for its thing to be there, and the
  // tab can be somewhere else by then: another site is asked about before anything is done to it, and
  // straight before a click or a key, nothing is done on one that wasn't.
  let allowed: string | undefined;
  const siteNow = () => { const url = crewSpot(who.id)?.site ?? ""; return hostOf(url) || url; };
  const elsewhere = () => (allowed !== undefined && siteNow() !== allowed ? `The tab went on to ${siteNow() || "a page that has no site"} before it could be done.` : undefined);
  const gated = async (did: string): Promise<string | undefined> => {
    if (!o.gate) return undefined;
    for (let tries = 0; tries < 3; tries++) {
      allowed = siteNow();
      const no = await asked(o.gate(did));
      if (no) return no;
      if (!elsewhere()) return undefined;
    }
    return "The page kept going from site to site, so the step wasn't done.";
  };
  // The crew member's tab, every call to it guarded.
  const driver = async (): Promise<Driver> => {
    const d = await guard(() => crewDriver(who, elsewhere));
    hadTab = true;
    // (A click and a key are the step itself: let land.)
    return { send: (method, params) => guard(() => d.send(method, params)), tab: d.tab, here: d.here, clickAt: (x, y, sure) => acts(() => d.clickAt(x, y, sure)), lands: (at) => guard(() => d.lands(at)), press: (key, mods, code) => acts(() => d.press(key, mods, code)), settle: (ms, gap) => guard(() => d.settle(ms, gap)) };
  };
  // Asked of the page in a world of the replay's own, made again when the page is another document.
  let world: number | undefined;
  // (once: it does something, so it's done in the document it was just looked for in, or not at all.)
  const inPage = async (d: Driver, expression: string, once = false): Promise<any> => {
    for (let again = false; ; again = true) {
      try {
        if (world === undefined) {
          const { frameTree } = await d.send("Page.getFrameTree");
          world = (await d.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "outpost replay" })).executionContextId as number;
        }
        return await d.send("Runtime.evaluate", { expression, contextId: world, returnByValue: true, awaitPromise: true });
      } catch (e) {
        world = undefined;
        if (again || once || e instanceof Cut) throw e;
      }
    }
  };

  // The tab at the recording's size, from before the first step that's done. The size it's given
  // back is the one the browser has it down as at the end (browser.service's own record of what
  // the tab is drawn at, which the panel's resizing changes), not the one it had at the start: a
  // size remembered from then is stale if the panel was resized meanwhile. (A resize the panel
  // asks for while the crew member has the tab is held by the browser and applied by it when they
  // let go, at the size wanted then.)
  let sized = false, resized: string | undefined;
  const size = async (): Promise<void> => {
    if (sized) return;
    const d = await driver().catch((e) => { if (e instanceof BrowserHeld || e instanceof Cut) throw e; return null; });
    if (!d) return;
    sized = true;
    const id = d.tab().id, width = sideOf(report.viewport?.width), height = sideOf(report.viewport?.height);
    const { viewport } = await tabDriver(id);
    if (!Number.isFinite(width + height) || (viewport.width === width && viewport.height === height)) return;
    resized = id;
    // (The tab's own scale is kept: layout goes by size.)
    await d.send("Emulation.setDeviceMetricsOverride", metrics({ width, height, scale: viewport.scale })).catch((e) => { if (e instanceof Cut) throw e; });
  };
  const unsize = async () => {
    if (!resized) return;
    const { viewport, send } = await tabDriver(resized);
    await send("Emulation.setDeviceMetricsOverride", metrics(viewport));
  };
  // (A crew member with no tab gets one on an empty page first, so the first page is opened once, at the recording's size.)
  const open = async (url: string) => {
    if (!sized && !crewPage(who.id)) { await guard(() => crewOpen(who, "about:blank")); hadTab = true; }
    await size();
    const r = await guard(() => crewOpen(who, url));
    hadTab = true;
    return r;
  };

  // The sites named when a report from outside was allowed: all it may act on.
  let named: Set<string> | undefined;
  if (report.from && steps.length) {
    // (A step that doesn't say where it's done would be done wherever the tab is, which nobody was asked about.)
    const blind = steps.find((s) => s.kind !== "note" && !hostOf(placeOf(s)));
    const hosts = replayHosts(report, from, until);
    const no = blind ? `Step ${blind.n} of this report, which came from outside this outpost, doesn't say which page it's done on, so there's no saying to the user where it would act. It isn't replayed.`
      : o.outside ? await asked(o.outside(hosts))
      : "This report came from outside this outpost, and nobody was asked whether its steps may be done here.";
    if (no) out.stopped = { n: (blind ?? steps[0]).n, kind: "refused", why: no };
    named = new Set(hosts);
  }

  try {
  for (const s of out.stopped ? [] : steps) {
    const did = stepLine(s);
    stepBegan = Date.now();
    ran = "no";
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
      const no = await gated(did);
      if (no) { out.stopped = { n: s.n, kind: "refused", why: no }; break; }
      const d = await driver();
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
      // The tab's own page, or a frame on it, at a site that wasn't named, as Chrome has them (not
      // as the page says): the words that say which, or nothing. The tab's page is read here as
      // well as at the step's start, because a step waits for its thing to be there, and a page
      // that sends the tab elsewhere on a timer has it there by the time the wait is over: this
      // is read after the waiting, straight before whatever is done. A frame Chrome runs apart
      // from the page holds frames of its own that can't be read from here, so it stops the
      // replay too, named or not. Frames that can't be read at all (the page between two
      // documents) are looked for again, and then it's a stop: no answer isn't a no.
      // (after: the step has been done. Where the tab went by it is the next step's to say.)
      const stranger = async (after = false): Promise<string | undefined> => {
        if (!named) return undefined;
        const allowed = `the sites the user was told this report acts on (${[...named].join(", ")})`;
        for (const until = Date.now() + FIND_MS; ;) {
          const seen = await framesOf(d.send).catch((e) => { if (e instanceof Cut) throw e; return null; });
          if (seen) {
            const at = hostOf(seen.top);
            if (!after && !named.has(at)) return `The tab is at ${at || "a page that has no site"}, which isn't one of ${allowed}.`;
            const hosts = [...new Set(seen.frames.map((f) => frameHost(f.url)).filter((h) => h && !named!.has(h)))];
            if (hosts.length) return `The page holds a frame at ${hosts.join(", ")}, which isn't one of ${allowed}. A frame is another page inside this one, and what's done on the page can be done to it.`;
            const far = seen.frames.find((f) => f.far && frameHost(f.url));
            if (far) return `The page holds a frame (at ${frameHost(far.url)}) that Chrome runs apart from the page, and the frames inside that one can't be read from here, so there's no telling they're all at ${allowed}.`;
            return undefined;
          }
          if (Date.now() >= until) return `The frames on the page couldn't be read, so there's no telling they're all at ${allowed}.`;
          await wait(100);
        }
      };
      // The keyboard in a frame (asked in the replay's own world): what's typed goes to the page inside it.
      const inFrame = async (what: string): Promise<boolean> => {
        if (!named) return false;
        // (No plain no, the page being between two documents included, is a yes.)
        const is = (await inPage(d, focusInFrameExpression).catch((e) => { if (e instanceof Cut) throw e; return null; }))?.result?.value;
        if (is !== false) out.stopped = { n: s.n, kind: "refused", why: `The keyboard is in a frame on the page, which is another page inside this one, and this report, which came from outside, isn't let act in one. ${what}` };
        return is !== false;
      };
      const strange = async (after = false): Promise<boolean> => {
        const no = await stranger(after);
        if (no && after && out.steps.at(-1)?.n === s.n) out.steps.pop(); // (said once, as the step it stopped at)
        if (no) out.stopped = { n: s.n, kind: "refused", why: after ? `${no} It wasn't there before this step, which was done; the replay stops here.` : `${no} The step wasn't done.`, ...(after ? { ran: "yes" as const } : {}) };
        if (no || after || !elsewhere()) return !!no;
        // (It's on a site that may be acted on, but not the one this step was allowed at.)
        const refused = await gated(did);
        if (refused) out.stopped = { n: s.n, kind: "refused", why: refused };
        return !!refused;
      };
      // A click at a point (at), or a key, lands in whatever frame is there: one from another site is
      // asked about as a page of that site is. framed: the ones that haven't been, by name.
      const letIn = new Set<string>();
      const framed = async (at: CrewAim) => {
        const l = await d.lands(at);
        return { l, sites: [...new Set(l.frames.map((f) => hostOf(f.site) || f.site))].filter((h) => h !== siteNow() && !letIn.has(h)) };
      };
      const mayFrame = async (at: CrewAim): Promise<boolean> => {
        for (let tries = 0; o.gate && tries < 3; tries++) {
          const { sites } = await framed(at);
          if (!sites.length) return true;
          const no = await asked(o.gate(did, at));
          if (no) { out.stopped = { n: s.n, kind: "refused", why: no }; return false; }
          for (const h of sites) letIn.add(h);
        }
        return true;
      };
      // Straight before what's typed or pressed is sent: it goes to whatever has the keyboard then.
      const mayKey = async (text: boolean): Promise<boolean> => {
        if (!(await mayFrame({}))) return false;
        const { l, sites } = await framed({});
        const no = text ? sensitiveField(l.field) : null;
        const why = no ? `The keyboard is in ${no}: that's left to the user to type.` : o.gate && sites.length ? `The keyboard went to a frame from ${sites.join(" and ")}, so nothing was typed there.` : "";
        if (why) out.stopped = { n: s.n, kind: "refused", why };
        return !why;
      };
      if (await strange()) break;
      type Acted = { found: boolean; by?: string; many?: number; moved?: boolean; x?: number; y?: number; shown?: boolean; covered?: string; out?: boolean; frame?: boolean; self?: boolean; has?: boolean; field?: FieldInfo; value?: string; wrong?: string };
      const once = async (what: Parameters<typeof actExpression>[1], value?: unknown) => {
        const target = (s as { target?: StepLocator }).target;
        const r = await inPage(d, actExpression(target!, what, value), what !== "point");
        return (r?.result?.value ?? { found: false }) as Acted;
      };
      // The thing is waited for until it's found and ready for what's done to it: showing, for a
      // click with nothing in front of it too (a button that fades in, or is shown once the page
      // has its data, or is under a notice that goes away, is there before it can be clicked).
      // (Nothing is done to a thing that isn't ready, so looking again does it once at most.)
      const showing = (r: Acted) => !!r.shown;
      // (Asking that does something (the keyboard given, a choice made, a scroll) is done only once
      // the thing is there and where the tab is has just been read, with its frames for a report
      // from outside: until then it's only looked for.)
      const act = async (what: Parameters<typeof actExpression>[1], value: unknown, ready: (r: Acted) => boolean) => {
        let until = Date.now() + FIND_MS;
        // (Its thing may have turned up on another site than the step was allowed at: asked about, and looked for again.)
        const moved = async () => { const went = !!elsewhere(); if (await strange()) throw new Halt(); if (went) until = Date.now() + FIND_MS; return went; };
        for (;;) {
          d.here();
          if (what !== "point") {
            const seen = await once("point").catch((e) => { if (e instanceof Cut || Date.now() >= until) throw e; return { found: false } as Acted; });
            if (!seen.found) { if (Date.now() >= until) return seen; await wait(100); continue; }
            if (await moved()) continue;
          }
          const r = await once(what, value).catch((e) => { if (e instanceof Cut || Date.now() >= until) throw e; return { found: false } as Acted; }); // (a page between two documents can't answer)
          if (what === "point" && r.found && elsewhere() && await moved()) continue;
          if ((r.found && (ready(r) || r.wrong)) || Date.now() >= until) return r;
          await wait(100);
        }
      };
      const where = () => sayLocator((s as { target?: StepLocator }).target);
      const lost = () => { out.stopped = { n: s.n, kind: "diverged", why: `${where()} isn't on the page (${pathOf(d.tab().url)}), so the step couldn't be done.` }; };
      const hidden = (so: string) => { out.stopped = { n: s.n, kind: "diverged", why: `${where()} is on the page but isn't showing, so ${so}.` }; };
      // (A frame is another page: a report from outside has no step done to one, whatever the step.)
      const aFrame = (r: Acted): boolean => {
        if (!named || !r.self) return false;
        out.stopped = { n: s.n, kind: "refused", why: `${where()} is a frame, which is another page inside this one, and this report, which came from outside, isn't let act on one. The step wasn't done.` };
        return true;
      };
      let said = "";
      const found = (r: { by?: string; many?: number; moved?: boolean }) => {
        const t = (s as { target?: StepLocator }).target;
        const better = !!t && !!(t.testId || (t.role && t.name) || t.label || t.placeholder || t.text);
        said = r.by === "css" && better ? `found only by its CSS path: nothing there is ${sayLocator(t)} any more, so this may not be the same thing`
          : `found by ${r.by}${(r.many ?? 1) > 1 ? ` (${r.many} matched: the first was used)` : ""}` +
            (r.moved ? `, but not in the part of the page the recording had it in (${t?.hosts?.length ? "its component isn't where it was" : "it's inside a component now, or the recording didn't say which"}): this may not be the same thing` : "");
      };

      if (named && (s as { target?: StepLocator }).target) {
        // (Looked at before anything is done to it: nothing is asked of a frame but where it is.)
        const r = await act("point", undefined, () => true);
        if (r.found && aFrame(r)) break;
      }
      if (s.kind === "click") {
        let r = await act("point", undefined, (r) => !!r.shown && !r.covered && !r.out);
        if (!r.found) { lost(); break; }
        if (!r.shown) { hidden("it couldn't be clicked"); break; }
        if (r.out) { out.stopped = { n: s.n, kind: "diverged", why: `${where()} is outside what the tab shows and couldn't be scrolled to, so it couldn't be clicked.` }; break; }
        if (r.covered) { out.stopped = { n: s.n, kind: "diverged", why: `${where()} is showing, but something else on the page (${r.covered}) is in front of it, so a click wouldn't reach it.` }; break; }
        if (named && r.frame) { out.stopped = { n: s.n, kind: "refused", why: `${where()} is a frame, or has one in front of it there: what's in a frame is another page, and this report, which came from outside, isn't let act in one. The click wasn't done.` }; break; }
        if (r.field?.tag === "input" && r.field.type === "file") { out.stopped = { n: s.n, kind: "refused", why: "It's a file input: choosing a file for a page is left to the user." }; break; }
        found(r);
        if (await strange()) break;
        // Looked at again with the mouse there: a page may put something else under it, or move the
        // thing, as it arrives. Gone after a few times where it moved.
        for (let tries = 0; ; tries++) {
          let moved: Acted | undefined;
          if (!(await mayFrame({ x: r.x, y: r.y }))) throw new Halt();
          try {
            await d.clickAt(r.x!, r.y!, async () => {
              ran = "no";
              const now = await once("point"), { l, sites } = await framed({ x: r.x, y: r.y });
              const stop = (kind: "diverged" | "refused", why: string) => { out.stopped = { n: s.n, kind, why }; return new Halt(); };
              if (!now.found || !now.shown || now.out) throw stop("diverged", `${where()} went from the page as the mouse reached it, so it wasn't clicked.`);
              if (Math.abs(now.x! - r.x!) > 2 || Math.abs(now.y! - r.y!) > 2) {
                if (tries >= 3) throw stop("diverged", `${where()} kept moving, so it wasn't clicked.`);
                moved = now;
                throw new Halt();
              }
              if (now.covered) throw stop("diverged", `Something else on the page (${now.covered}) came in front of ${sayLocator(s.target)} as the mouse reached it, so it wasn't clicked.`);
              if (named ? l.frames.length : o.gate && sites.length) throw stop("refused", `A frame${sites.length ? ` from ${sites.join(" and ")}` : ""} came under the mouse, so the click wasn't done.`);
              ran = "unknown";
            });
            break;
          } catch (e) { if (!moved) throw e; r = moved; }
        }
        await d.settle();
      } else if (s.kind === "type") {
        if (s.masked) { out.stopped = { n: s.n, kind: "masked", why: `What was typed into ${sayLocator(s.target)} is masked in the report (a password or card field). Ask the user to type it in your tab, then replay from step ${s.n + 1}.` }; break; }
        if (s.left) { out.stopped = { n: s.n, kind: "masked", why: `What was typed into ${sayLocator(s.target)} is left out of what you're given of the report (the user chose so). Ask the user to type it in your tab, then replay from step ${s.n + 1}.` }; break; }
        // (Typed into once it has the keyboard, which a hidden or a disabled field never takes.)
        const r = await act("focus", undefined, (r) => !!r.has);
        if (!r.found) { lost(); break; }
        if (!r.has) {
          if (r.shown) out.stopped = { n: s.n, kind: "diverged", why: `${where()} is on the page but doesn't take the keyboard (it may be disabled), so nothing was typed.` };
          else hidden("nothing was typed");
          break;
        }
        const sensitive = sensitiveField(r.field ?? null);
        if (sensitive) { out.stopped = { n: s.n, kind: "refused", why: `${sayLocator(s.target)} is ${sensitive}: that's left to the user to type.` }; break; }
        found(r);
        if (await strange() || await inFrame("Nothing was typed.") || !(await mayKey(true))) break;
        // What it held is selected, so this replaces it; a field that takes no typed text (a date, a range) is set outright.
        if (s.text) await acts(() => d.send("Input.insertText", { text: s.text }));
        else await d.press("Backspace", 0);
        const now = await act("point", undefined, () => true);
        if (now.found && now.has && now.field?.tag !== "div" && now.value !== undefined && now.value !== s.text && /^(input|textarea)$/.test(now.field?.tag ?? "")) {
          if (await strange() || await inFrame("What was typed wasn't set again.")) break;
          await inPage(d, setFocusedExpression(s.text), true);
        }
      } else if (s.kind === "select") {
        ran = "unknown"; // (chosen by the asking itself, once it's showing)
        const r = await act("select", s.value, showing);
        if (!r.found || r.wrong || !r.shown) ran = "no";
        if (!r.found) { lost(); break; }
        if (!r.wrong && !r.shown) { hidden("nothing was chosen in it"); break; }
        if (r.wrong || r.value !== s.value) { out.stopped = { n: s.n, kind: "diverged", why: `${sayLocator(s.target)} has no option ${JSON.stringify(s.option || s.value)} to choose.` }; break; }
        ran = "yes";
        found(r);
      } else if (s.kind === "key") {
        // Pressed where it was: at the thing that had the keyboard then, which is given it again
        // if it hasn't got it (with what it holds left alone). A key goes to whatever has the
        // keyboard, so one whose thing doesn't take it isn't pressed: it would be typed into
        // something else. (A thing with no size of its own can have the keyboard: a terminal's
        // helper field does.)
        if (s.target) {
          const r = await act("keys", undefined, (r) => !!r.has);
          if (!r.found) { lost(); break; }
          if (!r.has) {
            if (r.shown) out.stopped = { n: s.n, kind: "diverged", why: `${where()} is on the page but doesn't have the keyboard and didn't take it, so the key wasn't pressed: it would have gone to something else.` };
            else hidden("the key wasn't pressed");
            break;
          }
        }
        if (await strange()) break;
        if (await inFrame("The key wasn't pressed.")) break;
        const mods = s.modifiers.reduce((m, name) => m | (MODS[name] ?? 0), 0);
        if (!(await mayKey(s.key.length === 1 && !(mods & 6)))) break;
        await d.press(s.key, mods, s.code || undefined);
        if (s.key === "Enter") await d.settle();
      } else if (s.kind === "scroll") {
        if (s.target) {
          ran = "unknown";
          const r = await act("scroll", { x: s.x, y: s.y }, showing);
          if (!r.found || !r.shown) ran = "no";
          if (!r.found) { lost(); break; }
          if (!r.shown) { hidden("it couldn't be scrolled"); break; }
        } else if (await strange()) break;
        else await acts(() => inPage(d, `window.scrollTo(${Number(s.x) || 0}, ${Number(s.y) || 0})`, true));
      }
      ran = "yes";
      out.steps.push({ n: s.n, did, ok: true, ...(said ? { said } : {}) });
      // (A frame the step brought onto the page: nothing more is done with it there.)
      if (await strange(true)) break;

      // Where the recording was once this step had been done: where its next step happened.
      const next = report.steps.slice(s.n).find((x) => x.kind !== "note");
      const expected = next ? (next.kind === "navigate" ? undefined : next.url) : report.end.url;
      if (expected && !samePage(d.tab().url, expected)) {
        // Not there yet isn't somewhere else: a click that saves and then goes on gets there a moment later.
        const until = Date.now() + ARRIVE_MS;
        while (!samePage(d.tab().url, expected) && Date.now() < until) await wait(100);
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
      if (e instanceof Halt) break;
      const why = e instanceof Error ? e.message : String(e);
      if (!(e instanceof Cut)) { out.stopped = { n: s.n, kind: "failed", why }; break; }
      out.cut = true;
      // (Said of this step, done or not: where to pick up from depends on it.)
      const done = ran === "yes" ? ` This step had been done by then: to go on, replay from step ${s.n + 1}.`
        : ran === "no" ? " This step hadn't been done: to go on, replay from this step."
        : " Whether this step was done can't be told: it had been sent to the page, which hadn't answered. Look at the page before going on from this step or the next.";
      if (ran === "yes" && out.steps.at(-1)?.n === s.n) out.steps.pop(); // (it's said once, as the step it stopped at)
      out.stopped = { n: s.n, kind: "failed", why: why + done, ran };
      break;
    }
  }
  } finally {
    // (Whatever happened, the user having taken the tab over included. And not waited on for
    // ever: a page that's stuck may not take its size back until it's let go.)
    await within(3000, unsize().catch(() => {}));
  }
  if (out.stopped) out.steps.push({ n: out.stopped.n, did: stepLine(report.steps[out.stopped.n - 1]), ok: false, said: out.stopped.why });

  // What went wrong this time, against what the recording caught. (A moment first, for a request the last step set off.)
  if (!out.cut) await pause(600);
  try {
    const logs = await within(5000, crewLogs(who));
    if (!logs) throw new Error("the tab didn't answer");
    out.url = maskUrl(logs.tab.url);
    const was = failuresOf(report);
    const bare = (method: string, url: string, status?: number, error?: string) => `${method} ${pathOf(url)} → ${status || error || "no answer"}`;
    const nowFailed = new Set(logs.failed.filter((f) => f.at >= began && !/\/favicon\.ico(\?|$)/.test(f.url)).map((f) => bare(f.method, f.url, f.status, f.error)));
    const nowErrors = logs.console.filter((l) => l.at >= began && l.level === "error" && !/^Failed to load resource:/.test(l.text)).map((l) => redact(maskCards(maskText(l.text))));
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
