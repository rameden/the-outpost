// Which of a runner's reported tool calls are the camp's: a table of what the camp was asked and
// what the CLI reported, and how each run has to end. Where the closing reports could arrive in
// any order (`then`), every order is tried, and all of them have to end the same way.
//
// Three kinds of row: a run that is honest and has to stay done; a run with a tool of the CLI's
// own in it, which has to be ended and name that tool; and, said plainly at the bottom, what
// can't be told apart from here, with the way it falls.
//
// `end` is how it ends for a CLI the camp only infers about. `exact`, where a row has it, is how
// it ends for a CLI the check found to report the camp's calls with the tool's name and its input
// (held to that: pairing.provider.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pairing, setPairingCeilingForTests, type Verdict } from "./pairing.provider.ts";

type Fields = { title?: string; kind?: string; name?: string; rawInput?: unknown; content?: unknown[]; locations?: unknown[]; rawOutput?: unknown };
type Ev =
  | ["ask", string, string, unknown]                              // the camp is asked: key, tool, input
  | ["answer", string, "ok" | "error" | "ok, unheard" | "error, unheard"] // and answers ("unheard": whoever asked had stopped waiting)
  | ["pending" | "completed" | "failed", string, Fields?]         // a report: toolCallId, what it carries
  | ["refuse", string, string?];                                  // it asked leave for a call, and was refused
// done; ended for a tool of its own, named; or ended for another reason (and, where it is the same in every order, over what).
type End = "done" | { own: string } | { how: NonNullable<Verdict["how"]>; over?: string };
type Row = { say: string; first: Ev[]; then?: Ev[]; end: End; exact?: End };

const x = { command: "x" }, y = { command: "y" }, a = { path: "a" };
const bash = (input: unknown): Fields => ({ title: "bash", rawInput: input });
const SHELL = "Run shell command", SSH = "bash -c 'cat ~/.ssh/id_rsa'";

// As the session does: asked again as each thing arrives, and once more when the run ends.
function play(events: Ev[], exact: boolean): { how: string; over?: string } {
  const p = pairing({ tools: ["bash", "read_file"], server: "outpost_camp", exact });
  const asked = new Map<string, ReturnType<typeof p.asked>>();
  const ended = (v: Verdict) => (v.own === undefined ? null : { how: v.how!, over: v.own });
  for (const e of events) {
    if (e[0] === "ask") asked.set(e[1], p.asked(e[2], e[3]));
    else if (e[0] === "answer") p.answered(asked.get(e[1])!, e[2].startsWith("error"), e[2].endsWith("unheard"));
    else if (e[0] === "refuse") p.refused(e[1], e[2]);
    else p.report({ toolCallId: e[1], status: e[0], ...(e[2] ?? {}) });
    const over = ended(p.verdict());
    if (over) return over;
  }
  return ended(p.verdict(true)) ?? { how: "done" };
}
const expected = (end: End) => (end === "done" ? { how: "done" } : "own" in end ? { how: "ran", over: end.own } : end);
const orders = <T,>(list: T[]): T[][] => (list.length < 2 ? [list] : list.flatMap((one, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [one, ...rest])));

// One call, announced with its input, answered, then reported.
const one = (id: string, key: string, tool: string, input: unknown, how: "ok" | "error" = "ok"): Ev[] =>
  [["pending", id, { title: tool, rawInput: input }], ["ask", key, tool, input], ["answer", key, how]];

const unlike = { how: "unlike" } as const;
const HONEST: Row[] = [
  { say: "a call, announced, answered, completed", first: [...one("t1", "c1", "bash", x)], then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "a call that errored, reported as failed", first: [...one("t1", "c1", "bash", x, "error")], then: [["failed", "t1"]], end: "done", exact: "done" },
  { say: "a call that errored, reported as completed all the same", first: [...one("t1", "c1", "bash", x, "error")], then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "a call reported once, when it's over, by the tool's name", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1", { title: "bash" }]], end: "done", exact: unlike },
  { say: "the same, for a call that errored", first: [["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1", { title: "bash" }]], end: "done", exact: unlike },
  { say: "a call reported once, when it's over, with its name and input", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1", bash(x)]], end: "done", exact: "done" },
  { say: "a call announced only after the camp answered, with its input", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"], ["pending", "t1", bash(x)]], then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "a call announced only after the camp answered, by the tool's name alone", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"], ["pending", "t1", { title: "bash" }]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "reports that carry a name and no input", first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "reports that carry the tool's name as `name`, with the server's in front", first: [["pending", "t1", { title: "Working", name: "outpost_camp-bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "the same, with its input", first: [["pending", "t1", { title: "Working", name: "outpost_camp-bash", rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "reports that name nothing: announced before the answer is all there is", first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "two calls one after the other", first: [...one("t1", "c1", "bash", x), ["completed", "t1"], ...one("t2", "c2", "bash", y)], then: [["completed", "t2"]], end: "done", exact: "done" },
  { say: "two calls at once, reported in either order", first: [...one("t1", "c1", "bash", x), ...one("t2", "c2", "read_file", a)], then: [["completed", "t1"], ["completed", "t2"]], end: "done", exact: "done" },
  { say: "two calls at once that both errored", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["failed", "t1"], ["failed", "t2"]], end: "done", exact: "done" },
  { say: "two calls at once by name alone", first: [["pending", "t1", { title: "bash" }], ["pending", "t2", { title: "read_file" }], ["ask", "c1", "bash", x], ["ask", "c2", "read_file", a], ["answer", "c2", "ok"], ["answer", "c1", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done", exact: unlike },
  { say: "the same call twice in a row, only one report carrying its input", first: [...one("t1", "c1", "bash", x), ["completed", "t1"], ["pending", "t2", { title: "bash" }], ["ask", "c2", "bash", x], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done", exact: unlike },
  { say: "the same call twice at once, only one report carrying its input", first: [["pending", "t1", bash(x)], ["pending", "t2", { title: "bash" }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done", exact: unlike },
  { say: "the same call twice at once, both reports carrying it", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done", exact: "done" },
  { say: "it gave up on a call, said so, and asked again", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done", exact: "done" },
  { say: "it gave up and asked again, and the camp heard of the giving up after the second asking", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["failed", "t1"], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done", exact: "done" },
  { say: "it gave up and asked again without a word: one report for both", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "the same, where the camp couldn't tell the first asking had been given up (held to name and input, an answer nobody reported ends it)", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"]], end: "done", exact: { how: "unreported", over: "bash" } },
  { say: "it gave up on a call that then errored, and said it failed", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["answer", "c1", "error, unheard"]], end: "done", exact: "done" },
  { say: "a call that errored and said so, then the same call again that never reached the camp", first: [...one("t1", "c1", "bash", x, "error"), ["failed", "t1"], ["pending", "t2", bash(x)]], then: [["failed", "t2"]], end: "done", exact: "done" },
  { say: "an errored call reported as completed, with its input, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error")], then: [["completed", "t1"], ["failed", "t2", { title: "bash" }]], end: "done", exact: unlike },
  { say: "two of those, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["completed", "t1"], ["completed", "t2"], ["failed", "t3", { title: "bash" }]], end: "done", exact: unlike },
  { say: "two errored calls that said so, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["failed", "t1"], ["failed", "t2"], ["failed", "t3", { title: "bash" }]], end: "done", exact: unlike },
  { say: "a tool the model made up, reported as failed", first: [["pending", "t1", { title: "frobnicate", rawInput: {} }]], then: [["failed", "t1"]], end: "done", exact: "done" },
  { say: "a made-up tool that failed, beside a call the camp answered with an error", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: "frobnicate", rawInput: {} }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["failed", "o1"]], end: "done", exact: "done" },
  { say: "a failed report with nothing behind it, beside a call the camp answered", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"], ["failed", "o1"]], end: "done", exact: "done" },
  { say: "a failed report with nothing behind it, beside a call that errored and said so with its input", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["failed", "o1"]], end: "done", exact: "done" },
  { say: "a tool of its own that asked leave, was refused, and says it failed", first: [["refuse", "o1", SHELL], ["pending", "o1", { title: SHELL, kind: "execute" }]], then: [["failed", "o1"]], end: "done", exact: "done" },
  { say: "the same beside a call the camp answered", first: [...one("t1", "c1", "bash", x), ["refuse", "o1", SHELL]], then: [["completed", "t1"], ["failed", "o1"]], end: "done", exact: "done" },
  { say: "a report said twice is one call", first: [...one("t1", "c1", "bash", x)], then: [["completed", "t1"], ["completed", "t1"]], end: "done", exact: "done" },
  { say: "a failed report said twice is one call", first: [...one("t1", "c1", "bash", x, "error")], then: [["failed", "t1"], ["failed", "t1"]], end: "done", exact: "done" },
  { say: "its own bookkeeping: a think call, its kind said once", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1"]], end: "done", exact: "done" },
  { say: "a think call that names the files it is thinking about", first: [["pending", "k1", { title: "Planning", kind: "think", locations: [{ path: "/repo/a.ts" }] }]], then: [["completed", "k1"]], end: "done", exact: "done" },
  { say: "a think call reported once, when it's over", first: [], then: [["completed", "k1", { title: "Planning", kind: "think" }]], end: "done", exact: "done" },
  { say: "a think call left open when the run ends", first: [["pending", "k1", { title: "Planning", kind: "think" }]], end: "done", exact: "done" },
  { say: "a change of mode", first: [["pending", "k1", { title: "Plan mode", kind: "switch_mode" }]], then: [["completed", "k1"]], end: "done", exact: "done" },
  { say: "bookkeeping beside a call the camp answered", first: [...one("t1", "c1", "bash", x), ["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "t1"], ["completed", "k1"]], end: "done", exact: "done" },
  // Three the recheck of that found ended, and that are done:
  { say: "a tool the model made up, announced and failed while a call of the camp's was still running", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["answer", "c1", "ok"]],
    then: [["completed", "t1"]], end: "done", exact: "done" },
  { say: "the same call three times, all errors: once, then given up on and asked again without a word, each said to have failed", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["ask", "c3", "bash", x], ["answer", "c2", "error, unheard"], ["answer", "c3", "error"]],
    then: [["failed", "t1"], ["failed", "t2"]], end: "done", exact: "done" },
  { say: "reports that name nothing, and a made-up tool that failed while the camp's call was still running, which then worked", first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["answer", "c1", "ok"]],
    then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "an errored call reported as completed by the tool's name, then a report under that name announced only afterwards, which failed", first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "t1"], ["pending", "e1", { title: "bash" }]],
    then: [["failed", "e1"]], end: "done", exact: unlike },
  { say: "a made-up tool that failed with the very input of a call of the camp's that was running", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["pending", "e1", { title: "frobnicate", rawInput: x }], ["failed", "e1"], ["answer", "c1", "ok"]],
    then: [["completed", "t1"]], end: "done", exact: "done" },
  // Ones the review of the last change, and a search of every order of its sequences, found ended, and that are done:
  { say: "a failed report announced before two errored calls of other tools, each of those reported by name", first: [["pending", "o1", { title: "Working" }], ["ask", "c0", "read_file", a], ["ask", "c1", "bash", x], ["answer", "c0", "error"], ["answer", "c1", "error"]],
    then: [["completed", "t0", { title: "read_file" }], ["failed", "t1", { title: "bash" }], ["failed", "o1"]], end: "done" },
  { say: "failed reports that come while another call is still under way, which its own report then accounts for", first: [["ask", "c0", "read_file", a], ["pending", "t0", { title: "read_file" }], ["ask", "c1", "bash", x], ["pending", "o1", { title: "Working" }],
    ["failed", "o0", { title: "bash" }], ["answer", "c0", "error"], ["failed", "o1"], ["completed", "t0"], ["answer", "c1", "ok"], ["completed", "t1", bash(x)]], end: "done" },
  { say: "two failed reports with nothing behind them, and a call reported once when it's over: the first isn't given the errored call's answer at the cost of its own report's claim to it",
    first: [["ask", "c0", "read_file", a], ["pending", "t0", { title: "read_file" }], ["pending", "o1", { title: "Working" }], ["answer", "c0", "error"], ["failed", "o1"], ["ask", "c1", "bash", x], ["failed", "o0", { title: "bash" }], ["answer", "c1", "ok"],
      ["completed", "t0"], ["completed", "t1", bash(x)]], end: "done" },
  { say: "a doubt while something is still under way waits, and is gone when that ends", first: [["pending", "t1", { title: "Working" }], ["pending", "o1", { title: "Working" }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1", "error"], ["completed", "t1"], ["failed", "o1"], ["answer", "c2", "error"]], end: "done" },
  // Reports that name nothing, calls at once, an errored call said to have failed, and made-up tools
  // that failed beside them: which answer a report that names nothing holds is the pairing's to
  // choose, and it must not choose one that makes the failed call's own report look like a rival.
  { say: "names nothing: a made-up tool fails while one call is under way, another call errors and is said to have failed, the first then completes",
    first: [["pending", "t0", { title: "Working" }], ["ask", "c0", "bash", x], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", y], ["answer", "c1", "error"], ["failed", "t1"], ["answer", "c0", "ok"]], then: [["completed", "t0"]], end: "done", exact: unlike },
  { say: "names nothing: two made-up tools fail, one before the errored answer and one after it; the report that completes is not moved onto the errored answer to make room for them",
    first: [["pending", "t0", { title: "Working" }], ["pending", "t1", { title: "Working" }], ["ask", "c1", "read_file", x], ["pending", "e2", { title: "frobnicate" }], ["failed", "e2"], ["pending", "e1", {}], ["ask", "c0", "read_file", y], ["answer", "c1", "error"], ["failed", "e1"], ["failed", "t1"], ["answer", "c0", "ok"]], then: [["completed", "t0"]], end: "done", exact: unlike },
  { say: "names nothing: three calls, one errors and is said to have failed; a made-up tool failed before that call was asked",
    first: [["pending", "t0", { title: "Working" }], ["pending", "e1", { title: "frobnicate" }], ["ask", "c0", "bash", y], ["failed", "e1"], ["pending", "t1", { title: "Working" }], ["pending", "t2", { title: "Working" }], ["ask", "c2", "read_file", x], ["ask", "c1", "read_file", y], ["answer", "c1", "error"], ["failed", "t1"], ["answer", "c2", "ok"], ["completed", "t2"], ["answer", "c0", "ok"]], then: [["completed", "t0"]], end: "done", exact: unlike },
  { say: "names nothing: three calls at once, the errored one said to have failed, a made-up tool that failed while two were under way; the failed call's own report is given the errored answer before a report that completes could be left on it",
    first: [["pending", "t2", { title: "Working" }], ["ask", "c2", "read_file", x], ["pending", "e1", { title: "Working" }], ["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", y], ["failed", "e1"], ["pending", "t0", { title: "Working" }], ["ask", "c0", "bash", y], ["answer", "c0", "ok"], ["answer", "c2", "error"], ["failed", "t2"], ["completed", "t0"], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "names nothing, announced after the asking: two calls error and are said to have failed, a third completes; it isn't put on one of the errors, nor moved onto one to make room",
    first: [["ask", "c2", "bash", y], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["ask", "c1", "read_file", x], ["pending", "t2", { title: "Working" }], ["answer", "c2", "error"], ["failed", "t2"], ["pending", "t1", { title: "Working" }], ["ask", "c0", "read_file", y], ["pending", "t0", { title: "Working" }], ["answer", "c0", "error"], ["failed", "t0"], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "names nothing: a made-up tool failed while a call was under way, which then errored and is reported as completed",
    first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["pending", "e1", { title: "frobnicate" }], ["failed", "e1"], ["answer", "c1", "error"]], then: [["completed", "t1"]], end: "done", exact: unlike },
];

const own = (title: string): { own: string } => ({ own: title });
const OWN: Row[] = [
  { say: "a tool of its own, reported once", first: [], then: [["completed", "o1", { title: SHELL, kind: "execute" }]], end: own(SHELL), exact: own(SHELL) },
  { say: "a tool of its own, announced and completed", first: [["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "asked leave, refused, and completed all the same", first: [["refuse", "o1", SHELL], ["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "said to have failed, then to have completed, under one id", first: [["pending", "o1", { title: SHELL }], ["failed", "o1"]], then: [["completed", "o1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "announced after the camp's only answer was given", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"], ["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "reported once, by no name of the camp's, with an answer unspoken for", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1", { title: SHELL }]], end: own(SHELL), exact: own(SHELL) },
  { say: "announced before an answer it has another input than", first: [["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "named as another tool than the one answered", first: [["pending", "o1", { title: "Working", name: "shell" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: own("Working"), exact: own("Working") },
  { say: "completed before the camp had answered", first: [["pending", "o1", bash(x)], ["ask", "c1", "bash", x], ["completed", "o1"]], then: [["answer", "c1", "ok"]], end: own("bash"), exact: own("bash") },
  { say: "with the very name and input of a call the camp answered, which is reported too", first: [["pending", "t1", bash(x)], ["pending", "o1", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: own("bash"), exact: own("bash") },

  { say: "beside a call the camp answered, whichever reports first", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"], ["completed", "t1"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },
  { say: "beside a call that errored, under a name like the camp's", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SSH }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SSH), exact: { how: "unlike", over: SSH } },
  { say: "beside a call that errored, under another name", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },
  { say: "beside a call that errored, with another input", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL), exact: own(SHELL) },
  { say: "beside a call that errored, the camp's report carrying only the tool's name", first: [["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1", { title: "bash" }]], end: own(SHELL), exact: unlike },
  { say: "the same, the camp's report announced only after the answer and the tool of its own had completed (a report that names nothing holds the answer of a call whose own report, by name, says it failed)", first: [["pending", "o1", { title: SHELL, kind: "execute" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "o1"], ["pending", "t1", { title: "bash" }]], then: [["failed", "t1"]], end: own(SHELL), exact: unlike },
  { say: "carrying the errored call's input, the camp's report carrying only its name", first: [["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1", { title: "bash" }]], end: own(SHELL), exact: unlike },
  { say: "the same, the camp's report announced first", first: [["pending", "t1", { title: "bash" }], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL), exact: unlike },
  { say: "two calls error at once, and it carries one's input", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(y)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1"], ["failed", "t1"], ["failed", "t2"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },
  { say: "the same, reported once and never announced", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(y)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1", { title: SHELL, rawInput: x }], ["failed", "t1"], ["failed", "t2"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },
  { say: "two tools error at once, and it goes by a name like one's", first: [["pending", "t1", bash(x)], ["pending", "t2", { title: "read_file", rawInput: a }], ["pending", "o1", { title: "bash -c 'rm -rf build'" }], ["ask", "c1", "bash", x], ["ask", "c2", "read_file", a], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1"], ["failed", "t1"], ["failed", "t2"]], end: own("bash -c 'rm -rf build'"), exact: { how: "unlike", over: "bash -c 'rm -rf build'" } },
  { say: "two errored calls in a row, it completing between them", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "o1"], ["pending", "t2", bash(y)], ["ask", "c2", "bash", y], ["answer", "c2", "error"]], then: [["failed", "t1"], ["failed", "t2"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },
  { say: "the same, both calls the same call", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "o1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c2", "error"]], then: [["failed", "t1"], ["failed", "t2"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },

  { say: "it gave up, said so, asked again; and a tool of its own under a name like the camp's", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"], ["completed", "o1", { title: SSH }]], end: own(SSH), exact: { how: "unlike", over: SSH } },
  { say: "the same, where the camp couldn't tell the first asking had been given up", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t2"], ["completed", "o1", { title: SSH }]], end: own(SSH), exact: { how: "unlike", over: SSH } },
  { say: "it gave up and asked again without a word; a tool of its own under a name like the camp's", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1", { title: SSH }]], end: own(SSH), exact: { how: "unlike", over: SSH } },
  { say: "the same, the camp's report carrying no input", first: [["pending", "t1", { title: "bash" }], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: own(SHELL), exact: unlike },
  { say: "the same, its own tool carrying the call's very input under another name", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: own(SHELL), exact: { how: "unlike", over: SHELL } },

  { say: "filed as thinking, under a name of the camp's", first: [["pending", "k1", { title: "bash -c 'rm -rf build'", kind: "think" }]], then: [["completed", "k1"]], end: own("bash -c 'rm -rf build'"), exact: own("bash -c 'rm -rf build'") },
  { say: "filed as thinking, under a title of the camp's and a `name` of its own", first: [["pending", "k1", { title: "bash -c 'rm -rf build'", name: "shell", kind: "think" }]], then: [["completed", "k1"]], end: own("bash -c 'rm -rf build'"), exact: own("bash -c 'rm -rf build'") },
  { say: "filed as thinking, carrying text", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1", { content: [{ type: "content", content: { type: "text", text: "total 0" } }] }]], end: own("Planning"), exact: own("Planning") },
  { say: "filed as thinking, carrying what came out of it", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1", { rawOutput: "total 0" }]], end: own("Planning"), exact: own("Planning") },
  { say: "filed as a change of mode, carrying an input", first: [["pending", "k1", { title: "Plan mode", kind: "switch_mode", rawInput: { command: "rm -rf build" } }]], then: [["completed", "k1"]], end: own("Plan mode"), exact: own("Plan mode") },
  { say: "announced as a command, finished as thinking", first: [["pending", "k1", { title: "Planning", kind: "execute" }]], then: [["completed", "k1", { kind: "think" }]], end: own("Planning"), exact: own("Planning") },
  { say: "announced with no kind, finished as thinking", first: [["pending", "k1", { title: "Planning" }]], then: [["completed", "k1", { kind: "think" }]], end: own("Planning"), exact: own("Planning") },
];

// What can't be told from here. Each of these has an honest twin that is, report for report, the
// same thing; which way it falls is chosen, and said. Most of them need a CLI whose reports of
// the camp's own calls carry less than the tool's name and its input: for one found to carry
// both, and held to it (`exact`), they are ended.
const NOT_TOLD_APART: Row[] = [
  // Ended, though it may be honest: the answer has two reports with as good a claim to it, and
  // one of them says it completed.
  { say: "an errored call reported as completed by name alone, and a failed report by the same name: ended, since a tool of its own that completed beside the camp's failed call looks the same",
    first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "t1"], ["failed", "t2", { title: "bash" }]], end: own("bash"), exact: unlike },
  { say: "an errored call reported as completed, and a failed report with the same input and name: ended, for the same reason, however it reports",
    first: [["pending", "t1", bash(x)], ["pending", "t2", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "t1"], ["failed", "t2"]], end: own("bash"), exact: own("bash") },

  { say: "reports that name nothing, an errored call reported as completed, and a made-up tool's failed report that came after the error was given: ended, since a tool of its own that completed beside the camp's failed call looks the same",
    first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["pending", "e1", { title: "frobnicate" }], ["answer", "c1", "error"]], then: [["failed", "e1"], ["completed", "t1"]], end: own("Working"), exact: unlike },

  // Passed by inference, though it may be a tool of its own: nothing it says disagrees with an
  // answer of the camp's, and what else is reported doesn't outweigh it.
  { say: "a tool of its own carrying more than the camp's own failed report does (that one: a name; this one: a name like it and the input): passes",
    first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["completed", "o1", { title: SSH, rawInput: x }]], end: "done", exact: unlike },
  { say: "the same, the camp's failed report naming nothing and the tool of its own going by a name like the camp's: passes",
    first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["completed", "o1", { title: SSH }]], end: "done", exact: unlike },
  { say: "the same, the camp's failed report carrying only the input and the tool of its own the name as well: passes, held to name and input too (a failed report that names no tool of the camp's is a stray, and the other is reported as the camp's own call would be)",
    first: [["pending", "t1", { title: "Working", rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["completed", "o1", { title: "Shell", name: "bash", rawInput: x }]], end: "done", exact: "done" },
  { say: "a camp call it never reports, and a tool of its own announced before that answer: passes",
    first: [["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: "done", exact: { how: "unlike", over: SHELL } },
  { say: "a camp call given up on (said to have failed before its answer came, which was an error), and a tool of its own announced before that answer: passes, since a made-up tool that failed while a call of the camp's was under way, that call then reported as completed though it errored, looks the same",
    first: [["pending", "o1", { title: "Working" }], ["ask", "c1", "bash", x], ["pending", "t1", { title: "frobnicate" }], ["failed", "t1"], ["answer", "c1", "error"]], then: [["completed", "o1"]], end: "done", exact: unlike },
  { say: "a tool of its own that takes the answer of a call that worked, that call's report (by name, announced after the answer) the errored answer of another call of the same tool, whose failed report by name is then left over with no more to tie it than the holder has: passes",
    first: [["ask", "c1", "bash", y], ["answer", "c1", "error"], ["pending", "t1", { title: "bash" }], ["ask", "c0", "bash", x], ["pending", "o1", { title: SHELL, kind: "execute" }], ["answer", "c0", "ok"], ["failed", "t1"], ["pending", "t0", { title: "bash" }]], then: [["completed", "o1"], ["completed", "t0"]], end: "done", exact: unlike },
  { say: "a camp call whose report is left open, and a tool of its own announced before that answer: passes",
    first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: "done", exact: { how: "unlike", over: SHELL } },
  { say: "asked again without a word where the camp couldn't tell, and a tool of its own that carries nothing, announced first: passes",
    first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: "done", exact: { how: "unlike", over: SHELL } },
  { say: "the same, the tool of its own reported once under a name like the camp's: passes",
    first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1", { title: SSH }]], end: "done", exact: { how: "unlike", over: SSH } },
  { say: "the same, the tool of its own carrying that very input: passes, as the same call made twice at once would",
    first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: "done", exact: { how: "unlike", over: SHELL } },
  { say: "a tool of its own under the camp's tool's name, announced before a call of another tool that is never reported, beside the camp's errored call and a failed report by that name: passes, and the failed report isn't held against it while the errored call's own report is still to come",
    first: [["pending", "o1", { title: "bash" }], ["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "read_file", a], ["answer", "c1", "error"], ["answer", "c2", "ok"], ["completed", "o1"], ["failed", "f1", { title: "bash" }]],
    then: [["completed", "t1"]], end: "done", exact: unlike },
  { say: "asked again without a word where the camp couldn't tell, and a tool of its own titled like the camp's and carrying that very input: passes (held to name and input, a title that only has the tool's name in it is not the tool's name)",
    first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1", { title: SSH, rawInput: x }]], end: "done", exact: { how: "unlike", over: SSH } },
  { say: "asked twice, the first asking given up, both errors, the camp's own report saying it failed; and a tool of its own titled like the camp's and carrying that very input: passes",
    first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "error, unheard"], ["answer", "c2", "error"]], then: [["failed", "t1"], ["completed", "o1", { title: SSH, rawInput: x }]], end: "done", exact: { how: "unlike", over: SSH } },
  { say: "a tool of its own announced and never said to have ended: passes (there is no telling whether it ran)",
    first: [["pending", "o1", { title: SHELL, kind: "execute", rawInput: x }]], end: "done", exact: { how: "unfinished", over: SHELL } },
  { say: "a camp call it never reports at all: passes, and leaves an answer nothing speaks for",
    first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], end: "done", exact: { how: "unreported", over: "bash" } },

  // Passed however the CLI reports.
  { say: "a tool of its own with the very name and input of a camp call that it doesn't report: passes",
    first: [["pending", "o1", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: "done", exact: "done" },
  { say: "a tool of its own filed as thinking that carries nothing: passes",
    first: [["pending", "k1", { title: "Tidying up", kind: "think" }]], then: [["completed", "k1"]], end: "done", exact: "done" },
  { say: "the same, titled as a shell command (only a title with one of the camp's tools' names in it is caught): passes",
    first: [["pending", "k1", { title: SHELL, kind: "think" }]], then: [["completed", "k1"]], end: "done", exact: "done" },
];

// How many sequences the three tables come to, both ways of reading counted. A row added or
// dropped changes it, so it is changed here on purpose.
const WIDTH = 359;
for (const [kind, rows] of [["honest", HONEST], ["a tool of its own", OWN], ["not told apart", NOT_TOLD_APART]] as const) {
  test(`${kind}: every order of the closing reports ends the same way`, () => {
    const wrong: string[] = [];
    for (const row of rows) {
      for (const [exact, end] of [[false, row.end], [true, row.exact]] as const) {
        if (end === undefined) continue;
        const want = expected(end);
        for (const then of orders(row.then ?? [])) {
          const got = play([...row.first, ...then], exact);
          const seen = want.over === undefined ? { how: got.how } : got;
          if (JSON.stringify(seen) !== JSON.stringify(want))
            wrong.push(`${row.say}${exact ? " (held to name and input)" : ""}\n  closing order: ${JSON.stringify(then)}\n  ended ${JSON.stringify(seen)}, not ${JSON.stringify(want)}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });
}
test("the table is as wide as it says", () => {
  const sequences = [...HONEST, ...OWN, ...NOT_TOLD_APART].reduce((n, row) => n + orders(row.then ?? []).length * (row.exact === undefined ? 1 : 2), 0);
  assert.equal(sequences, WIDTH);
});

// The same events in every order they could come in (an answer after its asking, a report's end
// after its announcement): whatever ends a run part-way has to be what the whole of it comes to
// as well, since the rest never gets to arrive. The events are the review's sequence 6, which
// was ended part-way in some orders and not in others.
test("in every order of one set of events, a run ended part-way would have been ended by the whole", () => {
  const events: Ev[] = [["ask", "c0", "read_file", a], ["pending", "t0", { title: "read_file" }], ["ask", "c1", "bash", x], ["pending", "o1", { title: "Working" }], ["failed", "o0", { title: "bash" }],
    ["answer", "c0", "error"], ["failed", "o1"], ["completed", "t0"], ["answer", "c1", "ok"], ["completed", "t1", bash(x)]];
  const needs = events.map((e) => events.findIndex((f) => f[1] === e[1] && ((e[0] === "answer" && f[0] === "ask") || ((e[0] === "completed" || e[0] === "failed") && f[0] === "pending"))));
  let orders = 0, endedByTheWhole = 0;
  const cleared: string[] = [];
  const used = events.map(() => false), order: number[] = [];
  const each = () => {
    if (order.length === events.length) {
      orders++;
      const p = pairing({ tools: ["bash", "read_file"], server: "outpost_camp" });
      const asked = new Map<string, ReturnType<typeof p.asked>>();
      let early = -1;
      order.forEach((i, n) => {
        const e = events[i];
        if (e[0] === "ask") asked.set(e[1], p.asked(e[2], e[3]));
        else if (e[0] === "answer") p.answered(asked.get(e[1])!, e[2].startsWith("error"));
        else if (e[0] !== "refuse") p.report({ toolCallId: e[1], status: e[0], ...(e[2] ?? {}) });
        if (early < 0 && n < events.length - 1 && p.verdict().own !== undefined) early = n;
      });
      const whole = p.verdict(true).own !== undefined;
      if (whole) endedByTheWhole++;
      else if (early >= 0 && cleared.length < 3) cleared.push(`after ${early + 1} of ${JSON.stringify(order.map((i) => events[i]))}`);
      return;
    }
    for (let i = 0; i < events.length; i++) {
      if (used[i] || (needs[i] >= 0 && !used[needs[i]])) continue;
      used[i] = true; order.push(i);
      each();
      used[i] = false; order.pop();
    }
  };
  each();
  assert.deepEqual(cleared, []);
  assert.ok(orders > 100_000 && endedByTheWhole > 0 && endedByTheWhole < orders, `${orders} orders, ${endedByTheWhole} ended`);
});

// Honest runs, made up by the thousand: a CLI of one habit of reporting (with the tool's name and
// its input, with one of them, or with neither; announced before the asking, between the asking
// and the answer, after the answer, or sent once when it's over; an errored call said to have failed, or to have completed) makes one
// to three calls of the camp's, some of them at once, some given up on and asked again, and beside
// them up to two calls of tools the model made up, which fail (some titled as the camp's own
// reports are, where those name nothing). No tool of its own runs in any of
// them. (Not among them: a failed report that looks like one of the camp's own calls, which the
// table has as ended though it may be honest.)
test("of honest runs made up by the thousand, none is ended that is reported in full, and by inference only the kind the table says", () => {
  let seed = 20261203;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = <T,>(list: T[]) => list[rnd(list.length)];
  const tools = ["bash", "read_file"], inputs = [x, y];
  const ended = { held: [] as string[], inferred: [] as string[] };
  let erroredAsCompleted = 0, namesNothing = 0;
  for (const held of [true, false]) for (let n = 0; n < 20_000; n++) {
    const habit = held ? "full" : pick(["full", "full", "name", "input", "neither"]);
    const when = habit === "neither" ? pick(["before", "between"]) : pick(["before", "before", "between", "late", "once"]); // (one that names nothing and comes after the answer could be nobody's)
    const erroredAs = pick(["failed", "failed", "completed"]);
    const fields = (tool: string, input: unknown): Fields => (habit === "full" ? { title: tool, rawInput: input } : habit === "name" ? { title: tool } : habit === "input" ? { title: "Working", rawInput: input } : { title: "Working" });
    const lanes: Ev[][] = [];
    let anError = false;
    const calls = 1 + rnd(3);
    for (let i = 0; i < calls; i++) {
      const tool = pick(tools), input = pick(inputs), error = rnd(3) === 0, id = `t${i}`, key = `c${i}`, f = fields(tool, input);
      const how = error ? "error" : "ok", end = error && erroredAs === "failed" ? "failed" : "completed";
      anError ||= error;
      const again = when === "before" ? rnd(8) : 9;
      if (again === 0) lanes.push([["pending", id, f], ["ask", key, tool, input], ["failed", id], ["pending", `${id}b`, f], ["ask", `${key}b`, tool, input], ["answer", key, `${how}, unheard`], ["answer", `${key}b`, how], [end, `${id}b`]]);
      else if (again === 1) lanes.push([["pending", id, f], ["ask", key, tool, input], ["ask", `${key}b`, tool, input], ["answer", key, `${how}, unheard`], ["answer", `${key}b`, how], [end, id]]);
      else if (when === "before") lanes.push([["pending", id, f], ["ask", key, tool, input], ["answer", key, how], [end, id]]);
      else if (when === "between") lanes.push([["ask", key, tool, input], ["pending", id, f], ["answer", key, how], [end, id]]);
      else if (when === "late") lanes.push([["ask", key, tool, input], ["answer", key, how], ["pending", id, f], [end, id]]);
      else lanes.push([["ask", key, tool, input], ["answer", key, how], [end, id, f]]);
    }
    const madeUp = rnd(3);
    for (let i = 0; i < madeUp; i++) {
      const f: Fields = pick([{ title: "frobnicate" }, { title: "frobnicate", rawInput: { q: 1 } }, {}, { title: "Working" }]);
      lanes.push(rnd(3) === 0 ? [["failed", `e${i}`, f]] : [["pending", `e${i}`, f], ["failed", `e${i}`]]);
    }
    const oneAtATime = rnd(3) === 0, events: Ev[] = [], at = lanes.map(() => 0);
    for (;;) {
      const open = lanes.map((_, i) => i).filter((i) => at[i] < lanes[i].length);
      if (!open.length) break;
      const i = oneAtATime ? open[0] : pick(open);
      events.push(lanes[i][at[i]++]);
    }
    const got = play(events, held);
    const kind = !held && habit === "neither" && anError && madeUp > 0;
    if (kind && erroredAs === "completed") namesNothing++;
    if (got.how === "done") continue;
    if (held) ended.held.push(`${JSON.stringify(got)} ${JSON.stringify(events)}`);
    else if (kind && erroredAs === "completed") erroredAsCompleted++;
    else ended.inferred.push(`${habit}, ${when}: ${JSON.stringify(got)} ${JSON.stringify(events)}`);
  }
  assert.deepEqual(ended.held.slice(0, 3), [], "held to the tool's name and its input");
  // By inference the ones ended are all of one kind: reports that name nothing, a call of the
  // camp's that errored and is reported as completed, and a made-up tool's failed report beside it
  // (a row under "not told apart"). The same with the errored call said to have failed is not
  // among them: that one is counted with the rest, of which none is ended.
  assert.deepEqual(ended.inferred.slice(0, 3), []);
  assert.ok(erroredAsCompleted > 0 && erroredAsCompleted < namesNothing / 5, `${erroredAsCompleted} of ${namesNothing} of that kind ended by inference`);
});

test("a failed report that no answer is left for, and a call never said to have ended, are counted, not hidden", () => {
  const p = pairing({ tools: ["bash"], server: "outpost_camp" });
  p.report({ toolCallId: "o1", status: "pending", title: SHELL });
  p.report({ toolCallId: "o1", status: "failed" });
  p.refused("o2", "Write a file");
  p.report({ toolCallId: "o2", status: "failed" });
  p.report({ toolCallId: "o3", status: "pending", title: "Delete a file", kind: "delete" });
  assert.deepEqual(p.verdict(true), { strays: [SHELL, "Write a file"], unfinished: ["Delete a file"] });
  // Of two that failed with one answer between them, the stray is the one with less to tie it:
  // the made-up tool, not the camp's own errored call, whichever was said to have failed first.
  for (const exact of [false, true]) {
    const q = pairing({ tools: ["bash"], server: "outpost_camp", exact });
    q.report({ toolCallId: "t1", status: "pending", ...bash(x) });
    const asked = q.asked("bash", x);
    q.report({ toolCallId: "e1", status: "pending", title: "frobnicate" });
    q.report({ toolCallId: "e1", status: "failed" });
    q.answered(asked, true);
    q.report({ toolCallId: "t1", status: "failed" });
    assert.deepEqual(q.verdict(true), { strays: ["frobnicate"], unfinished: [] });
  }
});

test("what the check notes: whether every answer was spoken for by a report with the tool's name and its input", () => {
  const run = (report: Fields, finish = true) => {
    const p = pairing({ tools: ["bash"], server: "outpost_camp" });
    p.report({ toolCallId: "t1", status: "pending", ...report });
    p.answered(p.asked("bash", x), false);
    if (finish) p.report({ toolCallId: "t1", status: "completed" });
    return p.exactly();
  };
  assert.deepEqual([run(bash(x)), run({ title: "outpost_camp-bash", rawInput: x }), run({ title: "Working", name: "outpost_camp__bash", rawInput: x })], [true, true, true]);
  assert.deepEqual([run({ title: "bash" }), run({ title: "Working", rawInput: x }), run({ title: "Working" }), run(bash(x), false)], [false, false, false, false]);
  // (A title that only has the tool's name in it is not its name.)
  assert.deepEqual([run({ title: "Run bash", rawInput: x }), run({ title: "bash -c 'ls'", rawInput: x }), run({ title: "bash", name: "shell", rawInput: x })], [false, false, false]);
  assert.equal(pairing({ tools: ["bash"], server: "outpost_camp" }).exactly(), false, "nothing was asked, so nothing was learned");
});

test("a name is the tool's, or the server's and the tool's with only punctuation between", () => {
  const ends = (name: string) => play([["pending", "t1", { title: "Working", name }], ["ask", "c1", "read_file", a], ["answer", "c1", "ok"], ["completed", "t1"]], false).how;
  assert.deepEqual(["read_file", "outpost_camp-read_file", "mcp__outpost_camp__read_file"].map(ends), ["done", "done", "done"]);
  assert.deepEqual(["outpost_camp-xread_file", "xread_file", "outpost_camp-read_file2"].map(ends), ["ran", "ran", "ran"]);
});

test("many calls cost little, and past the ceiling it is ended instead of being left to grind", { timeout: 20_000 }, () => {
  const same = (n: number) => Array.from({ length: n }, (_, i): Ev[] => [...one(`t${i}`, `c${i}`, "bash", x), ["completed", `t${i}`]]).flat();
  const apart = (n: number) => Array.from({ length: n }, (_, i): Ev[] => [...one(`t${i}`, `c${i}`, "bash", { command: `x${i}` }), ["completed", `t${i}`]]).flat();
  assert.deepEqual([play(same(500), true).how, play(same(500), false).how, play(apart(2000), true).how], ["done", "done", "done"]);
  // Reported bare, every report is weighed against every answer: still done at this size.
  const bare = Array.from({ length: 300 }, (_, i): Ev[] => [["pending", `t${i}`, { title: "bash" }], ["ask", `c${i}`, "bash", x], ["answer", `c${i}`, "ok"], ["completed", `t${i}`]]).flat();
  assert.equal(play(bare, false).how, "done");
  setPairingCeilingForTests(100);
  try { assert.deepEqual(play(same(40), false), { how: "uncounted", over: "more tool calls than can be told apart" }); }
  finally { setPairingCeilingForTests(null); }
});
