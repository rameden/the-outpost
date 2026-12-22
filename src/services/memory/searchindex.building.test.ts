// A camp with a lot in it and no search index: the first search has it built in the background and is
// answered from the records meanwhile, and nothing else waits for it. The build is held at a gate
// here, so what's asked during it is asked while it's really half done, however fast the machine is.
import { test, after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("searchindex-building");
const ix = await import("./searchindex.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { projectsRoutes } = await import("../../routes/projects.routes.ts");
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
