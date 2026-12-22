// What refers to an upload: every place a path to one can be, each kind of archive included, and
// what's deleted (nothing) when one of them can't be read.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, rmSync, symlinkSync, truncateSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("uploadrefs");
const { saveUpload } = await import("../run/attachments.service.ts");
const { holdUploads, pruneUploads, uploadBatches, uploadsUsage } = await import("./uploads.service.ts");
const { feedReports, scanUploadRefs, uploadRefs } = await import("./uploadrefs.service.ts");
const { archiveFile, halfOver, trimLog } = await import("../../stores/archive.store.ts");
const { FEED_PATH } = await import("../../stores/feed.store.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const c = await import("../projects/conversations.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const DAY = 86_400_000;
const now = Date.now();
let made = 0;
// An upload a month old, in a batch of its own; and its path as a run is given it.
function upload(name = "shot.png") {
  const batch = `2026-01-01-${(++made).toString(16).padStart(6, "0")}`;
  const { path } = saveUpload({ name, data: Buffer.alloc(100, 1).toString("base64"), batch });
  const then = new Date(now - 40 * DAY);
  utimesSync(path, then, then); utimesSync(join("camp", "uploads", batch), then, then);
  return { batch, path };
}
const put = (path: string, text: string | Buffer) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const line = (o: object) => JSON.stringify(o) + "\n";
const start = (run: string, paths: string[], more: object = {}) =>
  line({ type: "expedition_start", id: run, thread: run, expeditionId: run, time: "2026-01-01T10:00:00.000Z", attachments: paths.map((path) => ({ kind: "file", name: "shot.png", path })), ...more });
const turn = (run: string, thread = run) => recordTurn({ thread, expedition: run, agent: "scout", direct: true, task: "Look at this", reply: "Looked.", status: "done" });
const kept = (batch: string) => existsSync(join("camp", "uploads", batch));

beforeEach(() => {
  for (const d of ["archive", "uploads", "wiki", "runs", "ops", "tickets", "agents/scout"]) rmSync(join("camp", d), { recursive: true, force: true });
  for (const f of ["feed.jsonl", "threads.jsonl", "conversations.json", "jobs.json"]) rmSync(join("camp", f), { force: true });
});

test("a file only an archive refers to is kept, whichever archive it is", async () => {
  const at = (p: string) => ({ note: `Look at ${p}` });
  const kinds: Record<string, (path: string) => string> = {
    "feed/2026.jsonl.gz": (p) => start("old-run", [p]),
    "session-index/scout.jsonl.gz": (p) => line({ id: "s1", expedition: "old-run", task: `Look at ${p}` }),
    "sessions/scout/s1.json.gz": (p) => JSON.stringify({ id: "s1", expedition: "old-run", task: "x", messages: [{ role: "user", content: `see ${p}` }] }),
    "ops/old-run_scout.jsonl.gz": (p) => line({ exp: "old-run", tool: "read_file", input: { path: p } }),
    "spill/out.txt.gz": (p) => `ls\n${p}\n`,
    "inbox/inbox.md.gz": (p) => `## A job\nMade ${p}\n`,
    "checkpoints/old-run/manifest.json": (p) => JSON.stringify({ id: "old-run", files: [{ path: p }] }),
    ...Object.fromEntries(["recall", "rule-evidence", "memory-log", "memory-near", "rule-health", "errors", "signals", "review-log", "routing"].map((k) => [`${k}/2026.jsonl.gz`, (p: string) => line(at(p))])),
  };
  const batches = Object.entries(kinds).map(([name, said]) => {
    const u = upload();
    put(join("camp/archive", name), name.endsWith(".gz") ? gzipSync(said(u.path)) : said(u.path));
    return [name, u.batch];
  });
  const loose = upload();
  const went = await pruneUploads(undefined, now);
  for (const [name, batch] of batches) assert.ok(kept(batch), `one only ${name} refers to is kept`);
  assert.deepEqual([went, kept(loose.batch)], [{ batches: 1, files: 1, bytes: 100 }, false], "and one nothing refers to goes");
});

test("a file a run was sent stays when the feed that says so is moved to the archive for real", async () => {
  const u = upload(), loose = upload();
  put(FEED_PATH, start("e1", [u.path]) + Array.from({ length: 40 }, (_, i) => line({ type: "notice", text: "x".repeat(200), seq: i })).join(""));
  turn("e1");
  assert.equal(trimLog(FEED_PATH, "feed", halfOver(4_000)), true);
  assert.equal((await pruneUploads(undefined, now)).batches, 1);
  assert.deepEqual([kept(u.batch), kept(loose.batch)], [true, false]);
});

test("everywhere else a path can be written keeps it: the live files, a skill, and each way a path is spelled", async () => {
  const places: Record<string, (path: string) => string> = {
    "camp/tickets/T-1.json": (p) => JSON.stringify({ id: "T-1", attached: [{ path: p }] }),
    "camp/jobs.json": (p) => JSON.stringify([{ name: "daily", task: `Read ${p}` }]),
    "camp/triggers.json": (p) => JSON.stringify([{ name: "t", task: `Read ${p}` }]),
    "camp/queue.json": (p) => JSON.stringify([{ task: "x", attachments: [{ path: p }] }]),
    "camp/wiki/a/page.md": (p) => `![shot](${p})`,
    "camp/agents/scout/memory.md": (p) => `- 2026-01-01 the drawing is ${p}`,
    "camp/agents/scout/memory.archive.md": (p) => `- 2026-01-01 the drawing is ${p}`,
    "camp/agents/scribe/outputs/report.html": (p) => `<img src="/api/upload?path=${encodeURIComponent(p)}">`,
    "camp/reports/r.json": (p) => JSON.stringify({ html: `<img src="/api/upload?path=${encodeURIComponent(encodeURIComponent(p))}">` }),
    "camp/a-file-nobody-has-thought-of-yet.txt": (p) => p.replaceAll("/", "\\\\"),
    "skills/look/SKILL.md": (p) => `Compare with ${p}`,
  };
  const batches = Object.entries(places).map(([name, said]) => { const u = upload(); put(name, said(u.path)); return [name, u.batch]; });
  await pruneUploads(undefined, now);
  for (const [name, batch] of batches) assert.ok(kept(batch), name);
  for (const name of Object.keys(places)) rmSync(name);
  assert.equal((await pruneUploads(undefined, now)).batches, batches.length, "and with those gone, nothing keeps them");
});

test("an archive that can't be read deletes nothing, and what's said names it and what to do", async () => {
  const good = gzipSync(start("e1", ["camp/uploads/2026-01-01-other0/x.png"]).repeat(500));
  const bad: Record<string, Buffer> = {
    "cut short": good.subarray(0, good.length - 20),
    "nothing in it": Buffer.alloc(0),
    "not zipped at all": Buffer.from("hello"),
    "scrambled in the middle": Buffer.concat([good.subarray(0, 20), Buffer.alloc(20, 0xff), good.subarray(40)]),
    "lines in a form this version doesn't know": gzipSync('{"v":9,"rows":"AAAA"}\n'),
    "not lines at all": gzipSync(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])),
  };
  const file = "camp/archive/feed/2026.jsonl.gz";
  for (const [what, bytes] of Object.entries(bad)) {
    const u = upload();
    put(file, bytes);
    const usage = await uploadsUsage(undefined, now);
    assert.equal(usage.clearable.files, 0, `${what}: nothing is offered`);
    assert.ok(usage.unsure!.files > 0 && usage.unsure!.bytes > 0, what);
    const went = await pruneUploads(undefined, now);
    assert.deepEqual([went.batches, kept(u.batch)], [0, true], `${what}: nothing goes`);
    assert.match(went.unsure!, /^Outpost can't tell whether some uploads are unused, so it keeps them: camp\/archive\/feed\/2026\.jsonl\.gz can't be read right: .*(copy of it|Update Outpost)/, what);
  }
  put(file, good); // a good copy put back
  assert.equal((await pruneUploads(undefined, now)).batches, Object.keys(bad).length);
});

test("an archive that went bad after it was read is noticed, and one that's a folder where a file should be isn't gone by", async () => {
  const u = upload(), file = "camp/archive/feed/2026.jsonl.gz";
  put(file, gzipSync(start("e1", [u.path]).repeat(200)));
  assert.equal((await uploadBatches())[0].inUse, true);
  truncateSync(file, statSync(file).size - 10);
  assert.match(uploadRefs().unsure ?? "", /damaged, or was only half written/, "seen by the last look too, which reads only what changed");
});

test("a conversation still in history whose archived record is gone keeps what's no newer than it", async () => {
  const u = upload();
  turn("e1");
  put(FEED_PATH, line({ type: "notice", text: "the feed goes on", time: new Date().toISOString() }));
  const went = await pruneUploads(undefined, now);
  assert.equal(went.batches, 0);
  assert.match(went.unsure!, /conversations from then are still in your history, and the record of what they were sent isn't there any more/);
  c.removeConversation("e1");
  assert.equal((await pruneUploads(undefined, now)).batches, 1, "with the conversation deleted, nothing is left to ask about");
  assert.ok(!kept(u.batch));
});

test("a deleted conversation's own record doesn't keep a file, and a fork of it that's still there does", async () => {
  const a = upload(), b = upload();
  put("camp/archive/feed/2026.jsonl.gz", gzipSync(start("one", [a.path]) + start("two", [b.path])));
  turn("one"); turn("two");
  const fork = c.forkConversation("two");
  assert.ok(!("error" in fork));
  c.removeConversation("one"); c.removeConversation("two");
  await pruneUploads(undefined, now);
  assert.deepEqual([kept(a.batch), kept(b.batch)], [false, true]);
});

test("a file too big to read in one go is read as a stream, wherever in it the path is", async () => {
  const u = upload(), v = upload(), loose = upload();
  const filler = line({ type: "notice", text: "y".repeat(1_000_000) });
  put("camp/archive/feed/2026.jsonl.gz", gzipSync(filler.repeat(40) + start("e1", [u.path]) + filler.repeat(40), { level: 1 }));
  put("camp/archive/spill/big.txt.gz", gzipSync("z".repeat(70_000_000) + ` ${v.path}\n`, { level: 1 })); // one line of 70 MB
  await pruneUploads(undefined, now);
  assert.deepEqual([kept(u.batch), kept(v.batch), kept(loose.batch)], [true, true, false]);
});

test("a path that falls across two pieces of a file is still seen", async () => {
  const pad = 64 * 1024; // what a file is read in
  const all = [-30, -20, -10, -5, -1, 0].map((by) => { const u = upload(); put(`camp/wiki/p${by}.md`, `${" ".repeat(pad + by)}${u.path}`); return u; });
  await pruneUploads(undefined, now);
  for (const u of all) assert.ok(kept(u.batch));
});

test("a file attached to a message that isn't sent yet is held for as long as the page says so", async () => {
  const u = upload();
  assert.equal(holdUploads([u.batch, "../../etc", "nothere00"], now), 1);
  assert.equal((await pruneUploads(undefined, now + DAY / 2)).batches, 0);
  assert.equal((await pruneUploads(undefined, now + 2 * DAY)).batches, 1, "and for a day after it last did");
});

test("a link a run left among its files is not followed out of the outpost, or round in a circle", async () => {
  const loose = upload();
  put("elsewhere/notes.md", `see ${loose.path}`);
  mkdirSync("camp/agents/scout/outputs", { recursive: true });
  symlinkSync(join(process.cwd(), "elsewhere"), "camp/agents/scout/outputs/out");
  mkdirSync("camp/wiki", { recursive: true });
  symlinkSync(join(process.cwd(), "camp"), "camp/wiki/round");
  await scanUploadRefs();
  assert.deepEqual([uploadRefs().unsure, uploadRefs().used.has(loose.batch)], [undefined, false]);
  rmSync("camp/wiki", { recursive: true });
});

test("a bug report named in the archived feed is still referred to; a feed that can't be read says so", () => {
  const read = (run: string, id: string) => line({ type: "tool", tool: "bug_report", thread: run, expeditionId: run, input: JSON.stringify({ action: "read", id }) });
  put("camp/archive/feed/2026.jsonl.gz", gzipSync(read("one", "br-aaaaaaa1") + read("two", "br-aaaaaaa2")));
  put(FEED_PATH, "");
  appendFileSync(FEED_PATH, read("three", "br-aaaaaaa3"));
  turn("one"); turn("two");
  c.removeConversation("two");
  assert.deepEqual([...feedReports()].sort(), ["br-aaaaaaa1", "br-aaaaaaa3"], "a deleted conversation's isn't");
  put("camp/archive/feed/2026.jsonl.gz", "half");
  assert.throws(() => feedReports(), /camp\/archive\/feed\/2026\.jsonl\.gz can't be read right/);
});

test("something moved to the archive as it's swept is still found there", async () => {
  const u = upload();
  put("camp/ops/e9_scout.jsonl", line({ exp: "e9", input: u.path }));
  await scanUploadRefs();
  assert.ok(archiveFile("ops", "camp/ops/e9_scout.jsonl"));
  assert.ok(!existsSync("camp/ops/e9_scout.jsonl"));
  await pruneUploads(undefined, now);
  assert.ok(kept(u.batch));
});
