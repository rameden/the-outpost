// Keeping the checkout caught up in remote mode: when, what's run, its answer and the words (desktop/catchup.ts).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { boxOf, catchUpArgs, checkedAt, filesMoved, gotAnswer, logOf, ownChartHere, RETRY_CAP, TRIED_AGAIN, waitAfter, lookedLine, LOOK_EVERY, looksNow, mergedLine, onlyLooksNow, readAnswer, statusLine, REASONS, SCRIPT, shellPlan, SWITCH_COMMAND, TICK_EVERY, type Outcome } from "./catchup.ts";

const T0 = Date.UTC(2026, 11, 26, 9);
const state = { why: "tick" as const, remote: true, ownChart: false, running: false, last: T0, misses: 0, now: T0 };
const answer = (over: Record<string, unknown> = {}) => ({ ok: true, dryRun: false, branch: "main", upstream: "origin/main", behind: 0, ahead: 0, moved: 0, changed: "nothing", switched: false, merged: false, did: ["main is up to date with origin/main."], ...over });
const printed = (over?: Parameters<typeof answer>[0]) => readAnswer({ out: `${JSON.stringify(answer(over))}\n`, code: 0 });
const answered = (o: Outcome) => { assert.equal(o.kind, "answered"); return (o as Extract<Outcome, { kind: "answered" }>).r; };

test("it looks as the app starts in remote mode and when remote mode is turned on, and never with remote mode off", () => {
  for (const why of ["start", "turned-on"] as const) {
    assert.equal(looksNow({ ...state, why, last: null }), true, why);
    assert.equal(looksNow({ ...state, why, last: null, remote: false }), false, `${why}, remote mode off`);
  }
  for (const why of ["tick", "hand"] as const) assert.equal(looksNow({ ...state, why, remote: false, last: null }), false, `${why}, remote mode off`);
});

test("then once a day while the app stays open, by the clock and not by how many times it asked", () => {
  let now = T0;
  let last: number | null = T0; // the look as it started
  let looks = 0;
  for (let i = 0; i < (3 * LOOK_EVERY) / TICK_EVERY; i++) {
    now += TICK_EVERY;
    if (looksNow({ ...state, last, now })) { looks++; last = now; }
  }
  assert.equal(looks, 3);
  assert.equal(looksNow({ ...state, last: T0, now: T0 + LOOK_EVERY - 1 }), false);
  assert.equal(looksNow({ ...state, last: T0, now: T0 + LOOK_EVERY }), true);
  // A machine that slept through the day looks at the first tick after it wakes.
  assert.equal(looksNow({ ...state, last: T0, now: T0 + 5 * LOOK_EVERY }), true);
  // Remote mode turned on with nothing looked at yet (the app held its own chart then).
  assert.equal(looksNow({ ...state, last: null }), true);
});

test("never two at once, by hand included", () => {
  for (const why of ["start", "turned-on", "tick", "hand"] as const) assert.equal(looksNow({ ...state, why, running: true, last: null }), false, why);
});

test("with the app's own chart still up it doesn't look unasked, but does by hand", () => {
  for (const why of ["start", "turned-on", "tick"] as const) assert.equal(looksNow({ ...state, why, ownChart: true, last: null }), false, why);
  assert.equal(looksNow({ ...state, why: "hand", ownChart: true }), true);
});

test("the command: the checkout's catch-up script with --json, and never --switch or --anyway", async () => {
  assert.deepEqual(catchUpArgs(), ["--json"]);
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
  assert.ok(pkg.scripts["catch-up"].endsWith(SCRIPT), "the script npm run catch-up runs");
  assert.equal(SWITCH_COMMAND, "npm run catch-up -- --switch");
});

test("the reasons are the command's own", async () => {
  const service = await readFile(new URL("../src/services/outposts/catchup.service.ts", import.meta.url), "utf8");
  const theirs = /export type Reason = ([^;]+);/.exec(service)?.[1].split("|").map((r) => r.trim().replace(/"/g, ""));
  assert.deepEqual(theirs, [...REASONS]);
});

test("the answer is the last JSON object printed, whatever came before it", () => {
  const out = `(node:1) ExperimentalWarning: something\n{"not":"the answer"}\n> build\n${JSON.stringify(answer({ moved: 3, changed: "ref", branch: "claude/x" }))}\n`;
  const r = answered(readAnswer({ out, code: 0 }));
  assert.deepEqual({ ok: r.ok, moved: r.moved, changed: r.changed, branch: r.branch }, { ok: true, moved: 3, changed: "ref", branch: "claude/x" });
});

test("a refusal ends with 1 and is still read, with its reason; one this app doesn't know is kept as unknown", () => {
  const refused = { ok: false, refused: { reason: "diverged", why: "main here has 2 commits that origin/main doesn't." } };
  const r = answered(readAnswer({ out: JSON.stringify(answer(refused)), code: 1 }));
  assert.deepEqual(r.refused, refused.refused);
  assert.equal(answered(printed({ ok: false, refused: { reason: "something-new", why: "A reason from later." } })).refused?.reason, "unknown");
});

test("fields that aren't what was asked for are read as nothing", () => {
  const r = answered(printed({ moved: -4, changed: "everything", merged: "yes", did: [1, "one line", null], worktree: 7 }));
  assert.deepEqual({ moved: r.moved, changed: r.changed, merged: r.merged, did: r.did, worktree: r.worktree }, { moved: 0, changed: "nothing", merged: false, did: ["one line"], worktree: undefined });
});

test("no object, a broken one, or a command that didn't run: said with the exit and its last lines", () => {
  const cases: [Parameters<typeof readAnswer>[0], RegExp][] = [
    [{ out: "", code: 0 }, /finished without saying/],
    [{ out: '{"ok": tr', code: 1, err: "SyntaxError: bad\n    at somewhere" }, /stopped with 1 and no answer:[\s\S]*SyntaxError: bad/],
    [{ out: '{"ok":false}', code: 1 }, /stopped with 1/], // a no with no reason
    [{ out: "[1,2]\nnull\n", code: 2, err: "Not a flag of catch-up: --jsno." }, /stopped with 2[\s\S]*Not a flag/],
    [{ out: "", code: null, err: "Outpost runs on your own Node, and there's no node on the PATH" }, /didn't run:[\s\S]*no node/],
    [{ out: "installing…", code: null, late: true }, /still going after 20 minutes/],
  ];
  for (const [run, says] of cases) {
    const o = readAnswer(run);
    assert.equal(o.kind, "broken");
    assert.match((o as Extract<Outcome, { kind: "broken" }>).why, says);
    assert.equal(boxOf(o).message, "The catch-up didn't run to its end");
    assert.equal(filesMoved(o), false);
  }
});

test("the words: up to date, only the ref moved, and files moved, here or in main's own worktree", () => {
  assert.deepEqual(boxOf(printed()), { message: "This checkout is up to date", detail: "Main is up to date with origin/main." });
  const ref = boxOf(printed({ moved: 542, changed: "ref", branch: "claude/x" }));
  assert.equal(ref.message, "Main moved forward 542 commits");
  assert.match(ref.detail, /Only main's ref moved: this checkout is on claude\/x, so no file changed/);
  const files = printed({ moved: 1, changed: "files" });
  assert.equal(boxOf(files).message, "Main moved forward 1 commit");
  assert.match(boxOf(files).detail, /This checkout's files changed/);
  assert.equal(filesMoved(files), true);
  const elsewhere = printed({ moved: 2, changed: "files", branch: "claude/x", worktree: "/code/outpost-main" });
  assert.match(boxOf(elsewhere).detail, /worktree at \/code\/outpost-main changed[\s\S]*This checkout's didn't/);
  assert.equal(filesMoved(elsewhere), false); // the shell is built from this checkout's files
  assert.equal(filesMoved(printed({ moved: 542, changed: "ref" })), false);
});

test("a merged branch: the box and the log name the command, and nothing switches", () => {
  const merged = printed({ branch: "claude/done", merged: true });
  assert.equal(mergedLine({ branch: "claude/done" }), "This checkout is on claude/done, which is merged or gone from its remote. To put it on main, run: npm run catch-up -- --switch");
  assert.ok(boxOf(merged).detail.endsWith(mergedLine({ branch: "claude/done" })));
  assert.ok(logOf(merged, "tick").includes(SWITCH_COMMAND));
  // The command's own line already names it: the log doesn't say it twice.
  const said = printed({ branch: "claude/done", merged: true, did: ["main is up to date with origin/main.", `claude/done is merged. Nothing here is uncommitted, so ${SWITCH_COMMAND} puts this checkout on main.`] });
  assert.equal(logOf(said, "tick").split(SWITCH_COMMAND).length, 2);
  assert.ok(boxOf(printed({ moved: 4, changed: "ref", branch: "claude/done", merged: true })).detail.includes(SWITCH_COMMAND));
});

test("each refusal has its own line, with the command's reason under it", () => {
  const lines = new Set<string>();
  for (const reason of REASONS) {
    const box = boxOf(printed({ ok: false, refused: { reason, why: `Why (${reason}).` } }));
    assert.equal(box.detail.split("\n")[0], `Why (${reason}).`);
    lines.add(box.message);
    // With no reason given there's still something under it.
    assert.ok(boxOf(printed({ ok: false, refused: { reason, why: "" } })).detail.length > 10, reason);
  }
  assert.equal(lines.size, REASONS.length);
  assert.equal(boxOf(printed({ ok: false, refused: { reason: "work-going", why: "x" } })).message, "Work is going in an outpost here");
  // The app has no --anyway to offer: the words send you to a terminal for it.
  const going = boxOf(printed({ ok: false, refused: { reason: "work-going", why: "A run is going in Meltwater. Nothing would be moved without --anyway." } }));
  assert.match(going.detail, /^A run is going in Meltwater\. Nothing was moved: .*npm run catch-up -- --anyway in a terminal\.$/);
});

test("the log: when it looked, what came of it, and what the command said it did", () => {
  const moved = logOf(printed({ moved: 3, changed: "ref", branch: "claude/x", did: ["Moved main forward 3 commits, to origin/main. Only the ref moved."] }), "start");
  assert.equal(moved, "Catching up the checkout (as the app started): Main moved forward 3 commits.\nMoved main forward 3 commits, to origin/main. Only the ref moved.");
  assert.match(logOf(printed({ ok: false, refused: { reason: "fetch-failed", why: "Couldn't reach origin/main: no network." } }), "hand"), /\(from the menu\): The remote couldn't be reached\.\nCouldn't reach origin\/main: no network\.\nIt's tried again within minutes/);
  assert.match(logOf(readAnswer({ out: "", code: 1, err: "boom" }), "tick"), /\(a day on\): The catch-up didn't run to its end\.\nIt stopped with 1 and no answer:\nboom/);
});

test("the shell afterwards: asked by hand; by itself only when nothing would be cut off and no window is in front", () => {
  const quiet = { byHand: false, ownChart: false, stops: null, inFront: false };
  assert.equal(shellPlan({ ...quiet, byHand: true, inFront: true }).plan, "ask");
  // Another machine's chart: a quit stops nothing there.
  assert.equal(shellPlan(quiet).plan, "restart");
  assert.deepEqual(shellPlan({ ...quiet, inFront: true }), { plan: "next-start", why: "one of its windows is in front" });
  // The app's own chart: only when it says no run is going.
  assert.equal(shellPlan({ ...quiet, ownChart: true, stops: [{ name: "Meltwater", runs: 0 }] }).plan, "restart");
  assert.match(shellPlan({ ...quiet, ownChart: true, stops: [{ name: "Meltwater", runs: 1 }] }).why, /would cut off/);
  assert.match(shellPlan({ ...quiet, ownChart: true, stops: null }).why, /didn't say/);
});

test("with its own chart still up in remote mode it only looks, moving nothing: at start, when turned on, and daily", () => {
  const own = { ...state, ownChart: true, last: null };
  for (const why of ["start", "turned-on", "tick"] as const) assert.equal(onlyLooksNow({ ...own, why }), true, why);
  assert.equal(onlyLooksNow({ ...own, why: "hand" }), false); // by hand it's the real thing
  assert.equal(onlyLooksNow({ ...own, running: true }), false);
  assert.equal(onlyLooksNow({ ...own, remote: false }), false);
  assert.equal(onlyLooksNow({ ...state, last: null }), false); // no chart of its own: it catches up instead
  assert.equal(onlyLooksNow({ ...own, last: T0, now: T0 + LOOK_EVERY - 1 }), false);
  assert.equal(onlyLooksNow({ ...own, last: T0, now: T0 + LOOK_EVERY }), true);
  assert.deepEqual(catchUpArgs(true), ["--json", "--dry-run"]);
});

test("the menu's line: not checked, behind, up to date, the branch, merged, and why not", () => {
  const at = new Date(2026, 11, 26, 14, 10).getTime(), now = at + 60_000;
  const line = (over?: Record<string, unknown>) => statusLine({ outcome: printed(over), at }, now);
  assert.equal(statusLine(null, now), "This checkout: not checked yet");
  assert.equal(line(), "This checkout: up to date with main, checked 14:10");
  // A look that moved nothing: all of it is still to come.
  assert.equal(line({ dryRun: true, behind: 542, moved: 542, changed: "ref", branch: "claude/x" }), "This checkout: 542 commits behind main, on claude/x, checked 14:10");
  assert.equal(line({ dryRun: true, behind: 1, branch: "main" }), "This checkout: 1 commit behind main, checked 14:10");
  // A real run: what's true now, not what was true before it.
  assert.equal(line({ behind: 542, moved: 542, changed: "ref", branch: "claude/x" }), "This checkout: up to date with main, on claude/x, checked 14:10");
  assert.equal(line({ branch: "claude/done", merged: true }), "This checkout: up to date with main, on claude/done (merged), checked 14:10");
  assert.equal(line({ branch: "claude/" + "x".repeat(60) }).includes(`on claude/${"x".repeat(32)}…,`), true);
  // Refused or failed: a short reason, with how far behind when that's known.
  assert.equal(line({ ok: false, behind: 12, refused: { reason: "work-going", why: "x" } }), "This checkout: 12 commits behind main, work is going in an outpost here, checked 14:10");
  assert.equal(line({ ok: false, refused: { reason: "fetch-failed", why: "x" } }), "This checkout: the remote couldn't be reached, checked 14:10");
  assert.equal(statusLine({ outcome: readAnswer({ out: "", code: 1 }), at }, now), "This checkout: the look didn't run to its end, checked 14:10");
  for (const reason of REASONS) assert.match(line({ ok: false, refused: { reason, why: "" } }), /^This checkout: [a-z].*, checked 14:10$/, reason);
});

test("when it was checked: the clock today, and the date before it, month first, on another day", () => {
  const at = new Date(2026, 11, 26, 9, 5).getTime();
  assert.equal(checkedAt(at, at + 3_600_000), "09:05");
  assert.equal(checkedAt(at, new Date(2026, 11, 27, 8, 0).getTime()), "12/26 09:05");
  assert.equal(lookedLine({ outcome: printed({ dryRun: true, behind: 3 }), at }, "start", at), "Looked at the checkout (as the app started), moving nothing. This checkout: 3 commits behind main, checked 09:05.");
});

test("this checkout's own chart on the port counts as the app's own, held or not: in remote mode it's waited out, never taken over", () => {
  assert.equal(ownChartHere({ held: false, onPort: "ours" }), true);
  assert.equal(ownChartHere({ held: true, onPort: "nothing" }), true);
  // Another machine's through the tunnel, one that doesn't say, a tunnel with nothing behind it, nothing at all.
  for (const onPort of ["theirs", "unknown", "mute", "nothing"] as const) assert.equal(ownChartHere({ held: false, onPort }), false, onPort);
  // The app opened in remote mode with this machine's chart still up from before: it only looks, at start and a day on.
  const own = ownChartHere({ held: false, onPort: "ours" });
  for (const why of ["start", "tick"] as const) {
    assert.equal(looksNow({ ...state, why, ownChart: own, last: null }), false, why);
    assert.equal(onlyLooksNow({ ...state, why, ownChart: own, last: null }), true, why);
  }
});

test("a look that got no answer from the remote is tried again sooner, less often each time, and daily again once one does", () => {
  assert.equal(gotAnswer(printed()), true);
  assert.equal(gotAnswer(printed({ ok: false, refused: { reason: "work-going", why: "x" } })), true);
  assert.equal(gotAnswer(printed({ ok: false, refused: { reason: "diverged", why: "x" } })), true);
  assert.equal(gotAnswer(printed({ ok: false, refused: { reason: "fetch-failed", why: "x" } })), false);
  assert.equal(gotAnswer(printed({ ok: false, refused: { reason: "update-under-way", why: "x" } })), false);
  assert.equal(gotAnswer(readAnswer({ out: "", code: 1 })), false);

  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 40].map(waitAfter), [LOOK_EVERY, TICK_EVERY, 2 * TICK_EVERY, 4 * TICK_EVERY, 8 * TICK_EVERY, RETRY_CAP, RETRY_CAP, RETRY_CAP]);
  // Opened before the network was up: the next tick tries again, where a look that answered waits a day.
  assert.equal(looksNow({ ...state, misses: 1, now: T0 + TICK_EVERY }), true);
  assert.equal(looksNow({ ...state, misses: 0, now: T0 + TICK_EVERY }), false);
  assert.equal(onlyLooksNow({ ...state, ownChart: true, misses: 1, now: T0 + TICK_EVERY }), true);
  // Offline all day: a handful of tries, not one every tick.
  let last = T0, misses = 1, tries = 0;
  for (let now = T0 + TICK_EVERY; now <= T0 + LOOK_EVERY; now += TICK_EVERY) if (looksNow({ ...state, last, misses, now })) { tries++; misses++; last = now; }
  assert.equal(tries, 9);
  // The words say so, where they used to say tomorrow.
  for (const o of [printed({ ok: false, refused: { reason: "fetch-failed", why: "Couldn't reach origin/main: no network." } }), readAnswer({ out: "", code: 1 })]) {
    assert.ok(boxOf(o).detail.endsWith(TRIED_AGAIN));
    assert.equal(/tomorrow/.test(boxOf(o).detail + logOf(o, "start")), false);
  }
  assert.equal(boxOf(printed({ ok: false, refused: { reason: "diverged", why: "x" } })).detail, "x");
});
