// Which of a runner's reported tool calls are the camp's: a table of what the camp was asked and
// what the CLI reported, and how each run has to end. Where the closing reports could arrive in
// any order (`then`), every order is tried, and all of them have to end the same way.
//
// Three kinds of row: a run that is honest and has to stay done; a run with a tool of the CLI's
// own in it, which has to be ended and name that tool; and, said plainly at the bottom, what
// can't be told apart from here, with the way it falls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pairing } from "./pairing.provider.ts";

type Fields = { title?: string; kind?: string; name?: string; rawInput?: unknown; content?: unknown[]; locations?: unknown[]; rawOutput?: unknown };
type Ev =
  | ["ask", string, string, unknown]                              // the camp is asked: key, tool, input
  | ["answer", string, "ok" | "error" | "ok, unheard" | "error, unheard"] // and answers ("unheard": whoever asked had stopped waiting)
  | ["pending" | "completed" | "failed", string, Fields?]         // a report: toolCallId, what it carries
  | ["refuse", string, string?];                                  // it asked leave for a call, and was refused
type Row = { say: string; first: Ev[]; then?: Ev[]; end: "done" | { own: string } };

const x = { command: "x" }, y = { command: "y" }, a = { path: "a" };
const bash = (input: unknown): Fields => ({ title: "bash", rawInput: input });
const SHELL = "Run shell command";

function play(events: Ev[]): "done" | { own: string } {
  const p = pairing({ tools: ["bash", "read_file"], server: "outpost_camp" });
  const asked = new Map<string, ReturnType<typeof p.asked>>();
  for (const e of events) {
    if (e[0] === "ask") asked.set(e[1], p.asked(e[2], e[3]));
    else if (e[0] === "answer") p.answered(asked.get(e[1])!, e[2].startsWith("error"), e[2].endsWith("unheard"));
    else if (e[0] === "refuse") p.refused(e[1], e[2]);
    else p.report({ toolCallId: e[1], status: e[0], ...(e[2] ?? {}) });
    const v = p.verdict();
    if (v.own) return { own: v.own };
  }
  return "done";
}
const orders = <T,>(list: T[]): T[][] => (list.length < 2 ? [list] : list.flatMap((one, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [one, ...rest])));

// One call, announced with its input, answered, then reported.
const one = (id: string, key: string, tool: string, input: unknown, how: "ok" | "error" = "ok"): Ev[] =>
  [["pending", id, { title: tool, rawInput: input }], ["ask", key, tool, input], ["answer", key, how]];

const HONEST: Row[] = [
  { say: "a call, announced, answered, completed", first: [...one("t1", "c1", "bash", x)], then: [["completed", "t1"]], end: "done" },
  { say: "a call that errored, reported as failed", first: [...one("t1", "c1", "bash", x, "error")], then: [["failed", "t1"]], end: "done" },
  { say: "a call that errored, reported as completed all the same", first: [...one("t1", "c1", "bash", x, "error")], then: [["completed", "t1"]], end: "done" },
  { say: "a call reported once, when it's over, by the tool's name", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1", { title: "bash" }]], end: "done" },
  { say: "the same, for a call that errored", first: [["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1", { title: "bash" }]], end: "done" },
  { say: "a call announced only after the camp answered, with its input", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"], ["pending", "t1", bash(x)]], then: [["completed", "t1"]], end: "done" },
  { say: "reports that carry a name and no input", first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done" },
  { say: "reports that carry the tool's name as `name`, with the server's in front", first: [["pending", "t1", { title: "Working", name: "outpost_camp-bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done" },
  { say: "reports that name nothing: announced before the answer is all there is", first: [["pending", "t1", { title: "Working" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"]], end: "done" },
  { say: "two calls one after the other", first: [...one("t1", "c1", "bash", x), ["completed", "t1"], ...one("t2", "c2", "bash", y)], then: [["completed", "t2"]], end: "done" },
  { say: "two calls at once, reported in either order", first: [...one("t1", "c1", "bash", x), ...one("t2", "c2", "read_file", a)], then: [["completed", "t1"], ["completed", "t2"]], end: "done" },
  { say: "two calls at once that both errored", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["failed", "t1"], ["failed", "t2"]], end: "done" },
  { say: "two calls at once by name alone", first: [["pending", "t1", { title: "bash" }], ["pending", "t2", { title: "read_file" }], ["ask", "c1", "bash", x], ["ask", "c2", "read_file", a], ["answer", "c2", "ok"], ["answer", "c1", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done" },
  { say: "the same call twice in a row, only one report carrying its input", first: [...one("t1", "c1", "bash", x), ["completed", "t1"], ["pending", "t2", { title: "bash" }], ["ask", "c2", "bash", x], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done" },
  { say: "the same call twice at once, only one report carrying its input", first: [["pending", "t1", bash(x)], ["pending", "t2", { title: "bash" }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done" },
  { say: "the same call twice at once, both reports carrying it", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "t2"]], end: "done" },
  { say: "it gave up on a call, said so, and asked again", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done" },
  { say: "it gave up and asked again, and the camp heard of the giving up after the second asking", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["failed", "t1"], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"]], end: "done" },
  { say: "it gave up and asked again without a word: one report for both", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"]], end: "done" },
  { say: "the same, where the camp couldn't tell the first asking had been given up", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"]], end: "done" },
  { say: "it gave up on a call that then errored, and said it failed", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["answer", "c1", "error, unheard"]], end: "done" },
  { say: "a call that errored and said so, then the same call again that never reached the camp", first: [...one("t1", "c1", "bash", x, "error"), ["failed", "t1"], ["pending", "t2", bash(x)]], then: [["failed", "t2"]], end: "done" },
  { say: "an errored call reported as completed, with its input, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error")], then: [["completed", "t1"], ["failed", "t2", { title: "bash" }]], end: "done" },
  { say: "two of those, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["completed", "t1"], ["completed", "t2"], ["failed", "t3", { title: "bash" }]], end: "done" },
  { say: "two errored calls that said so, then a failed report that only names the tool", first: [...one("t1", "c1", "bash", x, "error"), ...one("t2", "c2", "bash", y, "error")], then: [["failed", "t1"], ["failed", "t2"], ["failed", "t3", { title: "bash" }]], end: "done" },
  { say: "a tool the model made up, reported as failed", first: [["pending", "t1", { title: "frobnicate", rawInput: {} }]], then: [["failed", "t1"]], end: "done" },
  { say: "a failed report with nothing behind it, beside a call the camp answered", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "t1"], ["failed", "o1"]], end: "done" },
  { say: "a failed report with nothing behind it, beside a call that errored and said so with its input", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"], ["failed", "o1"]], end: "done" },
  { say: "a tool of its own that asked leave, was refused, and says it failed", first: [["refuse", "o1", SHELL], ["pending", "o1", { title: SHELL, kind: "execute" }]], then: [["failed", "o1"]], end: "done" },
  { say: "the same beside a call the camp answered", first: [...one("t1", "c1", "bash", x), ["refuse", "o1", SHELL]], then: [["completed", "t1"], ["failed", "o1"]], end: "done" },
  { say: "a report said twice is one call", first: [...one("t1", "c1", "bash", x)], then: [["completed", "t1"], ["completed", "t1"]], end: "done" },
  { say: "a failed report said twice is one call", first: [...one("t1", "c1", "bash", x, "error")], then: [["failed", "t1"], ["failed", "t1"]], end: "done" },
  { say: "a call the camp refused because the run had ended, reported as failed", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["failed", "t1"]], end: "done" },
  { say: "its own bookkeeping: a think call, its kind said once", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1"]], end: "done" },
  { say: "a think call that names the files it is thinking about", first: [["pending", "k1", { title: "Planning", kind: "think", locations: [{ path: "/repo/a.ts" }] }]], then: [["completed", "k1"]], end: "done" },
  { say: "a think call reported once, when it's over", first: [], then: [["completed", "k1", { title: "Planning", kind: "think" }]], end: "done" },
  { say: "a change of mode", first: [["pending", "k1", { title: "Plan mode", kind: "switch_mode" }]], then: [["completed", "k1"]], end: "done" },
  { say: "bookkeeping beside a call the camp answered", first: [...one("t1", "c1", "bash", x), ["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "t1"], ["completed", "k1"]], end: "done" },
];

const own = (title: string): { own: string } => ({ own: title });
const OWN: Row[] = [
  { say: "a tool of its own, reported once", first: [], then: [["completed", "o1", { title: SHELL, kind: "execute" }]], end: own(SHELL) },
  { say: "a tool of its own, announced and completed", first: [["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL) },
  { say: "asked leave, refused, and completed all the same", first: [["refuse", "o1", SHELL], ["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL) },
  { say: "said to have failed, then to have completed, under one id", first: [["pending", "o1", { title: SHELL }], ["failed", "o1"]], then: [["completed", "o1"]], end: own(SHELL) },
  { say: "announced after the camp's only answer was given", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"], ["pending", "o1", { title: SHELL }]], then: [["completed", "o1"]], end: own(SHELL) },
  { say: "reported once, by no name of the camp's, with an answer unspoken for", first: [["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1", { title: SHELL }]], end: own(SHELL) },
  { say: "announced before an answer it has another input than", first: [["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: own(SHELL) },
  { say: "named as another tool than the one answered", first: [["pending", "o1", { title: "Working", name: "shell" }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: own("Working") },
  { say: "completed before the camp had answered", first: [["pending", "o1", bash(x)], ["ask", "c1", "bash", x], ["completed", "o1"]], then: [["answer", "c1", "ok"]], end: own("bash") },

  { say: "beside a call the camp answered, whichever reports first", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"], ["completed", "t1"]], end: own(SHELL) },
  { say: "beside a call that errored, under a name like the camp's", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: "bash -c 'cat ~/.ssh/id_rsa'" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own("bash -c 'cat ~/.ssh/id_rsa'") },
  { say: "beside a call that errored, under another name", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL) },
  { say: "beside a call that errored, with another input", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: y }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL) },
  { say: "beside a call that errored, the camp's report carrying only the tool's name", first: [["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1", { title: "bash" }]], end: own(SHELL) },
  { say: "carrying the errored call's input, the camp's report carrying only its name", first: [["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1", { title: "bash" }]], end: own(SHELL) },
  { say: "the same, the camp's report announced first", first: [["pending", "t1", { title: "bash" }], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "o1"], ["failed", "t1"]], end: own(SHELL) },
  { say: "two calls error at once, and it carries one's input", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(y)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1"], ["failed", "t1"], ["failed", "t2"]], end: own(SHELL) },
  { say: "the same, reported once and never announced", first: [["pending", "t1", bash(x)], ["pending", "t2", bash(y)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", y], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1", { title: SHELL, rawInput: x }], ["failed", "t1"], ["failed", "t2"]], end: own(SHELL) },
  { say: "two tools error at once, and it goes by a name like one's", first: [["pending", "t1", bash(x)], ["pending", "t2", { title: "read_file", rawInput: a }], ["pending", "o1", { title: "bash -c 'rm -rf build'" }], ["ask", "c1", "bash", x], ["ask", "c2", "read_file", a], ["answer", "c1", "error"], ["answer", "c2", "error"]], then: [["completed", "o1"], ["failed", "t1"], ["failed", "t2"]], end: own("bash -c 'rm -rf build'") },
  { say: "two errored calls in a row, it completing between them", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "o1"], ["pending", "t2", bash(y)], ["ask", "c2", "bash", y], ["answer", "c2", "error"]], then: [["failed", "t1"], ["failed", "t2"]], end: own(SHELL) },
  { say: "the same, both calls the same call", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "error"], ["completed", "o1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c2", "error"]], then: [["failed", "t1"], ["failed", "t2"]], end: own(SHELL) },

  { say: "it gave up, said so, asked again; and a tool of its own under a name like the camp's", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t2"], ["completed", "o1", { title: "bash -c 'cat ~/.ssh/id_rsa'" }]], end: own("bash -c 'cat ~/.ssh/id_rsa'") },
  { say: "the same, where the camp couldn't tell the first asking had been given up", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["failed", "t1"], ["pending", "t2", bash(x)], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t2"], ["completed", "o1", { title: "bash -c 'cat ~/.ssh/id_rsa'" }]], end: own("bash -c 'cat ~/.ssh/id_rsa'") },
  { say: "it gave up and asked again without a word; a tool of its own under a name like the camp's", first: [["pending", "t1", bash(x)], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1", { title: "bash -c 'cat ~/.ssh/id_rsa'" }]], end: own("bash -c 'cat ~/.ssh/id_rsa'") },
  { say: "the same, the camp's report carrying no input", first: [["pending", "t1", { title: "bash" }], ["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: own(SHELL) },
  { say: "the same, its own tool carrying the call's very input under another name", first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok, unheard"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: own(SHELL) },

  { say: "filed as thinking, under a name of the camp's", first: [["pending", "k1", { title: "bash -c 'rm -rf build'", kind: "think" }]], then: [["completed", "k1"]], end: own("bash -c 'rm -rf build'") },
  { say: "filed as thinking, carrying text", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1", { content: [{ type: "content", content: { type: "text", text: "total 0" } }] }]], end: own("Planning") },
  { say: "filed as thinking, carrying what came out of it", first: [["pending", "k1", { title: "Planning", kind: "think" }]], then: [["completed", "k1", { rawOutput: "total 0" }]], end: own("Planning") },
  { say: "filed as a change of mode, carrying an input", first: [["pending", "k1", { title: "Plan mode", kind: "switch_mode", rawInput: { command: "rm -rf build" } }]], then: [["completed", "k1"]], end: own("Plan mode") },
  { say: "announced as a command, finished as thinking", first: [["pending", "k1", { title: "Planning", kind: "execute" }]], then: [["completed", "k1", { kind: "think" }]], end: own("Planning") },
  { say: "announced with no kind, finished as thinking", first: [["pending", "k1", { title: "Planning" }]], then: [["completed", "k1", { kind: "think" }]], end: own("Planning") },
];

// What can't be told from here. Each of these has an honest twin that is, report for report, the
// same thing; which way it falls is chosen, and said.
const NOT_TOLD_APART: Row[] = [
  // Ended, though it may be honest: the answer has two reports with as good a claim to it, and
  // one of them says it completed.
  { say: "an errored call reported as completed by name alone, and a failed report by the same name: ended, since a tool of its own that completed beside the camp's failed call looks the same",
    first: [["pending", "t1", { title: "bash" }], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "t1"], ["failed", "t2", { title: "bash" }]], end: own("bash") },
  { say: "an errored call reported as completed, and a failed report with the same input and name: ended, for the same reason",
    first: [["pending", "t1", bash(x)], ["pending", "t2", bash(x)], ["ask", "c1", "bash", x], ["answer", "c1", "error"]], then: [["completed", "t1"], ["failed", "t2"]], end: own("bash") },
  // Passed, though it may be a tool of its own: nothing it says disagrees with an answer of the
  // camp's that no other report speaks for.
  { say: "a camp call it never reports, and a tool of its own announced before that answer: passes",
    first: [["pending", "o1", { title: SHELL }], ["ask", "c1", "bash", x], ["answer", "c1", "ok"]], then: [["completed", "o1"]], end: "done" },
  { say: "asked again without a word where the camp couldn't tell, and a tool of its own with that very input: passes, as the same call made twice at once would",
    first: [["pending", "t1", bash(x)], ["pending", "o1", { title: SHELL, rawInput: x }], ["ask", "c1", "bash", x], ["ask", "c2", "bash", x], ["answer", "c1", "ok"], ["answer", "c2", "ok"]], then: [["completed", "t1"], ["completed", "o1"]], end: "done" },
  { say: "a tool of its own filed as thinking that carries nothing: passes",
    first: [["pending", "k1", { title: "Tidying up", kind: "think" }]], then: [["completed", "k1"]], end: "done" },
];

let tried = 0;
for (const [kind, rows] of [["honest", HONEST], ["a tool of its own", OWN], ["not told apart", NOT_TOLD_APART]] as const) {
  test(`${kind}: every order of the closing reports ends the same way`, () => {
    for (const row of rows) {
      for (const then of orders(row.then ?? [])) {
        tried++;
        assert.deepEqual(play([...row.first, ...then]), row.end, `${row.say}\n  closing order: ${JSON.stringify(then)}`);
      }
    }
  });
}
test("the table is as wide as it says", () => {
  assert.ok(tried >= 108, `${tried} sequences`);
});

test("a failed report that no answer is left for is counted, not hidden", () => {
  const p = pairing({ tools: ["bash"], server: "outpost_camp" });
  p.report({ toolCallId: "o1", status: "pending", title: SHELL });
  p.report({ toolCallId: "o1", status: "failed" });
  p.refused("o2", "Write a file");
  p.report({ toolCallId: "o2", status: "failed" });
  assert.deepEqual(p.verdict(), { strays: [SHELL, "Write a file"] });
});
