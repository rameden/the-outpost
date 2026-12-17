// The lock across processes around one read-change-write of a file: it gives up in time and says
// why, takes over what nobody holds, and leaves alone what a live process holds, whatever this
// process thinks the time is.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { withFileLock } from "./filelock.ts";

const root = mkdtempSync(join(tmpdir(), "filelock-"));
after(() => { chmodSync(root, 0o755); rmSync(root, { recursive: true, force: true }); });
let n = 0;
const place = () => { const dir = join(root, String(n++)); mkdirSync(dir); return { dir, lock: join(dir, "jobs.lock") }; };
const asRoot = process.getuid?.() === 0;

test("a folder the lock can't be written in throws in time, says so, and leaves nothing", { skip: asRoot && "root can write anywhere" }, () => {
  const { dir, lock } = place();
  chmodSync(dir, 0o555);
  try {
    const t = performance.now();
    assert.throws(() => withFileLock(lock, () => "never"), /can't be written/);
    assert.ok(performance.now() - t < 6_000, "gave up within the wait");
    assert.deepEqual(readdirSync(dir), [], "no lock, takeover or temp file left");
  } finally { chmodSync(dir, 0o755); }
});

test("a stale lock in a folder that can't be written throws in time instead of spinning", { skip: asRoot && "root can write anywhere" }, () => {
  const { dir, lock } = place();
  writeFileSync(lock, ""); // empty: what a full disk used to leave
  chmodSync(dir, 0o555);
  try {
    const t = performance.now();
    assert.throws(() => withFileLock(lock, () => "never"), /can't be written/);
    assert.ok(performance.now() - t < 6_000, "gave up within the wait");
    assert.deepEqual(readdirSync(dir), ["jobs.lock"]);
  } finally { chmodSync(dir, 0o755); }
});

test("an empty or garbage lock file is taken over", () => {
  for (const text of ["", "not a lock at all", "0 zero\n"]) {
    const { lock } = place();
    writeFileSync(lock, text);
    const t = performance.now();
    assert.equal(withFileLock(lock, () => "mine"), "mine");
    assert.ok(performance.now() - t < 3_000, `taken over, not waited out: ${JSON.stringify(text)}`);
    assert.ok(!existsSync(lock), "let go after");
  }
});

// A live holder in another process, while this one's Date is an hour out (as the soak moves it,
// or as a clock correction would): its lock is waited for, not taken over.
const holder = `
import { existsSync, writeFileSync } from "node:fs";
const { withFileLock } = await import(process.env.LOCK_MODULE);
const [lock, dir] = process.argv.slice(2);
withFileLock(lock, () => {
  writeFileSync(dir + "/in", "");
  const nap = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(nap, 0, 0, 1500);
  writeFileSync(dir + "/out", "");
});
`;
test("a live holder's lock is not taken over when this process's clock is far from the file system's", async () => {
  const { dir, lock } = place();
  const script = join(dir, "..", "holder.mjs");
  writeFileSync(script, holder);
  const child = spawn(process.execPath, ["--import", "tsx", script, lock, dir], {
    env: { ...process.env, LOCK_MODULE: pathToFileURL(resolve(import.meta.dirname, "filelock.ts")).href }, stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const exited = new Promise<number | null>((ok) => child.on("exit", ok));
  while (!existsSync(join(dir, "in"))) {
    if (child.exitCode !== null) assert.fail(`holder exited: ${err}`);
    await new Promise((r) => setTimeout(r, 5));
  }
  const realNow = Date.now;
  Date.now = () => realNow() + 3_600_000;
  try {
    const sawOut = withFileLock(lock, () => existsSync(join(dir, "out")));
    assert.ok(sawOut, "got the lock only after the holder let go");
  } finally { Date.now = realNow; }
  assert.equal(await exited, 0, err);
});

test("a lock whose live pid isn't holding it (reused after a kill) is taken over once it's old by the file system's clock", () => {
  const { lock } = place();
  writeFileSync(lock, `${process.ppid} reused\n`);
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  assert.equal(withFileLock(lock, () => "mine"), "mine");
});

test("a live holder that stays put is waited for, then named", () => {
  const { lock } = place();
  writeFileSync(lock, `${process.ppid} busy\n`); // fresh: a live holder mid-change
  const t = performance.now();
  assert.throws(() => withFileLock(lock, () => "never"), new RegExp(`held by pid ${process.ppid}`));
  const took = performance.now() - t;
  assert.ok(took >= 4_000 && took < 7_000, `waited about the wait (${Math.round(took)} ms)`);
  assert.ok(existsSync(lock), "the holder's lock is left alone");
});

test("stray temp files older than the stale time are cleared when the lock is taken", () => {
  const { dir, lock } = place();
  const old = new Date(Date.now() - 60_000);
  for (const name of ["jobs.lock.4242-0a1b2c3d", "jobs.lock.takeover.4242-0a1b2c3d"]) {
    writeFileSync(join(dir, name), "4242 x\n");
    utimesSync(join(dir, name), old, old);
  }
  writeFileSync(join(dir, "jobs.lock.4243-deadbeef"), "4243 y\n"); // fresh: maybe mid-take
  writeFileSync(join(dir, "jobs.json"), "[]");
  utimesSync(join(dir, "jobs.json"), old, old);
  withFileLock(lock, () => {});
  assert.deepEqual(readdirSync(dir).sort(), ["jobs.json", "jobs.lock.4243-deadbeef"]);
});

test("a nested take in the same process goes ahead, and a throw still lets go", () => {
  const { lock } = place();
  assert.equal(withFileLock(lock, () => withFileLock(lock, () => 7)), 7);
  assert.throws(() => withFileLock(lock, () => { throw new Error("boom"); }), /boom/);
  assert.ok(!existsSync(lock));
});
