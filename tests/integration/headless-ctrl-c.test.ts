// One Ctrl+C in a real terminal, on the real headless run: it stops, and says and keeps what a stopped
// run does. The terminal is a pty from python3's own library (on macOS with Xcode's tools and on CI's
// Linux and macOS alike), since Node has none; without a python3 there's no terminal to press it in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";
import { startFakeApi } from "../helpers/fake-api.ts";

// Runs a command with a terminal of its own, shows what it prints, presses Ctrl+C for each byte it's
// sent, and ends with the command's own exit code.
const TERMINAL = `
import os, pty, select, sys
pid, fd = pty.fork()
if pid == 0: os.execvp(sys.argv[1], sys.argv[1:])
heard = [fd, 0]
while True:
    for r in select.select(heard, [], [])[0]:
        try: data = os.read(r, 65536)
        except OSError: data = b""
        if r == 0 and data: os.write(fd, b"\\x03" * len(data))
        elif r == 0: heard.remove(0)
        elif data: os.write(1, data)
        else: sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;
const skip = spawnSync("python3", ["-c", "import pty, os; os.waitstatus_to_exitcode"]).status === 0 ? false : "no python3 here to make a terminal with";

// Every model call is held, so the run is at work when Ctrl+C comes.
let letGo = () => {};
const held = new Promise<void>((done) => { letGo = done; });
const api = await startFakeApi(async () => { await held; return { text: "Too late." }; });
after(async () => { letGo(); await api.close(); });

/** The run in an outpost of its own, Ctrl+C pressed once while the Quartermaster is thinking. */
async function pressOnce(name: string, command: string[]) {
  const dir = enterSandbox(name);
  for (const f of ["src", "scripts", "package.json"]) symlinkSync(join(REPO, f), join(dir, f));
  api.seen.length = 0;
  const child = spawn("python3", ["-c", TERMINAL, ...command], { cwd: dir, env: { ...process.env, ANTHROPIC_BASE_URL: api.url }, stdio: ["pipe", "pipe", "inherit"] });
  const ended = once(child, "exit");
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  const giveUp = setTimeout(() => child.kill("SIGKILL"), 60_000);
  try {
    while (!api.seen.length && child.exitCode === null) await wait(20);
    await wait(100);
    child.stdin.write("c");
    const [status] = await ended;
    const log = join(dir, "camp", "quest-log.jsonl");
    return { status, out, dir, log: existsSync(log) ? readFileSync(log, "utf8") : "" };
  } finally { clearTimeout(giveUp); child.kill("SIGKILL"); }
}

test("one Ctrl+C stops a headless run with a terminal at both ends, where it comes as a key", { skip }, async () => {
  const r = await pressOnce("ctrl-c-key", [process.execPath, "--import", "tsx", "src/headless.ts", "hello"]);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /Stopped by the user/);
  assert.match(r.log, /"stopped"/, "the run is on the quest log as stopped");
});

test("one Ctrl+C stops it under npm with its answer sent to a file, where it comes as two signals", { skip }, async () => {
  const r = await pressOnce("ctrl-c-npm", ["sh", "-c", "npm run headless -- hello > answer.txt"]);
  assert.equal(r.status, 2, r.out);
  assert.match(readFileSync(join(r.dir, "answer.txt"), "utf8"), /Stopped by the user/);
  assert.match(r.log, /"stopped"/, "the run is on the quest log as stopped");
});
