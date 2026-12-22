// What of a run crosses to the run that takes it up: the Expedition kept on the board, read back
// (boardLeftBy) and picked up (pickUp), field by field, on each of the three ways a run is left.
// And the plan revised under it: what a revision keeps, and where a step that was out lands.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import type { Expedition } from "./expedition.service.ts";
import type { PlanBoard } from "./planboard.service.ts";

enterSandbox("expedition");
const { backWith, boardsFor, keepBoard, pickUp, planEvent, standPlan } = await import("./expedition.service.ts");
const { boardLeftBy } = await import("../../stores/planboard.store.ts");
const { LEFT_BY_FAILURE, cardLapsed, closeRun, leftBy, replyingTo, youStopped } = await import("./kept.service.ts");
const { recordSession } = await import("../memory/memory.service.ts");
const { ROSTER } = await import("../../config/roster.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const STEPS = [{ n: 1, text: "Scout: read the code" }, { n: 2, text: "Engineer: fix it", after: [1] }, { n: 3, text: "Warden: review it", after: [2] }];
const TRANSCRIPT = [{ role: "user", content: "Read the code." }, { role: "assistant", content: "Read it: the bug is in parse()." }];

// A run with every field of the record set, and every field of its board: a field added to either
// and not here fails the typecheck (Required), and then the lists below until someone decides it.
function everyField(thread: string, id: string): Required<Expedition> {
  const file = recordSession("scout", { source: "user", task: "Read the code", result: "Read it", status: "done", messages: TRANSCRIPT });
  const board: Required<PlanBoard> = { steps: STEPS, out: new Map([[2, 1]]), done: new Set([1]), ended: new Map([[1, "done"]]),
    waiting: new Map([[3, 1]]), unmerged: new Map([[1, "outpost/quest-1"]]), reports: new Map([[1, { who: "Scout", text: "the bug is in parse()" }]]),
    turned: new Set([() => {}]), before: new Set([1]) };
  return { planApproved: true, job: "nightly", parked: { text: "1. later", ask: "ask-1" }, thread, id, project: "proj", shown: "fix the parser",
    board, reviewed: true, authors: new Set(["claude-opus-5-5"]), full: true, earlier: ["run-0"],
    unchecked: new Map([["/work/repo", ["npm test"]]]), checks: new Map([["repo", [{ mark: "✓", command: "npm test" }]]]), out: 1, linked: ["/work/other"],
    sessions: new Map([[1, { who: "scout", name: ROSTER.scout!.name, carried: { messages: TRANSCRIPT as any }, file }],
      [2, { who: "artificer", name: ROSTER.artificer!.name, carried: {} }]]), // step 2's transcript was never kept (no file)
    widened: true, named: { id: "wizard", name: ROSTER.wizard!.name }, unlinkedTold: new Set(["owner/repo"]),
    carrying: false, next: { id: "next-1", who: "warden", brief: "Post the review.", label: "Post" },
    choices: { id: "choices-1", kind: "choice", choices: [] },
    sentBack: { who: "scout", name: ROSTER.scout!.name, emoji: "🔭", status: "done", text: "Read it" },
    reentry: { enter: (fn) => fn(), sent: new Map([[1, { who: "scout", task: "Read the code" }]]), again: new Set([1]), out: new Set(), late: [] } };
}
// The run that takes it up, as runExpedition builds it before the pick-up: plans need a yes, it has
// its own id, it's in the same conversation, and the message that started it named nobody.
const fresh = (thread: string, id: string): Expedition => ({ planApproved: false, thread, id });

// Each field of the record that crosses, and what it comes back as.
type Was = Required<Expedition>;
const CARRIED: Record<string, (was: Was, now: Expedition, how: { resumed: boolean }) => void> = {
  // The plan you approved stands again only on the Resume of a run you stopped; a run picked up after
  // a break shows it again before anyone is sent (F4: kept.service.ts, the smoke run's "restart").
  planApproved: (was, now, how) => assert.equal(now.planApproved, how.resumed && was.planApproved),
  board: (was, now) => {
    const b = now.board!;
    assert.deepEqual(b.steps, was.board.steps);
    assert.deepEqual([...b.done], [...was.board.done]);
    assert.deepEqual([...b.reports], [...was.board.reports]);
    assert.deepEqual([...b.before!], [...was.board.done], "a step done before the pick-up is answered once instead of sent (finishedBefore)");
    for (const k of BOARD_NOT_CARRIED) assert.equal((b[k] as Map<unknown, unknown> | Set<unknown>).size, 0, `board.${k}`);
  },
  reviewed: (was, now) => assert.equal(now.reviewed, was.reviewed),
  full: (was, now) => assert.equal(now.full, was.full),
  authors: (was, now) => assert.deepEqual(now.authors, was.authors),
  unchecked: (was, now) => assert.deepEqual(now.unchecked, was.unchecked),
  // The runs before this one, oldest first, and the run it was picked up from after them.
  earlier: (was, now) => assert.deepEqual(now.earlier, [...was.earlier, was.id]),
  // Where each step's transcript was kept, read back only when a fix follows it (backWith). A step
  // whose transcript was never kept has none to cross with: a fix to it starts cold, as before.
  sessions: (was, now) => {
    assert.deepEqual([...now.sessions!.keys()], [...was.sessions].filter(([, s]) => s.file).map(([n]) => n));
    const s = now.sessions!.get(1)!, w = was.sessions.get(1)!;
    assert.deepEqual({ ...s, carried: {} }, { ...w, carried: {} });
    assert.deepEqual(s.carried, {}, "not in memory until a fix needs it");
    assert.deepEqual(backWith(s).messages, TRANSCRIPT, "read back from where it was kept");
  },
  named: (was, now) => assert.deepEqual(now.named, was.named),
};
// Each field that deliberately doesn't cross, and why.
const NOT_CARRIED: Record<string, string> = {
  thread: "the conversation the new run is in, set by runExpedition before the pick-up (the board is per conversation)",
  id: "the new run's own id, set by runExpedition before the pick-up",
  job: "the new run's own (the scheduled job that started it, if any)",
  project: "the new run's own (where the reply is filed)",
  shown: "the new run's own message",
  parked: "a plan you approved to start later is kept with the conversation's turn (recordTurn), and that run sent nobody",
  checks: "what each folder's checks said is kept with the conversation's turn (recordTurn): the run that picks it up runs them again on what it changes, and has nothing to say of the rest",
  out: "nothing is out when a run is picked up: what was out when it broke off is not done, and is sent again",
  linked: "folders the run linked itself are kept with the conversation's turn (linkedHere), and come back as the reply's links",
  widened: "advice, once per run: the run that picks a plan up may send one long chain back to be made wider once more",
  unlinkedTold: "a hold for a pull request that can't be read is told once per run: the run that picks it up is told again",
  next: "a next step offered is kept on the run's turn when it ends, and sent from there (nextstep.service.ts); a run cut off before it ended offers none",
  choices: "choices offered are kept on the run's turn when it ends, and shown from there (choices.service.ts); a run cut off before it ended offers none",
  sentBack: "what one dispatch brought back, for the run that sent it",
  carrying: "only while an offered step is being sent",
  reentry: "the way back into a run while its Quartermaster is at work: a run that takes it up makes its own",
};
// Of the board, what isn't on disk: nothing was out, waiting or merged-back-pending when the run that picks it up began (boardFrom).
const BOARD_NOT_CARRIED = ["out", "ended", "waiting", "unmerged", "turned"] as const;

test("the record's fields are each carried or on the list of those that aren't, with a reason", () => {
  const keys = Object.keys(everyField("t-keys", "k1")).sort();
  assert.deepEqual([...Object.keys(CARRIED), ...Object.keys(NOT_CARRIED)].sort(), keys,
    "a field of Expedition is neither carried across a pick-up (CARRIED) nor on the list of those that aren't (NOT_CARRIED)");
  const boardKeys = Object.keys(everyField("t-keys", "k2").board).sort();
  assert.deepEqual([..."steps done reports before".split(" "), ...BOARD_NOT_CARRIED].sort(), boardKeys, "a field of PlanBoard nobody decided about");
});

// What runExpedition does when it starts as a reply to `run`: what it may take up (kept.service.ts), the board, the pick-up.
function replyTo(thread: string, run: string, next: string, o: { resume?: boolean } = {}) {
  const now = fresh(thread, next);
  const follows = replyingTo(thread, run, o);
  const left = follows.picksUp ? boardLeftBy(thread, run) : null;
  if (left) pickUp(now, left, follows.resumed);
  return { now, follows, left };
}
const compare = (was: Was, now: Expedition, how: { resumed: boolean }) => { for (const [k, check] of Object.entries(CARRIED)) check(was, now, how); };

test("a run that broke off: whatever replies picks everything up but the plan's yes, and the board is the new run's own", () => {
  const was = everyField("t-break", "b1");
  keepBoard(was);
  closeRun("t-break", "b1", LEFT_BY_FAILURE);
  const { now, follows, left } = replyTo("t-break", "b1", "b2");
  assert.deepEqual(follows, { picksUp: true, resumed: false });
  assert.ok(left);
  compare(was, now, { resumed: false });
  for (const k of Object.keys(NOT_CARRIED)) if (k !== "thread" && k !== "id") assert.equal(now[k as keyof Expedition], undefined, k);
  // Saved again as b2's, so b1 has nothing left to pick up, and b2 is going.
  assert.equal(boardLeftBy("t-break", "b1"), null);
  assert.equal(boardLeftBy("t-break", "b2"), null, "a run going here is never someone else's to take over");
  // b2 breaks off too: the next run has all of it again, with both runs before it.
  closeRun("t-break", "b2", LEFT_BY_FAILURE);
  const third = replyTo("t-break", "b2", "b3").now;
  compare({ ...was, id: "b2", earlier: ["run-0", "b1"] }, third, { resumed: false });
});

test("a run you stopped, then Resume: everything comes back, the plan's yes with it", () => {
  const was = everyField("t-stop", "s1");
  keepBoard(was);
  const stop = new AbortController();
  youStopped(stop.signal, "t-stop", "s1");
  stop.abort();
  closeRun("t-stop", "s1", leftBy("stopped", stop.signal));
  const { now, follows } = replyTo("t-stop", "s1", "s2", { resume: true });
  assert.deepEqual(follows, { picksUp: true, resumed: true });
  compare(was, now, { resumed: true });
  for (const k of Object.keys(NOT_CARRIED)) if (k !== "thread" && k !== "id") assert.equal(now[k as keyof Expedition], undefined, k);
});

test("a run whose card lapsed (A5, #652): left as a break, so whatever replies picks everything up but the plan's yes", () => {
  const was = everyField("t-lapse", "l1");
  keepBoard(was);
  const run = new AbortController();
  cardLapsed(run.signal);
  run.abort();
  closeRun("t-lapse", "l1", leftBy("stopped", run.signal));
  const { now, follows } = replyTo("t-lapse", "l1", "l2", { resume: true });
  assert.deepEqual(follows, { picksUp: true, resumed: false }, "Resume of a lapsed run is a reply to a break, not the Resume of a run you stopped");
  compare(was, now, { resumed: false });
});

test("a run you stopped whose plan you hadn't approved: Resume doesn't approve it", () => {
  const was = { ...everyField("t-stop-unapproved", "u1"), planApproved: false };
  keepBoard(was);
  const stop = new AbortController();
  youStopped(stop.signal, "t-stop-unapproved", "u1");
  stop.abort();
  closeRun("t-stop-unapproved", "u1", leftBy("stopped", stop.signal));
  const { now } = replyTo("t-stop-unapproved", "u1", "u2", { resume: true });
  assert.equal(now.planApproved, false);
  compare(was, now, { resumed: true });
});

test("a new message after a run you stopped: nothing comes back, and nothing is left to come back later", () => {
  const was = everyField("t-new", "n1");
  keepBoard(was);
  const stop = new AbortController();
  youStopped(stop.signal, "t-new", "n1");
  stop.abort();
  closeRun("t-new", "n1", leftBy("stopped", stop.signal));
  const { now, follows, left } = replyTo("t-new", "n1", "n2");
  assert.deepEqual(follows, { picksUp: false, resumed: false });
  assert.equal(left, null);
  assert.deepEqual(now, fresh("t-new", "n2"), "the new run is as it was built");
  assert.equal(boardLeftBy("t-new", "n1"), null, "the stopped run's board was let go of: a Resume after this has none either");
});

test("the board is saved only once the run knows its conversation and its id (runExpedition sets them before the pick-up)", () => {
  const was = everyField("t-order", "o1");
  keepBoard({ ...was, thread: undefined });
  keepBoard({ ...was, id: undefined });
  keepBoard({ ...was, board: undefined, named: undefined }); // (with nobody named: with someone, that much is kept, SP-4-n below)
  assert.equal(boardLeftBy("t-order", "o1"), null, "nothing was saved");
  // A pick-up into a record without its id takes the board up in memory and saves nothing.
  keepBoard(was);
  closeRun("t-order", "o1", LEFT_BY_FAILURE);
  const now: Expedition = { planApproved: false, thread: "t-order" };
  pickUp(now, boardLeftBy("t-order", "o1")!, false);
  assert.deepEqual([...now.board!.done], [1]);
  assert.equal(boardLeftBy("t-order", "o1")?.run, "o1", "still o1's on disk");
});

test("a revised plan keeps a step done only if it's unchanged; a reworded or dropped one goes, and so does its report", () => {
  const exp: Expedition = { planApproved: true, thread: "t-revise", id: "r1" };
  standPlan(exp, STEPS);
  exp.board!.done.add(1).add(2).add(3);
  for (const n of [1, 2, 3]) exp.board!.reports.set(n, { who: "x", text: `report ${n}` });
  exp.board!.before = new Set([1, 2]);
  const revised = [{ n: 1, text: STEPS[0]!.text }, { n: 2, text: "Engineer: fix it properly", after: [1] }, { n: 4, text: "Scout: check the docs" }];
  standPlan(exp, revised);
  assert.deepEqual(exp.board!.steps, revised);
  assert.deepEqual([...exp.board!.done], [1]);
  assert.deepEqual([...exp.board!.reports.keys()], [1]);
  assert.deepEqual([...exp.board!.before!], [1]);
  assert.deepEqual(boardLeftBy("t-revise", "r1"), null, "on disk, and the run's own while it goes");
  closeRun("t-revise", "r1", LEFT_BY_FAILURE);
  assert.deepEqual(boardLeftBy("t-revise", "r1")!.done.map((d) => d.n), [1], "the board on disk is the revised one");
  // The same step with the same words but a different number is another step.
  standPlan(exp, [{ n: 2, text: STEPS[0]!.text }]);
  assert.equal(exp.board!.done.size, 0);
});

test("planEvent lists the plan with the steps already done marked", () => {
  const exp: Expedition = { planApproved: true };
  assert.deepEqual(planEvent(exp, STEPS), { type: "plan", steps: STEPS }, "no board: nothing done, and no done list");
  standPlan(exp, STEPS);
  assert.deepEqual(planEvent(exp, STEPS), { type: "plan", steps: STEPS });
  exp.board!.done.add(3).add(1).add(9);
  assert.deepEqual(planEvent(exp, STEPS), { type: "plan", steps: STEPS, done: [1, 3] }, "in the plan's order, and only its own steps");
});

// SP-3 (#628): a dispatch holds the board it went out under. Here it comes back the way dispatch
// lands it (quartermaster.service.ts: ended, the report, out), on boardsFor.
function comeBack(board: PlanBoard, n: number) {
  for (const b of boardsFor(board, n)) { b.done.add(n); b.reports.set(n, { who: "Scout", text: "done" }); b.out.set(n, Math.max(0, (b.out.get(n) ?? 0) - 1)); }
}
test("a step that finishes while its plan is being revised lands on the plan that stands, and on disk", () => {
  const exp: Expedition = { planApproved: true, thread: "t-race", id: "q1" };
  standPlan(exp, STEPS);
  const under = exp.board!;
  under.out.set(1, 1); under.out.set(2, 1); // steps 1 and 2 are out
  standPlan(exp, [STEPS[0]!, { n: 2, text: "Engineer: fix it another way", after: [1] }, STEPS[2]!]);
  standPlan(exp, [...exp.board!.steps, { n: 4, text: "Warden: and the docs" }]); // revised twice while they're out
  assert.equal(exp.board!.out.get(1), 1, "the unchanged step is out on the plan that stands");
  assert.equal(exp.board!.out.get(2), undefined, "the reworded one isn't");
  assert.equal(boardsFor(under, 1).length, 3);
  assert.equal(boardsFor(under, 2).length, 1, "a reworded step's trail ends on the board it went out under");
  comeBack(under, 1);
  comeBack(under, 2);
  keepBoard(exp);
  assert.deepEqual([...exp.board!.done], [1]);
  assert.equal(exp.board!.out.get(1), 0);
  assert.deepEqual([...under.done].sort(), [1, 2], "the board it went out under has both");
  closeRun("t-race", "q1", LEFT_BY_FAILURE);
  assert.deepEqual(boardLeftBy("t-race", "q1")!.done.map((d) => d.n), [1], "a restart doesn't send step 1 again");
});

// SP-4-n (notes/hardening/run-loop.md): what crosses hangs on the board, and a run that breaks off
// before any plan stands has none, so who the user named is lost to the run that picks it up.
test("SP-4-n: a run that breaks off before any plan stands still hands on who the user named", () => {
  const was: Expedition = { planApproved: false, thread: "t-noboard", id: "p1", named: { id: "wizard", name: ROSTER.wizard!.name } };
  keepBoard(was);
  closeRun("t-noboard", "p1", LEFT_BY_FAILURE);
  assert.deepEqual(replyTo("t-noboard", "p1", "p2").now.named, was.named);
});
