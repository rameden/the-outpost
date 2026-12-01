import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { joined, loginPath, pathIn, shellArgs, shellFor } from "./shellpath.ts";

const MARK = "__OUTPOST_PATH__";
const BARE = "/usr/bin:/bin:/usr/sbin:/sbin";
const posix = process.platform !== "win32";

test("shellFor: the system's word, then the account's, then zsh", () => {
  assert.equal(shellFor({ SHELL: "/opt/homebrew/bin/fish" }, () => "/bin/bash"), "/opt/homebrew/bin/fish");
  assert.equal(shellFor({}, () => "/bin/bash"), "/bin/bash");
  assert.equal(shellFor({ SHELL: "" }, () => null), "/bin/zsh");
  assert.equal(shellFor({ SHELL: "zsh" }, () => { throw new Error("no account entry"); }), "/bin/zsh");
});

test("shellArgs: a login shell and an interactive one, asked once", () => {
  const [flags, command, ...more] = shellArgs();
  assert.equal(flags, "-ilc");
  assert.match(command, /printenv PATH/);
  assert.deepEqual(more, []);
});

test("pathIn: what's between the marks, whatever the start-up files printed around it", () => {
  assert.equal(pathIn(`${MARK}\n/a:/b\n${MARK}\n`), "/a:/b");
  assert.equal(pathIn(`Welcome back!\n${MARK}\n/a:/b\n${MARK}\nbye\n`), "/a:/b");
  assert.equal(pathIn(`${MARK} noise ${MARK}\n${MARK}\n/a:/b\n${MARK}\n`), "/a:/b"); // the last two
});

test("pathIn: nothing when the shell didn't say", () => {
  for (const out of ["", "/a:/b\n", `${MARK}\n/a:/b\n`, `${MARK}\n${MARK}\n`, `${MARK}\n/a\n/b\n${MARK}\n`]) assert.equal(pathIn(out), null, JSON.stringify(out));
});

test("joined: the shell's folders first, then what only the app's PATH had, each once", () => {
  assert.equal(joined("/nvm/bin:/usr/bin:/bin", "/usr/bin:/bin:/usr/sbin", ":"), "/nvm/bin:/usr/bin:/bin:/usr/sbin");
  assert.equal(joined("/a::/a:/b", undefined, ":"), "/a:/b");
  assert.equal(joined("/a", "", ":"), "/a");
});

// A stand-in for the shell: a script that does `body` whatever it's run with.
function fakeShell(body: string): { shell: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "outpost-shell-"));
  const shell = join(dir, "fakesh");
  writeFileSync(shell, `#!/bin/sh\n${body}\n`);
  chmodSync(shell, 0o755);
  return { shell, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("loginPath: the PATH the shell answers with, with the app's own folders after it", { skip: !posix }, async () => {
  const { shell, done } = fakeShell(`echo "Last login: today"; echo ${MARK}; echo /home/me/.nvm/bin:/home/me/.local/bin:/usr/bin; echo ${MARK}`);
  try {
    const got = await loginPath({ PATH: BARE }, { shell });
    assert.equal(got.fromShell, true);
    assert.equal(got.path, "/home/me/.nvm/bin:/home/me/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    assert.match(got.note, /^PATH from fakesh/);
  } finally { done(); }
});

test("loginPath: a real shell is asked the way the app asks it", { skip: !posix }, async () => {
  const got = await loginPath({ PATH: BARE, HOME: tmpdir() }, { shell: "/bin/sh" });
  assert.equal(got.fromShell, true);
  for (const dir of BARE.split(":")) assert.ok(got.path.split(":").includes(dir), `${dir} is still on it`);
});

test("loginPath: keeps the PATH it has when the shell takes too long, and says so", { skip: !posix }, async () => {
  const { shell, done } = fakeShell("sleep 30");
  try {
    const began = Date.now();
    const got = await loginPath({ PATH: BARE }, { shell, wait: 300 });
    assert.ok(Date.now() - began < 5_000, "it didn't wait for the shell");
    assert.deepEqual({ path: got.path, fromShell: got.fromShell }, { path: BARE, fromShell: false });
    assert.match(got.note, /didn't answer in 0\.3s/);
  } finally { done(); }
});

test("loginPath: keeps the PATH it has when the shell says nothing or isn't there", { skip: !posix }, async () => {
  const { shell, done } = fakeShell("exit 3");
  try {
    const quiet = await loginPath({ PATH: BARE }, { shell });
    assert.deepEqual({ path: quiet.path, fromShell: quiet.fromShell }, { path: BARE, fromShell: false });
    assert.match(quiet.note, /didn't say/);
  } finally { done(); }
  const missing = await loginPath({ PATH: BARE }, { shell: "/no/such/shell" });
  assert.deepEqual({ path: missing.path, fromShell: missing.fromShell }, { path: BARE, fromShell: false });
  assert.match(missing.note, /couldn't run/);
});

test("loginPath: nothing to ask on Windows", async () => {
  const got = await loginPath({ PATH: "C:\\Windows" }, { platform: "win32" });
  assert.deepEqual({ path: got.path, fromShell: got.fromShell }, { path: "C:\\Windows", fromShell: false });
});
