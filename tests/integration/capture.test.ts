// What the camp keeps about its own runs, to learn from later: which build each ran on, what the
// model was actually sent (the trace), credentials kept out of every record, and an archive in
// place of every delete. The credentials below are made up, and put together from pieces so the
// file itself holds nothing that looks like one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("capture");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads
process.env.OUTPOST_COMMIT = "0123456789ab";

const { redact, redactDeep, redactJson, registerSecret, forgetSecretsForTests } = await import("../../src/utils/redact.ts");
const { archiveText, archiveFile, archiveDir, archiveSize, ARCHIVE_DIR } = await import("../../src/stores/archive.store.ts");
const { startTrace, readTrace, readBlob, saveBlob, skillsDigest, tidyTraces } = await import("../../src/stores/trace.store.ts");
const { appCommit, forgetVersionForTests } = await import("../../src/services/outposts/version.service.ts");
const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { allQuests } = await import("../../src/stores/questlog.store.ts");
const { recordSession, TRANSCRIPTS_KEPT } = await import("../../src/services/memory/memory.service.ts");
const { trimFeed, saveToFeed, FEED_PATH } = await import("../../src/stores/feed.store.ts");
const { pruneSpill, SPILL_DIR } = await import("../../src/stores/spill.store.ts");
const { beforeWrite, CHECKPOINTS_DIR } = await import("../../src/services/run/checkpoints.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const gunzip = (path: string) => gunzipSync(readFileSync(path)).toString("utf8");
const fake = {
  anthropic: "sk-" + "ant-api03-" + "aB3dE5".repeat(8),
  openai: "sk-" + "proj-" + "Qw3rTy".repeat(7),
  github: "gh" + "p_" + "a1B2c3D4e5".repeat(4),
  aws: "AK" + "IA" + "ABCDEFGHIJKLMNOP",
  atlassian: "ATATT" + "3x" + "Ff0".repeat(20),
  jwt: ["ey" + "J" + "a".repeat(14), "ey" + "J" + "b".repeat(14), "c".repeat(14)].join("."),
  bearer: "tok" + "9".repeat(5) + "abcdefghijklmnop",
};

// ---------- redact ----------

test("text in the shape of a credential is replaced, and what's around it stays", () => {
  assert.equal(redact(`key ${fake.anthropic} end`), "key [redacted:anthropic-key] end");
  assert.equal(redact(`OPENAI=${fake.openai}`), "OPENAI=[redacted:api-key]");
  assert.equal(redact(`git push https://x:${fake.github}@github.com/a/b`), "git push https://x:[redacted:github-token]@github.com/a/b");
  assert.equal(redact(`aws ${fake.aws}.`), "aws [redacted:aws-key].");
  assert.equal(redact(fake.atlassian), "[redacted:atlassian-token]");
  assert.equal(redact(`cookie=${fake.jwt};`), "cookie=[redacted:jwt];");
  assert.equal(redact(`Authorization: Bearer ${fake.bearer}`), "Authorization: Bearer [redacted:bearer]");
  assert.equal(redact("postgres://app:hunter2secret@db.internal:5432/main"), "postgres://app:[redacted:password]@db.internal:5432/main");
  const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow" + "Ab12".repeat(20) + "\n-----END RSA PRIVATE KEY-----";
  assert.equal(redact(`before\n${pem}\nafter`), "before\n[redacted:private-key]\nafter");
});

test("ordinary code and prose are left alone: nothing is guessed from a name", () => {
  for (const text of [
    "const token = getToken(session);",
    "The bearer token authentication scheme is described in RFC 6750.",
    "password = os.environ['DB_PASSWORD']",
    "https://example.com/docs/api-keys#rotating",
    "sk-learn and sk-short are not keys",
    "commit 3f2a9c1d0b7e4a41c07 on main",
    "",
  ]) assert.equal(redact(text), text);
});

test("a secret this process knows is taken out wherever it shows up, in a line of JSON too", () => {
  forgetSecretsForTests();
  const plain = "correct-horse-battery", awkward = 'pa"ss\\word-with-quotes';
  registerSecret(plain, "jira-token");
  registerSecret(awkward, "jira-token");
  registerSecret("short", "jira-token"); // too short to be told from an ordinary word: ignored
  assert.equal(redact(`token is ${plain}!`), "token is [redacted:jira-token]!");
  assert.equal(redact("a short word"), "a short word");
  const line = redact(JSON.stringify({ a: plain, b: awkward, c: 'said "hi"', d: fake.github }));
  assert.deepEqual(JSON.parse(line), { a: "[redacted:jira-token]", b: "[redacted:jira-token]", c: 'said "hi"', d: "[redacted:github-token]" });
  assert.deepEqual(redactDeep({ list: [plain, 3, { deep: `x ${plain}` }], [plain]: true }), { list: ["[redacted:jira-token]", 3, { deep: "x [redacted:jira-token]" }], [plain]: true });
});

test("keys in the environment are known without being told, and a path or a URL isn't taken for one", () => {
  forgetSecretsForTests();
  const value = "zQ9" + "x7".repeat(10);
  process.env.SOME_SERVICE_TOKEN = value;
  process.env.SOME_KEY_FILE = "/Users/someone/keys/service-account.json";
  process.env.SOME_TOKEN_URL = "https://auth.example.com/oauth/token";
  try {
    assert.equal(redact(`curl -H "x-token: ${value}"`), 'curl -H "x-token: [redacted:secret]"');
    assert.equal(redact("see /Users/someone/keys/service-account.json"), "see /Users/someone/keys/service-account.json");
    assert.equal(redact("POST https://auth.example.com/oauth/token"), "POST https://auth.example.com/oauth/token");
  } finally {
    delete process.env.SOME_SERVICE_TOKEN; delete process.env.SOME_KEY_FILE; delete process.env.SOME_TOKEN_URL;
    forgetSecretsForTests();
  }
});

test("written as JSON, a thinking block's signature stays exactly as it came", () => {
  const signature = fake.github + "+/" + fake.aws; // what a signature could happen to hold
  const out = JSON.parse(JSON.stringify([
    { type: "thinking", thinking: `the key is ${fake.github}`, signature },
    { type: "redacted_thinking", data: signature },
    { type: "text", text: fake.github, data: fake.github },
  ], redactJson));
  assert.equal(out[0].signature, signature);
  assert.equal(out[0].thinking, "the key is [redacted:github-token]");
  assert.equal(out[1].data, signature);
  assert.deepEqual(out[2], { type: "text", text: "[redacted:github-token]", data: "[redacted:github-token]" });
});

// ---------- archive ----------

test("what's dropped is kept in the archive: text, a file, a folder", () => {
  const first = archiveText("feed", "feed", `{"n":1}\n{"key":"${fake.github}"}\n`, "jsonl", 1_700_000_000_000)!;
  const second = archiveText("feed", "feed", '{"n":2}\n', "jsonl", 1_700_000_000_000)!; // the same millisecond
  assert.match(first, /^camp\/archive\/feed\/feed-2023-11-14T22-13-20-000Z\.jsonl\.gz$/);
  assert.notEqual(second, first);
  assert.equal(gunzip(first), '{"n":1}\n{"key":"[redacted:github-token]"}\n');
  assert.equal(archiveText("feed", "feed", ""), null, "nothing to keep");

  mkdirSync("camp/tmp-a", { recursive: true });
  writeFileSync("camp/tmp-a/out.txt", `line one\ntoken ${fake.anthropic}\n`);
  const filed = archiveFile("spill", "camp/tmp-a/out.txt", "scout/2026-11")!;
  assert.equal(filed, "camp/archive/spill/scout/2026-11/out.txt.gz");
  assert.equal(gunzip(filed), "line one\ntoken [redacted:anthropic-key]\n");
  assert.equal(existsSync("camp/tmp-a/out.txt"), false, "moved, not copied");
  assert.equal(archiveFile("spill", "camp/tmp-a/never-there.txt"), null);

  const bytes = Buffer.concat([Buffer.from([0, 1, 2, 255, 254]), Buffer.from(fake.github)]);
  writeFileSync("camp/tmp-a/picture.bin", bytes);
  assert.deepEqual(gunzipSync(readFileSync(archiveFile("spill", "camp/tmp-a/picture.bin")!)), bytes, "a file that isn't text is kept as it is");

  mkdirSync("camp/tmp-a/run-1");
  writeFileSync("camp/tmp-a/run-1/manifest.json", "{}");
  const moved = archiveDir("checkpoints", "camp/tmp-a/run-1")!;
  assert.equal(moved, "camp/archive/checkpoints/run-1");
  assert.equal(readFileSync(join(moved, "manifest.json"), "utf8"), "{}");
  assert.equal(existsSync("camp/tmp-a/run-1"), false);

  const size = archiveSize();
  assert.equal(size.kinds.feed.files, 2);
  assert.equal(size.kinds.spill.files, 2);
  assert.equal(size.kinds.checkpoints.files, 1);
  assert.equal(size.files, 5);
  assert.ok(size.bytes > 0);
});

// ---------- the trace ----------

test("a trace keeps every message as it was added, what compaction left, each turn and the end", () => {
  const trace = startTrace({ run: "exp1:q1:scout:1", agent: "scout", expedition: "exp1", quest: "q1", model: "model-a", commit: "0123456789ab" });
  let built = 0;
  const parts = () => { built++; return { fixed: "You are the Scout.", moving: "Today is Saturday.", tools: [{ name: "read_file" }] }; };
  const sent = trace.sent("model-a", parts);
  assert.deepEqual(trace.sent("model-a", parts), sent);
  assert.equal(built, 1, "the prompt is put together once per model, not every turn");
  assert.equal(readBlob(sent.prompt), "You are the Scout.");
  assert.equal(readBlob(sent.moving!), "Today is Saturday.");
  assert.deepEqual(JSON.parse(readBlob(sent.tools)!), [{ name: "read_file" }]);

  const picture = "iVBORw0KGgo".repeat(600);
  const m1 = { role: "user", content: "Find the release date" };
  const m2 = { role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: fake.github }, { type: "text", text: `found ${fake.github}` }] };
  const m3 = { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: picture } }] };
  const messages: unknown[] = [m1, m2];
  trace.sync(messages);
  messages.push(m3);
  trace.sync(messages);
  trace.sync(messages); // nothing new: nothing written
  const summary = { role: "user", content: "[Summary of the work so far]" };
  messages.splice(0, messages.length, summary, m3);
  trace.compacted(messages, { before: 9000, after: 400 });
  messages.push({ role: "assistant", content: "It's March 3." });
  trace.sync(messages);
  trace.turn({ turn: 1, model: "model-a", stop: "end_turn", usage: { input: 10, output: 5 }, costUsd: 0.001, ms: 12, ...sent });
  trace.note("carry_on", { text: "keep going" });
  trace.end({ status: "done", turns: 1, costUsd: 0.001 });
  trace.end({ status: "error", turns: 9 }); // ended once: the second is ignored

  assert.match(trace.path!, /^camp\/traces\/\d{4}-\d{2}\/.*_scout_exp1_q1_scout_1\.jsonl\.gz$/);
  assert.equal(existsSync(trace.path!.slice(0, -3)), false, "the working file is gone once it's gzipped");
  const lines = readTrace(trace.path!);
  assert.deepEqual(lines.map((l) => l.type), ["start", "sent", "msg", "msg", "msg", "compact", "msg", "turn", "note", "end"]);
  assert.equal(lines[0].commit, "0123456789ab");
  assert.deepEqual(lines[2].message, m1);
  assert.equal(lines[3].message.content[0].signature, fake.github, "a signature is kept exactly");
  assert.equal(lines[3].message.content[1].text, "found [redacted:github-token]");
  assert.match(lines[4].message.content[0].source.data, /^\[6,600 base64 characters left out\]$/);
  assert.deepEqual([lines[5].before, lines[5].after, lines[5].messages.length], [9000, 400, 2]);
  assert.deepEqual([lines[6].i, lines[6].message.content], [2, "It's March 3."]);
  assert.deepEqual([lines[7].stop, lines[7].prompt, lines[7].usage], ["end_turn", sent.prompt, { input: 10, output: 5 }]);
  assert.deepEqual([lines[9].status, lines[9].turns], ["done", 1]);
});

test("a run that never ended leaves a trace that can still be read, and is gzipped a day later", () => {
  const trace = startTrace({ run: "exp2:-:scribe:2", agent: "scribe", model: "model-a" });
  trace.sync([{ role: "user", content: "Write the notes" }]);
  assert.equal(existsSync(trace.path!), false);
  assert.deepEqual(readTrace(trace.path!).map((l) => l.type), ["start", "msg"]);
  assert.equal(tidyTraces(), 0, "still fresh: a run may be going in it");
  assert.equal(tidyTraces(Date.now() + 2 * 86_400_000), 1);
  assert.equal(existsSync(trace.path!), true);
  assert.deepEqual(readTrace(trace.path!).map((l) => l.type), ["start", "msg"]);
});

test("tracing can be turned off, a prompt is stored once, and the skills hash follows the files", () => {
  process.env.OUTPOST_TRACE = "off";
  try {
    const off = startTrace({ run: "x", agent: "scout", model: "m" });
    assert.equal(off.path, undefined);
    off.sync([{ role: "user", content: "hi" }]);
    off.end({ status: "done", turns: 0 });
    assert.deepEqual(off.sent("m", () => { throw new Error("never asked for"); }), { prompt: "", tools: "" });
  } finally { delete process.env.OUTPOST_TRACE; }

  const hash = saveBlob(`prompt with ${fake.anthropic}`);
  assert.equal(saveBlob(`prompt with ${fake.anthropic}`), hash);
  assert.equal(readBlob(hash), "prompt with [redacted:anthropic-key]");
  assert.equal(readBlob("0000000000000000"), null);

  mkdirSync("camp/tmp-skills/one", { recursive: true });
  assert.equal(skillsDigest(["camp/tmp-skills"]), undefined, "no skills: no hash");
  writeFileSync("camp/tmp-skills/one/SKILL.md", "# One\nDo it this way.");
  const before = skillsDigest(["camp/tmp-skills"]);
  assert.match(before!, /^[0-9a-f]{16}$/);
  assert.equal(skillsDigest(["camp/tmp-skills"]), before);
  writeFileSync("camp/tmp-skills/one/SKILL.md", "# One\nDo it that way, now.");
  assert.notEqual(skillsDigest(["camp/tmp-skills"]), before);
});

// ---------- the build ----------

test("the build is the commit of the app's own code", () => {
  assert.equal(appCommit(), "0123456789ab");
  delete process.env.OUTPOST_COMMIT;
  forgetVersionForTests();
  try {
    // (This checkout's own commit, "+<hash>" with uncommitted edits; the package version for a copy without git.)
    assert.match(appCommit()!, /^[0-9a-f]{12}(\+[0-9a-f]{6})?$|^v\d/);
  } finally { process.env.OUTPOST_COMMIT = "0123456789ab"; forgetVersionForTests(); }
});

// ---------- a whole run ----------

test("a run's records say what it ran on, its trace holds what the model was sent, and no credential is kept", async () => {
  forgetSecretsForTests();
  script = () => ({ text: `REPORT: It's March 3. (The deploy token was ${fake.github}.)`, usage: { input_tokens: 120, output_tokens: 30 } });
  const events: any[] = [];
  const off = onEvent((e) => events.push(e));
  const r = await runDirect("scout", "Find the release date");
  off();
  assert.equal(r?.status, "done");
  assert.equal(events.find((e) => e.type === "expedition_start").commit, "0123456789ab");

  const q = allQuests().at(-1)!;
  assert.equal(q.commit, "0123456789ab");
  assert.match(q.run!, /:scout:/);
  assert.match(q.prompt!, /^[0-9a-f]{16}$/);
  assert.match(q.tools!, /^[0-9a-f]{16}$/);
  assert.match(q.skills!, /^[0-9a-f]{16}$/);
  assert.ok(!q.result.includes(fake.github) && q.result.includes("[redacted:github-token]"));

  const lines = readTrace(q.trace!);
  const types = lines.map((l) => l.type);
  assert.deepEqual([types[0], types.at(-1)], ["start", "end"]);
  assert.deepEqual([lines[0].run, lines[0].agent, lines[0].commit, lines[0].source], [q.run, "scout", "0123456789ab", "direct"]);
  const sent = lines.find((l) => l.type === "sent");
  assert.equal(sent.prompt, q.prompt);
  assert.match(readBlob(sent.prompt)!, /You are the Scout/);
  assert.ok(JSON.parse(readBlob(sent.tools)!).some((t: any) => typeof t.name === "string"), "the tool definitions, as sent");
  assert.equal(JSON.stringify(api.seen.at(-1)!.body.system[0].text), JSON.stringify(readBlob(sent.prompt)), "the stored prompt is the one the API was sent");
  const msgs = lines.filter((l) => l.type === "msg").map((l) => l.message);
  assert.equal(msgs[0].role, "user");
  assert.match(JSON.stringify(msgs[0].content), /Find the release date/);
  assert.match(JSON.stringify(msgs.at(-1)), /\[redacted:github-token\]/);
  const turn = lines.find((l) => l.type === "turn");
  assert.deepEqual([turn.turn, turn.stop, turn.usage.input, turn.usage.output, turn.prompt], [1, "end_turn", 120, 30, q.prompt]);
  assert.deepEqual([lines.at(-1).status, lines.at(-1).turns], ["done", 1]);
  assert.ok(!gunzip(q.trace!).includes(fake.github));

  const session = JSON.parse(readFileSync(q.session!, "utf8"));
  assert.deepEqual([session.run, session.commit, session.prompt, session.tools, session.trace], [q.run, q.commit, q.prompt, q.tools, q.trace]);
  assert.ok(session.expedition && session.model);
  assert.ok(!readFileSync(q.session!, "utf8").includes(fake.github));
});

// ---------- nothing is deleted ----------

test("the feed's older half goes to the archive, with any credential in it taken out", () => {
  for (let i = 1; i <= 40; i++) saveToFeed({ type: "notice", who: "Camp", emoji: "🏕️", depth: 0, text: `line ${i} ${i === 3 ? fake.github : ""} ${"x".repeat(200)}`, seq: i, time: "" } as any);
  const had = new Set(readdirSync(join(ARCHIVE_DIR, "feed")));
  assert.equal(trimFeed(2000), true);
  assert.deepEqual(readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).seq), Array.from({ length: 20 }, (_, i) => i + 21));
  const [filed] = readdirSync(join(ARCHIVE_DIR, "feed")).filter((f) => !had.has(f));
  const older = gunzip(join(ARCHIVE_DIR, "feed", filed)).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(older.map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.match(older[2].text, /^line 3 \[redacted:github-token\]/);
});

test("long tool output past its keeping time is archived, not removed", () => {
  mkdirSync(SPILL_DIR, { recursive: true });
  writeFileSync(join(SPILL_DIR, "scout-old.txt"), "a very long listing\n");
  writeFileSync(join(SPILL_DIR, "scout-new.txt"), "still in use\n");
  const longAgo = new Date(Date.now() - 30 * 86_400_000);
  utimesSync(join(SPILL_DIR, "scout-old.txt"), longAgo, longAgo);
  assert.equal(pruneSpill().files, 1);
  assert.deepEqual(readdirSync(SPILL_DIR), ["scout-new.txt"]);
  assert.equal(gunzip(join(ARCHIVE_DIR, "spill", "scout-old.txt.gz")), "a very long listing\n");
});

test("a crew member's transcripts past the newest few hundred go to the archive", () => {
  const total = TRANSCRIPTS_KEPT + 25;
  for (let i = 0; i < total; i++) recordSession("warden", { source: "brief", task: `Review round ${i}`, result: "Looked fine.", status: "done", messages: [], meta: { run: `e${i}:-:warden:1`, commit: "0123456789ab" } });
  const live = readdirSync("camp/agents/warden/sessions").filter((f) => f.endsWith(".json"));
  const filed = readdirSync(join(ARCHIVE_DIR, "sessions", "warden"));
  assert.ok(filed.length >= 20, `${filed.length} archived`);
  assert.equal(live.length + filed.length, total, "every transcript is in one place or the other");
  assert.ok(live.length <= TRANSCRIPTS_KEPT + 20);
  // (Transcripts written in the same millisecond sort by a random suffix, so "the oldest" is only roughly round 0.)
  const oldest = JSON.parse(gunzip(join(ARCHIVE_DIR, "sessions", "warden", filed.sort()[0])));
  const round = Number(/^Review round (\d+)$/.exec(oldest.task)?.[1]);
  assert.ok(round < 60, `an early round was archived (round ${round})`);
  assert.deepEqual([oldest.run, oldest.commit, oldest.result], [`e${round}:-:warden:1`, "0123456789ab", "Looked fine."]);
  const index = readFileSync("camp/agents/warden/sessions/index.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual([index[0].run, index[0].commit], ["e0:-:warden:1", "0123456789ab"]);
});

test("a run's checkpoint past the newest sixty is moved to the archive with the files as they were", async () => {
  mkdirSync("camp/tmp-a", { recursive: true });
  writeFileSync("camp/tmp-a/notes.md", "as it was\n");
  const abs = join(process.cwd(), "camp/tmp-a/notes.md");
  for (let i = 0; i < 63; i++) await withExpedition({ id: `cp-${String(i).padStart(2, "0")}`, project: "general", scope: [] }, async () => { beforeWrite(abs, "camp/tmp-a/notes.md"); });
  const live = readdirSync(CHECKPOINTS_DIR).filter((d) => d.startsWith("cp-"));
  const filed = readdirSync(join(ARCHIVE_DIR, "checkpoints")).filter((d) => d.startsWith("cp-"));
  assert.ok(filed.length >= 1, "the oldest made way");
  assert.equal(live.length + filed.length, 63);
  const kept = join(ARCHIVE_DIR, "checkpoints", filed[0]);
  const manifest = JSON.parse(readFileSync(join(kept, "manifest.json"), "utf8"));
  assert.equal(manifest.files[0].path, "camp/tmp-a/notes.md");
  assert.equal(readFileSync(join(kept, manifest.files[0].blob), "utf8"), "as it was\n");
});
