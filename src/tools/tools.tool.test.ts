// Coding tools and attachments.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("tools");
writeFileSync(".env", "SECRET_TOKEN=do-not-leak-123\n");
mkdirSync("src", { recursive: true });
writeFileSync("src/sample.ts", 'export function greet(name: string) {\n  return "hello " + name;\n}\n');
const { editFileFor, grepFor, globFor, listDirFor, globToRegex } = await import("./codetools.tool.ts");
const { saveUpload, buildRequest, findFileRefs } = await import("../services/run/attachments.service.ts");
const { rl, envHint } = await import("./tools.tool.ts");
after(() => rl.close());

const edit = editFileFor("artificer").run!;
const grep = grepFor("artificer").run!;
const glob = globFor("artificer").run!;
const ls = listDirFor("artificer").run!;

test("edit_file: replaces exact text once", async () => {
  assert.match(String(await edit({ path: "src/sample.ts", old_string: '"hello " + name', new_string: "`hi, ${name}`" })), /^Edited/);
  assert.ok(readFileSync("src/sample.ts", "utf8").includes("`hi, ${name}`"));
});

test("edit_file: refuses missing or ambiguous text, and read-only folders", async () => {
  assert.match(String(await edit({ path: "src/sample.ts", old_string: "nope", new_string: "x" })), /wasn't found/);
  assert.match(String(await edit({ path: "src/sample.ts", old_string: "e", new_string: "E" })), /appears \d+ times/);
  await assert.rejects(() => edit({ path: "skills/scribe/house-style/SKILL.md", old_string: "a", new_string: "b" }) as Promise<unknown>, /read-only/);
});

test("grep, glob, list_dir: find things, never .env", async () => {
  assert.match(String(await grep({ pattern: "greet", path: "src" })), /src\/sample\.ts:1:/);
  assert.doesNotMatch(String(await grep({ pattern: "do-not-leak" })), /do-not-leak-123/);
  assert.match(String(await glob({ pattern: "src/**/*.ts" })), /src\/sample\.ts/);
  const tree = String(await ls({ path: "." }));
  assert.ok(!tree.includes(".env") && !tree.includes("node_modules"));
});

test("globToRegex: **, *, and {a,b}", () => {
  assert.ok(globToRegex("src/**/*.ts").test("src/a/b/c.ts"));
  assert.ok(globToRegex("src/**/*.ts").test("src/c.ts"));
  assert.ok(!globToRegex("src/*.ts").test("src/a/c.ts"));
  assert.ok(globToRegex("**/*.{md,txt}").test("docs/x.txt"));
});

test("uploads: kept inside camp/uploads, whatever the name", () => {
  const data = Buffer.from("hi").toString("base64");
  const folder = saveUpload({ name: "a.md", data, relPath: "proj/docs/a.md" });
  assert.match(folder.path, /^camp\/uploads\/[\w-]+\/proj\/docs\/a\.md$/);
  const sneaky = saveUpload({ name: "x", data, relPath: "../../../.env", batch: "../../etc" });
  assert.match(sneaky.path, /^camp\/uploads\/[\w-]+\/env$/);
  assert.ok(existsSync(sneaky.path));
});

test("attachments: images become image blocks; secrets and bad links are dropped", () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082", "hex");
  const img = saveUpload({ name: "dot.png", data: png.toString("base64") });
  const { content, attached } = buildRequest("look at these", [
    { kind: "file", name: "dot.png", path: img.path },
    { kind: "file", name: "secrets", path: ".env" },
    { kind: "url", name: "bad", url: "javascript:alert(1)" },
    { kind: "url", name: "ok", url: "https://example.com" },
  ]);
  assert.equal(attached.length, 2);
  assert.ok(Array.isArray(content));
  assert.equal((content as any[]).filter((b) => b.type === "image").length, 1);
  assert.match((content as any[]).at(-1).text, /https:\/\/example\.com/);
});

test("@path references attach project files; @crew names don't", () => {
  const refs = findFileRefs("@scout compare @src/sample.ts with the docs");
  assert.deepEqual(refs.map((r) => r.path), ["src/sample.ts"]);
});

test("bash: a command you decline, whose card the closing takes down, or that nobody is there to approve is on record as not run, and asked for again on the pick-up", async () => {
  const { refusedThenPickedUp, REFUSALS } = await import("../../tests/helpers/refusals.ts");
  const { bashFor } = await import("./tools.tool.ts");
  // unsandboxed: it waits on its card wherever the sandbox could have run it.
  for (const how of REFUSALS) {
    await refusedThenPickedUp({ tool: bashFor("artificer"), input: { command: "touch refused-made.txt", unsandboxed: true }, how,
      card: (q) => q.kind === "shell", didNothing: () => assert.equal(existsSync("refused-made.txt"), false) });
  }
});

test("bash: a command your rules don't allow is on record as not run", async () => {
  const { setShellLists } = await import("../services/outposts/settings.service.ts");
  const { OpJournal, journaled, OPS_DIR } = await import("../services/run/oplog.service.ts");
  const { bashFor } = await import("./tools.tool.ts");
  setShellLists({ deny: ["touch denied*"] });
  try {
    const j = new OpJournal("t-denied:artificer", "e1:q1:artificer:1", undefined, "e1");
    j.begin();
    assert.match(String(await journaled(bashFor("artificer"), j, () => {}).run!({ command: "touch denied.txt" })), /rules don't allow/);
    const kinds = readFileSync(`${OPS_DIR}/t-denied_artificer.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
    assert.deepEqual(kinds, ["run_start", "started", "not_run"]);
    j.end();
  } finally { setShellLists({ deny: [] }); }
});

test("bash: a refusal that comes from a .env file's name says so, and what to do instead", () => {
  for (const out of [
    "Exit code 1\nmv: rename .env to x: Operation not permitted",
    "Exit code 1\nmv: cannot move '.env.local' to 'x': Device or resource busy",
    "Exit code 1\nrm: dist/.env.example: Operation not permitted\nrm: dist: Directory not empty",
    "Exit code 1\nnpm error [Error: EPERM: operation not permitted, unlink '/p/node_modules/dep/.env'] {",
  ]) assert.match(envHint(out, "seatbelt"), /^\n\n\[The sandbox keeps files whose name starts with \.env .*rm -rf node_modules and install again.*unsandboxed: true/, out);
  assert.match(envHint("Exit code 1\nError: ENOTEMPTY, Directory not empty: /tmp/t", "seatbelt"), /^\n\n\[If the folder that isn't empty holds a \.env file/);
  assert.doesNotMatch(envHint("Exit code 1\nmv: cannot move '.env' to 'x': Device or resource busy", "bwrap"), /rm -rf|in place/);
  for (const out of ["Exit code 1\nmv: rename a to b: Operation not permitted", "Exit code 1\n.env.example is out of date", "Exit code 1\ncat: x.env: Operation not permitted"])
    assert.equal(envHint(out, "seatbelt"), "", out);
});
