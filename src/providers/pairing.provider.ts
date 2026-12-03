// Telling a runner's own tools from the camp's (acp.provider.ts). The Agent Client Protocol gives
// a tool call no name the two sides share: the camp knows the calls its MCP server answered, and
// separately hears what the CLI reports (session/update: tool_call, tool_call_update). So the two
// are paired, and the question asked is one that doesn't depend on the order things arrive in:
//
//   Is there a way to give every call it says completed an answer of the camp's, one answer to
//   a report? If there is none, some report is a tool of its own that ran.
//
// An answer can stand for a report only when nothing they say disagrees and something ties them:
//   - their inputs, where the report carries one, must be the same; a `name`, where it carries
//     one, must be that tool's;
//   - a call it says completed needs an answer the camp had given by then, to a request the CLI
//     was still waiting on. A call it says failed needs one that was an error, or one the camp
//     was still working on (it gave up waiting);
//   - with no input in the report, it has to name the tool (in its title or `name`), or to have
//     been announced as still to run before the answer was given.
// A call it says failed that no answer is left for is nothing by itself: a tool the model made
// up, a call that never reached the camp, a tool of its own that the CLI refused. But when it
// could have been the camp's errored call, and the answer it would take is held by a report that
// says it completed, one of the two ran without the camp. That passes only where the completed
// one is tied to that answer by everything the failed one is and by more (its input as well as
// its name, say); otherwise the run is ended. That kind of ending waits until nothing is still
// under way, or the run's end: a report or an answer yet to come may be what explains it.
//
// What this can tell depends on what the CLI's reports carry. So the check (selfTest) notes how
// it reported the camp's own test call, and where that was with the tool's name and its input,
// the runner is held to it from then on (`exact`):
//   - only a report with both is given an answer; one that could have been the camp's by less (a
//     name alone, an input alone, its timing) is not how this CLI reports, and ends the run;
//   - when a run ends, an answer of the camp's that no report spoke for, and a call announced
//     and never said to have ended, end it too.
// Without that, it is inference. Either way, a tool of its own that the CLI never reports can't
// be seen, nor one filed as bookkeeping that carries nothing, nor one reported just as the camp's
// own call would be while an answer of the camp's is unspoken for. The flags it is started with,
// and the check, are what keep those out of reach. The table in pairing.provider.test.ts says
// which sequences end how, the ones that pass unseen among them.
//
// Nothing here knows of the runner or the session: events in, a verdict out, so every order of a
// set of reports can be tried in a test.
import { canonical } from "../services/run/oplog.service.js";

export type CampAnswer = { name: string; same: string; asked: number; done: number; failed: boolean; left: boolean };
// full: the report has the answer's input, and its `name` (or, with none, its title) is the tool's
// name and nothing more. What a runner held to how it reports is held to.
type Edge = { a: CampAnswer; bits: number; full: boolean };
type Report = {
  id: string; first: number; announced: boolean; settled: number; status?: "completed" | "failed"; refused: boolean;
  kind?: string; title?: string; name?: string; input?: string; carries: boolean;
  could?: Edge[]; // the answers that could stand for it, kept from one verdict to the next (once it is over they don't change)
};
// own: what ended it, in a few words. how: a tool of its own "ran"; a report "unlike" the way
// this CLI was found to report; an answer left "unreported", or a call "unfinished", when the
// run ended; or more calls than can be told apart ("uncounted"). strays: failed reports with no
// answer of the camp's. unfinished: calls announced and not (yet) said to have ended.
export type Verdict = { own?: string; how?: "ran" | "unlike" | "unreported" | "unfinished" | "uncounted"; strays: string[]; unfinished: string[] };
export type Pairing = {
  // The camp was asked for a call, and (later) answered it. `left`: whoever asked had stopped
  // waiting by then (the connection closed, or the request was cancelled), so the answer reached nobody.
  asked(name: string, input: unknown): CampAnswer;
  answered(a: CampAnswer, failed: boolean, left?: boolean): void;
  // One session/update about a tool call, as it came.
  report(u: any): void;
  // It asked leave for this call and was refused: no answer of the camp's is its.
  refused(toolCallId: string, title?: string): void;
  // final: the run has ended the way a run does when its work is done (not stopped, not cut off).
  verdict(final?: boolean): Verdict;
  // Whether, as it ended, every answer the camp gave was spoken for by a report carrying the
  // tool's name and its input: what the check notes of a CLI.
  exactly(): boolean;
};

const INPUT = 2, NAME = 1, BOTH = INPUT | NAME;
const oneLine = (v: unknown) => String(v).replace(/\s+/g, " ").slice(0, 120);
// Bookkeeping of its own, by its own word for it: taken as that only from a call that carries nothing.
const BOOKKEEPING = new Set(["think", "switch_mode"]);
// How many report-and-answer pairs are weighed before it is said to be too many to tell apart.
// (A report is weighed against the answers given for its input, or against all of them where it
// carries none: so this is several hundred of the very same call, or of calls reported bare.)
let ceiling = 200_000;
export function setPairingCeilingForTests(n: number | null) { ceiling = n ?? 200_000; }

export function pairing(o: { tools: string[]; server: string; exact?: boolean }): Pairing {
  let tick = 0, unnamed = 0;
  const answers: CampAnswer[] = [];
  const bySame = new Map<string, CampAnswer[]>();
  const reports = new Map<string, Report>();
  const what = (r: Report) => oneLine(r.title ?? r.name ?? r.kind ?? "a tool");
  // A `name` is the tool's own, or the server's and then the tool's with only punctuation between.
  const isNamed = (name: string, tool: string) => {
    if (name === tool) return true;
    const at = name.indexOf(o.server);
    return at >= 0 && name.endsWith(tool) && /^[^A-Za-z0-9]{1,3}$/.test(name.slice(at + o.server.length, name.length - tool.length));
  };
  const named = (r: Report, tool: string) => (r.name !== undefined ? isNamed(r.name, tool) : !!r.title?.includes(tool));
  const namedExactly = (r: Report, tool: string) => (r.name !== undefined ? isNamed(r.name, tool) : r.title !== undefined && isNamed(r.title, tool));
  // (The kind is the one it was announced with: a call can't be made bookkeeping afterwards. And
  // neither its title nor its `name` may have a tool of the camp's in it, whichever it carries.)
  const exempt = (r: Report) => !!r.kind && BOOKKEEPING.has(r.kind) && !r.refused && !r.carries && r.input === undefined
    && !o.tools.some((t) => r.title?.includes(t) || (r.name !== undefined && isNamed(r.name, t)));

  // What ties a report to an answer (INPUT, NAME, both, or 0 for having been announced first), or
  // null where the answer can't be that report's.
  const tie = (r: Report, a: CampAnswer): number | null => {
    if (r.input !== undefined && r.input !== a.same) return null;
    if (r.name !== undefined && !named(r, a.name)) return null;
    if (r.status === "completed" ? !(a.done < r.settled) || a.left : !(a.asked < r.settled && (a.failed || !(a.done < r.settled)))) return null;
    const bits = (r.input !== undefined ? INPUT : 0) | (named(r, a.name) ? NAME : 0);
    if (!bits && !(r.announced && r.first < a.done)) return null;
    return bits;
  };
  const could = (r: Report): Edge[] => {
    if (r.could) return r.could;
    const list: Edge[] = [];
    if (!r.refused) for (const a of r.input !== undefined ? bySame.get(r.input) ?? [] : answers) { const bits = tie(r, a); if (bits !== null) list.push({ a, bits, full: bits === BOTH && namedExactly(r, a.name) }); }
    // The surest first; among equals the latest asked for, which for one call after another is its own.
    return r.could = list.sort((x, y) => y.bits - x.bits || y.a.asked - x.a.asked);
  };
  const more = (x: number, y: number) => (x & y) === y && x !== y; // tied by all that y is, and by more

  const compute = (exact: boolean, final: boolean): Verdict & { held: number } => {
    const waiting = [...reports.values()].filter((r) => !r.status && !r.refused && !exempt(r));
    const outstanding = waiting.length > 0 || answers.some((a) => a.done === Infinity);
    const out = (v: Partial<Verdict> = {}, held = 0) => ({ strays: [], unfinished: waiting.map(what), ...v, held });
    const live = [...reports.values()].filter((r) => r.status && !exempt(r)).sort((x, y) => x.settled - y.settled);
    let weighed = 0;
    for (const r of live) if ((weighed += could(r).length) > ceiling) return out({ own: "more tool calls than can be told apart", how: "uncounted" });
    // Held to how it reports: only a report with the name and the input is given an answer, and
    // one that could have had an answer on less is not this CLI's way of reporting the camp's calls.
    // (A call it says failed that names no tool of the camp's is not that, whenever it was
    // announced and whatever input it carries: it took no answer and ran nothing. A stray.)
    // What a report can be given in this verdict, in the order it is tried. Held to how it
    // reports: only an answer it is tied to by the tool's name and its input. Among answers it is
    // tied to alike, a report that says the call completed tries the ones that worked first and one
    // that says it failed the errors first: a report that names nothing can stand for any answer
    // it was announced before, and left on an error it would look like the rival of the failed
    // report that is that call's own.
    const claims = new Map<Report, Edge[]>();
    const edges = (r: Report) => {
      let list = claims.get(r);
      if (!list) {
        list = exact ? could(r).filter((e) => e.full) : could(r);
        const errorsLast = r.status === "completed" ? 1 : r.status === "failed" ? -1 : 0;
        if (errorsLast && list.some((e) => e.a.failed) && list.some((e) => !e.a.failed)) list = [...list].sort((x, y) => y.bits - x.bits || errorsLast * (Number(x.a.failed) - Number(y.a.failed)));
        claims.set(r, list);
      }
      return list;
    };
    if (exact) for (const r of live) if (!edges(r).length && could(r).some((e) => r.status === "completed" || e.bits & NAME)) return out({ own: what(r), how: "unlike" });

    const holder = new Map<CampAnswer, Report>();
    const has = new Map<Report, Edge>(); // what each holds, and by what
    // Finds r an answer, moving the reports that hold one on to another where they have one. `keep`:
    // a report that says it completed is moved only to an answer it is tied to by no less than the
    // one it holds, so making room for a failed report never leaves a completed one on a weaker claim
    // than it had (which a failed report after it would then be found to rival).
    // `heard`: only among the answers somebody was waiting for.
    // `worked`: only among the answers that were no error. A completed report that holds the answer
    // of a call that worked isn't moved onto an error to make room for a failed one either.
    const place = (r: Report, seen: Set<CampAnswer>, keep = false, least = 0, heard = false, worked = false): boolean => {
      for (const e of edges(r)) {
        if (seen.has(e.a) || (e.bits & least) !== least || (heard && e.a.left) || (worked && e.a.failed)) continue;
        seen.add(e.a);
        const other = holder.get(e.a);
        const stays = keep && other?.status === "completed";
        if (!other || place(other, seen, keep, stays ? has.get(other)!.bits : 0, heard, stays && !has.get(other)!.a.failed)) { holder.set(e.a, r); has.set(r, e); return true; }
      }
      return false;
    };
    const best = (r: Report) => edges(r)[0]?.bits ?? -1;
    for (const r of live) {
      if (r.status !== "completed") continue;
      const seen = new Set<CampAnswer>();
      if (place(r, seen)) continue;
      // More of them than answers. The one named is the one with least to tie it to any of those.
      const among = [r, ...[...seen].map((a) => holder.get(a)!)];
      return out({ own: what(among.sort((x, y) => best(x) - best(y) || Number(x.announced) - Number(y.announced) || y.first - x.first)[0]), how: "ran" });
    }

    const strays: string[] = [];
    // From a failed report with no answer left: the reports that would go without if it had one,
    // each change of hands on the way being to a claim no worse than the holder's. A report among
    // them that says it completed is in doubt.
    const doubted = new Map<Report, number>();
    const doubt = (r: Report, seen: Set<CampAnswer>) => {
      for (const { a, bits } of edges(r)) {
        const by = holder.get(a);
        if (!by || seen.has(a)) continue;
        const held = has.get(by)!.bits;
        // No rival for an answer: one tied to it by nothing but when it was announced, unless the
        // answer was an error it had been given by then. A call said to have failed has no claim to
        // a call that worked; and said so before the answer came, it was at most a giving up, and
        // can't be that answer's own report of the error.
        if (!bits && !(a.failed && a.done < r.settled)) continue;
        // Nor one announced only after the answer was given and tied to it by the tool's name
        // alone, except to a holder tied by less than that. An errored call reported as completed
        // under the tool's name, and then a failed report under it, is what an honest run looks
        // like; a report that names nothing holding the answer of a call whose own report, by
        // name, says it failed, is not.
        if (!(bits & INPUT) && r.announced && !(r.first < a.done) && !more(bits, held)) continue;
        if (more(held, bits)) continue;
        seen.add(a);
        if (by.status === "completed") doubted.set(by, Math.min(held, doubted.get(by) ?? held));
        doubt(by, seen);
      }
    };
    // The surest of them first, so that where one has to go without, it is the one with least to show.
    // (Among equals, one that could be a call of the camp's that errored before one that could only
    // be a call the camp was still working on.)
    const errored = (r: Report) => Number(edges(r).some((e) => e.a.failed));
    const failed = live.filter((r) => r.status === "failed").sort((x, y) => best(y) - best(x) || errored(y) - errored(x) || x.settled - y.settled);
    // Held to how it reports, an answer somebody heard has to be spoken for when the run ends: so
    // they are given out first, and an answer nobody was waiting for only to a report left over.
    if (exact) for (const f of failed) place(f, new Set(), true, 0, true);
    for (const f of failed) {
      if (has.has(f) || place(f, new Set(), true)) continue;
      strays.push(what(f));
      doubt(f, new Set());
    }
    if (doubted.size) {
      if (!final && outstanding) return out({ strays });
      // (One that says it completed is named, the one with least to its claim: a call that failed changed nothing either way.)
      const [named] = [...doubted].sort(([x, xb], [y, yb]) => xb - yb || Number(x.announced) - Number(y.announced) || y.first - x.first)[0];
      return out({ own: what(named), how: "ran" });
    }
    if (exact && final) {
      const spare = answers.find((a) => a.done !== Infinity && !a.left && !holder.has(a));
      if (spare) return out({ own: spare.name, how: "unreported" });
      if (waiting.length) return out({ own: what(waiting[0]), how: "unfinished" });
    }
    return out({ strays }, holder.size);
  };

  return {
    asked(name, input) {
      const a: CampAnswer = { name, same: canonical(input), asked: ++tick, done: Infinity, failed: false, left: false };
      answers.push(a);
      const list = bySame.get(a.same);
      if (list) list.push(a); else bySame.set(a.same, [a]);
      return a;
    },
    answered(a, failed, left = false) { a.done = ++tick; a.failed = failed; a.left = left; },
    report(u) {
      const id = typeof u?.toolCallId === "string" && u.toolCallId ? u.toolCallId : `?${++unnamed}`;
      const terminal = u.status === "completed" || u.status === "failed";
      let r = reports.get(id);
      if (!r) {
        reports.set(id, r = { id, first: ++tick, announced: !terminal, settled: Infinity, refused: false, carries: false });
        if (typeof u.kind === "string") r.kind = u.kind;
      }
      if (typeof u.title === "string") r.title = u.title;
      if (typeof u.name === "string") r.name = u.name;
      if (u.rawInput !== undefined) r.input = canonical(u.rawInput);
      if ((Array.isArray(u.content) && u.content.length > 0) || u.rawOutput !== undefined) r.carries = true;
      // Said twice, it is still one call. Said to have failed and then to have completed, it completed.
      if (terminal && r.status !== "completed" && r.status !== u.status) { r.status = u.status; r.settled = ++tick; }
      r.could = undefined;
    },
    refused(id, title) {
      const r = reports.get(id);
      if (r) { r.refused = true; r.could = undefined; }
      else reports.set(id, { id, first: ++tick, announced: true, settled: Infinity, refused: true, carries: false, ...(title !== undefined ? { title } : {}) });
    },
    verdict(final = false) { const { held: _held, ...v } = compute(!!o.exact, final); return v; },
    exactly() { const v = compute(true, true); return v.own === undefined && v.held > 0; },
  };
}
