// The app's version: read once while the caller waits, then kept, and read again in the background
// when it's past its minute, so stamping a record never waits on git twice.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("version");
delete process.env.OUTPOST_COMMIT; // (these are about reading it from git)
const { appCommit, forgetVersionForTests, useVersionGitForTests } = await import("./version.service.ts");
const { CODE_ROOT } = await import("../../config/paths.ts");

// A git that answers what it's told to, and says how it was asked: while the caller waited ("now")
// or not ("later"). The later one answers when it's let go.
let asked: string[] = [];
let says: { head: string | null; diff: string | null } = { head: "aaaaaaaaaaaa\n", diff: "" };
let letGo: (() => void) | null = null;
const answer = (args: string[]) => (args[0] === "rev-parse" ? says.head : says.diff);
const held = () => new Promise<void>((go) => { letGo = go; });
const fake = (hold: boolean) => ({
  now: (_root: string, args: string[]) => { asked.push(`now ${args[0]}`); return answer(args); },
  later: async (_root: string, args: string[]) => { asked.push(`later ${args[0]}`); if (hold && args[0] === "rev-parse") await held(); return answer(args); },
});
const turn = () => new Promise((r) => setImmediate(r));
const T0 = Date.parse("2026-03-01T10:00:00Z"), MINUTE = 60_000;

beforeEach(() => { asked = []; says = { head: "aaaaaaaaaaaa\n", diff: "" }; letGo = null; forgetVersionForTests(); useVersionGitForTests(fake(false)); });

test("the first answer is read while the caller waits, and nothing after it is", async () => {
  assert.equal(appCommit(T0), "aaaaaaaaaaaa");
  assert.deepEqual(asked, ["now rev-parse", "now diff"]);
  // Within its minute it's the kept answer, and git isn't asked at all.
  assert.equal(appCommit(T0 + MINUTE - 1), "aaaaaaaaaaaa");
  assert.deepEqual(asked, ["now rev-parse", "now diff"]);
  // Past its minute it's still the kept answer at once: git is asked again, but nobody waits for it.
  says = { head: "bbbbbbbbbbbb\n", diff: "an edit" };
  assert.equal(appCommit(T0 + MINUTE + 1), "aaaaaaaaaaaa");
  assert.deepEqual(asked.filter((a) => a.startsWith("now")), ["now rev-parse", "now diff"]);
  await turn();
  assert.deepEqual(asked, ["now rev-parse", "now diff", "later rev-parse", "later diff"]);
  // What it said is the answer from then on, for a minute from when it was asked.
  const dirty = createHash("sha1").update("an edit").digest("hex").slice(0, 6);
  assert.equal(appCommit(T0 + MINUTE + 2), `bbbbbbbbbbbb+${dirty}`);
  assert.equal(appCommit(T0 + 2 * MINUTE), `bbbbbbbbbbbb+${dirty}`);
  assert.equal(asked.length, 4);
});

test("an answer past its minute is read again once, however many ask meanwhile", async () => {
  useVersionGitForTests(fake(true));
  appCommit(T0);
  says = { head: "bbbbbbbbbbbb\n", diff: "" };
  for (let i = 1; i <= 5; i++) assert.equal(appCommit(T0 + MINUTE + i), "aaaaaaaaaaaa");
  assert.equal(appCommit(T0 + 10 * MINUTE), "aaaaaaaaaaaa");
  assert.deepEqual(asked.filter((a) => a.startsWith("later")), ["later rev-parse"], "one read under way, not one for each call");
  letGo!();
  await turn();
  assert.equal(appCommit(T0 + MINUTE + 6), "bbbbbbbbbbbb");
  assert.deepEqual(asked, ["now rev-parse", "now diff", "later rev-parse", "later diff"]);
  // The next minute's read starts as the first did.
  says = { head: "cccccccccccc\n", diff: "" };
  assert.equal(appCommit(T0 + 2 * MINUTE + 2), "bbbbbbbbbbbb");
  assert.equal(asked.filter((a) => a === "later rev-parse").length, 2);
  letGo!();
  await turn();
  assert.equal(appCommit(T0 + 2 * MINUTE + 3), "cccccccccccc");
});

test("a read in the background that git doesn't answer leaves the answer there was", async () => {
  says = { head: "aaaaaaaaaaaa\n", diff: "an edit" };
  const was = appCommit(T0);
  assert.match(was!, /^aaaaaaaaaaaa\+[0-9a-f]{6}$/);
  // Git fails, or is ended at its limit: no commit to give.
  says = { head: null, diff: null };
  assert.equal(appCommit(T0 + MINUTE + 1), was);
  await turn();
  assert.equal(appCommit(T0 + MINUTE + 2), was, "not 'no commit'");
  // The commit, and then no answer about the edits: not 'no edits' either.
  says = { head: "bbbbbbbbbbbb\n", diff: null };
  assert.equal(appCommit(T0 + 2 * MINUTE + 2), was);
  await turn();
  assert.equal(appCommit(T0 + 2 * MINUTE + 3), was);
  // It isn't tried again on every call: a minute on, as after one that worked.
  const tries = asked.filter((a) => a === "later rev-parse").length;
  assert.equal(tries, 2);
  appCommit(T0 + 2 * MINUTE + 4);
  assert.equal(asked.filter((a) => a === "later rev-parse").length, tries);
  // And once git answers again, that's the answer.
  says = { head: "bbbbbbbbbbbb\n", diff: "" };
  appCommit(T0 + 3 * MINUTE + 5);
  await turn();
  assert.equal(appCommit(T0 + 3 * MINUTE + 6), "bbbbbbbbbbbb");
});

test("an answer that was forgotten isn't brought back by a read that was under way", async () => {
  useVersionGitForTests(fake(true));
  appCommit(T0);
  says = { head: "bbbbbbbbbbbb\n", diff: "" };
  appCommit(T0 + MINUTE + 1);
  const late = letGo!;
  forgetVersionForTests();
  says = { head: "cccccccccccc\n", diff: "" };
  assert.equal(appCommit(T0 + MINUTE + 2), "cccccccccccc", "read afresh, while the caller waits");
  says = { head: "bbbbbbbbbbbb\n", diff: "" };
  late();
  await turn();
  assert.equal(appCommit(T0 + MINUTE + 3), "cccccccccccc");
});

test("the real git in the background gives what the one the caller waits for gives", async (t) => {
  const real = (args: string[]) => execFileSync("git", args, { cwd: CODE_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let head: string, diff: string;
  try { head = real(["rev-parse", "--short=12", "HEAD"]).trim(); diff = real(["diff", "HEAD", "--no-ext-diff"]); }
  catch { return t.skip("this copy of the code isn't a git checkout"); }
  const expected = diff ? `${head}+${createHash("sha1").update(diff).digest("hex").slice(0, 6)}` : head;
  // The whole of the real one first: its own answer.
  useVersionGitForTests(null);
  assert.equal(appCommit(T0), expected);
  // Then a made-up first answer, so the real background read shows when it lands.
  forgetVersionForTests();
  useVersionGitForTests({ now: (_root, args) => (args[0] === "rev-parse" ? "000000000000\n" : "") });
  assert.equal(appCommit(T0), "000000000000");
  assert.equal(appCommit(T0 + MINUTE + 1), "000000000000");
  for (const end = Date.now() + 20_000; Date.now() < end && appCommit(T0 + MINUTE + 2) === "000000000000";) await new Promise((r) => setTimeout(r, 25));
  assert.equal(appCommit(T0 + MINUTE + 2), expected);
});
