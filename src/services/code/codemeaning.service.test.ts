// Search by meaning in code (C5): the line each definition is embedded as, embedding only what
// changed, the switch, and the repo map finding a definition the task describes but doesn't name.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("codemeaning");
process.env.CAMP_CODE_INDEX = "memory";
const C = await import("./codemeaning.service.ts");
const M = await import("./repomap.service.ts");
const { setEmbedder } = await import("../memory/embedder.service.ts");
const { openCodeVectors, resetCodeVectors } = await import("../../stores/codevectors.store.ts");
const { resetCodeTags } = await import("../../stores/codetags.store.ts");
const { cleanSettings } = await import("../projects/conversations.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
afterEach(() => { setEmbedder(undefined); resetCodeVectors(); C.resetCodeMeaning(); });
after(() => { resetCodeTags(); rl.close(); });

// A stand-in for the model that knows one thing: lifting, raising, caps, quotas and limits are
// alike. Every other word only fills a dimension of its own, so texts without those words are near nothing.
const ALIKE = /^(lift|raise|cap|quota|limit|ceiling)/;
function standIn(seen?: string[]) {
  return async (texts: string[]) => texts.map((t) => {
    seen?.push(t);
    const v = new Float32Array(64);
    v[63] = 0.2;
    for (const w of C.spaced(t).split(/[^a-z]+/).filter(Boolean)) {
      if (ALIKE.test(w)) v[0] += 1;
      else v[1 + ([...w].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 60)] += 0.3;
    }
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  });
}

function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "codemeaning-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, encoding: "utf8" });
  const write = (fs: Record<string, string>) => { for (const [p, t] of Object.entries(fs)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); } };
  write(files);
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "one");
  return { root, git, write, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("each definition is one line: kind, name and its words, signature, first doc line", () => {
  const ts = ["/**", " * Rate and size limits on media: raise one.", " * More here.", " */", "export function raiseMediaLimits(input: number) {", "  return input;", "}"];
  assert.equal(C.defLine({ name: "raiseMediaLimits", kind: "function", line: 5 }, ts),
    "function raiseMediaLimits (raise media limits): export function raiseMediaLimits(input: number) — Rate and size limits on media: raise one.");
  const slashes = ["// Where we keep carts.", "// Second line.", "class CartStore {"];
  assert.equal(C.defLine({ name: "CartStore", kind: "class", line: 3 }, slashes), "class CartStore (cart store): class CartStore — Where we keep carts.");
  const py = ["@cache", "def load_user(id):", '    """Read one user by id.', '    """'];
  assert.equal(C.docLine(py, 2), "Read one user by id.");
  assert.equal(C.defLine({ name: "load_user", kind: "function", line: 2 }, py), "function load_user (load user): def load_user(id): — Read one user by id.");
  assert.equal(C.defLine({ name: "x", kind: "variable", line: 2 }, ["const y = 1;", "const x = 2;"]), "variable x: const x = 2;");
  assert.equal(C.docLine(["#!/usr/bin/env node", "function f() {}"], 2), "", "a shebang isn't a comment");
});

test("only blobs not yet embedded are embedded; blobs gone are dropped", async () => {
  const seen: string[] = [];
  setEmbedder(standIn(seen));
  const r = repo({ "a.ts": "export function one() {}\nexport function two() {}\n", "b.ts": "export function three() {}\n", "c.ts": "export function four() {}\n" });
  try {
    const store = M.storeFor(r.root, "meaning-a");
    let g = await M.graphOf(r.root, store);
    const vectors = openCodeVectors("t1", "", "test");
    const read = (shas: string[]) => Promise.resolve(new Map(shas.map((s) => [s, Buffer.from(r.git("cat-file", "blob", s))])));
    assert.equal(await C.embedFiles(g.files, vectors, read), 4);
    assert.equal(seen.length, 4);
    assert.equal(await C.embedFiles(g.files, vectors, read), 0, "nothing changed: nothing embedded");
    assert.equal(seen.length, 4);

    const oldB = g.files.find((f) => f.path === "b.ts")!.sha;
    r.write({ "b.ts": "export function three() {}\nexport function five() {}\n" });
    rmSync(join(r.root, "c.ts"));
    r.git("add", "-A"); r.git("commit", "-q", "-m", "two");
    g = await M.graphOf(r.root, store);
    seen.length = 0;
    assert.equal(await C.embedFiles(g.files, vectors, read), 2, "b.ts's two definitions, and nothing else");
    assert.deepEqual(seen.map((t) => t.split(/[ :]/)[1]).sort(), ["five", "three"]);
    assert.equal(vectors.has(oldB), false, "the old b.ts is dropped");
    assert.equal(vectors.of(g.files.find((f) => f.path === "a.ts")!.sha).length, 2);
  } finally { r.done(); }
});

test("no model: nothing embedded, and the map goes on without meaning", async () => {
  setEmbedder(null);
  const r = repo({ "a.ts": "export function one() {}\n" });
  try {
    const g = await M.graphOf(r.root, M.storeFor(r.root, "meaning-b"));
    const vectors = openCodeVectors("t2", "", "test");
    assert.equal(await C.embedFiles(g.files, vectors, async () => new Map()), 0);
    assert.equal(await C.nearDefs("anything", g.files, vectors), undefined);
    const map = await M.mapOf(r.root, "anything", 1000, { store: M.storeFor(r.root, "meaning-b"), meaning: true });
    assert.match(map.text, /one/);
  } finally { r.done(); }
});

test("the switch is off unless CAMP_CODE_MEANING or the project turns it on", () => {
  const was = process.env.CAMP_CODE_MEANING;
  try {
    delete process.env.CAMP_CODE_MEANING;
    assert.equal(C.codeMeaningOn(), false);
    process.env.CAMP_CODE_MEANING = "on";
    assert.equal(C.codeMeaningOn(), true);
    process.env.CAMP_CODE_MEANING = "off";
    assert.equal(C.codeMeaningOn(), false);
    assert.equal(cleanSettings({ codeMeaning: "on" })?.codeMeaning, "on");
    assert.equal(cleanSettings({ codeMeaning: "yes" })?.codeMeaning, undefined);
  } finally { if (was === undefined) delete process.env.CAMP_CODE_MEANING; else process.env.CAMP_CODE_MEANING = was; }
});

test("with meaning on, a definition the task describes but doesn't name ranks higher", async () => {
  setEmbedder(standIn());
  const files: Record<string, string> = {
    "src/storage/quota.ts": "/** How big a stored file may be: raise the ceiling. */\nexport function raiseQuota(bytes: number) {\n  return bytes;\n}\n",
  };
  // Twelve files whose names share the task's words (media, uploads, nobody), none of them the one.
  for (let k = 0; k < 12; k++) files[`src/media/upload${k}.ts`] = `/** Media uploads, part ${k}. */\nexport function uploadMediaPart${k}(x: number) {\n  return x + ${k};\n}\n`;
  const r = repo(files);
  const task = "Nobody can lift the cap on media uploads above ten megabytes.";
  try {
    const store = M.storeFor(r.root, "meaning-c");
    const at = (text: string) => { const i = text.indexOf("raiseQuota"); return i < 0 ? Infinity : i; };
    const off = await M.mapOf(r.root, task, 2000, { store, meaning: false });
    const on = await M.mapOf(r.root, task, 2000, { store, meaning: true });
    assert.equal(at(off.text), Infinity, "by name alone it isn't shown");
    assert.ok(at(on.text) < Infinity, `by meaning it is:\n${on.text}`);
    assert.ok(on.text.startsWith("src/storage/quota.ts:"), "and it comes first");
  } finally { r.done(); }
});
