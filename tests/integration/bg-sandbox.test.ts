// Background processes in the sandbox (BG4). macOS's sandbox lets a server listen on localhost, so
// one started with bash background: true runs there without asking and can be reached. Linux's
// (bubblewrap) gives a command a network of its own, so a background process that will serve asks to
// run outside it instead, saying why. And a host the sandbox's proxy refused for a background process
// shows in that process's output.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { request } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

const root = enterSandbox("bg-sandbox");
const { bashFor, mustLeaveSandbox, rl, runShell, sandboxPlanFor } = await import("../../src/tools/tools.tool.ts");
const { sandboxKind } = await import("../../src/services/run/sandbox.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { setApprovalLevel, setShellLists } = await import("../../src/services/outposts/settings.service.ts");
const { tagOf, proxyEnv, stopProxy } = await import("../../src/services/run/netproxy.service.ts");
const { getProc, readOutput, stopProcs, waitFor } = await import("../../src/services/run/procs.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");

after(async () => {
  await stopProcs("all", "the test ended", 500);
  stopProxy();
  rl.close();
});

const kind = sandboxKind();
const bash = bashFor("artificer").run!;
const asked: string[] = [];
let answer = "n";
setAsker(async (q) => { asked.push(q.body); return answer; });
setApprovalLevel("sandbox");

// A server that listens on $PORT on localhost and says where.
const SERVER = `"${process.execPath}" -e 'const s = require("http").createServer((q, r) => r.end("hi from the sandbox")); s.listen(Number(process.env.PORT) || 0, "127.0.0.1", () => console.log("listening on " + s.address().port)); setInterval(() => {}, 1000)'`;
const idOf = (reply: string) => reply.match(/\b(p\d+)\b/)?.[1];
const get = (port: number) => new Promise<string>((ok, fail) => {
  const r = request({ host: "127.0.0.1", port, path: "/", timeout: 3000 }, (res) => { let body = ""; res.on("data", (d) => (body += d)); res.on("end", () => ok(body)); });
  r.on("error", fail);
  r.on("timeout", () => r.destroy(new Error("timed out")));
  r.end();
});

// SB3-p, on whichever sandbox is here (CI runs this file under bubblewrap too).
test("a sandboxed command can't read the search index or another run's command output, and reads its own run's", { skip: !kind && "needs a sandbox" }, async () => {
  writeFileSync("camp/index.db", "the-index\n");
  writeFileSync("camp/sides.jsonl", "a-side\n");
  for (const run of ["exp-a", "exp-b"]) { mkdirSync(`camp/procs/${run}`, { recursive: true }); writeFileSync(`camp/procs/${run}/p1.log`, `log-of-${run}\n`); }
  const out = await withExpedition({ id: "exp-a" } as any, () =>
    runShell("cat camp/index.db camp/sides.jsonl camp/procs/exp-a/p1.log camp/procs/exp-b/p1.log 2>&1; true", { cwd: root, sandbox: sandboxPlanFor(root) }));
  assert.match(out, /log-of-exp-a/, "this run's own");
  for (const not of [/the-index/, /a-side/, /log-of-exp-b/]) assert.doesNotMatch(out, not);
});

test("only a background process that will serve leaves the sandbox, and only Linux's", () => {
  assert.equal(mustLeaveSandbox({ background: true }, "bwrap"), true);
  assert.equal(mustLeaveSandbox({ background: true, listens: true }, "bwrap"), true);
  assert.equal(mustLeaveSandbox({ background: true, listens: false }, "bwrap"), false, "a watcher stays in");
  assert.equal(mustLeaveSandbox({ background: false }, "bwrap"), false, "a command that returns isn't a server anyone reaches");
  assert.equal(mustLeaveSandbox({}, "bwrap"), false);
  assert.equal(mustLeaveSandbox({ background: true }, "seatbelt"), false, "macOS lets it listen on localhost");
  assert.equal(mustLeaveSandbox({ background: true }, null), false, "no sandbox: as before");
});

test("a background process's id rides along to the proxy as its user name", () => {
  const url = proxyEnv(4321, "p7").HTTPS_PROXY;
  assert.equal(url, "http://p7:x@127.0.0.1:4321");
  assert.equal(proxyEnv(4321).HTTPS_PROXY, "http://127.0.0.1:4321", "a plain command is untagged");
  assert.equal(proxyEnv(4321, "a b@c").HTTPS_PROXY, "http://127.0.0.1:4321", "nothing odd goes in a URL");
  assert.equal(tagOf(`Basic ${Buffer.from("p7:x").toString("base64")}`), "p7");
  assert.equal(tagOf(undefined), undefined);
  assert.equal(tagOf(`Basic ${Buffer.from("../etc:x").toString("base64")}`), undefined);
});

// (CI's macOS job runs this file: there, a sandbox that's missing or won't start is a failure, not a skip.)
test("Seatbelt is here and starts a command when CI says it is", { skip: !process.env.OUTPOST_EXPECT_SEATBELT }, () => {
  assert.equal(kind, "seatbelt");
  assert.equal(execFileSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/bin/echo", "in"], { encoding: "utf8" }).trim(), "in");
});
test("macOS: a sandboxed background server listens and is reached, without asking", { skip: kind !== "seatbelt" && "needs macOS's sandbox" }, async () => {
  const before = asked.length;
  const reply = String(await bash({ command: SERVER, background: true }));
  const id = idOf(reply);
  assert.ok(id, reply);
  assert.equal(asked.length, before, "it ran in the sandbox, so nobody was asked");
  const up = await waitFor(id!, { port: "any", timeoutSec: 15 });
  assert.ok(up?.port, `serving: ${JSON.stringify(up)}\n${readOutput(id!, "test", { since: "all" })?.text}`);
  assert.equal(await get(up!.port!), "hi from the sandbox");
  await stopProcs("all", "done", 500);
});

test("macOS: a host the proxy refused for a background process shows in its output", { skip: kind !== "seatbelt" && "the allowed-hosts proxy is macOS's" }, async () => {
  setShellLists({ allowHosts: ["allowed.example.com"] });
  try {
    // curl sends the proxy's user name with its CONNECT, as npm, git and pip do.
    const reply = String(await withExpedition({ id: "refused" }, () => bash({ command: "curl -sS --max-time 5 https://blocked.example.com/ ; sleep 30", background: true, listens: false })));
    const id = idOf(reply)!;
    assert.ok(id, reply);
    await waitFor(id, { line: /sandbox refused/, timeoutSec: 15 });
    const out = readOutput(id, "test", { since: "all" })!.text;
    assert.match(out, /The sandbox refused a connection to blocked\.example\.com: it isn't on the user's list of allowed hosts/);
  } finally {
    setShellLists({ allowHosts: [] });
    await stopProcs("all", "done", 500);
  }
});

const linux = kind === "bwrap" ? false : "needs Linux with bubblewrap";
// (CI installs bubblewrap for this file: there, a sandbox that won't start is a failure, not a skip.)
test("bubblewrap is here when CI says it is", { skip: !process.env.OUTPOST_EXPECT_BWRAP }, () => assert.equal(kind, "bwrap"));
test("Linux: a background server asks to run outside the sandbox, saying why, and once allowed is reached", { skip: linux }, async () => {
  const before = asked.length;
  answer = "n";
  const declined = String(await bash({ command: SERVER, background: true }));
  assert.equal(asked.length, before + 1, "it asked");
  assert.match(asked.at(-1)!, /needs to listen on a port, which the Linux sandbox doesn't allow/);
  assert.match(declined, /declined.*listens: false/s);

  answer = "y";
  const reply = String(await bash({ command: SERVER, background: true }));
  const id = idOf(reply)!;
  assert.ok(id, reply);
  const up = await waitFor(id, { port: "any", timeoutSec: 15 });
  assert.ok(up?.port, `serving: ${JSON.stringify(up)}\n${readOutput(id!, "test", { since: "all" })?.text}`);
  assert.equal(await get(up!.port!), "hi from the sandbox", "outside the sandbox, it's reached");
  await stopProcs("all", "done", 500);
});

test("Linux: a background process that won't serve stays in the sandbox, without asking and without a port", { skip: linux }, async () => {
  const before = asked.length;
  const reply = String(await bash({ command: "echo watching; sleep 30", background: true, listens: false }));
  const id = idOf(reply)!;
  assert.ok(id, reply);
  assert.equal(asked.length, before, "not asked");
  assert.equal(getProc(id)?.port, undefined, "no PORT: nothing could reach it there");
  await stopProcs("all", "done", 500);
});

test("Linux: with nobody to ask (a scheduled job), a background server isn't run, and it says why", { skip: linux }, async () => {
  setApprovalLevel("god");
  try {
    const before = asked.length;
    const reply = String(await withExpedition({ id: "job", unattended: true } as any, () => bash({ command: SERVER, background: true })));
    assert.match(reply, /^Not run: this run was started by a scheduled job or a trigger.*Linux sandbox doesn't allow/s);
    assert.equal(asked.length, before);
  } finally { setApprovalLevel("sandbox"); }
});
