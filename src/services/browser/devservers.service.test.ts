// The dev servers the address bar suggests: reading lsof, ss and ps, and picking out the ports whose
// processes came from one of the outpost's terminals or the crew's commands. And, for real, a
// server this test starts the way the crew would (runShell), found on macOS and Linux.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("devservers");
const { inGroup, linkName, nameShell, noteShell, parseLsof, parsePs, parseSs, pickServers, shellEnded, shortCommand } = await import("./devservers.service.ts");
type Root = import("./devservers.service.ts").Root;
const { runShell, rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const LSOF = `p1542
clghub_agent
f26
n127.0.0.1:9010
p4001
cnode
f17
n*:5173
f18
n[::1]:5173
p4100
cpython3
f3
n192.168.1.20:8000
`;

test("lsof: each socket under the process before it, IPv6 and wildcards included", () => {
  assert.deepEqual(parseLsof(LSOF), [
    { pid: 1542, host: "127.0.0.1", port: 9010 },
    { pid: 4001, host: "*", port: 5173 },
    { pid: 4001, host: "[::1]", port: 5173 },
    { pid: 4100, host: "192.168.1.20", port: 8000 },
  ]);
  assert.deepEqual(parseLsof(""), []);
});

test("ss: the local address and each process sharing the socket; other states are skipped", () => {
  const out = [
    `LISTEN 0      511        127.0.0.1:5173       0.0.0.0:*    users:(("node",pid=4001,fd=20))`,
    `LISTEN 0      4096            [::]:3000          [::]:*    users:(("node",pid=4200,fd=19),("node",pid=4201,fd=19))`,
    `LISTEN 0      128    [fe80::1%eth0]:22           [::]:*`,
    `ESTAB  0      0          127.0.0.1:5173     127.0.0.1:50000 users:(("node",pid=4001,fd=21))`,
    ``,
  ].join("\n");
  assert.deepEqual(parseSs(out), [
    { pid: 4001, host: "127.0.0.1", port: 5173 },
    { pid: 4200, host: "[::]", port: 3000 },
    { pid: 4201, host: "[::]", port: 3000 },
  ]);
});

test("ps: parent, group and command line by pid", () => {
  const procs = parsePs("    1     0     1 /sbin/launchd\n 4001  3999  3999 node /a/b/node_modules/.bin/vite --port 5173\n");
  assert.deepEqual(procs.get(4001), { ppid: 3999, pgid: 3999, command: "node /a/b/node_modules/.bin/vite --port 5173" });
  assert.equal(procs.get(1)?.ppid, 0);
  assert.equal(procs.size, 2);
});

test("a command is shown with each path by its last part, and cut short when long", () => {
  assert.equal(shortCommand("node /Users/me/app/node_modules/.bin/vite --port 5173"), "node vite --port 5173");
  assert.equal(shortCommand("python3 -m http.server --bind=0.0.0.0 http://x/y"), "python3 -m http.server --bind=0.0.0.0 http://x/y");
  assert.ok(shortCommand("x ".repeat(50)).endsWith("…"));
  assert.ok(shortCommand("x ".repeat(50)).length <= 60);
});

test("only ports from the outpost's terminals and the crew's commands are picked, one per port", () => {
  // 100: a terminal's shell → 101 npm → 102 node (vite, on 5173, both v4 and v6).
  // 200: a crew command, finished: its server 202's parent is launchd, but it's still in group 200.
  // 300: something you started yourself, elsewhere (on 8080): not ours.
  const procs = parsePs([
    "  1     0   1 /sbin/launchd",
    "100     1 100 -zsh",
    "101   100 101 npm run dev",
    "102   101 101 node /p/web/node_modules/.bin/vite",
    "202     1 200 node server.js",
    "300     1 300 node other.js",
  ].join("\n"));
  const listening = [
    { pid: 102, host: "*", port: 5173 }, { pid: 102, host: "[::1]", port: 5173 },
    { pid: 202, host: "127.0.0.1", port: 3000 },
    { pid: 300, host: "*", port: 8080 },
    { pid: 999, host: "*", port: 9999 }, // a process ps didn't list
  ];
  const roots: Root[] = [
    { pid: 100, from: "terminal", folder: "/Users/me/code/web", terminal: "web" },
    { pid: 200, from: "crew", folder: "/Users/me/code/api/src", command: "nohup node server.js > log 2>&1 &" },
  ];
  const links = [{ name: "api", path: "/Users/me/code/api" }];
  assert.deepEqual(pickServers(listening, procs, roots, (f) => linkName(links, f)), [
    { port: 3000, url: "http://localhost:3000/", command: "nohup node server.js > log 2>&1 &", from: "crew", project: "api" },
    { port: 5173, url: "http://localhost:5173/", command: "node vite", from: "terminal", project: "web", terminal: "web" },
  ]);
  assert.deepEqual(pickServers(listening, procs, []), []);
});

test("a crew member's background process says whose it is and its id", () => {
  const procs = parsePs("200 1 200 sh -c npm run dev\n201 200 200 node vite\n");
  const roots: Root[] = [{ pid: 200, from: "crew", folder: "/x/web", command: "npm run dev", by: "Artificer", proc: "p3" }];
  assert.deepEqual(pickServers([{ pid: 201, host: "*", port: 3104 }], procs, roots), [
    { port: 3104, url: "http://localhost:3104/", command: "npm run dev", from: "crew", by: "Artificer", proc: "p3", project: "web" },
  ]);
  nameShell(12345, { by: "Artificer", proc: "p9" }); // (one that was never noted: nothing happens)
});

test("what a process group listens on: its own processes, and what they started, even in a group of their own", () => {
  // 500 leads the group: sh → node (in it) → a worker that made a group of its own (600). 700 isn't ours.
  const procs = parsePs([
    "500   1 500 sh -c npm start",
    "501 500 500 node server.js",
    "600 501 600 node worker.js",
    "700   1 700 node other.js",
  ].join("\n"));
  const listening = [
    { pid: 501, host: "127.0.0.1", port: 3101 }, { pid: 600, host: "*", port: 9229 },
    { pid: 700, host: "*", port: 8080 }, { pid: 999, host: "*", port: 9999 },
  ];
  assert.deepEqual(inGroup(listening, procs, 500).map((l) => l.port), [3101, 9229]);
  assert.deepEqual(inGroup(listening, procs, 700).map((l) => l.port), [8080]);
  assert.deepEqual(inGroup(listening, procs, 4242), []);
});

test("a server bound to one other address is opened there", () => {
  const procs = parsePs("100 1 100 -zsh\n101 100 101 python3 -m http.server\n");
  const got = pickServers([{ pid: 101, host: "192.168.1.20", port: 8000 }, { pid: 101, host: "[fe80::2]", port: 8001 }], procs, [{ pid: 100, from: "terminal", folder: "/x" }]);
  assert.deepEqual(got.map((s) => s.url), ["http://192.168.1.20:8000/", "http://[fe80::2]:8001/"]);
});

test("the innermost linked folder names a folder's project", () => {
  const links = [{ name: "mono", path: "/c/mono" }, { name: "app", path: "/c/mono/packages/app" }];
  assert.equal(linkName(links, "/c/mono/packages/app/src"), "app");
  assert.equal(linkName(links, "/c/mono/docs"), "mono");
  assert.equal(linkName(links, "/c/monorail"), undefined);
});

test("a crew command whose group has gone is forgotten; noting nothing is harmless", () => {
  noteShell(undefined, "ls", "/x");
  shellEnded(undefined);
  noteShell(2 ** 22 + 12345, "ls", "/x"); // (no such process group)
  shellEnded(2 ** 22 + 12345);
});

test("for real: a server started by a crew command is found, with its command", { skip: process.platform !== "darwin" && process.platform !== "linux" ? "macOS and Linux only" : false }, async () => {
  const { devServers } = await import("./devservers.service.ts");
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "devservers-"));
  const portFile = join(dir, "port");
  // A server in the background, as the crew starts one: the command returns, the server stays.
  const script = `const s=require("http").createServer((q,r)=>r.end("hi")).listen(0,"127.0.0.1",()=>require("fs").writeFileSync(${JSON.stringify(portFile)},String(s.address().port)));setTimeout(()=>process.exit(0),20000)`;
  await runShell(`nohup ${JSON.stringify(process.execPath)} -e '${script}' > /dev/null 2>&1 &`, { cwd: dir });
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) { try { port = Number(readFileSync(portFile, "utf8")); } catch { await new Promise((ok) => setTimeout(ok, 50)); } }
  assert.ok(port, "the server started");
  try {
    await new Promise((ok) => setTimeout(ok, 2100)); // (past any answer kept from before)
    const found = (await devServers()).find((s) => s.port === port);
    assert.ok(found, `port ${port} is suggested`);
    assert.equal(found.from, "crew");
    assert.equal(found.url, `http://localhost:${port}/`);
    assert.match(found.command, /^nohup /);
  } finally {
    const procs = parsePs((await import("node:child_process")).execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,command="], { encoding: "utf8" }));
    for (const [pid, p] of procs) if (p.command.includes(portFile)) try { process.kill(pid); } catch { /* gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("what a run leaves running is stopped when it ends; a quest's end stops only what runs in its own worktrees", { skip: process.platform === "win32" && "no process groups on Windows" }, async () => {
  const { stopLeftBehind } = await import("./devservers.service.ts");
  const { withExpedition, withQuest } = await import("../run/context.service.ts");
  const { mkdtempSync, mkdirSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "leftbehind-"));
  const [tree, elsewhere, other] = ["tree", "elsewhere", "other"].map((f) => { mkdirSync(join(dir, f)); return join(dir, f); });
  // A program in the background, as the crew starts a server; its pid, from what the command printed.
  const start = async (cwd: string) => Number((await runShell(`nohup ${JSON.stringify(process.execPath)} -e 'setInterval(() => {}, 1000)' > /dev/null 2>&1 & echo $!`, { cwd })).trim());
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const pids: number[] = [];
  try {
    await withExpedition({ id: "exp-1" }, () => withQuest("q-1", async () => { pids.push(await start(tree), await start(elsewhere)); }));
    await withExpedition({ id: "exp-2" }, async () => { pids.push(await start(other)); });
    const [inTree, outside, otherRun] = pids;
    assert.ok(pids.every(alive), "all three are running");
    assert.equal(await stopLeftBehind({ quest: "q-1", under: [tree] }), 1);
    assert.equal(alive(inTree), false, "the one in the quest's worktree is stopped when the quest ends");
    assert.equal(alive(outside), true, "what it started elsewhere is left for the rest of the run");
    assert.equal(await stopLeftBehind({ expedition: "exp-1" }), 1);
    assert.equal(alive(outside), false, "and stopped when the run ends");
    assert.equal(alive(otherRun), true, "another run's is none of its business");
    assert.equal(await stopLeftBehind({ expedition: "exp-2" }), 1);
    assert.equal(alive(otherRun), false);
    assert.equal(await stopLeftBehind({ expedition: "exp-2" }), 0, "a second time, there's nothing left to stop");
  } finally {
    for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* stopped, as it should be */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
