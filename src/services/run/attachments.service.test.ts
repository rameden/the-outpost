// Files attached by their own path, from outside the outpost's folder: what's taken, what a run
// may then read, and that it's that path and nothing beside it. And an upload saved as it arrives.
// And what @ suggests: walked once for lookups close together, with what's off limits left out.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("attachments");
const { buildRequest, outsideFile, outsidePaths, requestText, saveUploadStream, searchFiles, walked } = await import("./attachments.service.ts");
const { addLink, removeLink } = await import("../projects/links.service.ts");
const { campPath, rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());
const { withExpedition, withQuest } = await import("./context.service.ts");

const away = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-attached-")));
after(() => rmSync(away, { recursive: true, force: true }));
const big = join(away, "big.bin");
const beside = join(away, "beside.txt");
const folder = join(away, "site");
writeFileSync(big, "0123456789");
writeFileSync(beside, "not attached");
mkdirSync(join(folder, "pages"), { recursive: true });
writeFileSync(join(folder, "pages", "home.html"), "<h1>Home</h1>");
writeFileSync(join(folder, ".env"), "KEY=1");
symlinkSync(beside, join(folder, "way-out.txt"));

const run = <T>(attached: Parameters<typeof outsidePaths>[0], fn: () => T) => withExpedition({ id: "x1", outside: outsidePaths(attached) }, async () => fn());

test("a file outside the outpost is attached where it is, and listed by its own path", () => {
  const { content, attached } = buildRequest("Read this", [{ kind: "file", name: "big.bin", path: big }]);
  assert.deepEqual(attached, [{ kind: "file", name: "big.bin", path: big }]);
  assert.match(requestText(content), new RegExp(`- File: ${big.replace(/[.\\/]/g, "\\$&")} \\(1 KB; open with read_file\\)`));
  assert.deepEqual(outsidePaths(attached), [big]);
});

test("a folder outside is described from where it is", () => {
  const { content, attached } = buildRequest("Look", [{ kind: "folder", name: "site", path: folder }]);
  assert.equal(attached.length, 1);
  const said = requestText(content);
  assert.match(said, /- Folder: .*site \(1 file\)/);
  assert.match(said, /pages\/home\.html/);
  assert.doesNotMatch(said, /\.env/);
});

test("one that isn't there, can't be read, or looks like a secret isn't attached", () => {
  assert.throws(() => outsideFile(join(away, "gone.bin")), /isn't there/);
  assert.throws(() => outsideFile("big.bin"), /full path/);
  assert.throws(() => outsideFile(join(folder, ".env")), /looks like a secret/);
  const shut = join(away, "shut.bin");
  writeFileSync(shut, "x");
  chmodSync(shut, 0o000);
  if (process.getuid?.() !== 0) assert.throws(() => outsideFile(shut), /can't be read/);
  // What the outpost's own rules turn down doesn't come in this way instead.
  mkdirSync("camp", { recursive: true });
  writeFileSync(join("camp", "providers.json"), "{}");
  assert.throws(() => campPath("camp/providers.json", "read"));
  assert.throws(() => outsideFile(join(camp, "camp", "providers.json")), /off limits/);
  for (const path of [join(away, "gone.bin"), shut, join(folder, ".env"), join(camp, "camp", "providers.json")]) {
    const { content, attached } = buildRequest("Read this", [{ kind: "file", name: "x", path }]);
    assert.deepEqual(attached, []);
    assert.equal(content, "Read this");
  }
});

test("a path outside that was only typed is not an attachment", () => {
  const { attached } = buildRequest(`Read @${big}`);
  assert.deepEqual(attached, []);
});

test("the run it was sent with reads that file, and nothing beside it", async () => {
  const { attached } = buildRequest("Read this", [{ kind: "file", name: "big.bin", path: big }]);
  assert.throws(() => campPath(big, "read"), /outside the outpost's folder/, "no run: no way in");
  await run(attached, () => {
    assert.equal(campPath(big, "read"), big);
    assert.throws(() => campPath(beside, "read"), /outside the outpost's folder/);
    assert.throws(() => campPath(away, "read"), /outside the outpost's folder/);
    assert.throws(() => campPath(dirname(away), "read"), /outside the outpost's folder/);
    assert.throws(() => campPath(big, "write"), /outside the outpost's folder/, "read, never written");
  });
  // A quest the run sends out reads it too; another run doesn't.
  await run(attached, () => withQuest("q1", async () => assert.equal(campPath(big, "read"), big)));
  await run([], () => assert.throws(() => campPath(big, "read"), /outside the outpost's folder/));
});

test("an attached folder opens what's in it, but not its secrets or where a symlink leads out", async () => {
  const { attached } = buildRequest("Look", [{ kind: "folder", name: "site", path: folder }]);
  await run(attached, () => {
    assert.equal(campPath(join(folder, "pages", "home.html"), "read"), join(folder, "pages", "home.html"));
    assert.equal(campPath(folder, "read"), folder);
    assert.throws(() => campPath(join(folder, ".env"), "read"));
    assert.throws(() => campPath(join(folder, "way-out.txt"), "read"));
    assert.throws(() => campPath(beside, "read"));
    assert.throws(() => campPath(join(folder, "pages", "new.html"), "write"));
  });
});

async function* pieces(n: number, size: number) { for (let i = 0; i < n; i++) yield Buffer.alloc(size, 97 + i); }

test("an upload is written as it arrives, under a cleaned name", async () => {
  const r = await saveUploadStream(pieces(3, 1000), { name: "../../sneaky name?.txt" });
  assert.equal(r.size, 3000);
  assert.equal(r.name, "sneaky name_.txt");
  assert.match(r.path, /^camp\/uploads\/[\w-]+\/sneaky name_\.txt$/);
  assert.equal(readFileSync(r.path, "utf8"), "a".repeat(1000) + "b".repeat(1000) + "c".repeat(1000));
  const more = await saveUploadStream(pieces(1, 5), { name: "x.txt", batch: r.batch, relPath: "site/pages/x.txt" });
  assert.equal(more.path, join("camp", "uploads", r.batch, "site", "pages", "x.txt"));
});

test("one over the limit is refused and leaves nothing behind", async () => {
  const first = await saveUploadStream(pieces(1, 5), { name: "ok.txt" });
  await assert.rejects(saveUploadStream(pieces(5, 1000), { name: "huge.bin", batch: first.batch }, 2500), (e: any) => e.tooBig && e.fixable && /is over/.test(e.message));
  assert.deepEqual(readdirSync(dirname(first.path)), ["ok.txt"]);
  assert.ok(!existsSync(join(dirname(first.path), "huge.bin")));
});

// ---------- What @ suggests ----------
// A clock a test holds still, each test a minute on from the last (a kept list from one is old in the next).
let clock = Date.now();
const hold = (t: { mock: { timers: { enable: (o: { apis: ["Date"]; now: number }) => void } } }) => t.mock.timers.enable({ apis: ["Date"], now: clock += 60_000 });
const everything = () => searchFiles("", 1_000_000);

test("@ lookups close together walk the outpost's folder once, and an old list is walked again", (t) => {
  hold(t);
  mkdirSync(join("zebra", "pages"), { recursive: true });
  writeFileSync(join("zebra", "pages", "stripes.tsx"), "x");
  const from = walked.walks;
  assert.deepEqual(searchFiles("stripes"), ["zebra/pages/stripes.tsx"]);
  assert.deepEqual(searchFiles("zebra/pa"), ["zebra/pages/stripes.tsx", "zebra/pages/"]);
  assert.ok(searchFiles("").includes("zebra/"));
  assert.equal(walked.walks - from, 1);
  // A file made since is suggested once the kept list is ten seconds old, not before.
  writeFileSync(join("zebra", "pages", "stripes-two.tsx"), "x");
  t.mock.timers.tick(9_000);
  assert.deepEqual(searchFiles("stripes"), ["zebra/pages/stripes.tsx"]);
  t.mock.timers.tick(1_000);
  assert.deepEqual(searchFiles("stripes"), ["zebra/pages/stripes.tsx", "zebra/pages/stripes-two.tsx"]);
  assert.equal(walked.walks - from, 2);
});

test("what @ never suggested it still doesn't, from a new list or a kept one", (t) => {
  hold(t);
  const put = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "x"); };
  for (const path of ["quokka/notes.md", "quokka/.env", "quokka/.hidden/x.md", "quokka/id_rsa", "quokka/node_modules/pkg/index.js", "camp/providers.json", "camp/runs/r1.json",
    "camp/agents/scout/outputs/report.md", "camp/agents/scout/memory.md", "camp/agents/scout/sessions/s1.json", "camp.bak/providers.json", "camp.bak/wiki/page.md", "camp/uploads/2026-01-01-abc123/photo.png"]) put(path);
  symlinkSync(beside, join("quokka", "way-out.txt")); // (leads out of the outpost's folder)
  const want = ["quokka/", "quokka/notes.md", "camp/agents/scout/outputs/report.md"];
  const never = /\.env|\.hidden|id_rsa|node_modules|providers\.json|camp\/runs|memory\.md|sessions|camp\.bak|way-out|camp\/uploads/;
  const from = walked.walks;
  for (const list of [everything(), everything()]) {
    for (const path of want) assert.ok(list.includes(path), path);
    assert.deepEqual(list.filter((path) => never.test(path)), []);
  }
  assert.equal(walked.walks - from, 1);
  // Uploads are attached with the message they came with: @ is for the project's files.
  assert.deepEqual(searchFiles("photo"), []);
});

test("a linked folder that's removed is gone from @ at once, and so is what led into it", (t) => {
  hold(t);
  const link = addLink(folder, "read", camp);
  symlinkSync(join(folder, "pages", "home.html"), "wombat.html"); // (in the outpost's folder, leading into the linked one)
  assert.ok(searchFiles("links/").includes(`links/${link.name}/`));
  assert.deepEqual(searchFiles("wombat"), ["wombat.html"]);
  removeLink(link.name);
  assert.ok(!searchFiles("links/").includes(`links/${link.name}/`));
  assert.deepEqual(searchFiles("wombat"), []);
});

test("a lookup from inside a run goes by that run, never by a kept list", async (t) => {
  hold(t);
  const from = walked.walks;
  searchFiles("zebra");
  await withExpedition({ id: "x2" }, async () => { searchFiles("zebra"); searchFiles("zebra"); });
  assert.equal(walked.walks - from, 3);
});

test("pictures and PDFs are shown inline only while they fit one request together; the rest are listed to open", () => {
  // Five pictures of 4 MB and a PDF: each within its own limit, 32 MB of base64 between them.
  const dir = join(camp, "shots");
  mkdirSync(dir, { recursive: true });
  const names = ["a.png", "b.png", "c.png", "d.png", "e.png", "f.pdf"];
  for (const n of names) writeFileSync(join(dir, n), Buffer.alloc(4 * 1024 * 1024, n));
  const all = names.map((n) => ({ kind: "file" as const, name: n, path: `shots/${n}` }));
  // (Under the cap as it stands, which only several large PDFs pass, all six are shown.)
  assert.equal((buildRequest("Which of these is the newest design?", all).content as any[]).filter((b) => b.type === "image" || b.type === "document").length, 6);
  const { content, attached } = buildRequest("Which of these is the newest design?", all, 20 * 1024 * 1024);
  assert.equal(attached.length, 6);
  assert.ok(Array.isArray(content));
  const shown = (content as any[]).filter((b) => b.type === "image" || b.type === "document");
  assert.equal(shown.length, 3);
  assert.ok(shown.reduce((n, b) => n + b.source.data.length, 0) <= 20 * 1024 * 1024);
  const text = requestText(content);
  for (const n of ["a.png", "b.png", "c.png"]) assert.match(text, new RegExp(`- Image: shots/${n} \\(4\\.0 MB, shown above\\)`));
  for (const n of ["d.png", "e.png"]) assert.match(text, new RegExp(`- Image: shots/${n} \\(4\\.0 MB; too large to show inline, open with view_file\\)`));
  assert.match(text, /- PDF: shots\/f\.pdf \(4\.0 MB; too large to show inline, open with view_file\)/);
  // One file on its own is shown whatever it weighs, within its own limit.
  writeFileSync(join(dir, "long.pdf"), Buffer.alloc(18 * 1024 * 1024, "p"));
  const one = buildRequest("Read this", [{ kind: "file", name: "long.pdf", path: "shots/long.pdf" }]);
  assert.equal((one.content as any[])[0].type, "document");
  rmSync(dir, { recursive: true, force: true });
});

test("a Slack link typed in a message is said to be a thread, with the tool that reads it, only to someone given Slack's server", async () => {
  const { addProject, updateProject } = await import("../projects/conversations.service.ts");
  const link = "https://quay.slack.com/archives/C01HARB0UR/p1712345678901234";
  const said = (to?: Parameters<typeof buildRequest>[3]) => requestText(buildRequest(`What was decided in ${link}?`, [], undefined, to).content);
  // No Slack server: the link is words like any other, to anyone.
  assert.equal(said(), `What was decided in ${link}?`);
  assert.equal(said({ agent: "scout" }), `What was decided in ${link}?`);
  try {
    writeFileSync(join(camp, "camp/mcp.json"), JSON.stringify({ servers: { slack: { url: "https://mcp.slack.com/mcp", auth: "oauth", agents: ["scout", "scribe"] }, other: { url: "https://mcp.example.com/mcp", agents: ["warden"] } } }));
    // To the lead (nobody named): who has it. To one of them: how. To someone without it: nothing.
    assert.match(said(), /Attachments from the user:\n- Slack message, with the thread under it if it has one, in channel C01HARB0UR \(https:\/\/quay\.slack\.com\/[^)]+\)\. Not a page to fetch: the Scout or the Scribe can read it with the slack connector's slack_read_thread tool: \{channel_id: "C01HARB0UR", message_ts: "1712345678\.901234"\}\./);
    assert.match(said({ agent: "scout" }), /Not a page to fetch: Read it with the slack connector's slack_read_thread tool/);
    assert.equal(said({ agent: "warden" }), `What was decided in ${link}?`);
    // Attached as a link, it's said the same way, not as a page the Scout can fetch.
    const attached = requestText(buildRequest("Read this", [{ kind: "url", name: "a thread", url: link }]).content);
    assert.ok(attached.includes("slack_read_thread") && !attached.includes("web_fetch"), attached);
    // A confidential project that doesn't use the server: its crew has no such tool there, so nothing is said.
    const careful = addProject("Careful with Slack").id;
    updateProject(careful, { settings: { web: "careful" } });
    assert.equal(said({ project: careful }), `What was decided in ${link}?`);
    assert.match(said({ project: "general" }), /slack_read_thread/);
  } finally { rmSync(join(camp, "camp/mcp.json"), { force: true }); }
});
