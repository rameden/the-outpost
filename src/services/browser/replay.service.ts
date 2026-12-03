// Replaying a bug report in a crew member's own tab, step by step, and saying where what happened
// stopped matching what was recorded.
//
// Each step is done the way the crew's own browser tools would do it (the same clicks and keys
// over CDP, in their tab, which you can watch and take over). What a step was done to is found
// again by its locator (locators.service.ts): test id, role and name, label, text, then CSS.
//
// It diverges when a step's element can't be found, or when the page is somewhere other than the
// recording was after a step. If every step goes through, what the replay's console and requests
// show is set against what the recording caught: the same failing request or error again means
// the bug is reproduced.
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
import { actExpression, sayLocator } from "./locators.service.js";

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

  for (const s of out.stopped ? [] : steps) {
    const did = stepLine(s);
    if (s.kind === "note") { out.steps.push({ n: s.n, did, ok: true }); continue; }
    try {
      if (s.kind === "navigate") {
        const r = await crewOpen(who, s.to);
        opened = true;
        out.steps.push({ n: s.n, did, ok: true, ...(r.loaded ? {} : { said: "still loading after 10 seconds" }) });
        continue;
      }
      // (A report from outside always starts on its own first page, never on what the tab was showing.)
      if (!opened && (from > 1 || named)) { await crewOpen(who, s.url); opened = true; }
      const no = await o.gate?.(did);
      if (no) { out.stopped = { n: s.n, kind: "refused", why: no }; break; }
      const d = await crewDriver(who);
      opened = true;
      if (named) {
        // Where the tab is, as Chrome has it (a page sent on somewhere else is there by now).
        const history = await d.send("Page.getNavigationHistory").catch(() => null);
        const at = hostOf(String(history?.entries?.[history.currentIndex]?.url ?? d.tab().url));
        if (!named.has(at)) {
          out.stopped = { n: s.n, kind: "refused", why: `The tab is at ${at || "a page that has no site"}, which isn't one of the sites the user was told this report acts on (${[...named].join(", ")}). The step wasn't done.` };
          break;
        }
      }
      const act = async (what: Parameters<typeof actExpression>[1], value?: unknown) => {
        const target = (s as { target?: StepLocator }).target;
        const r = await d.send("Runtime.evaluate", { expression: actExpression(target!, what, value), returnByValue: true, awaitPromise: true });
        return (r?.result?.value ?? { found: false }) as { found: boolean; by?: string; many?: number; x?: number; y?: number; shown?: boolean; field?: FieldInfo; value?: string; wrong?: string };
      };
      const lost = () => { out.stopped = { n: s.n, kind: "diverged", why: `${sayLocator((s as { target?: StepLocator }).target)} isn't on the page (${pathOf(d.tab().url)}), so the step couldn't be done.` }; };
      let said = "";
      const found = (r: { by?: string; many?: number }) => {
        const t = (s as { target?: StepLocator }).target;
        const better = !!t && !!(t.testId || (t.role && t.name) || t.label || t.placeholder || t.text);
        said = r.by === "css" && better ? `found only by its CSS path: nothing there is ${sayLocator(t)} any more, so this may not be the same thing`
          : `found by ${r.by}${(r.many ?? 1) > 1 ? ` (${r.many} matched: the first was used)` : ""}`;
      };

      if (s.kind === "click") {
        const r = await act("point");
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
          await d.send("Runtime.evaluate", { expression: `(() => { const e = document.activeElement; if (!e || !("value" in e)) return; const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value"); if (set && set.set) set.set.call(e, ${JSON.stringify(s.text)}); else e.value = ${JSON.stringify(s.text)}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); })()` });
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
      const here = d.tab().url;
      if (expected && !samePage(here, expected)) {
        out.stopped = { n: s.n, kind: "diverged", why: `After it the page is at ${here}; in the recording it was at ${expected}.` };
        break;
      }
    } catch (e) {
      // (BrowserHeld, the user having taken the tab, is for the tool to say in its own words.)
      if (e instanceof BrowserHeld) throw e;
      out.stopped = { n: s.n, kind: "failed", why: e instanceof Error ? e.message : String(e) };
      break;
    }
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
