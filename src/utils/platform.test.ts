// What the camp asks of the system, checked with made-up environments: which shell the terminal
// opens, where a program is, which folders can't be linked, and stopping a command with all it started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { endGroup } from "./leftover.ts";
import { groupAlive, killGroupNow, onPath, stopGroup, stopTree, terminalShell, unlinkable } from "./platform.ts";

const files = (...list: string[]) => { const set = new Set(list); return (f: string) => set.has(f); };

test("the terminal opens your login shell", () => {
  assert.deepEqual(terminalShell({ SHELL: "/bin/zsh" }, files("/bin/zsh")), { file: "/bin/zsh", args: ["-l"] });
  assert.deepEqual(terminalShell({ SHELL: "/usr/bin/fish" }, files("/usr/bin/fish", "/bin/bash")), { file: "/usr/bin/fish", args: ["-l"] });
  assert.deepEqual(terminalShell({}, files("/bin/bash", "/bin/sh")), { file: "/bin/bash", args: ["-l"] }, "no SHELL: the first shell that's there");
});

test("a program on the PATH", () => {
  assert.equal(onPath("git", { PATH: "/usr/local/bin:/usr/bin" }, files("/usr/bin/git")), "/usr/bin/git");
  assert.equal(onPath("nope", { PATH: "/usr/bin" }, () => false), null);
});

test("what can't be linked: a whole disk, home, system folders, credentials", () => {
  const mac = (p: string) => unlinkable(p, "/Users/you");
  for (const p of ["/", "/Users", "/Users/you", "/etc", "/usr/local/bin", "/System/Library", "/Users/you/.ssh", "/Users/you/Library/Keychains", "/Users/you/.config/gh", "/Users/you/.codex", "/Users/you/.azure/x"]) assert.equal(mac(p), true, p);
  for (const p of ["/Users/you/Projects/site", "/Users/you/Documents", "/Volumes/Work/site", "/opt/work"]) assert.equal(mac(p), false, p);
  assert.equal(unlinkable("/home", "/home/you"), true);
  assert.equal(unlinkable("/home/you/code/app", "/home/you"), false);
});

// ---------- Stopping a command and everything it started ----------
// A detached shell (it leads its own process group) that has started a long-running program, once
// that program says it's ready to be signalled. ignore: both of them ignore SIGTERM.
async function startGroup(ignore: boolean): Promise<ChildProcess> {
  const program = `${ignore ? "process.on(\"SIGTERM\", () => {}); " : ""}console.log(\"ready\"); setInterval(() => {}, 1000)`;
  const script = `${ignore ? "trap '' TERM; " : ""}"${process.execPath}" -e '${program}'; true`; // (the "; true" keeps the shell there)
  const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  await new Promise<void>((ok) => child.stdout!.on("data", (d: Buffer) => { if (d.toString().includes("ready")) ok(); }));
  return child;
}
const killAnyway = (pid?: number) => { try { if (pid) process.kill(-pid, "SIGKILL"); } catch { /* gone, as it should be */ } };

test("a command that ignores SIGTERM, and what it started, are stopped with SIGKILL after the grace period", async () => {
  const child = await startGroup(true);
  try {
    assert.equal(groupAlive(child.pid!), true);
    const t0 = Date.now();
    await stopTree(child, 300);
    assert.equal(groupAlive(child.pid!), false, "nothing is left in its group");
    assert.ok(Date.now() - t0 >= 300, "it was given the grace period first");
  } finally { killAnyway(child.pid); }
});

test("a command that stops when asked isn't kept waiting for the grace period", async () => {
  const child = await startGroup(false);
  try {
    const t0 = Date.now();
    await stopTree(child, 5_000);
    assert.equal(groupAlive(child.pid!), false);
    assert.ok(Date.now() - t0 < 2_000, "SIGTERM was enough");
  } finally { killAnyway(child.pid); }
});

test("killing a group at once, for an exit hook: SIGKILL to all of it, even what ignores SIGTERM", async () => {
  const child = await startGroup(true);
  try {
    killGroupNow(child.pid!);
    const until = Date.now() + 2_000;
    while (groupAlive(child.pid!) && Date.now() < until) await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(groupAlive(child.pid!), false, "nothing is left in its group");
  } finally { killAnyway(child.pid); }
});

test("stopping a group that's already gone is harmless", async () => {
  await stopGroup(2 ** 22 + 12345, 100);
  assert.equal(groupAlive(2 ** 22 + 12345), false);
});

test("stopping a group by its number says whether it's gone", async () => {
  const child = await startGroup(true);
  try { assert.equal(await endGroup(child.pid!, 50), true); } finally { killAnyway(child.pid); }
  assert.equal(await stopGroup(child.pid!, 50), true, "one that's gone already is gone");
});
