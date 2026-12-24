// One Ctrl+C in a real terminal, on the real headless run: it stops, and says and keeps what a stopped
// run does. The terminal is a pty from python3's own library (it's on CI's Linux and macOS, where ci.yml
// names this file, and on a Mac with Xcode's tools), since Node has none; without a python3 there's no terminal to press it in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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

// The run's own end, beside the command's: npm can be gone before it, or end some other way. A run
// that was killed leaves its start here and no exit.
const RECORD = `
import { appendFileSync } from "node:fs";
if (process.argv[1]?.endsWith("src/headless.ts")) {
  const say = (what) => appendFileSync(process.env.RUN_ENDS, what + "\\n");
  say("pid " + process.pid);
  process.on("exit", (code) => say("exit " + code));
}
`;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The run in an outpost of its own, Ctrl+C pressed while the Quartermaster is thinking: once, or `times` in one go. */
async function press(name: string, command: string[], times = 1) {
  const dir = enterSandbox(name);
  for (const f of ["src", "scripts", "package.json"]) symlinkSync(join(REPO, f), join(dir, f));
  api.seen.length = 0;
  const ends = join(dir, "run-ends.txt"), record = join(dir, "record.mjs");
  writeFileSync(record, RECORD);
  const child = spawn("python3", ["-c", TERMINAL, ...command], { cwd: dir, env: { ...process.env, ANTHROPIC_BASE_URL: api.url, RUN_ENDS: ends, NODE_OPTIONS: `--import ${record}` }, stdio: ["pipe", "pipe", "inherit"] });
  const ended = once(child, "close") /* (its output is all in by then) */;
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  const giveUp = setTimeout(() => child.kill("SIGKILL"), 60_000);
  try {
    while (!api.seen.length && child.exitCode === null && child.signalCode === null) await wait(20);
    assert.ok(api.seen.length, `the run got as far as asking the model:\n${out}`);
    await wait(100);
    child.stdin.write("c".repeat(times));
    const [status] = await ended;
    const pid = Number(/^pid (\d+)/.exec(readFileSync(ends, "utf8"))?.[1]);
    for (let i = 0; i < 500 && alive(pid); i++) await wait(20);
    const own = /^exit (\d+)$/m.exec(readFileSync(ends, "utf8"))?.[1] ?? "none: it was killed";
    const log = join(dir, "camp", "quest-log.jsonl");
    return { status, own, out, dir, log: existsSync(log) ? readFileSync(log, "utf8") : "" };
  } finally { clearTimeout(giveUp); child.kill("SIGKILL"); }
}

const HEADLESS = [process.execPath, "--import", "tsx", "src/headless.ts", "hello"];

test("one Ctrl+C stops a headless run with a terminal at both ends, where it comes as a key", { skip }, async () => {
  const r = await press("ctrl-c-key", HEADLESS);
  assert.deepEqual({ run: r.own, command: r.status }, { run: "2", command: 2 }, `${r.out}\non the quest log: ${/"status":"\w+"/.exec(r.log)?.[0] ?? "nothing"}`);
  assert.match(r.out, /Ctrl\+C again to end it now/);
  assert.match(r.out, /Stopped by the user/);
  assert.match(r.log, /"stopped"/, "the run is on the quest log as stopped");
});

test("two keys at once are one press", { skip }, async () => {
  const r = await press("ctrl-c-keys", HEADLESS, 2);
  assert.deepEqual({ run: r.own, command: r.status }, { run: "2", command: 2 }, `${r.out}\non the quest log: ${/"status":"\w+"/.exec(r.log)?.[0] ?? "nothing"}`);
  assert.match(r.out, /Stopped by the user/);
});

test("one Ctrl+C stops it under npm with its answer sent to a file, where it comes as two signals", { skip }, async () => {
  // (exec: a shell left in front of it, as Linux's sh can be, dies of the Ctrl+C itself and its end is what's seen.)
  const r = await press("ctrl-c-npm", ["sh", "-c", "exec npm run headless -- hello > answer.txt"]);
  assert.deepEqual({ run: r.own, command: r.status }, { run: "2", command: 2 }, `${r.out}\non the quest log: ${/"status":"\w+"/.exec(r.log)?.[0] ?? "nothing"}`);
  assert.equal(r.out.split("Ctrl+C again to end it now").length - 1, 1, "said once, for the two signals");
  assert.match(readFileSync(join(r.dir, "answer.txt"), "utf8"), /Stopped by the user/);
  assert.match(r.log, /"stopped"/, "the run is on the quest log as stopped");
});
