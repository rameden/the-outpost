// A git that hangs while the outpost records what a run changes (checkpoints.service.ts): the
// command waits for it no longer than its limit, Stop ends it at once, and what couldn't be
// recorded is said in View changes and in Undo, never taken for "nothing changed".
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { hangingGit, shortLimits } from "../../../tests/helpers/hanging-git.ts";

enterSandbox("checkpoints-hang");
const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const hung = hangingGit();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-cphang-")));
after(() => rmSync(base, { recursive: true, force: true }));

const C = await import("./checkpoints.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { addLink } = await import("../projects/links.service.ts");
const { bashFor, rl } = await import("../../tools/tools.tool.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const notices: { who: string; text: string }[] = [];
onEvent((e: any) => { if (e.type === "notice") notices.push({ who: e.who, text: e.text }); });
rl.close();
setAsker(async () => "y");
const LIMIT = 1500;
let limits: (() => void) | undefined;
const short = () => { limits = shortLimits(LIMIT); C.checkpointGitForTests.limits.sync = LIMIT; };
const { sync } = C.checkpointGitForTests.limits;
afterEach(() => { hung.off(); limits?.(); limits = undefined; C.checkpointGitForTests.limits.sync = sync; C.checkpointGitForTests.forget(); });

let made = 0;
function repo() {
  const dir = join(base, `web${++made}`);
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync(realGit, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "original\n");
  git("add", "-A");
  git("commit", "-qm", "start");
  const link = addLink(dir, "write");
  return { dir, git, shown: `links/${link.name}`, bash: (command: string) => Promise.resolve(bashFor("artificer").run!({ command, cwd: `links/${link.name}` })).then(String), at: (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : null) };
}

for (const where of ["--show-toplevel", "write-tree"]) test(`git hangs at "${where}" before a run's first command: the command still runs, git isn't waited for again, and what it changed is said to be unknown`, async () => {
  const r = repo(), id = `time-${made}`;
  short();
  hung.at(where);
  notices.length = 0;
  await withExpedition({ id }, async () => {
    assert.doesNotMatch(await r.bash("echo changed > a.txt"), /Not run|Error/);
    const calls = hung.calls(), from = Date.now();
    await r.bash("echo more >> a.txt");
    assert.equal(hung.calls(), calls, "asked once, not at every command");
    assert.ok(Date.now() - from < LIMIT);
  });
  await C.sealSnapshots(id);
  hung.off();
  const said = notices.filter((n) => n.text.includes(r.shown));
  assert.equal(said.length, 1, "said on the page, once");
  assert.match(said[0].text, new RegExp(`^What ${r.shown} was like before this work couldn't be recorded \\(.*longer than.*Undo won't put it back`));
  assert.equal(r.at("a.txt"), "changed\nmore\n");
  assert.deepEqual(hung.alive(), []);
  const { diff } = C.checkpointDiff(id);
  assert.match(diff, new RegExp(`What shell commands changed in ${r.shown} isn't known .*longer than`));
  assert.ok(C.unknownIn(id), "and whoever reads the diff for the run is told");
  const undone = C.undoCheckpoint(id);
  assert.ok(undone.skipped.some((s) => s.includes(r.shown)), JSON.stringify(undone));
  assert.equal(r.at("a.txt"), "changed\nmore\n", "Undo doesn't touch what it has no record of");
});

test("Stop while git hangs before a command: it ends at once and the command never runs", async () => {
  const r = repo(), ac = new AbortController();
  hung.at("write-tree");
  await withExpedition({ id: "stopped", signal: ac.signal }, async () => {
    const running = r.bash("echo changed > a.txt").then((s) => s, (e: Error) => e);
    await hung.reached();
    const from = Date.now();
    ac.abort();
    const said = await running;
    assert.ok(Date.now() - from < 5000);
    assert.match(String(said), /stopped/);
  });
  assert.equal(r.at("a.txt"), "original\n");
  assert.deepEqual(hung.alive(), []);
});

test("a hang as the run ends: what it changed is shown as the folder is now, and Undo leaves it alone", async () => {
  const r = repo();
  await withExpedition({ id: "seal" }, async () => { await r.bash("echo changed > a.txt"); });
  short();
  hung.at("write-tree");
  await C.sealSnapshots("seal");
  hung.off(); limits?.();
  assert.match(C.checkpointDiff("seal").diff, /\+changed/);
  C.undoCheckpoint("seal");
  assert.equal(r.at("a.txt"), "changed\n");
});

test("what a run left is still recorded after Stop", async () => {
  const r = repo(), ac = new AbortController();
  await withExpedition({ id: "after-stop", signal: ac.signal }, async () => {
    await r.bash("echo changed > a.txt");
    ac.abort();
    await C.sealSnapshots("after-stop");
  });
  assert.ok(C.leftAt("after-stop", r.dir));
  C.undoCheckpoint("after-stop");
  assert.equal(r.at("a.txt"), "original\n");
});

test("one repository git hangs at is asked once by View changes and Undo, which both say so, and then not for a while", async () => {
  const r = repo();
  await withExpedition({ id: "sync" }, async () => { await r.bash("echo changed > a.txt"); });
  await C.sealSnapshots("sync");
  short();
  hung.at("diff");
  const said = () => { try { return C.checkpointDiff("sync").diff; } catch (e) { return String(e); } };
  assert.match(said(), /longer than/);
  const from = Date.now();
  assert.match(said(), /longer than/);
  assert.ok(Date.now() - from < LIMIT, "the page isn't held up a second time");
  hung.off();
  C.checkpointGitForTests.forget();
  assert.match(said(), /\+changed/);
});

test("two at work in one run wait on the same record: stopping one of them doesn't stop the other", async () => {
  const r = repo(), one = new AbortController(), other = new AbortController(), id = "shared";
  const command = (signal: AbortSignal, text: string) => withExpedition({ id, signal }, () => r.bash(`echo ${text} >> a.txt`)).then((s) => s, (e: Error) => String(e));
  hung.at("write-tree");
  const first = command(one.signal, "first");
  await hung.reached();
  const second = command(other.signal, "second");
  await new Promise((ok) => setTimeout(ok, 200));
  hung.off();
  one.abort();
  await first;
  assert.doesNotMatch(await second, /Not run|Error/);
  assert.equal(r.at("a.txt"), "original\nsecond\n");
  await C.sealSnapshots(id);
  assert.deepEqual(C.unknownIn(id), []);
  assert.match(C.checkpointDiff(id).diff, /\+second/);
});
