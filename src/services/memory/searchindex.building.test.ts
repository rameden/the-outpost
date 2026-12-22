// A camp with a lot in it and no search index: the first search has it built in the background and is
// answered from the records meanwhile, and nothing else waits for it. The build is held at a gate
// here, so what's asked during it is asked while it's really half done, however fast the machine is.
import { test, after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("searchindex-building");
const ix = await import("./searchindex.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { projectsRoutes } = await import("../../routes/projects.routes.ts");
const { recallTool } = await import("./recall.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const said = mock.method(console, "error", () => {});

for (let i = 0; i < 400; i++) recordTurn({ thread: `t${i}`, expedition: `t${i}`, agent: "quartermaster", direct: false, status: "done",
  task: `Request ${i}`, reply: `${i === 7 ? "The kiln shelves came on Monday. " : ""}${"Filler about nothing much. ".repeat(20)}` });

// Holds a build where it next lets go of the event loop, until it's opened.
function gate() {
  let open!: () => void, reached!: () => void;
  const opened = new Promise<void>((r) => (open = r)), atGate = new Promise<void>((r) => (reached = r));
  ix.holdRebuild(() => { reached(); return opened; });
  return { open, atGate };
}
const leftovers = () => readdirSync("camp").filter((f) => f.includes(".rebuild."));
const none = () => { ix.closeIndex(); for (const tail of ["", "-wal", "-shm"]) rmSync(ix.INDEX_PATH + tail, { force: true, recursive: true }); };

const search = projectsRoutes.find((r) => r.path === "/api/history/search")!;
const server = http.createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  if (url.pathname === "/ping") return void res.end("pong");
  void search.handler!({ req, res, url, body: undefined } as any);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const ask = async (path: string) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)).text();
const found = async (q: string) => { const a = JSON.parse(await ask(`/api/history/search?q=${encodeURIComponent(q)}`)); return { ids: a.results.map((r: any) => r.id), building: a.building }; };
const trouble = async (q: string): Promise<string | undefined> => JSON.parse(await ask(`/api/history/search?q=${encodeURIComponent(q)}`)).trouble;
const recall = async (input: object) => String(await recallTool("quartermaster").run!(input as any));

afterEach(() => { ix.holdRebuild(); none(); said.mock.resetCalls(); });
after(() => { server.close(); server.closeAllConnections(); rl.close(); });

test("the first search is answered from the records while the index is built, and so is a ping", async () => {
  const g = gate();
  assert.deepEqual(await found("kiln shelves"), { ids: ["t7"], building: true });
  await g.atGate;
  assert.ok(!existsSync(ix.INDEX_PATH), "half done: there's no index yet");
  assert.equal(await ask("/ping"), "pong");
  // The records are searched for what was typed as it was typed, which is why the answer says it may miss some.
  assert.deepEqual(await found("shelves kiln"), { ids: [], building: true });
  assert.equal(leftovers().filter((f) => !/-(wal|shm|journal)$/.test(f)).length, 1, "the searches share one build");
  const done = ix.indexBuilt();
  g.open();
  assert.equal(await done, true);
  assert.deepEqual(await found("shelves kiln"), { ids: ["t7"], building: undefined }, "whole again, and it no longer says so");
  assert.deepEqual(leftovers(), []);
});

test("closing the index drops a build that's going without waiting, and the next search starts again", async () => {
  const g = gate();
  await found("kiln shelves");
  await g.atGate;
  const cut = ix.indexBuilt();
  ix.closeIndex(); // (as the outpost does when it closes)
  assert.equal(ix.indexBuilding(), false);
  assert.deepEqual(leftovers(), [], "what it had made is gone");
  g.open();
  assert.equal(await cut, false);
  assert.ok(!existsSync(ix.INDEX_PATH), "the dropped build put nothing in place");
  ix.holdRebuild();
  assert.equal((await found("kiln shelves")).building, true);
  assert.equal(await ix.indexBuilt(), true);
  assert.deepEqual((await found("shelves kiln")).ids, ["t7"]);
});

test("closing up doesn't start a build", () => {
  ix.flushIndex();
  assert.equal(ix.indexBuilding(), false);
  assert.ok(!existsSync(ix.INDEX_PATH));
});

test("what a killed outpost's build left is removed by the next one; another running outpost's isn't", async () => {
  const dead = "camp/search.db.rebuild.999999999.1", live = `camp/search.db.rebuild.${process.ppid}.1`;
  const at = (p: string) => p.replace("camp/search.db", ix.INDEX_PATH);
  for (const p of [at(dead), `${at(dead)}-wal`, at(live)]) writeFileSync(p, "half");
  await found("kiln shelves");
  assert.equal(await ix.indexBuilt(), true);
  assert.deepEqual([existsSync(at(dead)), existsSync(`${at(dead)}-wal`), existsSync(at(live))], [false, false, true]);
  rmSync(at(live));
});

test("an index from a newer Outpost, or one that can't be opened, isn't built over by a search", async () => {
  const other = new DatabaseSync(ix.INDEX_PATH);
  other.exec("CREATE TABLE theirs(x); PRAGMA user_version = 99;");
  other.close();
  assert.deepEqual(await found("kiln shelves"), { ids: ["t7"], building: undefined });
  const still = new DatabaseSync(ix.INDEX_PATH);
  assert.equal((still.prepare("PRAGMA user_version").get() as any).user_version, 99);
  still.close();
  none();
  mkdirSync(ix.INDEX_PATH); // a folder in its place: it can't be opened, whoever runs this
  assert.deepEqual(await found("kiln shelves"), { ids: ["t7"], building: undefined });
  assert.deepEqual(leftovers(), []);
});

test("one that appears while a build is going isn't replaced by it, and a build that failed isn't started by every search", async () => {
  const g = gate();
  await found("kiln shelves");
  await g.atGate;
  const other = new DatabaseSync(ix.INDEX_PATH);
  other.exec("CREATE TABLE theirs(x); PRAGMA user_version = 99;");
  other.close();
  const done = ix.indexBuilt();
  g.open();
  assert.equal(await done, false);
  const still = new DatabaseSync(ix.INDEX_PATH);
  assert.equal((still.prepare("PRAGMA user_version").get() as any).user_version, 99);
  still.close();
  rmSync(ix.INDEX_PATH);
  assert.deepEqual(await found("kiln shelves"), { ids: ["t7"], building: undefined }, "it rests first");
  assert.equal(ix.indexBuilding(), false);
});

test("a build that failed is said with every answer made without it, with why, until one works", async () => {
  const now = Date.now();
  ix.holdRebuild(() => Promise.reject(new Error("the shelf gave way")));
  await found("kiln shelves");
  assert.equal(await ix.indexBuilt(), false);
  // The words in another order aren't found without the index: the answer mustn't pass for all there is.
  assert.deepEqual(await found("shelves kiln"), { ids: [], building: undefined });
  assert.match((await trouble("shelves kiln"))!, /couldn't be built \(the shelf gave way\)/);
  assert.match(await recall({ query: "zeppelins" }), /may not be everything.*the shelf gave way/);
  assert.match(await recall({ read: "conversation:t7" }), /needs the search index.*the shelf gave way/);
  ix.holdRebuild();
  const clock = mock.method(Date, "now", () => now + 5 * 60_000); // (after its rest)
  try {
    assert.equal((await found("shelves kiln")).building, true, "a later search tries again");
    assert.equal(await trouble("shelves kiln"), undefined, "building isn't trouble");
    assert.equal(await ix.indexBuilt(), true);
    assert.deepEqual((await found("shelves kiln")).ids, ["t7"]);
    assert.equal(await trouble("shelves kiln"), undefined);
  } finally { clock.mock.restore(); }
});

test("an index that can't be used is said too, with what to do", async () => {
  const other = new DatabaseSync(ix.INDEX_PATH);
  other.exec("CREATE TABLE theirs(x); PRAGMA user_version = 99;");
  other.close();
  assert.match((await trouble("kiln shelves"))!, /couldn't be used \(.*newer version/);
});

test("what recall says while the index is built: it may not be everything, and a whole record has to wait", async () => {
  const g = gate();
  assert.match(await recall({ query: "kiln shelves" }), /still being built, so this may not be everything/);
  await g.atGate;
  assert.match(await recall({ query: "zeppelins" }), /^Nothing in your past work.*still being built/);
  assert.match(await recall({ read: "conversation:t7" }), /still being built\. Search with a query instead/);
  const done = ix.indexBuilt();
  g.open();
  await done;
  assert.doesNotMatch(await recall({ query: "kiln shelves" }), /still being built/);
});

test("finishing the index waits for a build that's going, unless it's told to stop; then nothing is left of it", async () => {
  const g = gate();
  await found("kiln shelves");
  await g.atGate;
  let finished = false;
  const finishing = ix.finishIndex().then(() => { finished = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(finished, false);
  g.open();
  await finishing;
  assert.ok(existsSync(ix.INDEX_PATH), "the next run has it");
  none();
  const held = gate(), stop = new AbortController();
  await found("kiln shelves");
  await held.atGate;
  const stopped = ix.finishIndex(stop.signal);
  stop.abort();
  await stopped;
  held.open();
  assert.deepEqual([existsSync(ix.INDEX_PATH), leftovers()], [false, []]);
});

test("a camp with 128 KB in it is indexed by its first search; a byte more, and it's in the background", async () => {
  const home = process.cwd();
  const line = JSON.stringify({ time: "2026-01-02T00:00:00.000Z", thread: "a", expedition: "a", agent: "quartermaster", direct: false, status: "done", task: "Kiln", reply: "" });
  try {
    for (const over of [0, 1]) {
      process.chdir(mkdtempSync(join(home, "size-")));
      mkdirSync("camp");
      const size = 128 * 1024 + over;
      writeFileSync("camp/threads.jsonl", `${line.replace('"reply":""', `"reply":"${"x".repeat(size - line.length - 1)}"`)}\n`);
      assert.equal(statSync("camp/threads.jsonl").size, size);
      await found("kiln");
      assert.deepEqual([ix.indexBuilding(), existsSync(ix.INDEX_PATH)], over ? [true, false] : [false, true]);
      ix.closeIndex();
    }
  } finally { process.chdir(home); }
});

// Another process on this camp, as a terminal beside the server is. Its build is held until "open".
const OTHER = `
import { createInterface } from "node:readline";
import { statSync } from "node:fs";
const ix = await import(process.env.IX), { searchConversations } = await import(process.env.CONV);
let open; const gate = new Promise((r) => (open = r));
ix.holdRebuild(() => gate);
const say = (x) => console.log("@" + JSON.stringify(x));
const does = {
  search: () => { searchConversations("kiln shelves"); return ix.indexBuilding(); },
  open: async () => { const done = ix.indexBuilt(); open(); return done; },
  file: () => { ix.indexStats(); return statSync(ix.INDEX_PATH).ino; },
  rebuild: () => ix.rebuildIndex(),
};
say("ready");
for await (const line of createInterface({ input: process.stdin })) say(await does[line]());
process.exit(0);
`;

test("two processes on one camp end up on one index, and what either indexes is in the file", async () => {
  writeFileSync("other.mjs", OTHER);
  const url = (f: string) => pathToFileURL(join(REPO, f)).href;
  const child = spawn(process.execPath, ["--import", "tsx", "other.mjs"], { stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, IX: url("src/services/memory/searchindex.service.ts"), CONV: url("src/services/projects/conversations.service.ts") } });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async (): Promise<any> => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) assert.fail(`the other process ended: ${err}`);
      if (value.startsWith("@")) return JSON.parse(value.slice(1));
    }
  };
  const tell = (what: string) => { child.stdin.write(`${what}\n`); return next(); };
  // What's in the file at the index's path, whichever file this process has open.
  const inFile = (word: string) => {
    const db = new DatabaseSync(ix.INDEX_PATH);
    try { return (db.prepare("SELECT count(*) AS n FROM docs WHERE text LIKE ?").get(`%${word}%`) as { n: number }).n > 0; } finally { db.close(); }
  };
  const say = (word: string) => recordTurn({ thread: word, expedition: word, agent: "quartermaster", direct: false, status: "done", task: `About ${word}`, reply: "Yes." });
  try {
    assert.equal(await next(), "ready");
    assert.equal(await tell("search"), true, "the other's build is going, and held");
    await found("kiln shelves");
    assert.equal(await ix.indexBuilt(), true);
    const first = statSync(ix.INDEX_PATH).ino;
    assert.equal(await tell("open"), true);
    assert.equal(statSync(ix.INDEX_PATH).ino, first, "the one that was there first stays");
    assert.equal(await tell("file"), first, "and the other uses it");
    assert.deepEqual(leftovers(), []);
    say("zebra");
    assert.deepEqual((await found("zebra")).ids, ["zebra"]);
    assert.ok(inFile("zebra"));
    // One that's asked for does replace it: this process has the old file open, and moves to the new one.
    assert.ok((await tell("rebuild")) > 0);
    assert.notEqual(statSync(ix.INDEX_PATH).ino, first);
    say("okapi");
    assert.deepEqual((await found("okapi")).ids, ["okapi"]);
    assert.ok(inFile("okapi"));
  } finally {
    const ended = new Promise((r) => child.once("exit", r));
    if (child.exitCode === null) { child.kill(); await ended; }
  }
});
