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
//   - with no input in the report: a call announced as still to run takes only an answer given
//     after that; one first heard of when it was already over, only one for a tool its title or
//     name names.
// A call it says failed that no answer is left for is nothing by itself: a tool the model made
// up, a call that never reached the camp, a tool of its own that the CLI refused. But when it
// could have been the camp's errored call, and the answer it would take is held by a report that
// says it completed, one of the two ran without the camp. That passes only where the completed
// one is tied to the answer by everything the failed one is and by more (its input as well as
// its name, say); otherwise the run is ended.
//
// All of this rests on what the CLI reports. A tool of its own that it never reports can't be
// seen from here, nor one it reports just as the camp's own call would be (the same input, or
// the same name with none) while an answer of the camp's is unspoken for. The flags it is started
// with, and the check (selfTest), are what keep those out of reach.
//
// Nothing here knows of the runner or the session: events in, a verdict out, so every order of a
// set of reports can be tried in a test (pairing.provider.test.ts).
import { canonical } from "../services/run/oplog.service.js";

export type CampAnswer = { name: string; same: string; asked: number; done: number; failed: boolean; left: boolean };
type Report = {
  id: string; first: number; announced: boolean; settled: number; status?: "completed" | "failed"; refused: boolean;
  kind?: string; title?: string; name?: string; input?: string; carries: boolean;
};
export type Verdict = { own?: string; strays: string[] };
export type Pairing = {
  // The camp was asked for a call, and (later) answered it. `left`: whoever asked had stopped
  // waiting by then (the connection closed, or the request was cancelled), so the answer reached nobody.
  asked(name: string, input: unknown): CampAnswer;
  answered(a: CampAnswer, failed: boolean, left?: boolean): void;
  // One session/update about a tool call, as it came.
  report(u: any): void;
  // It asked leave for this call and was refused: no answer of the camp's is its.
  refused(toolCallId: string, title?: string): void;
  verdict(): Verdict;
};

const INPUT = 2, NAME = 1;
const oneLine = (v: unknown) => String(v).replace(/\s+/g, " ").slice(0, 120);
// Bookkeeping of its own, by its own word for it: taken as that only from a call that carries nothing.
const BOOKKEEPING = new Set(["think", "switch_mode"]);

export function pairing(o: { tools: string[]; server: string }): Pairing {
  let tick = 0, unnamed = 0;
  const answers: CampAnswer[] = [];
  const reports = new Map<string, Report>();
  const what = (r: Report) => oneLine(r.title ?? r.name ?? r.kind ?? "a tool");
  const named = (r: Report, tool: string) => (r.name !== undefined ? r.name === tool || (r.name.includes(o.server) && r.name.endsWith(tool)) : !!r.title?.includes(tool));
  // (The kind is the one it was announced with: a call can't be made bookkeeping afterwards.)
  const exempt = (r: Report) => !!r.kind && BOOKKEEPING.has(r.kind) && !r.refused && !r.carries && r.input === undefined && !o.tools.some((t) => named(r, t));

  // What ties a report to an answer (INPUT, NAME, both, or 0 for the order of things alone), or
  // null where the answer can't be that report's.
  const tie = (r: Report, a: CampAnswer): number | null => {
    if (r.refused) return null;
    if (r.input !== undefined && r.input !== a.same) return null;
    if (r.name !== undefined && !named(r, a.name)) return null;
    if (r.status === "completed" ? !(a.done < r.settled) || a.left : !(a.asked < r.settled && (a.failed || !(a.done < r.settled)))) return null;
    const bits = (r.input !== undefined ? INPUT : 0) | (named(r, a.name) ? NAME : 0);
    if (bits & INPUT) return bits;
    if (r.announced ? !(a.done > r.first) : !(bits & NAME)) return null;
    return bits;
  };
  const more = (x: number, y: number) => (x & y) === y && x !== y; // tied by all that y is, and by more

  const verdict = (): Verdict => {
    const live = [...reports.values()].filter((r) => r.status && !exempt(r));
    const edges = new Map<Report, { a: CampAnswer; bits: number }[]>();
    for (const r of live) {
      const list: { a: CampAnswer; bits: number }[] = [];
      for (const a of answers) { const bits = tie(r, a); if (bits !== null) list.push({ a, bits }); }
      edges.set(r, list.sort((x, y) => y.bits - x.bits));
    }
    const best = (r: Report) => edges.get(r)![0]?.bits ?? -1;
    // The surest first, so that where one has to go without, it is the one with least to show.
    const inOrder = (list: Report[]) => list.sort((x, y) => best(y) - best(x) || x.first - y.first);
    const holder = new Map<CampAnswer, Report>();
    const place = (r: Report, seen: Set<CampAnswer>): boolean => {
      for (const { a } of edges.get(r)!) {
        if (seen.has(a)) continue;
        seen.add(a);
        const other = holder.get(a);
        if (!other || place(other, seen)) { holder.set(a, r); return true; }
      }
      return false;
    };
    for (const r of inOrder(live.filter((r) => r.status === "completed"))) if (!place(r, new Set())) return { own: what(r), strays: [] };

    const strays: string[] = [];
    for (const f of inOrder(live.filter((r) => r.status === "failed"))) {
      if (place(f, new Set())) continue;
      strays.push(what(f));
      // No answer is left for it. Everyone it could have changed places with, and the answers between them:
      const among = new Set<Report>([f]), over = new Set<CampAnswer>();
      for (const r of among) for (const { a } of edges.get(r)!) { over.add(a); const has = holder.get(a); if (has) among.add(has); }
      const ties = (r: Report) => edges.get(r)!.filter((e) => over.has(e.a)).map((e) => e.bits);
      const weakest = (r: Report) => ties(r).reduce((x, y) => x & y, INPUT | NAME);
      const strongest = (r: Report) => ties(r).reduce((x, y) => x | y, 0);
      const failed = [...among].filter((r) => r.status === "failed");
      const inDoubt = [...among].filter((r) => r.status === "completed" && failed.some((g) => !more(weakest(r), strongest(g))));
      // (The one that says it completed is the one named: a call that failed changed nothing either way.)
      if (inDoubt.length) return { own: what(inDoubt.sort((x, y) => weakest(x) - weakest(y) || y.first - x.first)[0]), strays: [] };
    }
    return { strays };
  };

  return {
    asked(name, input) {
      const a: CampAnswer = { name, same: canonical(input), asked: ++tick, done: Infinity, failed: false, left: false };
      answers.push(a);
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
    },
    refused(id, title) {
      const r = reports.get(id);
      if (r) r.refused = true;
      else reports.set(id, { id, first: ++tick, announced: true, settled: Infinity, refused: true, carries: false, ...(title !== undefined ? { title } : {}) });
    },
    verdict,
  };
}
