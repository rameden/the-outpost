// Language servers after an edit (lsp.service.ts), against a stand-in server
// (tests/fixtures/stub-lsp.mjs): off unless the folder opts in, refused without a sandbox unless
// allowed, started lazily, stopped when idle, capped, killed at exit; only new errors, in the file
// and its importers; never more than the budget. And, when typescript-language-server is installed,
// the real thing.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("lsp");
const lsp = await import("./lsp.service.ts");
const { listed, setFileListClock } = await import("./filelist.service.ts");
const { sandboxAvailable } = await import("../run/sandbox.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
type Link = import("../projects/links.service.ts").Link;

const STUB = join(REPO, "tests", "fixtures", "stub-lsp.mjs");
const stub = { detect: () => ({ bin: process.execPath, args: [STUB] }), kind: null, quietMs: 40, noNewsMs: 300 } as const;
const dirs: string[] = [];
after(async () => {
  // Stopped ones too, and wait for them.
  const pids = lsp.lspProcesses();
  lsp.killLspServersNow();
  await until(() => pids.every((p) => !alive(p)), 5000);
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
afterEach(() => { lsp.stopLspServers(); lsp.setLspSeams(stub); });
lsp.setLspSeams(stub);

let n = 0;
function folder(files: Record<string, string>, lspSetting: Link["lsp"] | null = { on: true, withoutSandbox: true }): { link: Link; at: (f: string) => string } {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "lsp-")));
  dirs.push(dir);
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  return { link: { name: `app${++n}`, path: dir, access: "write", added: "", ...(lspSetting ? { lsp: lspSetting } : {}) }, at: (f) => join(dir, f) };
}
async function edit(link: Link, file: string, text: string, budgetMs?: number) {
  const e = await lsp.lspBeforeEdit(link, [file]);
  writeFileSync(file, text);
  return (await e?.after([file], budgetMs)) ?? null;
}
const alive = (pid?: number) => { try { process.kill(pid!, 0); return true; } catch { return false; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000) { const by = Date.now() + ms; while (!ok() && Date.now() < by) await sleep(20); return ok(); }

test("off unless the folder opts in: nothing starts", async () => {
  const { link, at } = folder({ "tsconfig.json": "{}", "a.ts": "x\n" }, null);
  assert.equal(lsp.lspOn(link), false);
  assert.equal(await lsp.lspBeforeEdit(link, [at("a.ts")]), null);
  lsp.lspWarm(link, [at("a.ts")]);
  assert.deepEqual(lsp.lspServers(), []);
});

test("an outpost killed outright takes its language servers with it, though one doesn't end on its stdin closing", async () => {
  const { link, at } = folder({ "tsconfig.json": "{}", "a.ts": "x\n" });
  const log = at("stub.log");
  const url = (p: string) => new URL(p, import.meta.url).href;
  const outpost = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    const { enterSandbox } = await import(${JSON.stringify(url("../../../tests/helpers/sandbox.ts"))});
    enterSandbox("lsp-leash");
    const lsp = await import(${JSON.stringify(url("./lsp.service.ts"))});
    lsp.setLspSeams({ detect: () => ({ bin: process.execPath, args: [${JSON.stringify(STUB)}] }), kind: null, quietMs: 40, noNewsMs: 300 });
    const edit = await lsp.lspBeforeEdit(${JSON.stringify(link)}, [${JSON.stringify(at("a.ts"))}]);
    await edit?.after([${JSON.stringify(at("a.ts"))}]);
    console.log("going " + lsp.lspProcesses().join());
    setInterval(() => {}, 1000);`],
  { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, STUB_LSP_LOG: log, STUB_LSP_KEEP_ON_END: "1" } });
  const pids = await new Promise<number[]>((ok, no) => {
    outpost.stdout!.on("data", (d) => { const m = /going ([\d,]*)/.exec(String(d)); if (m) ok(m[1]!.split(",").filter(Boolean).map(Number)); });
    outpost.once("exit", () => no(new Error("the outpost ended first")));
  });
  try {
    assert.ok(pids.length && pids.every(alive), "a server is running");
    outpost.kill("SIGKILL");
    assert.ok(await until(() => !pids.some(alive), 10_000), "none is left once the outpost is gone");
  } finally {
    outpost.kill("SIGKILL");
    for (const pid of pids.filter(alive)) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  }
});

test("the default: on for TypeScript with TypeScript 5 or 6 of its own, opt-in elsewhere; the folder's own setting wins", () => {
  const ts = (typescript: number | null) => ({ tsconfig: true, typescript });
  assert.equal(lsp.lspDecide(undefined, ts(5)), true);
  assert.equal(lsp.lspDecide(undefined, ts(6)), true);
  assert.equal(lsp.lspDecide(undefined, ts(7)), false); // no tsserver
  assert.equal(lsp.lspDecide(undefined, ts(4)), false);
  assert.equal(lsp.lspDecide(undefined, ts(null)), false); // none of its own
  assert.equal(lsp.lspDecide(undefined, { tsconfig: false, typescript: 5 }), false); // not a TypeScript folder (Python, Go, Rust…)
  assert.equal(lsp.lspDecide(undefined, { tsconfig: false, typescript: null }), false);
  assert.equal(lsp.lspDecide({ on: true }, ts(null)), true);
  assert.equal(lsp.lspDecide({ on: true }, { tsconfig: false, typescript: null }), true);
  assert.equal(lsp.lspDecide({ on: false }, ts(5)), false);
  assert.equal(lsp.lspDecide({ on: false }, ts(6)), false);
});

test("the default is read from the folder: its tsconfig.json and node_modules/typescript", () => {
  const pkg = (version: string) => JSON.stringify({ name: "typescript", version });
  assert.deepEqual(lsp.lspFolder(folder({ "tsconfig.json": "{}", "node_modules/typescript/package.json": pkg("5.9.3") }).link.path), { tsconfig: true, typescript: 5 });
  assert.deepEqual(lsp.lspFolder(folder({ "tsconfig.json": "{}", "node_modules/typescript/package.json": pkg("7.0.0-dev.1") }).link.path), { tsconfig: true, typescript: 7 });
  assert.deepEqual(lsp.lspFolder(folder({ "pyproject.toml": "" }).link.path), { tsconfig: false, typescript: null });
  const six = folder({ "tsconfig.json": "{}", "node_modules/typescript/package.json": pkg("6.0.2"), "a.ts": "x\n" }, null);
  assert.equal(lsp.lspOn(six.link), true);
  assert.equal(lsp.lspOn({ ...six.link, lsp: { on: false } }), false);
  assert.equal(lsp.serversFound(six.link).onByDefault, true);
});

test("on by default: nothing starts until a tool call works in the folder, and a refusal isn't told", async () => {
  const { link, at } = folder({ "tsconfig.json": "{}", "node_modules/typescript/package.json": JSON.stringify({ version: "5.4.0" }), "a.ts": "x\n" }, null);
  assert.equal(lsp.lspOn(link), true);
  assert.deepEqual(lsp.lspServers(), []);
  const said: string[] = [];
  lsp.lspWarm(link, [at("a.ts")], (t) => said.push(t)); // no sandbox, and none allowed: refused, quietly
  assert.deepEqual(said, []);
  assert.deepEqual(lsp.lspServers(), []);
  lsp.setLspSeams({ ...stub, kind: "seatbelt" });
  lsp.lspWarm(link, [at("a.ts")]);
  assert.equal(lsp.lspServers().length, 1);
});

test("no sandbox: refused, and said once, unless the folder allows running without it", async () => {
  const { link, at } = folder({ "a.ts": "x\n" }, { on: true });
  const said: string[] = [];
  assert.equal(await lsp.lspBeforeEdit(link, [at("a.ts")], (t) => said.push(t)), null);
  await lsp.lspBeforeEdit(link, [at("a.ts")], (t) => said.push(t));
  assert.equal(said.length, 1);
  assert.match(said[0], /only in the sandbox/);
  assert.deepEqual(lsp.lspServers(), []);
  assert.equal(lsp.lspAllowed({ ...link, lsp: { on: true, withoutSandbox: true } }).ok, true);
  lsp.setLspSeams({ ...stub, kind: "seatbelt" });
  assert.equal(lsp.lspAllowed(link).ok, true); // with one, no need to allow anything
});

test("a server starts on the folder's first tool call, once, per folder and language", async () => {
  const { link, at } = folder({ "tsconfig.json": "{}", "pyproject.toml": "", "a.ts": "x\n" });
  assert.deepEqual(lsp.lspServers(), []);
  lsp.lspWarm(link, [at("a.ts")]);
  assert.deepEqual(lsp.lspServers().map((s) => s.lang), ["typescript"]);
  lsp.lspWarm(link, [at("a.ts")]);
  lsp.lspWarm(link, []); // (by the folder's markers: Python too)
  assert.deepEqual(lsp.lspServers().map((s) => s.lang).sort(), ["python", "typescript"]);
});

test("only errors that weren't there before: not the old ones, not warnings, not ones already told", async () => {
  const { link, at } = folder({ "a.ts": "const a = 1; // ERR(old one)\n" });
  const first = await edit(link, at("a.ts"), "const a = 1; // ERR(old one)\nconst b = 2; // ERR(new one) WARN(just a warning)\n");
  assert.ok(first, "a report");
  assert.equal(first!.count, 1);
  assert.match(first!.text, new RegExp(`links/${link.name}/a\\.ts:2:\\d+: new one`));
  assert.doesNotMatch(first!.text, /old one|just a warning/);
  // The same errors after another edit: the model knows of them now.
  assert.equal(await edit(link, at("a.ts"), "// moved down\nconst a = 1; // ERR(old one)\nconst b = 2; // ERR(new one)\n"), null);
  // A second copy of one is new again.
  const again = await edit(link, at("a.ts"), "const a = 1; // ERR(old one) ERR(old one)\nconst b = 2; // ERR(new one)\n");
  assert.equal(again?.count, 1);
});

test("errors the edit causes in the files that import it", async () => {
  const { link, at } = folder({ "a.ts": "export const a = 1;\n", "src/b.ts": 'import { a } from "../a";\n', "c.ts": "nothing to do with it\n" });
  assert.deepEqual(await lsp.importersOf(at("a.ts"), realpathSync.native(link.path)), [at("src/b.ts")]);
  const said = await edit(link, at("a.ts"), "export const a = 1; // BREAK(a changed under you)\n");
  assert.ok(said);
  assert.match(said!.text, new RegExp(`links/${link.name}/src/b\\.ts:1:1: a changed under you \\(TS2000\\)  \\[imports the edited file\\]`));
});

test("a file the edit makes: all its errors are new", async () => {
  const { link, at } = folder({ "a.ts": "fine\n" });
  const said = await edit(link, at("c.ts"), "ERR(brand new)\n");
  assert.match(said?.text ?? "", /c\.ts:1:1: brand new/);
});

test("never more than ~1.5s: a slow server says nothing, and what it finds later comes with the next edit", async () => {
  process.env.STUB_LSP_DELAY_MS = "600000";
  const slow = folder({ "a.ts": "fine\n" });
  const t0 = Date.now();
  const none = await edit(slow.link, slow.at("a.ts"), "ERR(late)\n");
  const took = Date.now() - t0;
  delete process.env.STUB_LSP_DELAY_MS;
  assert.equal(none, null);
  assert.ok(took >= 1400 && took < 20_000, `took ${took}ms`); // (its work goes on for a minute; a busy machine may be late to say)

  const { link, at } = folder({ "a.ts": "fine\n" });
  await edit(link, at("a.ts"), "fine\n"); // (started)
  assert.equal(await edit(link, at("a.ts"), "ERR(missed)\n", 1), null);
  await lsp.lspDiagnostics(link, [at("a.ts")], 60_000); // (its word on that is in)
  const later = await edit(link, at("a.ts"), "ERR(missed)\n// and more\n", 60_000);
  assert.match(later?.text ?? "", /missed/);
});

test("stopped once idle, and killed", async () => {
  lsp.setLspSeams({ ...stub, idleMs: 400 });
  const { link, at } = folder({ "a.ts": "x\n" });
  lsp.lspWarm(link, [at("a.ts")]);
  const [s] = lsp.lspServers();
  assert.ok(s && alive(s.pid));
  await sleep(150);
  lsp.lspWarm(link, [at("a.ts")]); // (used again: the clock starts over)
  await sleep(300);
  assert.equal(lsp.lspServers().length, 1, "not yet");
  assert.ok(await until(() => lsp.lspServers().length === 0, 2000), "stopped");
  assert.ok(await until(() => !alive(s.pid), 3000), "its process is gone");
});

test("at most so many at once: the one used longest ago makes room", async () => {
  lsp.setLspSeams({ ...stub, max: 2 });
  const fs = [folder({ "tsconfig.json": "{}" }), folder({ "tsconfig.json": "{}" }), folder({ "tsconfig.json": "{}" })];
  for (const f of fs) { lsp.lspWarm(f.link, []); await sleep(5); }
  assert.deepEqual(lsp.lspServers().map((s) => s.root), [fs[1].link.path, fs[2].link.path]);
});

test("a quest's worktree comes down: its servers stop and are waited for, others keep running and keep their place", async () => {
  lsp.setLspSeams({ ...stub, max: 4 });
  const main = folder({ "tsconfig.json": "{}" });
  const tree = folder({ "tsconfig.json": "{}", "src/a.ts": "x\n" });
  lsp.lspWarm(main.link, []);
  lsp.lspWarm(tree.link, []);
  // A server for a folder inside the worktree goes too; one for a folder beside it, named alike, doesn't.
  const inner = { ...tree.link, name: `${tree.link.name}-inner`, path: tree.at("src") };
  const besideLink = { ...tree.link, name: `${tree.link.name}-x`, path: `${tree.link.path}-x` };
  mkdirSync(besideLink.path); dirs.push(besideLink.path);
  writeFileSync(join(besideLink.path, "tsconfig.json"), "{}");
  lsp.lspWarm(inner, [tree.at("src/a.ts")]);
  lsp.lspWarm(besideLink, []);
  assert.ok(await until(() => lsp.lspServers().length === 4 && lsp.lspServers().every((s) => s.up)));
  const by = (root: string) => lsp.lspServers().find((s) => s.root === root);
  const [mainPid, besidePid] = [by(main.link.path)!.pid, by(besideLink.path)!.pid];
  const gone = [by(tree.link.path)!.pid, by(inner.path)!.pid];
  assert.equal(await lsp.stopLspServersFor(tree.link.path), 2);
  assert.ok(gone.every((p) => !alive(p)), "stopped and waited for");
  assert.deepEqual(lsp.lspServers().map((s) => s.root).sort(), [main.link.path, besideLink.path].sort());
  assert.ok(alive(mainPid) && alive(besidePid));
  assert.equal(await lsp.stopLspServersFor(tree.link.path), 0, "nothing left there");
  // The stopped ones no longer count against the cap: with room for three, a new folder starts without the main checkout's making room.
  lsp.setLspSeams({ ...stub, max: 3 });
  lsp.lspWarm(main.link, []);
  const next = folder({ "tsconfig.json": "{}" });
  lsp.lspWarm(next.link, []);
  assert.deepEqual(lsp.lspServers().map((s) => s.root).sort(), [main.link.path, besideLink.path, next.link.path].sort());
  assert.equal(by(main.link.path)!.pid, mainPid, "the main checkout's server is the same one, still warm");
});

test("a worktree's server that won't stop when asked is killed", async () => {
  const f = folder({ "tsconfig.json": "{}" });
  lsp.lspWarm(f.link, []);
  const [s] = lsp.lspServers();
  const started = Date.now();
  assert.equal(await lsp.stopLspServersFor(f.link.path, 0), 1); // (no time to ask: killed straight away)
  assert.ok(!alive(s.pid) && Date.now() - started < 1500);
  assert.ok(!lsp.lspProcesses().includes(s.pid!));
  assert.equal(await lsp.stopLspServersFor(join(f.link.path, "nowhere")), 0);
});

test("killed at exit", async () => {
  const fs = [folder({ "tsconfig.json": "{}" }), folder({ "tsconfig.json": "{}" })];
  for (const f of fs) lsp.lspWarm(f.link, []);
  const pids = lsp.lspServers().map((s) => s.pid);
  assert.ok(await until(() => lsp.lspServers().every((s) => s.up)));
  lsp.killLspServersNow();
  assert.deepEqual(lsp.lspServers(), []);
  assert.ok(await until(() => pids.every((p) => !alive(p))), "all gone");
});

test("killed at exit, the ones still stopping too", async () => {
  const f = folder({ "tsconfig.json": "{}" });
  lsp.lspWarm(f.link, []);
  const [s] = lsp.lspServers();
  lsp.stopLspServers(); // (before it's up: no polite ask, so it lingers a moment)
  assert.deepEqual(lsp.lspServers(), []);
  assert.deepEqual(lsp.lspProcesses(), [s.pid]);
  lsp.killLspServersNow();
  assert.ok(await until(() => !alive(s.pid)), "gone");
  assert.ok(await until(() => lsp.lspProcesses().length === 0));
});

test("Python's importers: relative and absolute, packages and src/ layouts", async () => {
  const { link, at } = folder({
    "src/pkg/__init__.py": "", "src/pkg/core.py": "x = 1\n",
    "src/pkg/a.py": "from .core import x\n", "src/pkg/b.py": "from . import core\n",
    "tests/t.py": "import pkg.core\n", "tests/u.py": "from pkg import core, other\n", "tests/v.py": "import os\n",
  });
  const root = realpathSync.native(link.path);
  assert.deepEqual((await lsp.importersOf(at("src/pkg/core.py"), root)).sort(), [at("src/pkg/a.py"), at("src/pkg/b.py"), at("tests/t.py"), at("tests/u.py")].sort());
});

test("TypeScript's importers through tsconfig paths and baseUrl, by its extends, with comments", async () => {
  const { link, at } = folder({
    "tsconfig.base.json": '{\n  // the aliases\n  "compilerOptions": { "baseUrl": "./src", "paths": { "@/*": ["*"], "~util": ["lib/util.ts"], }, },\n}\n',
    "tsconfig.json": '{ "extends": "./tsconfig.base.json" /* and nothing else */ }\n',
    "src/lib/util.ts": "export const u = 1;\n",
    "src/app/a.ts": 'import { u } from "@/lib/util";\n',
    "src/b.ts": 'export { u } from "lib/util.js";\n',
    "src/c.ts": 'const { u } = await import("~util");\n',
    "src/d.ts": 'import _ from "lodash";\nimport { o } from "@/lib/other";\n',
  });
  const root = realpathSync.native(link.path);
  assert.deepEqual((await lsp.importersOf(at("src/lib/util.ts"), root)).sort(), [at("src/app/a.ts"), at("src/b.ts"), at("src/c.ts")].sort());
});

test("TypeScript's importers by package name: a monorepo's packages, through exports, dist standing for src", async () => {
  const { link, at } = folder({
    "package.json": '{ "private": true, "workspaces": ["packages/*"] }',
    "packages/core/package.json": JSON.stringify({ name: "@acme/core", exports: { ".": "./dist/index.js", "./util": { types: "./dist/util.d.ts", import: "./dist/util.js" } } }),
    "packages/core/src/index.ts": 'export * from "./util";\n',
    "packages/core/src/util.ts": "export const u = 1;\n",
    "packages/app/package.json": '{ "name": "app" }',
    "packages/app/src/main.ts": 'import { u } from "@acme/core/util";\n',
    "packages/app/src/other.ts": 'import { u } from "@acme/core";\n',
  });
  const root = realpathSync.native(link.path);
  assert.deepEqual((await lsp.importersOf(at("packages/core/src/util.ts"), root)).sort(), [at("packages/app/src/main.ts"), at("packages/core/src/index.ts")].sort());
  assert.deepEqual(await lsp.importersOf(at("packages/core/src/index.ts"), root), [at("packages/app/src/other.ts")]);
});

test("Go's importers: the package's other files, and the packages that import its path", async () => {
  const { link, at } = folder({
    "go.mod": "module example.com/app\n\ngo 1.22\n",
    "store/store.go": "package store\n\nfunc Get() int { return 1 }\n",
    "store/helpers.go": "package store\n",
    "api/api.go": 'package api\n\nimport (\n\t"fmt"\n\tst "example.com/app/store"\n)\n',
    "cmd/main.go": 'package main\n\nimport "example.com/app/store"\n',
    "other/other.go": 'package other\n\nimport (\n\t"example.com/app/storage"\n\t"fmt"\n)\n',
  });
  const root = realpathSync.native(link.path);
  assert.deepEqual((await lsp.importersOf(at("store/store.go"), root)).sort(), [at("api/api.go"), at("cmd/main.go"), at("store/helpers.go")].sort());
});

test("Rust's importers: crate:: paths, super:: from siblings, the parent's mod, and the workspace's other crates", async () => {
  const { link, at } = folder({
    "Cargo.toml": '[package]\nname = "my-crate"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["tools"]\n',
    "src/lib.rs": "pub mod net;\npub mod server;\n",
    "src/net/mod.rs": "pub mod http;\npub mod tcp;\n",
    "src/net/http.rs": "pub struct Client;\n",
    "src/net/tcp.rs": "use super::http::Client;\n",
    "src/server.rs": "use crate::net::{tcp, http};\n",
    "src/client.rs": "fn f() -> crate::net::http::Client { todo!() }\n",
    "src/unrelated.rs": "use crate::net::tcp;\nuse crate::net::https;\n",
    "tools/Cargo.toml": '[package]\nname = "tools"\n',
    "tools/src/main.rs": "use my_crate::net::http;\n",
  });
  const root = realpathSync.native(link.path);
  assert.deepEqual((await lsp.importersOf(at("src/net/http.rs"), root)).sort(),
    [at("src/client.rs"), at("src/net/mod.rs"), at("src/net/tcp.rs"), at("src/server.rs"), at("tools/src/main.rs")].sort());
});

test("Rust: a [lib] name after an inline array is the crate's name; [package]'s is the fallback", async () => {
  const toml = '[package]\nname = "my-crate"\n\n[lib]\ncrate-type = ["cdylib", "rlib"]\nname = "fast_core"\n\n[dependencies]\nname = "not-this"\n';
  assert.equal(lsp.tomlName(toml, "lib"), "fast_core");
  assert.equal(lsp.tomlName(toml, "package"), "my-crate");
  assert.equal(lsp.tomlName('[package]\nedition = "2021"\n[lib]\npath = "x.rs"\n', "lib"), null); // a later table's name isn't [lib]'s
  assert.equal(lsp.tomlName('[package]\nedition = "2021"\n[dependencies]\nname = "x"\n', "package"), null);
  // Through importersOf: another crate uses it by the [lib] name, not the package's.
  const { link, at } = folder({
    "Cargo.toml": '[package]\nname = "my-crate"\n\n[lib]\ncrate-type = ["cdylib"]\nname = "fast_core"\n\n[workspace]\nmembers = ["tools"]\n',
    "src/lib.rs": "pub mod net;\n",
    "src/net.rs": "pub struct Client;\n",
    "tools/Cargo.toml": '[package]\nname = "tools"\n',
    "tools/src/main.rs": "use fast_core::net::Client;\n",
    "tools/src/old.rs": "use my_crate::net::Client;\n",
  });
  assert.deepEqual((await lsp.importersOf(at("src/net.rs"), realpathSync.native(link.path))).sort(), [at("src/lib.rs"), at("tools/src/main.rs")].sort());
});

test("a file many import: only so many importers are opened", async () => {
  const files: Record<string, string> = { "a.ts": "export const a = 1;\n" };
  for (let i = 0; i < 20; i++) files[`u${i}.ts`] = 'import { a } from "./a";\n';
  const { link, at } = folder(files);
  assert.equal((await lsp.importersOf(at("a.ts"), realpathSync.native(link.path))).length, 8);
});

test("importers are found when listing the folder takes longer than the budget, or the clock runs out", async () => {
  // A slow listing (a big repository, a busy machine) once used up the budget before a file was read,
  // and the edit was checked with no importers at all.
  const { link, at } = folder({ "a.ts": "export const a = 1;\n", "b.ts": 'import { a } from "./a";\n', "c.ts": "export const c = 1;\n" });
  const bin = join(link.path, ".bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), "#!/bin/sh\nsleep 0.3\nexit 1\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try { assert.deepEqual(await lsp.importersOf(at("a.ts"), realpathSync.native(link.path), 100), [at("b.ts")]); }
  finally { process.env.PATH = path; }
  // And with no time at all, the nearest files are still read.
  const other = folder({ "a.ts": "export const a = 1;\n", "b.ts": 'import { a } from "./a";\n' });
  assert.deepEqual(await lsp.importersOf(other.at("a.ts"), realpathSync.native(other.link.path), 0), [other.at("b.ts")]);
});

test("an importer's errors that come after the edited file's are still waited for, within the budget", async () => {
  // Well after the edited file's own have come and gone quiet. How long an importer is given, and the
  // budget, are far beyond what any machine takes, so only not waiting for it at all can fail this.
  lsp.setLspSeams({ ...stub, quietMs: 1, noNewsMs: 60_000 });
  process.env.STUB_LSP_IMPORTER_DELAY_MS = "200";
  try {
    const { link, at } = folder({ "a.ts": "export const a = 1;\n", "b.ts": 'import { a } from "./a";\n' });
    const said = await edit(link, at("a.ts"), "export const a = 1; // BREAK(slow to say so)\n", 50_000);
    assert.match(said?.text ?? "", /b\.ts:1:1: slow to say so .*\[imports the edited file\]/);
  } finally { delete process.env.STUB_LSP_IMPORTER_DELAY_MS; }
});

test("an importer that never answers doesn't hold the edit past its budget", async () => {
  // (Without the budget it would be waited for as long as the work goes on: a minute.)
  lsp.setLspSeams({ ...stub, noNewsMs: 600_000 });
  process.env.STUB_LSP_IMPORTER_DELAY_MS = "600000";
  try {
    const { link, at } = folder({ "a.ts": "export const a = 1;\n", "b.ts": 'import { a } from "./a";\n' });
    const t0 = Date.now();
    const said = await edit(link, at("a.ts"), "export const a = 1; // BREAK(too late)\n", 200);
    const took = Date.now() - t0;
    assert.equal(said, null);
    assert.ok(took < 30_000, `took ${took}ms`);
  } finally { delete process.env.STUB_LSP_IMPORTER_DELAY_MS; }
});

// The errors `diagnostics` reports for one file, each as its message.
async function errorsIn(link: Link, file: string): Promise<string[]> {
  const [r] = await lsp.lspDiagnostics(link, [file], 60_000);
  assert.ok("errors" in r, "why" in r ? r.why : "");
  assert.deepEqual(r.late, []);
  return r.errors.get(file)!.map((d) => d.message);
}
const patient = { ...stub, noNewsMs: 60_000 }; // (an answer is waited for, however busy the machine)

test("a file changed on disk under the server: the next question is answered from what's there now", async () => {
  lsp.setLspSeams(patient);
  const { link, at } = folder({ "dep.ts": "export const a = 1;\n", "use.ts": 'import { a } from "./dep";\n' });
  assert.deepEqual(await errorsIn(link, at("dep.ts")), []);
  assert.deepEqual(await errorsIn(link, at("use.ts")), []);
  // A command changes only the one that isn't asked about.
  writeFileSync(at("dep.ts"), "export const a = 1; // BREAK(dep changed)\n");
  assert.deepEqual(await errorsIn(link, at("use.ts")), ["dep changed"]);
  writeFileSync(at("dep.ts"), "export const a = 1;\n");
  assert.deepEqual(await errorsIn(link, at("use.ts")), []);
  // Taken away: it's closed, and what's on disk (nothing) is what counts.
  writeFileSync(at("dep.ts"), "export const a = 1; // BREAK(again)\n");
  assert.deepEqual(await errorsIn(link, at("use.ts")), ["again"]);
  rmSync(at("dep.ts"));
  writeFileSync(at("use.ts"), 'import { a } from "./dep";\n// touched\n');
  assert.deepEqual(await errorsIn(link, at("use.ts")), []);
});

test("navigation too goes by the open files as they are on disk", async () => {
  lsp.setLspSeams(patient);
  const { link, at } = folder({ "dep.ts": "export const thing = 1;\n", "use.ts": 'import { thing } from "./dep";\n' });
  await errorsIn(link, at("dep.ts")); // (opened)
  writeFileSync(at("dep.ts"), "// one\n// two\nexport const thing = 1;\n");
  const got = await lsp.lspNav(link, "typescript", 60_000);
  assert.ok("nav" in got);
  const def = await got.nav.definition(at("use.ts"), 1, 10);
  assert.equal(def?.[0]?.line, 3);
});

test("what a command broke isn't put down to the edit after it", async () => {
  lsp.setLspSeams(patient);
  const { link, at } = folder({ "dep.ts": "export const a = 1;\n", "use.ts": 'import { a } from "./dep";\n' });
  await errorsIn(link, at("dep.ts"));
  assert.equal(await edit(link, at("use.ts"), 'import { a } from "./dep";\n// 1\n', 50_000), null);
  writeFileSync(at("dep.ts"), "export const a = 1; // BREAK(the command did it)\n");
  const said = await edit(link, at("use.ts"), 'import { a } from "./dep";\n// ERR(the edit did it)\n', 50_000);
  assert.equal(said?.count, 1);
  assert.match(said!.text, /the edit did it/);
});

// ---------- Servers that die ----------
function dying(how: "start" | "open") {
  const f = folder({ "a.ts": "x\n" });
  const log = join(f.link.path, ".log");
  process.env.STUB_LSP_LOG = log;
  process.env.STUB_LSP_DIE = how;
  let now = 1_000_000;
  lsp.setLspSeams({ ...patient, now: () => now });
  const said: string[] = [];
  return {
    ...f, said, wait: (ms: number) => { now += ms; },
    starts: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("start ")).length : 0),
    // An edit, and whatever server it started gone again before the next.
    edit: async () => {
      const e = await lsp.lspBeforeEdit(f.link, [f.at("a.ts")], (s) => said.push(s));
      writeFileSync(f.at("a.ts"), `x ${Math.random()}\n`);
      await e?.after([f.at("a.ts")], 60_000).catch(() => null);
      assert.ok(await until(() => lsp.lspProcesses().length === 0, 30_000), "gone");
    },
  };
}
const done = () => { delete process.env.STUB_LSP_LOG; delete process.env.STUB_LSP_DIE; };

test("a server that dies on start is started once, not for every edit, and it's said once, in its words", async () => {
  try {
    const d = dying("start");
    for (let i = 0; i < 12; i++) await d.edit();
    const [r] = await lsp.lspDiagnostics(d.link, [d.at("a.ts")], 60_000);
    assert.equal(d.starts(), 1);
    assert.ok("why" in r);
    assert.match(r.why, /didn't start: FATAL ERROR: the stub ran out of memory; it's tried again in a minute, or at once if you turn Language servers off and on/);
    assert.ok(await until(() => d.said.length > 0, 30_000));
    assert.equal(d.said.length, 1);
    assert.match(d.said[0], /TypeScript.* language server for links\/app\d+ didn't start: FATAL ERROR: the stub ran out of memory\. Edits there aren't checked/);
    // Tried again after a minute, then two, then four: and no more is said.
    d.wait(60_000); await d.edit(); await d.edit();
    assert.equal(d.starts(), 2);
    d.wait(60_000); await d.edit();
    assert.equal(d.starts(), 2);
    d.wait(60_000); await d.edit(); await d.edit();
    assert.equal(d.starts(), 3);
    assert.equal(d.said.length, 1);
    // The folder's setting set again: tried at once. And once it's well, it's used.
    lsp.lspTryAgain(d.link.name);
    delete process.env.STUB_LSP_DIE;
    assert.deepEqual(await errorsIn(d.link, d.at("a.ts")), []);
    assert.equal(d.starts(), 4);
  } finally { done(); }
});

test("a server that comes up and then dies: started again at once the first time, then left alone a while", async () => {
  try {
    const d = dying("open");
    await d.edit();
    assert.equal(d.said.length, 0, "a single crash is just recovered from");
    for (let i = 0; i < 11; i++) await d.edit();
    const [r] = await lsp.lspDiagnostics(d.link, [d.at("a.ts")], 60_000);
    assert.equal(d.starts(), 2);
    assert.ok("why" in r);
    assert.match(r.why, /keeps stopping \(2 times now\): FATAL ERROR: the stub ran out of memory/);
    assert.equal(d.said.length, 1);
    assert.match(d.said[0], /keeps stopping \(2 times now\): FATAL ERROR.*to have it tried at once, turn Language servers off and on again/);
  } finally { done(); }
});

test("a server that ran for long before it died has a clean slate", async () => {
  try {
    const d = dying("open");
    await d.edit(); await d.edit();
    assert.equal(d.starts(), 2);
    d.wait(60_000);
    // Up, and well for a good while; then it dies: started again at once.
    delete process.env.STUB_LSP_DIE;
    assert.deepEqual(await errorsIn(d.link, d.at("a.ts")), []);
    d.wait(20 * 60_000);
    for (const p of lsp.lspProcesses()) process.kill(p, "SIGKILL");
    assert.ok(await until(() => lsp.lspServers().length === 0, 30_000));
    assert.deepEqual(await errorsIn(d.link, d.at("a.ts")), []);
    assert.equal(d.starts(), 4);
  } finally { done(); }
});

test("servers let go of before they'd run for long count together towards a clean slate", async () => {
  try {
    const d = dying("open");
    // Dead twice, then up and well for `minutes` at a time, each let go of (idle, or evicted); then dying again.
    const after = async (minutes: number[]) => {
      lsp.lspTryAgain(d.link.name);
      process.env.STUB_LSP_DIE = "open";
      await d.edit(); await d.edit();
      d.wait(60_000);
      delete process.env.STUB_LSP_DIE;
      for (const m of minutes) {
        assert.deepEqual(await errorsIn(d.link, d.at("a.ts")), []);
        d.wait(m * 60_000);
        lsp.stopLspServers();
        assert.ok(await until(() => lsp.lspProcesses().length === 0, 30_000), "gone");
      }
      process.env.STUB_LSP_DIE = "open";
      const from = d.starts();
      await d.edit(); await d.edit();
      return d.starts() - from;
    };
    assert.equal(await after([4, 4]), 1, "8 minutes: a third death in a row, so it waits");
    assert.equal(await after([4, 4, 4]), 2, "12 minutes: a first death, so it's started again at once");
  } finally { done(); }
});

test("the last words are the line that says what went wrong, else the last lines, else how it ended", () => {
  assert.equal(lsp.lastWords("\n<--- Last few GCs --->\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n----- Native stack trace -----\n 1: 0x1 node::Error()\n 2: 0x2\n", "x"), "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory");
  assert.equal(lsp.lastWords("Error: Cannot find module 'x'\n    at Module.error (node:internal)\n", "x"), "Error: Cannot find module 'x'");
  assert.equal(lsp.lastWords("one\ntwo\nthree\nfour\n", "x"), "two three four");
  assert.equal(lsp.lastWords("", "it was ended by SIGKILL"), "it was ended by SIGKILL");
});

test("edit after edit, the folder is listed once; a file an edit makes, or a command, is known at the next", async (t) => {
  lsp.setLspSeams(patient);
  const files: Record<string, string> = { "a.ts": "export const a = 1;\n", "b.ts": 'import { a } from "./a";\n' };
  for (let i = 0; i < 30; i++) files[`d${i}/x.ts`] = "export {};\n";
  const { link, at } = folder(files);
  setFileListClock(() => 0); // (nothing gets old here, however slow the machine)
  t.after(() => setFileListClock());
  const from = { ...listed };
  for (let i = 0; i < 5; i++) await edit(link, at("a.ts"), `export const a = ${i};\n`, 50_000);
  assert.deepEqual([listed.lists - from.lists, listed.folders - from.folders], [1, 31]); // (it was every folder again, for each)
  assert.equal(await edit(link, at("c.ts"), 'import { a } from "./a";\n', 50_000), null);
  const said = await edit(link, at("a.ts"), "export const a = 1; // BREAK(now)\n", 50_000);
  assert.match(said?.text ?? "", /c\.ts:1:1: now/);
  assert.equal(listed.lists - from.lists, 2);
  writeFileSync(at("e.ts"), 'import { a } from "./a";\n');
  lsp.lspFilesMoved(link);
  assert.ok((await lsp.importersOf(at("a.ts"), realpathSync.native(link.path))).includes(at("e.ts")));
  assert.equal(listed.lists - from.lists, 3);
});

test("in the sandbox, read-only, when this machine has one", { skip: !sandboxAvailable() && "no sandbox here" }, async () => {
  lsp.setLspSeams({ ...stub, kind: undefined });
  const { link, at } = folder({ "a.ts": "fine\n" }, { on: true });
  const said = await edit(link, at("a.ts"), "ERR(seen from inside)\n");
  assert.match(said?.text ?? "", /seen from inside/);
});

test("a server can't read this outpost's camp/, nor its .env, whoever's run started it", { skip: !sandboxAvailable() && "no sandbox here" }, async () => {
  lsp.setLspSeams({ ...stub, kind: undefined });
  const here = realpathSync.native(process.cwd());
  const secrets = ["camp/providers.json", "camp/threads.jsonl", "camp/agents/scout/memory.md", "camp/procs/run1/1.log", "camp/not-on-any-list.json", ".env"].map((f) => join(here, f));
  for (const f of secrets) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, "sk-secret\n"); }
  const { link, at } = folder({ "a.ts": "fine\n", "notes.txt": "a plain file\n" }, { on: true });
  const text = [at("notes.txt"), ...secrets, join(here, "camp")].map((f) => `READ(${f})\n`).join("");
  const said = (await withExpedition({ id: "run1" }, () => edit(link, at("a.ts"), text)))?.text ?? "";
  assert.match(said, /notes\.txt: a plain file/, "what's in the project it reads");
  assert.doesNotMatch(said, /sk-secret|providers\.json: |read [^:]*\/camp: (?!\(nothing\))/);
  // The plan itself: on Linux this test's outpost is in /tmp, which every command has its own of.
  assert.deepEqual(lsp.serverPlan(at("."), []).unreadable, [join(here, "camp")]);
});

test("importersOf: a file that is a symlink into an outpost's camp/ is not read, this one's or another's", async () => {
  const other = folder({ "camp/providers.json": "{}", "camp/x.ts": 'import "./a";\n' });
  mkdirSync("camp", { recursive: true });
  writeFileSync("camp/x.ts", 'import "./a";\n');
  const { link, at } = folder({ "a.ts": "fine\n", "b.ts": 'import "./a";\n' });
  symlinkSync(other.at("camp/x.ts"), at("c.ts"));
  symlinkSync(join(process.cwd(), "camp/x.ts"), at("d.ts"));
  execFileSync("git", ["init", "-q"], { cwd: link.path }); // (git lists a symlink as a file)
  assert.deepEqual(await lsp.importersOf(at("a.ts"), link.path), [at("b.ts")]);
});

// The real typescript-language-server, if it's installed (in this repository or on PATH).
lsp.setLspSeams({});
const real = lsp.findServer("typescript", REPO);
lsp.setLspSeams(stub);
// It needs a TypeScript with tsserver (5.x; 7 is native and has none): beside the server, or this repository's.
const modules = [real && join(realpathSync.native(real.bin), "..", "..", ".."), join(REPO, "node_modules")].find((m) => m && existsSync(join(m, "typescript", "lib", "tsserver.js")));
test("typescript-language-server: a changed return type breaks the caller", { skip: !real ? "typescript-language-server isn't installed" : !modules && "no TypeScript with tsserver", timeout: 60_000 }, async () => {
  lsp.setLspSeams({ detect: () => real, kind: sandboxAvailable() ? undefined : null });
  const { link, at } = folder({
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler" } }),
    "a.ts": "export function f(): number { return 1; }\n",
    "b.ts": 'import { f } from "./a";\nexport const x: number = f();\n',
  });
  symlinkSync(modules!, at("node_modules")); // (its typescript)
  assert.equal(await edit(link, at("a.ts"), "export function f(): number { return 2; }\n", 30_000), null);
  const said = await edit(link, at("a.ts"), 'export function f(): string { return "2"; }\n', 10_000);
  assert.match(said?.text ?? "", /b\.ts:2:\d+: .*not assignable.*\(TS2322\)/);
});

test("an edit's handles are all let go of, however the call ends: the file isn't skipped from then on", async () => {
  const held = () => lsp.lspServers().map((s) => s.editing);
  const one = folder({ "tsconfig.json": "{}", "a.ts": "x\n" });
  const two = folder({ "tsconfig.json": "{}", "b.ts": "x\n", "c.py": "x\n" });
  const both = [[one.link, [one.at("a.ts")]], [two.link, [two.at("b.ts")]]] as const;
  // Something throws once the first folder's part is done, before the second's.
  await assert.rejects(lsp.withLspEdits(both.map(([l, f]) => [l, [...f]] as const), undefined, async (open) => {
    assert.deepEqual(held(), [1, 1]);
    await open.get(one.link)!.after([one.at("a.ts")]);
    throw new Error("in between");
  }), /in between/);
  assert.deepEqual(held(), [0, 0]);
  // Another call has the same file open: only this one's hold on it goes.
  const other = await lsp.lspBeforeEdit(one.link, [one.at("a.ts")]);
  await lsp.withLspEdits([[one.link, [one.at("a.ts")]]], undefined, async () => { /* refused: nothing changed */ });
  assert.deepEqual(held(), [1, 0]);
  other!.drop();
  assert.deepEqual(held(), [0, 0]);
  // The second language's server can't even be looked for: the first's hold goes, and the edit goes on.
  lsp.setLspSeams({ ...stub, detect: (lang) => { if (lang === "python") throw new Error("no luck"); return stub.detect(); } });
  assert.equal(await lsp.withLspEdits([[two.link, [two.at("b.ts"), two.at("c.py")]]], undefined, async (open) => { assert.equal(open.get(two.link), null); return "went on"; }), "went on");
  assert.deepEqual(held(), [0, 0]);
});
