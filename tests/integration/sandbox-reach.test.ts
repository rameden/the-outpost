// What a sandboxed command can reach on this machine, tried for real: a server listening outside
// the sandbox, another process's environment, a name to look up. macOS's sandbox (Seatbelt) and
// Linux's (bubblewrap) keep these out in different ways, so each test says which one it's about.
// CI runs this file on a Mac and, with bubblewrap installed, on Linux (.github/workflows/ci.yml).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { sandboxKind, sandboxed } = await import("../../src/services/run/sandbox.service.ts");

const kind = sandboxKind();
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-reach-")));
const servers: Server[] = [];
after(() => {
  for (const s of servers) s.close();
  rmSync(work, { recursive: true, force: true });
});

// Runs a command in the sandbox, with the working folder as its one writable folder, and gives
// back what it printed (both streams), whatever it exited with.
const inBox = (command: string) => new Promise<string>((done) => {
  const { file, args } = sandboxed(command, { writable: [work] }, kind);
  execFile(file, args, { cwd: work, timeout: 20_000, encoding: "utf8" }, (_err, stdout, stderr) => done(`${stdout}${stderr}`));
});
// A server outside the sandbox that answers every connection with `word`.
const listen = (word: string, at: string | { port: 0; host: "127.0.0.1" }) => new Promise<Server>((ok, fail) => {
  const s = createServer((c) => c.end(word + "\n"));
  servers.push(s);
  s.once("error", fail);
  s.listen(at, () => ok(s));
});
// A node one-liner, run in the sandbox, that connects where it's told and prints what it's sent.
const connectTo = (where: string) => `"${process.execPath}" -e 'const c = require("net").connect(${where}); c.on("data", (d) => process.stdout.write(String(d))); c.on("error", (e) => console.log("refused: " + e.code))'`;

const linux = kind === "bwrap" ? false : "needs Linux with bubblewrap";
const macos = kind === "seatbelt" ? false : "needs macOS's sandbox";

test("Linux: localhost is the sandbox's own, so a server on this machine's localhost (an outpost, the star chart) can't be reached", { skip: linux }, async () => {
  const s = await listen("outside-tcp", { port: 0, host: "127.0.0.1" });
  const port = (s.address() as { port: number }).port;
  const out = await inBox(connectTo(`${port}, "127.0.0.1"`));
  assert.doesNotMatch(out, /outside-tcp/);
  assert.match(out, /refused: ECONNREFUSED/);
});

test("Linux: an abstract socket outside the sandbox (as a desktop bus can be) can't be reached", { skip: linux }, async () => {
  const name = `\0outpost-reach-${process.pid}`;
  await listen("outside-abstract", name);
  const out = await inBox(connectTo(`{ path: "\\0outpost-reach-${process.pid}" }`));
  assert.doesNotMatch(out, /outside-abstract/);
  assert.match(out, /refused: E(CONNREFUSED|NOENT)/);
});

test("Linux: the sandbox sees only its own processes, so no other process's environment (the camp's keys) can be read", { skip: linux }, async () => {
  const other = spawn("sleep", ["30"], { env: { ...process.env, OUTPOST_REACH_PROBE: "the-other-process-secret" }, stdio: "ignore" });
  try {
    // The count first, on a line of its own: what cat says about a process it can't find comes after.
    const out = await inBox(`ls /proc | grep -c '^[0-9]'; cat /proc/${other.pid}/environ 2>&1`);
    assert.doesNotMatch(out, /the-other-process-secret/);
    const count = Number(out.trim().split("\n")[0]);
    assert.ok(count > 0 && count < 10, `only the sandbox's own few processes are listed: ${out}`);
  } finally { other.kill(); }
});

test("macOS: a socket on disk outside the sandbox (an ssh agent's, a credential helper's) can't be connected to", { skip: macos }, async () => {
  // Under the system's temp folder, not tmpdir(): a socket's path has to be short.
  const path = join("/private/tmp", `outpost-reach-${process.pid}.sock`);
  rmSync(path, { force: true });
  await listen("outside-file-socket", path);
  try {
    const out = await inBox(connectTo(`${JSON.stringify(path)}`));
    assert.doesNotMatch(out, /outside-file-socket/);
    assert.match(out, /refused: EPERM/);
  } finally { rmSync(path, { force: true }); }
});

test("no names are looked up from inside the sandbox, so nothing can be sent out in a lookup", { skip: !kind && "needs a sandbox" }, async () => {
  const out = await inBox(`"${process.execPath}" -e 'require("dns").lookup("example.com", (e, a) => console.log(e ? "failed: " + e.code : "resolved: " + a))'`);
  assert.doesNotMatch(out, /resolved:/);
  assert.match(out, /failed: /);
});
