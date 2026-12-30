// A walkthrough of a branch (walkthrough.service.ts): built from a real repository's facts with a
// stand-in for the model, kept, given back, behind after a new commit, and let go of.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { piecesOf } from "../../shared/walkthrough.ts";

enterSandbox("walkthrough");
const { buildWalkthrough, builtWalkthrough, keepWalk, letGoOfWalkthroughs, placeOfConversation, setFactsReaderForTests, stopWalkthrough, walkEstimate, walkStatus, walkText } = await import("./walkthrough.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { history } = await import("../projects/conversations.service.ts");
const { setStopsRunnerForTests } = await import("./stops.service.ts");
type Runner = NonNullable<Parameters<typeof setStopsRunnerForTests>[0]>;
const { WALKTHROUGHS_DIR, keptFor } = await import("../../stores/walkthroughs.store.ts");
const { addLink, removeLink } = await import("../projects/links.service.ts");
const { besideWork } = await import("../run/queue.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { pause, resume } = await import("../../stores/pause.store.ts");
const lsp = await import("../code/lsp.service.ts");
const { resetCodeTags } = await import("../../stores/codetags.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

const dirs: string[] = [];
after(() => {
  setStopsRunnerForTests(null);
  setFactsReaderForTests(null);
  lsp.killLspServersNow();
  resetCodeTags();
  rl.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// A repository with main and, on a branch of its own, one more commit; linked to the outpost.
const lines = (...l: string[]) => l.join("\n") + "\n";
function repo(): { dir: string; link: string; git: (...args: string[]) => string; commit: (file: string, text: string, message: string) => string } {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "walkthrough-")));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = (file: string, text: string, message: string) => { writeFileSync(join(dir, file), text); git("add", "-A"); git("commit", "-qm", message); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  commit("greet.ts", lines("export function greet(name: string) {", "  return `Hi ${name}`;", "}", "", "export function part(name: string) {", "  return `Bye ${name}`;", "}"), "Greetings");
  git("switch", "-qc", "feature");
  commit("greet.ts", lines("export function greet(name: string) {", "  return `Hello, ${name}`;", "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}"), "Say it in full\n\nHi and Bye were too short.");
  return { dir, link: addLink(dir, "write").name, git, commit };
}

// The model's stand-in: one stop that takes every edit it was told of, and names greet.
const handlesIn = (told: string) => [...told.matchAll(/^\[(e\d+)\] line/gm)].map((m) => m[1]);
const oneStop = (edits: string[], more: object = {}) => JSON.stringify({
  title: "Greetings in full",
  stops: [{ title: "Whole words", words: "greet() and part() spell their greeting out.", watch: [], say: "Both greetings are whole words now.", check: { q: "What does greet() say first?", a: "Hello." }, script: "greet says hello, and part says goodbye.", edits, ...more }],
  notInStop: [],
});
const usage = { input: 4000, output: 300, cacheRead: 500, cacheWrite: 0 };
let asks = 0;
const answering = (text: (told: string) => string = (told) => oneStop(handlesIn(told))): Runner =>
  async ({ told, model }) => { asks++; return { text: text(told), status: "done", usage, model, costUsd: 0.02 }; };
const settled = async (at: { link: string; path: string }) => {
  for (let i = 0; i < 400 && (await walkStatus(at)).state === "building"; i++) await new Promise((r) => setTimeout(r, 10));
  return walkStatus(at);
};

const r = repo();
const at = { link: r.link, path: r.dir };

test("a folder with no branch to walk through is refused, in words", async () => {
  await assert.rejects(walkStatus({ link: "nowhere", path: r.dir }), (e: any) => e.status === 404 && /No linked folder named "nowhere"/.test(e.message));
  await assert.rejects(walkStatus({ link: r.link, path: tmpdir() }), (e: any) => e.status === 404 && /isn't a worktree of/.test(e.message));
  r.git("switch", "-q", "main");
  await assert.rejects(buildWalkthrough(at), (e: any) => e.status === 409 && /main is the repository's default branch/.test(e.message));
  r.git("switch", "-qc", "empty");
  await assert.rejects(walkEstimate(at), (e: any) => e.status === 409 && /empty has no commits of its own yet/.test(e.message));
  r.git("switch", "-q", "--detach", "feature");
  await assert.rejects(walkStatus(at), (e: any) => e.status === 409 && /isn't on a branch/.test(e.message));
  r.git("switch", "-q", "feature");
  r.git("branch", "-qD", "empty");
});

test("the size is said before a build: the facts' counts, a rough token count, and what it would be built on", async () => {
  assert.deepEqual(await walkStatus(at), { state: "none", branch: "feature", head: r.git("rev-parse", "HEAD"), behind: false });
  const est = await walkEstimate(at);
  assert.deepEqual({ files: est.files, lines: est.lines, pieces: est.pieces, edits: est.edits, size: est.size, branch: est.branch, kept: est.kept, tooLarge: est.tooLarge },
    { files: 1, lines: 4, pieces: 2, edits: 2, size: "card", branch: "feature", kept: false, tooLarge: false });
  assert.ok(est.tokens > 3000 && est.tokens < 6000, String(est.tokens));
  assert.ok(est.model);
});

test("a build runs beside the queue, and is kept with its facts, its stops and what it took", async () => {
  const events: string[] = [];
  const off = onEvent((e) => events.push(e.type === "changed" ? `changed:${e.what}` : e.type));
  let told = "", release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  asks = 0;
  setStopsRunnerForTests(async (o) => { told = o.told; await held; return answering()(o); });
  const started = await buildWalkthrough(at);
  assert.equal(started.state, "building");
  assert.equal(besideWork().size, 1, "it took a place beside the queue, and waits behind nothing");
  assert.equal((await buildWalkthrough(at)).state, "building", "asked again meanwhile, it's the same build");
  for (let i = 0; i < 400 && !told; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.match(told, /- Say it in full\n  Hi and Bye were too short\./, "it was told the branch's commit messages");
  assert.match(told, /function greet\(\) · changed · line 1 · \+1 −1\n\[e1\] line 2\n-  return `Hi \$\{name\}`;\n\+  return `Hello, \$\{name\}`;/);
  release();
  const done = await settled(at);
  off();
  assert.equal(asks, 1);
  assert.equal(besideWork().size, 0);
  assert.deepEqual({ state: done.state, behind: done.behind, branch: done.branch }, { state: "done", behind: false, branch: "feature" });
  const w = done.walkthrough!;
  assert.deepEqual({ link: w.link, folder: w.folder, branch: w.branch, head: w.head, base: w.base, size: w.size, checked: w.checked, failed: w.failed, title: w.title },
    { link: r.link, folder: r.dir, branch: "feature", head: r.git("rev-parse", "HEAD"), base: r.git("rev-parse", "main"), size: "card", checked: true, failed: [], title: "Greetings in full" });
  assert.deepEqual(w.stops[0].edits, ["greet.ts#greet@1", "greet.ts#part@1"]);
  assert.deepEqual(piecesOf(w.stops[0], w.facts).map((p) => p.name), ["greet", "part"]);
  assert.deepEqual({ ...w.took, seconds: 0 }, { model: w.estimate.model, seconds: 0, asks: 1, input: 4500, output: 300, costUsd: 0.02 });
  assert.deepEqual([...new Set(events)].sort(), ["changed:queue", "changed:walkthrough"], "nothing went to the feed: only the pings that say to look again");
  assert.equal(readdirSync(WALKTHROUGHS_DIR).length, 1);
});

test("the same commit asked for again gives the kept one back, and asks no model", async () => {
  asks = 0;
  setStopsRunnerForTests(answering());
  const again = await buildWalkthrough(at);
  assert.equal(again.state, "done");
  assert.equal(again.walkthrough!.title, "Greetings in full");
  assert.equal(asks, 0);
  assert.equal(besideWork().size, 0);
  assert.equal((await walkEstimate(at)).kept, true);
  // Unless it's asked for anew.
  assert.equal((await buildWalkthrough(at, { again: true })).state, "building");
  assert.equal((await settled(at)).state, "done");
  assert.equal(asks, 1);
  // One asked for anew that comes to nothing leaves the kept one, and says why beside it.
  setStopsRunnerForTests(async () => { throw new Error("The model couldn't be reached."); });
  await buildWalkthrough(at, { again: true });
  const left = await settled(at);
  assert.deepEqual({ state: left.state, error: left.error, title: left.walkthrough!.title }, { state: "done", error: "The model couldn't be reached.", title: "Greetings in full" });
});

test("after a new commit the kept one is behind, and one built for the new commit takes its place", async () => {
  const was = r.git("rev-parse", "HEAD");
  const now = r.commit("greet.ts", lines("export function greet(name: string) {", "  return `Hello there, ${name}`;", "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}"), "Warmer");
  const behind = await walkStatus(at);
  assert.deepEqual({ state: behind.state, behind: behind.behind, head: behind.head, explains: behind.walkthrough!.head }, { state: "done", behind: true, head: now, explains: was });

  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  asks = 0;
  setStopsRunnerForTests(async (o) => { await held; return answering((told) => oneStop(handlesIn(told), { script: "greet is warmer now." }))(o); });
  const building = await buildWalkthrough(at);
  assert.deepEqual({ state: building.state, behind: building.behind, explains: building.walkthrough!.head }, { state: "building", behind: true, explains: was }, "the earlier one is still there to read meanwhile");
  release();
  const done = await settled(at);
  assert.deepEqual({ state: done.state, behind: done.behind, explains: done.walkthrough!.head }, { state: "done", behind: false, explains: now });
  assert.deepEqual(done.walkthrough!.stops[0].edits, ["greet.ts#greet@1", "greet.ts#part@1"], "the whole branch against main, not the last commit alone");
  assert.deepEqual(keptFor(r.dir, "feature").map((w) => w.head), [now], "the earlier commit's was let go of");
});

test("stops that fail the check twice are kept and said to be unchecked, with what failed", async () => {
  r.commit("greet.ts", lines("export function greet(name: string) {", "  return `Hello there, ${name}!`;", "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}"), "Louder");
  asks = 0;
  setStopsRunnerForTests(answering((told) => oneStop(handlesIn(told).slice(0, 1), { words: "greet() now calls shout()." })));
  await buildWalkthrough(at);
  const got = await settled(at);
  assert.equal(asks, 2, "asked once more with what failed");
  assert.deepEqual({ state: got.state, behind: got.behind, checked: got.walkthrough!.checked }, { state: "unchecked", behind: false, checked: false });
  assert.deepEqual(got.walkthrough!.failed, [
    'Stop 1 ("Whole words") names shout, which the facts don\'t have as a piece, a hub or a caller.',
    "1 edit in greet.ts is in no stop, and the file isn't on the notInStop list: greet.ts#part (line 6).",
  ]);
  assert.equal(got.walkthrough!.took.asks, 2);
  assert.equal(got.walkthrough!.took.input, 9000);
  assert.deepEqual(got.walkthrough!.took.firstFailed, got.walkthrough!.failed, "the first answer failed on the same two things");
  // It's kept: asked for again, the same one comes back and no model is asked.
  assert.equal((await buildWalkthrough(at)).state, "unchecked");
  assert.equal(asks, 2);
});

test("a build that comes to nothing keeps nothing and says why, until the next one", async () => {
  const before = r.git("rev-parse", "HEAD");
  r.commit("greet.ts", lines("export function greet(name: string) {", "  return `Hello there, ${name}!!`;", "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}"), "Louder still");
  setStopsRunnerForTests(async () => { throw new Error("The model couldn't be reached."); });
  await buildWalkthrough(at);
  const failed = await settled(at);
  assert.deepEqual({ state: failed.state, error: failed.error, behind: failed.behind, explains: failed.walkthrough!.head },
    { state: "failed", error: "The model couldn't be reached.", behind: true, explains: before });
  assert.equal(keptFor(r.dir, "feature").length, 1, "the earlier one is still the only one kept");
  setStopsRunnerForTests(answering());
  await buildWalkthrough(at);
  const done = await settled(at);
  assert.deepEqual({ state: done.state, behind: done.behind, error: done.error }, { state: "done", behind: false, error: undefined });
});

test("a build can be stopped, and nothing is built while everything is paused", async () => {
  r.commit("greet.ts", lines("export function greet(name: string) {", "  return `Hello, ${name}.`;", "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}"), "Calmer");
  assert.equal(await stopWalkthrough(at), false, "none is under way");
  pause("a test");
  await assert.rejects(buildWalkthrough(at), (e: any) => e.status === 409 && /paused/.test(e.message));
  resume();
  // Stopped while the model is being asked.
  let asked = false;
  setStopsRunnerForTests(({ signal }) => new Promise((_, no) => { asked = true; signal.addEventListener("abort", () => no(new Error("aborted"))); }));
  assert.equal((await buildWalkthrough(at)).state, "building");
  for (let i = 0; i < 400 && !asked; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(await stopWalkthrough(at), true);
  const stopped = await settled(at);
  assert.deepEqual({ state: stopped.state, error: stopped.error }, { state: "failed", error: "It was stopped before it was built." });
  assert.equal(besideWork().size, 0);
  // Stopped before the model was asked at all (the facts were still being read): it never is.
  asks = 0;
  setStopsRunnerForTests(answering());
  let read!: () => void;
  const reading = new Promise<void>((ok) => { read = ok; });
  const { changeFacts } = await import("./facts.service.ts");
  setFactsReaderForTests(async (folder, base, head, o) => { await reading; return changeFacts(folder, base, head, o); });
  assert.equal((await buildWalkthrough(at)).state, "building");
  assert.equal(await stopWalkthrough(at), true);
  read();
  assert.equal((await settled(at)).state, "failed");
  assert.equal(asks, 0);
  // The reading of the facts is told of the stop too, and the build is over without waiting for it: here the first reading never ends.
  let readings = 0, handed: AbortSignal | undefined;
  setFactsReaderForTests((folder, base, head, o) => { handed = o.signal; return readings++ ? changeFacts(folder, base, head, o) : new Promise<never>(() => {}); });
  assert.equal((await buildWalkthrough(at)).state, "building");
  assert.equal(handed?.aborted, false);
  assert.equal(await stopWalkthrough(at), true);
  const unread = await settled(at);
  assert.deepEqual({ state: unread.state, error: unread.error }, { state: "failed", error: "It was stopped before it was built." });
  assert.equal(handed?.aborted, true);
  assert.equal(besideWork().size, 0);
  assert.equal(asks, 0);
  // A reading that was stopped isn't kept: the next build reads the facts anew, and gets as far as asking the model.
  asked = false;
  setStopsRunnerForTests(({ signal }) => new Promise((_, no) => { asked = true; signal.addEventListener("abort", () => no(new Error("aborted"))); }));
  assert.equal((await buildWalkthrough(at)).state, "building");
  for (let i = 0; i < 400 && !asked; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual([asked, readings, handed?.aborted], [true, 2, false]);
  assert.equal(await stopWalkthrough(at), true);
  assert.equal((await settled(at)).state, "failed");
  setFactsReaderForTests(null);
});

test("a build asked for at a new commit ends the one before it, and a build is stopped wherever the folder is now", async () => {
  const text = (mark: string) => lines("export function greet(name: string) {", `  return \`Hello, \${name}${mark}\`;`, "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}");
  const first = r.commit("greet.ts", text(";"), "One");
  // A build that pays no heed to being stopped, and answers late.
  let release!: () => void;
  const held = new Promise<void>((ok) => { release = ok; });
  let late = 0;
  setStopsRunnerForTests(async (o) => { await held; late++; return answering()(o); });
  assert.equal((await buildWalkthrough(at)).state, "building");
  const second = r.commit("greet.ts", text(":"), "Two");
  assert.notEqual((await walkStatus(at)).state, "building", "the build under way is of the commit before");
  setStopsRunnerForTests(answering());
  assert.equal((await buildWalkthrough(at)).state, "building");
  assert.equal((await settled(at)).state, "done");
  release();
  for (let i = 0; i < 400 && (!late || besideWork().size); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(keptFor(r.dir, "feature").map((w) => w.head), [second], "the earlier commit's build, ended, kept nothing and took nothing");
  assert.ok(first !== second);

  // Stopped from a folder that has since left the branch altogether.
  r.commit("greet.ts", text("?"), "Three");
  let asked = false;
  setStopsRunnerForTests(({ signal }) => new Promise((_, no) => { asked = true; signal.addEventListener("abort", () => no(new Error("aborted"))); }));
  assert.equal((await buildWalkthrough(at)).state, "building");
  for (let i = 0; i < 400 && !asked; i++) await new Promise((ok) => setTimeout(ok, 10));
  r.git("switch", "-q", "main");
  assert.equal(await stopWalkthrough(at), true);
  for (let i = 0; i < 400 && besideWork().size; i++) await new Promise((ok) => setTimeout(ok, 10));
  r.git("switch", "-q", "feature");
  assert.deepEqual({ state: (await walkStatus(at)).state, error: (await walkStatus(at)).error }, { state: "failed", error: "It was stopped before it was built." });
});

test("the branch's own commits are those on no copy of the default branch: a stale master and a remote's main that's behind don't add to them", async () => {
  const other = repo();
  const here = { link: other.link, path: other.dir };
  const main = other.git("rev-parse", "main"), root = other.git("rev-list", "--max-parents=0", "HEAD");
  // main moves on locally past what the remote is known to have, the branch is cut from there, and a master is left at the first commit.
  other.git("switch", "-q", "main");
  const ahead = other.commit("notes.md", "Kept on main, not pushed yet.\n", "Notes on main");
  other.git("update-ref", "refs/remotes/origin/main", main);
  other.git("update-ref", "refs/heads/master", root);
  other.git("switch", "-qc", "from-local-main");
  other.commit("greet.ts", lines("export function greet() {", "  return 2;", "}"), "Two");
  setStopsRunnerForTests(answering((told) => oneStop(handlesIn(told), { words: "greet() gives two.", script: "greet gives two." })));
  await buildWalkthrough(here);
  const got = await settled(here);
  assert.equal(got.state, "done");
  assert.equal(got.walkthrough!.base, ahead, "where it left local main, which is nearer than the remote's main or the old master");
  assert.ok(!got.walkthrough!.facts.pieces.some((p) => p.file === "notes.md"), "main's own commit isn't the branch's");
  removeLink(other.link);
  assert.equal(await letGoOfWalkthroughs(), 1, "and with its link gone, so is what was kept for it");
});

test("a change too large for one turn isn't sent to the model", async () => {
  r.commit("big.ts", lines(...Array.from({ length: 30 }, (_, i) => `export const n${i} = ${i};`)), "Numbers");
  setFactsReaderForTests(async (_folder, base, head) => ({
    base, head, files: 1, added: 1, removed: 0, moved: [], uses: [], callers: [], hubs: [], repeats: [], unfollowed: [], callersCut: [],
    pieces: Array.from({ length: 300 }, (_, i) => ({ id: `big.ts#n${i}`, file: "big.ts", name: `n${i}`, kind: "constant" as const, state: "new" as const, test: false, line: i + 1, endLine: i + 1, added: 1, removed: 0,
      edits: [{ id: `big.ts#n${i}@1`, line: i + 1, was: 0, added: Array.from({ length: 40 }, (_, l) => `  step${l}(${"value, ".repeat(8)}last);`), removed: [] }] })),
  }));
  try {
    asks = 0;
    setStopsRunnerForTests(answering());
    assert.equal((await walkEstimate(at)).tooLarge, true);
    await buildWalkthrough(at);
    const got = await settled(at);
    assert.equal(got.state, "failed");
    assert.match(got.error!, /too large to explain in one go: about [\d,]+ tokens to read, and 150,000 is the most/);
    assert.equal(asks, 0);
  } finally { setFactsReaderForTests(null); }
});

test("a worktree of the linked folder has its own, and kept ones go with their branch, their folder or their link", async () => {
  const tree = realpathSync.native(mkdtempSync(join(tmpdir(), "walkthrough-tree-")));
  dirs.push(tree);
  rmSync(tree, { recursive: true });
  r.git("worktree", "add", "-q", "-b", "side-work", tree, "main");
  writeFileSync(join(tree, "greet.ts"), lines("export function greet(name: string) {", "  return `Hey ${name}`;", "}", "", "export function part(name: string) {", "  return `Bye ${name}`;", "}"));
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "Hey"], { cwd: tree, stdio: "ignore" });
  const there = { link: r.link, path: tree };
  setStopsRunnerForTests(answering((told) => oneStop(handlesIn(told), { words: "greet() is shorter.", script: "greet says hey." })));
  await buildWalkthrough(there);
  const built = await settled(there);
  assert.deepEqual({ state: built.state, branch: built.branch, folder: built.walkthrough!.folder, edits: built.walkthrough!.stops[0].edits }, { state: "done", branch: "side-work", folder: tree, edits: ["greet.ts#greet@1"] });
  setStopsRunnerForTests(answering());
  await buildWalkthrough(at);
  assert.equal((await settled(at)).state, "done");
  assert.equal(readdirSync(WALKTHROUGHS_DIR).length, 2);

  assert.equal(await letGoOfWalkthroughs(), 0, "both branches and both folders are there");
  // The worktree is cleaned up: its folder goes, then its branch.
  r.git("worktree", "remove", "--force", tree);
  assert.equal(await letGoOfWalkthroughs(), 1);
  assert.deepEqual(keptFor(tree, "side-work"), []);
  assert.equal(keptFor(r.dir, "feature").length, 1);
  // A branch that's deleted while its folder stays (the linked folder, back on main).
  r.git("switch", "-q", "main");
  assert.equal(await letGoOfWalkthroughs(), 0, "off the branch, but the branch is still there");
  r.git("branch", "-qD", "feature");
  assert.equal(await letGoOfWalkthroughs(), 1);
  assert.deepEqual(readdirSync(WALKTHROUGHS_DIR), []);
});

test("a folder that's no longer linked keeps none", async () => {
  r.git("switch", "-qc", "last");
  r.commit("greet.ts", lines("export function greet() {", "  return 1;", "}"), "Last");
  setStopsRunnerForTests(answering((told) => oneStop(handlesIn(told), { script: "greet gives one." })));
  await buildWalkthrough(at);
  assert.equal((await settled(at)).state, "done");
  removeLink(r.link);
  assert.equal(await letGoOfWalkthroughs(), 1);
  await assert.rejects(walkStatus(at), (e: any) => e.status === 404);
});

// ---------- What phase 3 added: the first answer's failures, uncommitted edits, a conversation's own branch, plain words ----------
const louder = (mark: string) => lines("export function greet(name: string) {", `  return \`Hello, ${"${name}"}${mark}\`;`, "}", "", "export function part(name: string) {", "  return `Goodbye, ${name}`;", "}");

test("what the first answer failed on is kept with what the build took, although the second passed", async () => {
  const r2 = repo(), here = { link: r2.link, path: r2.dir };
  asks = 0;
  setStopsRunnerForTests(async (o) => { asks++; return { text: asks === 1 ? oneStop(handlesIn(o.told), { words: "greet() now calls shout()." }) : oneStop(handlesIn(o.told)), status: "done", usage, model: o.model, costUsd: 0.02 }; });
  const got = await builtWalkthrough(here);
  assert.deepEqual({ state: got.state, checked: got.walkthrough!.checked, failed: got.walkthrough!.failed, asks: got.walkthrough!.took.asks }, { state: "done", checked: true, failed: [], asks: 2 });
  assert.deepEqual(got.walkthrough!.took.firstFailed, ['Stop 1 ("Whole words") names shout, which the facts don\'t have as a piece, a hub or a caller.']);
  assert.match(walkText(got), /^This is the model's second answer: its first failed the check on 1 point\.$/m);
  // One that passed first time has nothing to keep of it.
  r2.commit("greet.ts", louder("!"), "Louder");
  setStopsRunnerForTests(answering());
  assert.equal("firstFailed" in (await builtWalkthrough(here)).walkthrough!.took, false);
});

test("a build can be waited for, and uncommitted edits are counted beside it since they aren't in it", async () => {
  const r2 = repo(), here = { link: r2.link, path: r2.dir };
  asks = 0;
  setStopsRunnerForTests(answering());
  const done = await builtWalkthrough(here);
  assert.deepEqual([done.state, done.behind, asks, "uncommitted" in done], ["done", false, 1, false]);
  assert.equal((await builtWalkthrough(here)).walkthrough!.id, done.walkthrough!.id, "kept: given back as it is");
  assert.equal(asks, 1);
  writeFileSync(join(r2.dir, "greet.ts"), louder("?"));
  writeFileSync(join(r2.dir, "new.ts"), "export const x = 1;\n");
  const loose = await walkStatus(here);
  assert.deepEqual([loose.state, loose.behind, loose.uncommitted], ["done", false, 2], "it explains the commit, which hasn't moved");
  assert.match(walkText(loose), /^2 uncommitted files aren't in it: a walkthrough explains commits\.$/m);
});

test("a conversation's walkthrough is of a branch its own work made, and its card is kept under one of its runs", async () => {
  const r2 = repo(), main = r2.dir;
  const tree = join(realpathSync.native(mkdtempSync(join(tmpdir(), "walkthrough-conv-"))), "tree");
  dirs.push(join(tree, ".."));
  r2.git("worktree", "add", "-q", "-b", "side", tree, "main");
  const turn = (thread: string, expedition: string, more: object = {}) => recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task: "Do it", reply: "Done.", status: "done", ...more });
  const sentence = (re: RegExp) => (e: any) => e.status === 409 && re.test(e.message);

  // Nothing of its own: a conversation that only talked, one that worked in your checkout as it was, one nobody has heard of.
  turn("talk", "talk-1");
  turn("yours", "yours-1", { workspaces: { [r2.link]: { link: r2.link, path: main, branch: "feature" } } });
  for (const thread of ["talk", "yours", "nobody"]) await assert.rejects(placeOfConversation(thread), sentence(/^There's nothing to walk through here: .* it has made none\.$/), thread);

  // A worktree the camp made for it, with nothing committed yet, is refused by what's wrong with it.
  turn("made", "made-1", { workspaces: { [r2.link]: { link: r2.link, path: tree, branch: "side", created: true } } });
  await assert.rejects(placeOfConversation("made"), sentence(/^side has no commits of its own yet, so there's nothing to walk through\.$/));
  writeFileSync(join(tree, "greet.ts"), louder("."));
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "Stop"], { cwd: tree });
  assert.deepEqual(await placeOfConversation("made"), { link: r2.link, path: tree });
  assert.deepEqual(await placeOfConversation("made", r2.link), { link: r2.link, path: tree });
  await assert.rejects(placeOfConversation("made", "elsewhere"), sentence(/^This conversation made no branch in links\/elsewhere/));

  // A branch its run made commits on outside a worktree of its own (Turn.leftAt) counts too.
  turn("left", "left-1", { leftAt: [{ link: r2.link, path: main, branch: "feature", tip: r2.git("rev-parse", "HEAD") }] });
  assert.deepEqual(await placeOfConversation("left"), { link: r2.link, path: main });

  // Its card: under the run named, or its latest; asked for again, it moves, and there's one for a folder.
  const events: string[] = [];
  const off = onEvent((e) => { if (e.type === "changed") events.push(e.what); });
  turn("made", "made-2");
  const at2 = { link: r2.link, path: tree };
  assert.deepEqual(keepWalk("made", at2, "side", "made-1"), { ...at2, branch: "side", after: "made-1" });
  assert.deepEqual(history().conversations.find((c) => c.id === "made")?.walks, [{ ...at2, branch: "side", after: "made-1" }]);
  assert.deepEqual(keepWalk("made", at2, "side", "someone-elses-run"), { ...at2, branch: "side", after: "made-2" }, "a run that isn't its own: the latest");
  assert.deepEqual(keepWalk("made", at2, "side"), { ...at2, branch: "side", after: "made-2" });
  assert.deepEqual(history().conversations.find((c) => c.id === "made")?.walks, [{ ...at2, branch: "side", after: "made-2" }]);
  assert.equal(keepWalk("nobody", at2, "side"), undefined, "a conversation with no runs has nowhere to put it");
  off();
  assert.ok(events.length > 0 && events.every((what) => what === "history"), "the page hears that the conversation's record changed");
});

test("whose it is: the project of a conversation whose work is in the folder counts, a confidential one before any other", async () => {
  const { addProject, fileConversation } = await import("../projects/conversations.service.ts");
  const r2 = repo(), main = { link: r2.link, path: r2.dir };
  const tree = join(realpathSync.native(mkdtempSync(join(tmpdir(), "walkthrough-whose-"))), "tree");
  dirs.push(join(tree, ".."));
  r2.git("worktree", "add", "-q", "-b", "quiet", tree, "main");
  writeFileSync(join(tree, "greet.ts"), louder("."));
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "Stop"], { cwd: tree });
  const side = { link: r2.link, path: tree };
  const turn = (thread: string, expedition: string, more: object = {}) => recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task: "Do it", reply: "Done.", status: "done", ...more });
  const asked: (string | undefined)[] = [];
  setStopsRunnerForTests(async (o) => { asked.push(o.project); return answering()(o); });
  const build = async (at: typeof main, o: { again?: boolean; thread?: string } = {}) => { await builtWalkthrough(at, { again: true, ...o }); return asked.at(-1); };
  const own = history().projects.find((p) => p.links?.includes(r2.link))!.id;

  // A project that doesn't link the folder, and is confidential. A conversation of it worked in the
  // worktree: the worktree's code is that project's, and the checkout it was cut from is as it was.
  const sealed = addProject({ name: "Sealed", settings: { web: "careful" } });
  fileConversation("sealed-work", sealed.id);
  turn("sealed-work", "sealed-work-1", { workspaces: { [r2.link]: { link: r2.link, path: tree, branch: "quiet", created: true } } });
  assert.equal(await build(main), own, "nobody of a confidential project worked in the linked checkout");
  assert.equal(await build(side), sealed.id);
  assert.equal(await build(side, { thread: "sealed-work" }), sealed.id);

  // Asked for from a conversation of that project, about a folder it never worked in: it's that project's ask.
  fileConversation("sealed-talk", sealed.id);
  turn("sealed-talk", "sealed-talk-1");
  assert.equal(await build(main, { thread: "sealed-talk" }), sealed.id);
  assert.equal(await build(main), own);

  // A branch a run of it left in the checkout itself (Turn.leftAt) makes the checkout's code its own too.
  fileConversation("sealed-left", sealed.id);
  turn("sealed-left", "sealed-left-1", { leftAt: [{ link: r2.link, path: r2.dir, branch: "feature", tip: r2.git("rev-parse", "HEAD") }] });
  assert.equal(await build(main), sealed.id);
});

test("the terminal's words: the stops in order, what's true of them first, and that a model wrote them last", async () => {
  const r2 = repo(), here = { link: r2.link, path: r2.dir };
  setStopsRunnerForTests(answering((told) => oneStop(handlesIn(told), { words: "greet() now calls shout()." })));
  const unchecked = await builtWalkthrough(here);
  const head = r2.git("rev-parse", "HEAD");
  assert.equal(walkText(unchecked), [
    "Greetings in full",
    `feature at ${head.slice(0, 10)} · 1 stop · 1 file, +2 −2`,
    "Unchecked: the stops didn't pass the check against the diff.",
    '  - Stop 1 ("Whole words") names shout, which the facts don\'t have as a piece, a hub or a caller.',
    "",
    "1. Whole words",
    "greet() now calls shout().",
    "Say: Both greetings are whole words now.",
    "Check yourself: What does greet() say first?",
    "  Hello.",
    "",
    `A model's reading of the diff (${unchecked.walkthrough!.took.model}): the names are checked against the change, the sentences aren't.`,
  ].join("\n"));
  const now = r2.commit("greet.ts", louder("!"), "Louder");
  assert.match(walkText(await walkStatus(here)), new RegExp(`^Behind: the branch is at ${now.slice(0, 10)} now, and this explains ${head.slice(0, 10)}\\.$`, "m"));
  setStopsRunnerForTests(async () => { throw new Error("The model's turn ended in an error."); });
  assert.equal(walkText({ state: "failed", branch: "feature", head: now, behind: false, error: "It broke." }), "The walkthrough of feature wasn't built: It broke.");
  assert.equal(walkText({ state: "none", branch: "feature", head: now, behind: false }), "No walkthrough of feature is kept.");
});
