// A leashed child goes when its parent is killed outright, and its watcher goes when it ends first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(what: string, ok: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("a leashed child is sent SIGTERM once its parent is killed with SIGKILL", async () => {
  // The parent: a node process that starts a long sleep on a leash, says its pid, and waits.
  const leashUrl = new URL("./leash.ts", import.meta.url).href;
  const parent = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    `import { spawn } from "node:child_process"; const { leash } = await import(${JSON.stringify(leashUrl)});
     const c = spawn("sleep", ["60"], { stdio: "ignore" }); leash(c); console.log(c.pid); setInterval(() => {}, 1000);`],
  { stdio: ["ignore", "pipe", "inherit"] });
  const pid = await new Promise<number>((ok, no) => {
    parent.stdout!.once("data", (d) => ok(Number(String(d).trim())));
    parent.once("exit", () => no(new Error("the parent ended first")));
  });
  assert.ok(pid > 1 && alive(pid));
  parent.kill("SIGKILL");
  await until("the child to go", () => !alive(pid));
});

test("a child that ends first takes its watcher with it", async () => {
  const { leash } = await import("./leash.ts");
  const c = spawn("sleep", ["60"], { stdio: "ignore" });
  const watcher = leash(c)!;
  assert.ok(watcher.pid && alive(watcher.pid));
  c.kill("SIGTERM");
  await until("the watcher to go", () => watcher.exitCode !== null || watcher.signalCode !== null);
});

test("a child that has already ended isn't leashed", async () => {
  const { leash } = await import("./leash.ts");
  const c = spawn("true", [], { stdio: "ignore" });
  await new Promise((r) => c.once("exit", r));
  assert.equal(leash(c), undefined);
});
