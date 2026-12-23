// The crew's background processes as the Terminal pane and the feed's chips ask for them: listed,
// read and stopped from this machine, and refused from any other. A real process, started the way
// the crew's bash does it (procs.service.ts), and the "process" events it sends on the way.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { holdPort } from "../../tests/helpers/port.ts";

const camp = enterSandbox("terminal-routes");
// (Held, listening, until the server below takes it over: tests/helpers/port.ts.)
const held = await holdPort();
const { port } = held;
process.env.CAMP_PORT = String(port);

const { listener } = await import("./router.ts");
const { terminalRoutes } = await import("./terminal.routes.ts");
const { TOKEN } = await import("../services/outposts/key.service.ts");
const { startProc, localSpawner, resetProcsForTests, stopProcs, forgetEnded, sweepOrphans, PROCS_FILE, KEEP_AFTER_RUN_MS } = await import("../services/run/procs.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");
// (the settings the routes reach load the crew's tools, and with them the terminal's readline: let it go, or the test never exits)
const { rl } = await import("../services/run/terminal.service.ts");

const server = http.createServer(listener(terminalRoutes));
await new Promise<void>((ok) => server.listen(held.server, ok));
after(async () => { await resetProcsForTests(); server.close(); server.closeAllConnections(); rl.close(); });

const RELAY = { "x-forwarded-for": "203.0.113.9" }; // what a proxy adds
async function ask(method: "GET" | "POST", path: string, body?: unknown, away = false): Promise<[number, any]> {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { "x-camp-token": TOKEN, ...(away ? RELAY : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  return [r.status, await r.json().catch(() => null)];
}

test("from another machine, none of them answers", async () => {
  for (const path of ["/api/term/procs", "/api/term/procs/output?id=p1"]) assert.equal((await ask("GET", path, undefined, true))[0], 403, `GET ${path}`);
  assert.equal((await ask("POST", "/api/term/procs/stop", { id: "p1" }, true))[0], 403);
  assert.equal((await ask("POST", "/api/term/procs/seen", { id: "p1" }, true))[0], 403);
});

test("a process is listed, its output read, and it's stopped; each step is a process event", async () => {
  const events: any[] = [];
  const off = onEvent((e) => { if (e.type === "process") events.push(e); });
  after(off);
  assert.deepEqual(await ask("GET", "/api/term/procs"), [200, { procs: [], left: [] }]);

  // A script of its own.
  writeFileSync(join(camp, "serve.js"), "console.log('up and listening'); setInterval(() => {}, 1000);\n");
  const command = "node serve.js";
  const started = await startProc({ command, cwd: camp, owner: { agent: "artificer", expedition: "e1", quest: "q1" }, spawn: localSpawner(command, camp), port: false });
  assert.ok("proc" in started, JSON.stringify(started));
  const id = started.proc.id;

  const [status, list] = await ask("GET", "/api/term/procs");
  assert.equal(status, 200);
  assert.deepEqual(list.procs.map((p: any) => [p.id, p.command, p.state, p.owner.agent]), [[id, command, "running", "artificer"]]);

  const [read, out] = await ask("GET", `/api/term/procs/output?id=${id}`);
  assert.equal(read, 200);
  assert.match(out.text, /up and listening/);
  assert.equal(out.proc.id, id);
  // The page reads all of it each time: reading doesn't use up what the crew member hasn't seen.
  assert.match((await ask("GET", `/api/term/procs/output?id=${id}`))[1].text, /up and listening/);
  // Or, with from, only what's new since what it has.
  const [, since] = await ask("GET", `/api/term/procs/output?id=${id}&from=${out.total}`);
  assert.deepEqual([since.text, since.start, since.total], ["", out.total, out.total]);

  const [stopped, body] = await ask("POST", "/api/term/procs/stop", { id });
  assert.equal(stopped, 200);
  assert.equal(body.proc.state, "stopped");
  assert.equal(body.proc.why, "stopped by you");

  assert.deepEqual(events.map((e) => [e.id, e.state, e.expeditionId, e.questId, e.who]), [[id, "started", "e1", "q1", "artificer"], [id, "exited", "e1", "q1", "artificer"]]);
  assert.equal(events[1].end, "stopped by you");
});

test("one that isn't there is a 404", async () => {
  assert.equal((await ask("GET", "/api/term/procs/output?id=p999"))[0], 404);
  assert.equal((await ask("POST", "/api/term/procs/stop", { id: "p999" }))[0], 404);
});

test("one that ended and is no longer kept is a 410 that says where its log is", async () => {
  const started = await startProc({ command: "echo done", cwd: camp, owner: { agent: "artificer", expedition: "e-gone" }, port: false });
  assert.ok("proc" in started);
  await stopProcs({ expedition: "e-gone" });
  forgetEnded(Date.now() + KEEP_AFTER_RUN_MS);
  const [status, body] = await ask("GET", `/api/term/procs/output?id=${started.proc.id}&from=0`);
  assert.equal(status, 410);
  assert.match(body.error, new RegExp(`no longer kept here; all of it is in .*${started.proc.id}\\.log`));
  assert.equal((await ask("POST", "/api/term/procs/stop", { id: started.proc.id }))[0], 410);
});

test("one a killed outpost left that isn't known to have gone is listed with why, until you take it off", async () => {
  writeFileSync(PROCS_FILE, JSON.stringify({ next: 71, procs: [{ id: "p70", command: "npm run dev", cwd: camp, owner: { agent: "artificer", expedition: "e-left" }, scope: "expedition", startedAt: Date.now(), log: "", seen: Date.now(), by: { pid: 2 ** 30, start: "never", run: "another life" } }] }));
  await sweepOrphans(100);
  const [, list] = await ask("GET", "/api/term/procs");
  assert.deepEqual(list.left.map((k: any) => [k.id, k.command, k.agent]), [["p70", "npm run dev", "artificer"]]);
  assert.ok(list.left[0].note);
  assert.deepEqual(list.procs.filter((p: any) => p.id === "p70"), [], "it isn't one of this outpost's own");
  assert.equal((await ask("POST", "/api/term/procs/seen", { id: "p70" }))[0], 200);
  assert.deepEqual((await ask("GET", "/api/term/procs"))[1].left, []);
  const [status, body] = await ask("POST", "/api/term/procs/seen", { id: "p70" });
  assert.deepEqual([status, body.error], [404, "That process isn't on the list any more."]);
});
