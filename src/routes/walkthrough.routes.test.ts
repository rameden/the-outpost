// The walkthrough's routes: a build started, read back as JSON, and the size said before it. The
// routes' own table on a port of its own, with a stand-in for the model.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { holdPort } from "../../tests/helpers/port.ts";

enterSandbox("walkthrough-routes");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);

const { listener } = await import("./router.ts");
const { walkthroughRoutes } = await import("./walkthrough.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const { setStopsRunnerForTests } = await import("../services/walkthrough/stops.service.ts");
const { addLink } = await import("../services/projects/links.service.ts");
const lsp = await import("../services/code/lsp.service.ts");
const { resetCodeTags } = await import("../stores/codetags.store.ts");
const { rl } = await import("../tools/tools.tool.ts");

const server = http.createServer(listener(walkthroughRoutes));
await new Promise<void>((ok) => server.listen(held.server, ok));
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "walkthrough-routes-")));
after(() => {
  server.close(); server.closeAllConnections();
  setStopsRunnerForTests(null);
  lsp.killLspServersNow(); resetCodeTags(); rl.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
git("init", "-q", "-b", "main");
writeFileSync(join(dir, "tally.ts"), "export function tally(n: number) {\n  return n + 1;\n}\n");
git("add", "-A"); git("commit", "-qm", "Tally");
git("switch", "-qc", "by-two");
writeFileSync(join(dir, "tally.ts"), "export function tally(n: number) {\n  return n + 2;\n}\n");
git("commit", "-qam", "Count by two");
const link = addLink(dir, "write").name;
const where = `link=${encodeURIComponent(link)}&path=${encodeURIComponent(dir)}`;

async function ask(method: "GET" | "POST", path: string, body?: unknown, token: string | null = TOKEN): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${held.port}${path}`, {
    method, headers: { ...(token ? { "x-camp-token": token } : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  return [r.status, await r.json()];
}
let asks = 0;
setStopsRunnerForTests(async ({ told, model }) => {
  asks++;
  const edits = [...told.matchAll(/^\[(e\d+)\] line/gm)].map((m) => m[1]);
  return { status: "done", model, usage: { input: 3000, output: 200, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.01,
    text: JSON.stringify({ title: "Counting by two", stops: [{ title: "By two", words: "tally() adds two.", watch: ["Anything that counted on one."], say: "The tally goes up by two.", check: { q: "By how much?", a: "Two." }, script: "tally now adds two.", edits }], notInStop: [] }) };
});

test("the routes are behind the key, as the repository's are", async () => {
  assert.equal((await ask("GET", `/api/walkthrough?${where}`, undefined, null))[0], 401);
  assert.equal((await ask("POST", "/api/walkthrough", { link, path: dir }, "wrong"))[0], 401);
  assert.equal(asks, 0);
});

test("the size, a build, and the walkthrough read back as JSON", async () => {
  const head = git("rev-parse", "HEAD");
  assert.deepEqual(await ask("GET", `/api/walkthrough?${where}`), [200, { state: "none", branch: "by-two", head, behind: false }]);

  const [sizeStatus, size] = await ask("GET", `/api/walkthrough/size?${where}`);
  assert.equal(sizeStatus, 200);
  assert.deepEqual(Object.keys(size).sort(), ["branch", "edits", "files", "head", "kept", "lines", "model", "pieces", "size", "tokens", "tooLarge"]);
  assert.deepEqual({ files: size.files, lines: size.lines, pieces: size.pieces, edits: size.edits, size: size.size, kept: size.kept }, { files: 1, lines: 2, pieces: 1, edits: 1, size: "card", kept: false });

  const [startStatus, started] = await ask("POST", "/api/walkthrough", { link, path: dir });
  assert.deepEqual([startStatus, started.ok, started.state], [200, true, "building"]);
  let read: any;
  for (let i = 0; i < 400; i++) { [, read] = await ask("GET", `/api/walkthrough?${where}`); if (read.state !== "building") break; await new Promise((ok) => setTimeout(ok, 10)); }
  assert.deepEqual({ state: read.state, behind: read.behind, head: read.head }, { state: "done", behind: false, head });
  const w = read.walkthrough;
  assert.deepEqual(Object.keys(w).sort(), ["base", "branch", "built", "checked", "estimate", "facts", "failed", "folder", "head", "id", "link", "notInStop", "size", "stops", "title", "took"]);
  assert.deepEqual(w.stops, [{ title: "By two", words: "tally() adds two.", watch: ["Anything that counted on one."], say: "The tally goes up by two.", check: { q: "By how much?", a: "Two." }, script: "tally now adds two.", edits: ["tally.ts#tally@1"] }]);
  assert.deepEqual(w.facts.pieces[0].edits, [{ id: "tally.ts#tally@1", line: 2, was: 2, added: ["  return n + 2;"], removed: ["  return n + 1;"] }]);
  assert.deepEqual([w.checked, w.size, w.took.asks, w.took.input, w.took.output], [true, "card", 1, 3000, 200]);

  // Asked for again, the kept one comes back at once and no model is asked.
  const [, again] = await ask("POST", "/api/walkthrough", { link, path: dir });
  assert.deepEqual([again.ok, again.state, again.walkthrough.id], [true, "done", w.id]);
  assert.equal(asks, 1);
  assert.equal((await ask("GET", `/api/walkthrough/size?${where}`))[1].kept, true);
});

test("asked for in a conversation: the folder is its own branch, its card is kept on it, and one with no branch is refused in a sentence", async () => {
  const { recordTurn } = await import("../stores/threads.store.ts");
  const { history } = await import("../services/projects/conversations.service.ts");
  const head = git("rev-parse", "HEAD");
  const turn = (thread: string, expedition: string, more: object = {}) => recordTurn({ thread, expedition, agent: "quartermaster", direct: false, task: "Count by two", reply: "Done.", status: "done", ...more });
  turn("chat", "chat-1");
  turn("work", "work-1", { leftAt: [{ link, path: dir, branch: "by-two", tip: head }] });
  turn("work", "work-2");

  const [none, why] = await ask("POST", "/api/walkthrough", { thread: "chat" });
  assert.equal(none, 409);
  assert.match(why.error, /^There's nothing to walk through here: /);
  assert.deepEqual(await ask("POST", "/api/walkthrough", {}), [400, { error: "Name a folder (link and path) or a conversation (thread)." }]);

  // /walkthrough: the conversation alone is named, and its card goes under its latest run.
  const [status, got] = await ask("POST", "/api/walkthrough", { thread: "work" });
  assert.deepEqual([status, got.ok, got.state, got.walk], [200, true, "done", { link, path: dir, branch: "by-two", after: "work-2" }]);
  // The button under a run names the folder and that run.
  const [, under] = await ask("POST", "/api/walkthrough", { thread: "work", link, path: dir, after: "work-1" });
  assert.deepEqual(under.walk, { link, path: dir, branch: "by-two", after: "work-1" });
  assert.deepEqual(history().conversations.find((c) => c.id === "work")?.walks, [{ link, path: dir, branch: "by-two", after: "work-1" }], "one card for a folder, where it was last asked for");
  assert.equal(asks, 1, "the kept one, each time");
  // Without a conversation nothing is kept on one.
  assert.equal("walk" in (await ask("POST", "/api/walkthrough", { link, path: dir }))[1], false);
});

test("what can't be walked through is refused in words, and so is an action that isn't one", async () => {
  assert.deepEqual(await ask("GET", "/api/walkthrough?link=nowhere&path=/tmp"), [404, { error: 'No linked folder named "nowhere".' }]);
  assert.deepEqual(await ask("POST", "/api/walkthrough", { link, path: dir, action: "explode" }), [400, { error: "Unknown action" }]);
  const [status, stopped] = await ask("POST", "/api/walkthrough", { link, path: dir, action: "stop" });
  assert.deepEqual([status, stopped], [200, { ok: false }], "nothing was building");
  git("switch", "-q", "main");
  const [refused, why] = await ask("POST", "/api/walkthrough", { link, path: dir });
  assert.equal(refused, 409);
  assert.match(why.error, /main is the repository's default branch/);
});
