// Finding Chrome, and whose the profile is: one Chrome on a profile, and a second process that
// wants it leaves the first's alone. The second half runs a real Chrome, skipped where there's none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { BrowserInUse, bornOf, chromeArgs, chromeCandidates, findChrome, launchChrome, profileOwner, stopChrome } from "./chrome.service.ts";

const found = findChrome();
const NO_CHROME = "path" in found ? false : "no Chrome on this machine";

test("on Linux Chrome is looked for in the usual places, then wherever PATH has one", () => {
  const at = (dir: string, name: string) => join(dir, name);
  const c = chromeCandidates("linux", { PATH: "/home/me/.nix-profile/bin:/usr/bin:relative/bin::/opt/tools" });
  assert.ok(c.includes(at("/home/me/.nix-profile/bin", "chromium")));
  assert.ok(c.includes(at("/opt/tools", "google-chrome-stable")));
  assert.equal(c.some((p) => p.includes("relative")), false, "only whole paths");
  assert.ok(c.indexOf(at("/usr/bin", "google-chrome")) < c.indexOf(at("/home/me/.nix-profile/bin", "google-chrome")), "the usual places first");
  assert.equal(new Set(c).size, c.length, "each place once");
  assert.deepEqual(findChrome({ PATH: "/opt/tools" }, (p) => p === at("/opt/tools", "chromium-browser"), "linux"), { path: at("/opt/tools", "chromium-browser") });
  assert.ok("reason" in findChrome({ PATH: "/opt/tools" }, () => false, "linux"));
  assert.deepEqual(chromeCandidates("linux", {}), chromeCandidates("linux", { PATH: "" }));
  assert.equal(chromeCandidates("darwin", { PATH: "/opt/tools" }).some((p) => p.includes("tools")), false, "an app isn't on PATH");
  assert.equal(chromeArgs("/p").some((a) => a.includes("no-sandbox")), false, "and it's never started without its sandbox");
});

test("Chrome is driven over a pipe, never a port: nothing else on this machine can reach it", () => {
  const args = chromeArgs("/p");
  // (Spelt this way: --force-webrtc-ip-handling-policy is taken without a word and does nothing.)
  assert.ok(args.includes("--webrtc-ip-handling-policy=disable_non_proxied_udp"), "WebRTC goes by the crew's proxy or not at all");
  assert.ok(args.includes("--remote-debugging-pipe"));
  assert.deepEqual(args.filter((a) => /^--remote-debugging-(port|address)/.test(a)), []);
});

// The TCP ports a process and everything it started listen on (lsof), or null where there's no lsof to ask.
function listening(root: number): string[] | null {
  const kids = new Map<number, number[]>();
  for (const line of execFileSync("ps", ["-ax", "-o", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  }
  const tree: number[] = [];
  for (const todo = [root]; todo.length; ) { const p = todo.pop()!; tree.push(p); todo.push(...(kids.get(p) ?? [])); }
  try { return execFileSync("lsof", ["-nP", "-a", "-p", tree.join(","), "-iTCP", "-sTCP:LISTEN"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").slice(1); }
  catch (e) {
    const err = e as { code?: string; status?: number; stdout?: string };
    if (err.code === "ENOENT") return null;
    return err.status === 1 && !String(err.stdout ?? "").trim() ? [] : (() => { throw e; })(); // (1 with nothing said: none)
  }
}

test("a real Chrome: it answers over its pipe and listens on no TCP port, and writes no port file", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  const path = (found as { path: string }).path;
  const dir = mkdtempSync(join(tmpdir(), "outpost-chrome-pipe-"));
  const profile = join(dir, "profile");
  const c = await launchChrome(path, profile);
  try {
    assert.match(String((await c.cdp.send("Browser.getVersion")).product), /Chrome|Chromium|Edg/);
    // (A tab, with a page in it, so whatever Chrome would open for one is open by now.)
    const { targetId } = await c.cdp.send("Target.createTarget", { url: "about:blank" });
    assert.ok(targetId);
    const ports = listening(c.proc.pid!);
    if (ports) assert.deepEqual(ports, [], "no port, for DevTools or anything else");
    assert.equal(existsSync(join(profile, "DevToolsActivePort")), false);
    // A long message (a picture's worth) comes back whole through the pipe.
    const long = "x".repeat(3_000_000);
    const { sessionId } = await c.cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const back = await c.cdp.send("Runtime.evaluate", { expression: `"${long}".length + ":" + "é"`, returnByValue: true }, sessionId);
    assert.equal(back.result.value, "3000000:é");
  } finally {
    stopChrome(c);
    await new Promise((ok) => c.proc.exitCode !== null || c.proc.signalCode !== null ? ok(null) : c.proc.once("exit", ok));
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("a real Chrome: a second process that wants the profile leaves the first's Chrome alone and says the browser is in use", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  const path = (found as { path: string }).path;
  const dir = mkdtempSync(join(tmpdir(), "outpost-chrome-owner-"));
  const profile = join(dir, "profile"), owner = join(dir, "profile.owner.json");
  // Another process on this machine, standing in for a terminal session started in the same folder.
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const first = await launchChrome(path, profile);
  const started = [first];
  try {
    const kept = JSON.parse(readFileSync(owner, "utf8"));
    assert.deepEqual({ pid: kept.pid, chrome: kept.chrome }, { pid: process.pid, chrome: first.proc.pid });
    assert.equal(profileOwner(profile), null, "ours: nobody else's");
    assert.equal(profileOwner(profile, other.pid!)?.pid, process.pid, "and to the other process, ours");

    await assert.rejects(launchChrome(path, profile, 40_000, other.pid!), (e: unknown) => e instanceof BrowserInUse && e.owner === process.pid && /in use by another Outpost process started in this folder/.test(e.message));
    assert.equal(first.proc.exitCode, null);
    assert.equal(first.proc.signalCode, null, "the first's Chrome wasn't ended");
    assert.match(String((await first.cdp.send("Browser.getVersion")).product), /Chrome|Chromium|Edg/, "and still answers");
    assert.equal(existsSync(join(profile, "DevToolsActivePort")), false, "and has no port for anyone to find");
    assert.equal(JSON.parse(readFileSync(owner, "utf8")).pid, process.pid);

    // A file from before this machine last started, or one naming a pid that is something else now, holds nothing.
    writeFileSync(owner, JSON.stringify({ ...kept, boot: kept.boot - 3_600_000 }));
    assert.equal(profileOwner(profile, other.pid!), null, "another boot's");
    writeFileSync(owner, JSON.stringify({ ...kept, chrome: other.pid }));
    assert.equal(profileOwner(profile, 1)?.pid ?? null, null, "a pid that isn't a Chrome on this profile");
    writeFileSync(owner, JSON.stringify(kept));

    // Stopped: the profile is nobody's, and the other process can have it.
    stopChrome(first);
    assert.equal(existsSync(owner), false);
    await new Promise((ok) => first.proc.once("exit", ok));
    const theirs = await launchChrome(path, profile, 40_000, other.pid!);
    started.push(theirs);
    assert.equal(profileOwner(profile)?.pid, other.pid);
    await assert.rejects(launchChrome(path, profile), BrowserInUse, "now it's us who wait");
    // That process dies without stopping its Chrome: its Chrome is a leftover, and the profile can be taken.
    other.kill("SIGKILL");
    await new Promise((ok) => other.once("exit", ok));
    assert.equal(profileOwner(profile), null);
    const ours = await launchChrome(path, profile);
    started.push(ours);
    assert.ok(theirs.proc.exitCode !== null || theirs.proc.signalCode !== null || theirs.proc.killed, "the leftover was ended first");
    assert.equal(JSON.parse(readFileSync(owner, "utf8")).pid, process.pid);
    stopChrome(ours);
    await new Promise((ok) => ours.proc.once("exit", ok));
  } finally {
    stopChrome(first);
    // (What this test still holds of each Chrome it started: a helper of a Chrome that was ended outright can keep its end of the pipe a while.)
    for (const c of started) { c.cdp.close(); c.proc.stderr?.destroy(); c.proc.unref(); }
    other.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("an owner's file is its writer's only while its writer is that same process; and a profile taken from under a start is let go, with no Chrome started", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  const path = (found as { path: string }).path;
  const dir = mkdtempSync(join(tmpdir(), "outpost-chrome-claim-"));
  const profile = join(dir, "profile"), owner = join(dir, "profile.owner.json");
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await new Promise((ok) => other.once("spawn", ok));
  const theirs = (more: object = {}) => JSON.stringify({ pid: other.pid, host: hostname(), at: Date.now(), boot: Math.round(Date.now() - uptime() * 1000), ...(bornOf(other.pid!) ? { born: bornOf(other.pid!) } : {}), token: "theirs", ...more });
  try {
    // When a process started is the same however often it's asked, and its own.
    assert.ok(bornOf(process.pid));
    assert.equal(bornOf(process.pid), bornOf(process.pid));
    assert.notEqual(bornOf(other.pid!), null);
    assert.equal(bornOf(2 ** 22 + 4321), null, "nothing has that number");
    // A process that's starting its Chrome owns the profile...
    writeFileSync(owner, theirs());
    assert.equal(profileOwner(profile)?.pid, other.pid);
    // ...but something else that has been handed a dead owner's number does not: it started at another time.
    writeFileSync(owner, theirs({ born: "Thu Jan  1 00:00:00 1970" }));
    assert.equal(profileOwner(profile), null, "the same number, another process");
    await launchChrome(path, profile).then((c) => { stopChrome(c); return new Promise((ok) => c.proc.once("exit", ok)); });
    assert.equal(existsSync(owner), false, "so the profile could be taken, used and given back");

    // Two start at the same moment and both find a dead owner's file: one of them ends up with the
    // file, and the other finds that out before it starts a Chrome. (Here the other's file appears
    // just after ours is made, as it would if they had removed ours as the dead one.)
    // (A Chrome it did start is stopped, so this fails rather than waits on it.)
    await assert.rejects(launchChrome(path, profile, 40_000, process.pid, { taken: () => writeFileSync(owner, theirs()) }).then((c) => { c.proc.kill("SIGKILL"); return c; }),
      (e: unknown) => e instanceof BrowserInUse && e.owner === other.pid);
    await new Promise((ok) => setTimeout(ok, 500));
    assert.equal(execFileSync("ps", ["-ax", "-o", "command="], { encoding: "utf8" }).includes(`--user-data-dir=${profile}`), false, "no Chrome was started on their profile");
    assert.equal(JSON.parse(readFileSync(owner, "utf8")).token, "theirs", "and their file is left as it is");
  } finally {
    other.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
