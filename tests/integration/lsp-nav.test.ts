// Navigation through the language servers (C4): symbols and find_references (codetools.tool.ts)
// asking a linked folder's server (lsp.service.ts) when it's on and up, and tree-sitter otherwise,
// saying which answered; the diagnostics tool; gopls and rust-analyzer found and set up safely. Against
// the stand-in server (tests/fixtures/stub-lsp.mjs), and the real ones when they're installed.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

enterSandbox("lspnav");
const lsp = await import("../../src/services/code/lsp.service.ts");
const { addLink, setLinkLsp, findLink } = await import("../../src/services/projects/links.service.ts");
const { symbolsFor, findReferencesFor, diagnosticsFor } = await import("../../src/tools/codetools.tool.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");

const STUB = join(REPO, "tests", "fixtures", "stub-lsp.mjs");
const stubbed = { detect: () => ({ bin: process.execPath, args: [STUB] }), kind: null, quietMs: 40, noNewsMs: 300 } as const;
lsp.setLspSeams(stubbed);
const dirs: string[] = [];
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
after(async () => {
  const pids = lsp.lspProcesses();
  lsp.killLspServersNow();
  for (let i = 0; i < 100 && pids.some(alive); i++) await sleep(20);
  rl.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
afterEach(() => { lsp.stopLspServers(); lsp.setLspSeams(stubbed); });

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
// A linked folder, committed, with its language servers on (unless lspOn is false).
function linked(files: Record<string, string>, lspOn = true) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "lspnav-")));
  dirs.push(dir);
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  const link = addLink(dir, "write");
  if (lspOn) setLinkLsp(link.name, { on: true, withoutSandbox: true });
  return { name: link.name, dir, at: (f: string) => join(dir, f) };
}

const APP = {
  "tsconfig.json": "{}",
  "a.ts": 'export function greet(name: string) {\n  return "hi " + name;\n}\n',
  "b.ts": 'import { greet } from "./a";\nexport const one = greet("x");\n',
  "c.ts": 'import { greet as hello } from "./a";\nexport const two = hello("y");\n',
};

const symbols = symbolsFor("artificer").run!;
const refs = findReferencesFor("artificer").run!;
const diagnostics = diagnosticsFor("warden").run!;

test("find_references: by type when the folder's server is up, aliases included, and it says so", async () => {
  const { name } = linked(APP);
  const out = String(await refs({ name: "greet", path: `links/${name}` }));
  assert.match(out, /found by type, by the TypeScript language server/);
  assert.match(out, new RegExp(`^links/${name}/a\\.ts:1 \\[function\\] export function greet\\(name: string\\).*— \\(stub\\) greet:`, "m"));
  assert.match(out, new RegExp(`^links/${name}/b\\.ts:2 \\[use\\]`, "m"));
  // The use under another name, which by name misses.
  assert.match(out, new RegExp(`^links/${name}/c\\.ts:2 \\[use\\] export const two = hello`, "m"));
  // path narrows the uses (the definition, outside it, is still the one followed).
  const narrow = String(await refs({ name: "greet", path: `links/${name}/c.ts` }));
  assert.match(narrow, /found by type/);
  assert.doesNotMatch(narrow, /b\.ts/);
  assert.match(narrow, /c\.ts:2 \[use\]/);
});

test("symbols: each definition with its type from the server", async () => {
  const { name } = linked(APP);
  const out = String(await symbols({ query: "greet", path: `links/${name}` }));
  assert.match(out, new RegExp(`^links/${name}/a\\.ts:1 \\[function\\] .*— \\(stub\\) greet: export function greet`, "m"));
  assert.match(out, /\(types from the TypeScript language server\)/);
});

test("by name when the server isn't there: off for the folder, not installed, or no navigation", async () => {
  const off = linked(APP, false);
  const plain = String(await refs({ name: "greet", path: `links/${off.name}` }));
  assert.match(plain, /found by name, not by type/);
  assert.doesNotMatch(plain, /Not by type/);
  assert.doesNotMatch(String(await symbols({ query: "greet", path: `links/${off.name}` })), /types from/);
  assert.deepEqual(lsp.lspServers(), []);

  lsp.setLspSeams({ ...stubbed, detect: () => null });
  const none = linked(APP);
  const missing = String(await refs({ name: "greet", path: `links/${none.name}` }));
  assert.match(missing, /found by name, not by type/);
  assert.match(missing, /Not by type: there's no TypeScript language server/);
  assert.match(missing, /b\.ts:2/); // (still answered, from the index)

  lsp.setLspSeams(stubbed);
  process.env.STUB_LSP_NO_NAV = "1";
  try {
    const bare = linked(APP);
    assert.match(String(await refs({ name: "greet", path: `links/${bare.name}` })), /found by name[\s\S]*Not by type: the TypeScript language server doesn't answer references/);
  } finally { delete process.env.STUB_LSP_NO_NAV; }
});

test("the 200-hit cap and the read boundaries hold for answers by type", async () => {
  const many = Array.from({ length: 250 }, (_, i) => `export const v${i} = ping();`).join("\n");
  const { name } = linked({ "tsconfig.json": "{}", "p.ts": "export function ping() { return 1; }\n", "many.ts": `import { ping } from "./p";\n${many}\n`, ".env": "ping()\n" });
  const out = String(await refs({ name: "ping", path: `links/${name}` }));
  assert.match(out, /found by type/);
  assert.equal(out.split("\n").filter((l) => /^links\/\S+:\d+ \[/.test(l)).length, 200);
  assert.match(out, /…\(\d+ more uses; narrow it with path\)/);
  assert.doesNotMatch(out, /\.env/);
});

test("diagnostics: a file's errors, a folder's changed files and their importers, and when it can't", async () => {
  const { name, at } = linked({ ...APP, "d.ts": "export const fine = 1;\n" });
  const file = String(await diagnostics({ path: `links/${name}/b.ts` }));
  assert.match(file, /^No errors from the TypeScript language server in links\/.+\/b\.ts\./);
  writeFileSync(at("b.ts"), 'import { greet } from "./a";\nexport const one = greet("x"); // ERR(Expected 2 arguments)\n');
  writeFileSync(at("a.ts"), APP["a.ts"] + "// BREAK(greet changed)\n");
  const all = String(await diagnostics({ path: `links/${name}` }));
  assert.match(all, /^3 errors from the TypeScript language server in 2 files changed since the last commit in links\/\S+ and 1 that imports them:/);
  assert.match(all, new RegExp(`^links/${name}/b\\.ts:2:\\d+: Expected 2 arguments \\(TS1000\\)`, "m"));
  assert.match(all, new RegExp(`^links/${name}/c\\.ts:1:1: greet changed`, "m")); // an importer that wasn't changed
  assert.doesNotMatch(all, /d\.ts/);

  const off = linked(APP, false);
  assert.match(String(await diagnostics({ path: `links/${off.name}/a.ts` })), /Language servers are off for links\//);
  assert.match(String(await diagnostics({ path: "." })), /works in a linked folder/);
  assert.match(String(await diagnostics({ path: `links/${off.name}/tsconfig.json` })), /Language servers are off/);
  assert.match(String(await diagnostics({ path: `links/${name}/tsconfig.json` })), /diagnostics covers TypeScript\/JavaScript, Python, Go, Rust/);
  const clean = linked(APP);
  assert.match(String(await diagnostics({ path: `links/${clean.name}` })), /Nothing in links\/\S+ .* has changed since the last commit/);
  await assert.rejects(async () => diagnostics({ path: `links/${name}/.env` }));
});

test("rust-analyzer: started with build scripts, proc macros and cargo check off, and told so again when it asks", async () => {
  assert.deepEqual(lsp.serverInit("rust"), lsp.RUST_ANALYZER_SETTINGS);
  const log = join(dirs[0], "..", `rust-${process.pid}.log`);
  dirs.push(log);
  process.env.STUB_LSP_LOG = log;
  process.env.STUB_LSP_ASK_CONFIG = "rust-analyzer";
  try {
    const { name, at } = linked({ "Cargo.toml": '[package]\nname = "x"\n', "src/main.rs": "fn main() {}\n" });
    lsp.lspWarm(findLink(name)!, [at("src/main.rs")]);
    assert.deepEqual(lsp.lspServers().map((s) => s.lang), ["rust"]);
    let lines: string[] = [];
    for (let i = 0; i < 150 && !lines.some((l) => l.startsWith("config ")); i++) { await sleep(20); try { lines = readFileSync(log, "utf8").split("\n"); } catch { /* not yet */ } }
    const init = JSON.parse(lines.find((l) => l.startsWith("init "))!.slice(5));
    const config = JSON.parse(lines.find((l) => l.startsWith("config "))!.slice(7));
    for (const sent of [init, config[0]]) {
      assert.equal(sent.cargo.buildScripts.enable, false);
      assert.equal(sent.procMacro.enable, false);
      assert.equal(sent.checkOnSave, false);
    }
  } finally { delete process.env.STUB_LSP_LOG; delete process.env.STUB_LSP_ASK_CONFIG; }
});

test("gopls and rust-analyzer are found on PATH or in the toolchain's bin folder, never fetched", () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "lspbins-")));
  dirs.push(home);
  const tool = (dir: string, bin: string) => { mkdirSync(dir, { recursive: true }); const p = join(dir, process.platform === "win32" ? `${bin}.exe` : bin); writeFileSync(p, ""); chmodSync(p, 0o755); return p; };
  const gopls = tool(join(home, "go", "bin"), "gopls");
  const ra = tool(join(home, "cargo", "bin"), "rust-analyzer");
  const was = { PATH: process.env.PATH, GOPATH: process.env.GOPATH, CARGO_HOME: process.env.CARGO_HOME };
  const nowhere = linked({ "go.mod": "module x\n" }, false);
  lsp.setLspSeams({ kind: null });
  try {
    process.env.PATH = join(home, "empty");
    process.env.GOPATH = join(home, "go");
    process.env.CARGO_HOME = join(home, "cargo");
    assert.deepEqual(lsp.findServer("go", nowhere.dir), { bin: gopls, args: [] });
    assert.deepEqual(lsp.findServer("rust", nowhere.dir), { bin: ra, args: [] });
    process.env.PATH = join(home, "go", "bin");
    const found = lsp.serversFound(findLink(nowhere.name)!);
    assert.equal(found.go, process.platform === "win32" ? "gopls.exe" : "gopls");
    assert.equal(found.rust, process.platform === "win32" ? "rust-analyzer.exe" : "rust-analyzer");
    assert.equal(lsp.langOf("main.go"), "go");
    assert.equal(lsp.langOf("lib.rs"), "rust");
  } finally {
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// The real servers, when they're installed: references by type through an alias.
const REAL: { lang: "go" | "python"; files: Record<string, string>; name: string; alias: RegExp }[] = [
  {
    lang: "go", name: "Greet", alias: /b\.go:\d+ \[use\]/,
    files: { "go.mod": "module example.com/x\n\ngo 1.21\n", "a.go": "package x\n\nfunc Greet(n string) string { return n }\n", "b.go": "package x\n\nvar hello = Greet\n\nfunc Use() string { return hello(\"a\") + Greet(\"b\") }\n" },
  },
  {
    lang: "python", name: "greet", alias: /b\.py:\d+ \[use\]/,
    files: { "pyproject.toml": "", "a.py": "def greet(n):\n    return n\n", "b.py": "from a import greet as hello\n\nhello('x')\n" },
  },
];
for (const c of REAL) {
  lsp.setLspSeams({});
  const found = lsp.findServer(c.lang, REPO);
  lsp.setLspSeams(stubbed);
  test(`the real ${c.lang} server: references by type`, { skip: !found && `no ${c.lang} language server installed`, timeout: 60_000 }, async () => {
    lsp.setLspSeams({ detect: () => found, kind: null });
    const { name } = linked(c.files);
    let out = "";
    for (let i = 0; i < 10 && !/found by type/.test(out); i++) { out = String(await refs({ name: c.name, path: `links/${name}` })); if (!/found by type/.test(out)) await sleep(1_000); }
    assert.match(out, /found by type/);
    assert.match(out, c.alias);
  });
}

test("diagnostics with base: a committed branch's changes, which the uncommitted view misses", async () => {
  const { name, dir, at } = linked(APP);
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: dir, encoding: "utf8" }).trim();
  git(dir, "switch", "-q", "-c", "feature");
  writeFileSync(at("b.ts"), 'import { greet } from "./a";\nexport const one = greet("x"); // ERR(Expected 2 arguments)\n');
  git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "break b");
  assert.match(String(await diagnostics({ path: `links/${name}` })), /has changed since the last commit\. .*or a base branch/);
  const out = String(await diagnostics({ path: `links/${name}`, base: branch }));
  assert.match(out, new RegExp(`^1 error from the TypeScript language server in 1 file changed since ${branch} \\([0-9a-f]{8}\\) in links/`));
  assert.match(out, /b\.ts:2:\d+: Expected 2 arguments/);
  assert.match(String(await diagnostics({ path: `links/${name}`, base: "-p" })), /base: "-p" isn't a branch/);
});
