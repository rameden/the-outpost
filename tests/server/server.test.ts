// The camp server as a process: started for real in a throwaway camp, so what's checked is what
// happens when it starts, is asked things, and is told to stop.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

const camp = enterSandbox("server");
// Every test here starts a camp of its own in this one folder, and some close theirs with a run
// going: left on, each such run would be picked up by the next test's camp (tests/server/queue-restart.test.ts covers that).
mkdirSync(join(camp, "camp"), { recursive: true });
writeFileSync(join(camp, "camp", "settings.json"), JSON.stringify({ agents: {}, pickUp: "off" }));


// code: the one-time sign-in code in the link it printed. token: the key that code was traded for.
type Camp = { child: ChildProcess; port: number; code: string; token: string; out: () => string; exited: Promise<number | null> };
const started: ChildProcess[] = [];
const login = (port: number, code: string) => fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
async function start(env: Record<string, string> = {}, opts: { signIn?: boolean } = {}): Promise<Camp> {
  const { child, port } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ...env });
  started.push(child);
  let text = "";
  child.stdout!.on("data", (d) => (text += d));
  child.stderr!.on("data", (d) => (text += d));
  const exited = new Promise<number | null>((ok) => child.on("exit", (code) => ok(code)));
  const code = await new Promise<string>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${text}`)), 30_000);
    const look = () => {
      const m = text.match(/\/#k=([0-9a-f]+)/);
      if (m) { clearTimeout(giveUp); child.stdout!.off("data", look); ok(m[1]); }
    };
    child.stdout!.on("data", look);
    void exited.then(() => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${text}`)); });
  });
  // Sign in the way the page does: the code, once, for the key.
  const token = opts.signIn === false ? "" : ((await (await login(port, code)).json()) as { token: string }).token;
  return { child, port, code, token, out: () => text, exited };
}
const stop = async (c: Camp) => { c.child.kill("SIGTERM"); return await c.exited; };
after(() => { for (const c of started) if (c.exitCode === null) c.kill("SIGKILL"); });

const get = (c: Camp, path: string, token: string | null = c.token) =>
  fetch(`http://127.0.0.1:${c.port}${path}`, { headers: token ? { "x-camp-token": token } : {} });

test("signing in: the link carries a code that works once, never the key; the page itself needs neither", async () => {
  const c = await start({}, { signIn: false });
  assert.doesNotMatch(c.out(), /[?&]t=/, "the key isn't printed");
  const key = readFileSync(join(camp, "camp", ".token"), "utf8").trim();
  assert.ok(!c.out().includes(key));
  // The page and its files hold nothing of the camp: anyone on this machine may fetch them.
  const page = await get(c, "/", null);
  assert.ok(page.status === 200 || page.status === 503, "served (or not built yet), with no key asked for");
  assert.ok(!(await page.text()).includes(key));
  assert.equal((await get(c, "/assets/nope.js", null)).status, 404);
  assert.equal((await get(c, "/api/ping", null)).status, 401, "what the page asks for does need the key");
  // Each page's own address is the same page (it reads the address to know what to show); the
  // camp's own paths keep their answers, and an address that's none of them isn't the page.
  const body = await (await get(c, "/", null)).text();
  for (const at of ["/c/c-1a2b", "/p/site/new", "/activity/jobs", "/memory/map?page=wiki%2Fa.md", "/settings/models", "/home"]) {
    const r = await get(c, at, null);
    assert.equal(r.status, page.status, at);
    assert.equal(await r.text(), body, at);
  }
  assert.equal((await get(c, "/api/nope", null)).status, 401);
  assert.equal((await get(c, "/assets/c/x.js", null)).status, 404);
  assert.equal((await get(c, "/elsewhere", null)).status, 401);
  // A wrong code gets nothing; the right one gets the key, once.
  assert.equal((await login(c.port, "0".repeat(32))).status, 401);
  assert.equal((await login(c.port, "")).status, 401);
  const first = await login(c.port, c.code);
  assert.equal(first.status, 200);
  assert.equal(((await first.json()) as any).token, key);
  const again = await login(c.port, c.code);
  assert.equal(again.status, 401, "a link that's been used is spent");
  assert.match(((await again.json()) as any).error, /Press Enter in the camp's terminal/);
  assert.equal((await get(c, "/api/ping", key)).status, 200);
  assert.equal(await stop(c), 0);
});

test("the page's key is the same after a restart (an open tab carries on), is yours alone to read, and can be renewed", async () => {
  const first = await start();
  assert.match(first.token, /^[0-9a-f]{48}$/);
  assert.notEqual(first.code, first.token);
  assert.equal(readFileSync(join(camp, "camp", ".token"), "utf8").trim(), first.token);
  assert.equal(statSync(join(camp, "camp", ".token")).mode & 0o777, 0o600);
  assert.equal((await get(first, "/api/state?full=0")).status, 200);
  assert.equal((await get(first, "/api/state?full=0", null)).status, 401, "no key, no answer");
  assert.equal((await get(first, "/api/state?full=0", "0".repeat(48))).status, 401);
  assert.equal(await stop(first), 0);

  const second = await start();
  assert.equal(second.token, first.token, "the link you already have open still works");
  assert.equal(await stop(second), 0);

  const renewed = await start({ CAMP_NEW_TOKEN: "1" });
  assert.notEqual(renewed.token, first.token);
  assert.equal((await get(renewed, "/api/state?full=0", first.token)).status, 401, "the old key stops working");
  assert.equal(await stop(renewed), 0);
});

test("it stays up through bad input, and stops promptly when told to", async () => {
  // A typo in a hand-edited file used to end the camp thirty seconds after every start.
  writeFileSync(join(camp, "camp", "jobs.json"), '[{"name": "broken", ');
  // A memory suggestion made after the page loaded: a light refresh still brings it (the inbox counts it).
  writeFileSync(join(camp, "camp", "memory-proposals.json"), JSON.stringify([{ id: "p1", kind: "keep", where: "about", text: "Prefers short answers" }]));
  const c = await start();
  const state = await get(c, "/api/state?full=0");
  assert.equal(state.status, 200);
  const light = await state.json() as any;
  assert.deepEqual(light.jobs, []);
  assert.deepEqual(light.memoryProposals.map((p: any) => p.id), ["p1"]);

  const post = (body: string) => fetch(`http://127.0.0.1:${c.port}/api/send`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body });
  const bad = await post('{"text": "hello"');
  assert.equal(bad.status, 400, "a malformed request is the sender's mistake, not a server error");
  assert.match((await bad.json() as any).error, /valid JSON/);
  assert.equal((await post(JSON.stringify({ text: "x".repeat(1_100_000) }))).status, 413);
  assert.equal((await post(JSON.stringify({ text: "" }))).status, 400);
  // A folder the page merely names is never handed to git.
  const status = await (await get(c, `/api/repo/status?link=nope&path=${encodeURIComponent("/tmp")}&base=--output%3Dx`)).json() as any;
  assert.equal(status.exists, false);

  const before = Date.now();
  assert.equal(await stop(c), 0, "SIGTERM ends it cleanly");
  assert.ok(Date.now() - before < 5000, "and without hanging");
  assert.equal((c.child as any).signalCode, null, "it exited on its own terms: the exit hooks ran");
});

test("two signals 5 ms apart are one Ctrl+C: it still stops in its own time, not cut short", async () => {
  const c = await start();
  c.child.kill("SIGINT");
  await new Promise((ok) => setTimeout(ok, 5));
  c.child.kill("SIGINT");
  assert.equal(await c.exited, 0);
});

test("Anthropic settings import, replace, and remove keys without exposing them", async (t) => {
  const provider = http.createServer((req, res) => {
    const accepted = ["Bearer environment-key-123456", "Bearer saved-key-123456"].includes(String(req.headers.authorization));
    res.writeHead(accepted ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(accepted ? { data: [], has_more: false, first_id: null, last_id: null } : { type: "error", error: { type: "authentication_error", message: "invalid key" } }));
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  const { port } = provider.address() as { port: number };
  const c = await start({ ANTHROPIC_API_KEY: "environment-key-123456", ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` });
  const post = (body: object, token: string | null = c.token) => fetch(`http://127.0.0.1:${c.port}/api/anthropic/key`, {
    method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-camp-token": token } : {}) }, body: JSON.stringify(body),
  });
  assert.equal((await post({ import: true }, null)).status, 401);
  const imported = await post({ import: true });
  assert.equal(imported.status, 200);
  const importedState = await imported.json() as any;
  assert.deepEqual(importedState.anthropic, { connected: true, saved: true, environment: true, from: "camp" });
  assert.ok(!JSON.stringify(importedState).includes("key-123456"));
  assert.equal((await post({ key: "saved-key-123456" })).status, 200);
  assert.equal((await post({ key: "invalid-key-123456" })).status, 400);
  assert.equal(JSON.parse(readFileSync(join(camp, "camp/providers.json"), "utf8")).anthropic.key, "saved-key-123456");
  const state = await (await get(c, "/api/state?full=0")).json() as any;
  assert.equal(state.anthropic.from, "camp");
  assert.ok(!JSON.stringify(state).includes("key-123456"));
  const removed = await (await post({ key: null })).json() as any;
  assert.deepEqual(removed.anthropic, { connected: true, saved: false, environment: true, from: "env" });
  assert.ok(!c.out().includes("key-123456"));
  assert.equal(await stop(c), 0);
});

test("a plan held for later starts from its card once, and only a plan that's there", async () => {
  const turn = { thread: "plan-1", expedition: "plan-1", agent: "quartermaster", direct: false, time: new Date().toISOString(), task: "Research it", reply: "The plan is ready.", status: "done" };
  writeFileSync(join(camp, "camp", "threads.jsonl"), [
    { ...turn, parked: { text: "1. Scout looks\n2. I write", ask: "ask_held" } },
    { ...turn, expedition: "plan-2", thread: "plan-2", parked: { text: "1. Old", ask: "ask_done" } },
    { ...turn, expedition: "plan-3", thread: "plan-2", started: "ask_done" },
  ].map((t) => JSON.stringify(t)).join("\n") + "\n");
  const c = await start();
  const post = (body: object) => fetch(`http://127.0.0.1:${c.port}/api/send`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
  const first = await post({ start: "ask_held" });
  assert.equal(first.status, 200);
  assert.equal((await first.json() as any).thread, "plan-1", "it carries on the conversation it was planned in");
  assert.equal((await post({ start: "ask_held" })).status, 409, "a second click doesn't start it twice");
  assert.equal((await post({ start: "ask_done" })).status, 409, "nor does one started before the camp restarted");
  assert.equal((await post({ start: "ask_nope" })).status, 404);
  assert.equal(await stop(c), 0);
});

test("in a plain chat, a crew member @mentioned anywhere in the message steps in; an email address isn't a mention", async () => {
  const turn = { thread: "chat-1", expedition: "chat-1", agent: "chat", direct: false, time: new Date().toISOString(), task: "Drone rules for Punta Cana?", reply: "Under 250 g you still register.", status: "done" };
  writeFileSync(join(camp, "camp", "threads.jsonl"), JSON.stringify(turn) + "\n");
  const c = await start();
  const post = (body: object) => fetch(`http://127.0.0.1:${c.port}/api/send`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
  const turns = () => readFileSync(join(camp, "camp", "threads.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };
  const r = await post({ text: "Can you have @scribe write a short email to dtac@idac.gov.do about it?", replyTo: "chat-1" });
  assert.equal(r.status, 200);
  assert.equal((await r.json() as any).thread, "chat-1", "they step into this conversation, and it stays a chat");
  await until(() => turns().some((t) => t.agent === "scribe"));
  assert.ok(turns().some((t) => t.agent === "scribe" && t.aside && t.thread === "chat-1"), "the Scribe took the turn");
  const mail = await post({ text: "Write to scribe@example.com for me", replyTo: "chat-1" });
  assert.equal(mail.status, 200);
  await until(() => turns().filter((t) => t.agent === "chat").length > 1);
  assert.equal(turns().filter((t) => t.agent === "scribe").length, 1, "an email address goes to the chat, not the Scribe");
  assert.equal(await stop(c), 0);
});

test("a message queued behind a run can be changed before it starts, and taking one out of the line keeps the rest waiting", async (t) => {
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  let first = true;
  const fake = await startFakeApi(() => { const slow = first; first = false; return { text: "All done.", ...(slow ? { delayMs: 3000 } : {}) }; });
  t.after(() => fake.close());
  const c = await start({ ANTHROPIC_BASE_URL: fake.url });
  const post = async (path: string, body: object) => {
    const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  const queued = async () => ((await (await get(c, "/api/state")).json()) as any).queued as { id: string; after: string | null; task: string; text?: string }[];
  const run = (await post("/api/send", { text: "Look into the slow page" })).json.id as string;
  const b = (await post("/api/send", { text: "Then the second thing", replyTo: run, after: run })).json.id as string;
  const cc = (await post("/api/send", { text: "Then the third thing", replyTo: run, after: b })).json.id as string;
  assert.equal((await queued()).find((q) => q.id === b)?.text, "Then the second thing", "its words in full, for the stack to edit");

  assert.equal((await post("/api/queue/edit", { id: cc, text: "Then the third thing, done properly" })).status, 200);
  const edited = (await queued()).find((q) => q.id === cc)!;
  assert.equal(edited.text, "Then the third thing, done properly");
  assert.equal(edited.task, "Then the third thing, done properly");
  assert.equal((await post("/api/queue/edit", { id: cc, text: "@scout go look instead" })).status, 400, "it stays with whoever it was for");
  assert.equal((await post("/api/queue/edit", { id: cc, text: "  " })).status, 400);
  assert.equal((await post("/api/queue/edit", { id: "nope", text: "Hi" })).status, 404);
  assert.equal((await post("/api/queue/edit", { id: run, text: "Hi" })).status, 404, "a run that has started can't be edited");

  assert.equal((await post("/api/stop", { id: b })).status, 200);
  assert.equal((await queued()).find((q) => q.id === cc)?.after, run, "the next in line now waits for the run itself, not nothing");

  const asked = () => fake.seen.map((s) => JSON.stringify(s.body.messages));
  for (let i = 0; i < 200 && !asked().some((m) => m.includes("done properly")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(asked().some((m) => m.includes("Then the third thing, done properly")), "what was sent is what you changed it to");
  assert.ok(!asked().some((m) => m.includes("Then the second thing")), "and the one taken off never went");
  assert.equal(await stop(c), 0);
});

test("while everything is paused a message waits, and its goal follows it: reworded with it, gone when it's taken off", async (t) => {
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  const fake = await startFakeApi(() => ({ text: "All done." }));
  t.after(() => fake.close());
  const c = await start({ ANTHROPIC_BASE_URL: fake.url });
  const post = async (path: string, body: object) => {
    const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  const state = async () => (await (await get(c, "/api/state")).json()) as { paused: { reason?: string } | null; queued: { id: string }[]; goals: { thread: string; goal: string; status: string; maxRounds: number }[] };

  assert.equal((await post("/api/pause", { on: true, reason: "a test" })).status, 200);
  assert.equal((await state()).paused?.reason, "a test");
  const a = (await post("/api/send", { text: "Ship the importer", goal: { maxRounds: 3 } })).json as { id: string; thread: string };
  let s = await state();
  assert.ok(s.queued.some((q) => q.id === a.id), "it waits in the queue");
  assert.deepEqual(s.goals.map((g) => [g.thread, g.goal, g.status, g.maxRounds]), [[a.thread, "Ship the importer", "active", 3]]);

  assert.equal((await post("/api/queue/edit", { id: a.id, text: "Ship the importer, with tests" })).status, 200);
  assert.equal((await state()).goals[0].goal, "Ship the importer, with tests", "the goal is what the message says now");

  // Taken off before it ever started: there's no conversation for the goal to be on.
  assert.equal((await post("/api/stop", { id: a.id })).status, 200);
  assert.deepEqual((await state()).goals, []);

  // A goal can be cleared while its first message still waits; the message itself stays.
  const b = (await post("/api/send", { text: "Tidy the notes", goal: true })).json as { id: string; thread: string };
  assert.equal((await post("/api/goal", { thread: b.thread, action: "clear" })).status, 200);
  s = await state();
  assert.deepEqual(s.goals, []);
  assert.ok(s.queued.some((q) => q.id === b.id));

  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fake.seen.length, 0, "nothing reached a model while paused");
  assert.equal((await post("/api/pause", { on: false })).status, 200);
  const asked = () => fake.seen.map((x) => JSON.stringify(x.body.messages));
  for (let i = 0; i < 200 && !asked().some((m) => m.includes("Tidy the notes")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(asked().some((m) => m.includes("Tidy the notes")), "resumed: what waited starts");
  assert.ok(!asked().some((m) => m.includes("Ship the importer")), "and what was taken off never went");
  assert.equal(await stop(c), 0);
});

// ---------- LAN mode ----------
import http from "node:http";
import { networkInterfaces } from "node:os";

// A request to a chosen address with a chosen Host header (fetch allows neither).
function ask(o: { address: string; port: number; host: string; path: string; method?: string; key?: string; body?: object; headers?: Record<string, string> }): Promise<{ status: number; json: any }> {
  return new Promise((ok, no) => {
    const data = o.body ? JSON.stringify(o.body) : undefined;
    const req = http.request({ host: o.address, port: o.port, path: o.path, method: o.method ?? (data ? "POST" : "GET"),
      headers: { host: o.host, ...o.headers, ...(o.key ? { "x-camp-token": o.key } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => { let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ } ok({ status: res.statusCode ?? 0, json }); });
    });
    req.on("error", no);
    req.end(data);
  });
}
// This machine's address on the network, if it has one: a connection to it is still from this machine.
const lanAddress = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;

test("by default nothing off this machine can reach it, and only its own names are answered", async () => {
  const c = await start();
  assert.doesNotMatch(c.out(), /LAN mode/);
  assert.equal((await ask({ address: "127.0.0.1", port: c.port, host: `evil.example:${c.port}`, path: "/api/ping", key: c.token })).status, 403, "a page elsewhere pointing its name here is refused");
  assert.equal((await ask({ address: "127.0.0.1", port: c.port, host: `localhost:${c.port}`, path: "/api/ping", key: c.token })).status, 200);
  if (lanAddress) await assert.rejects(ask({ address: lanAddress, port: c.port, host: `${lanAddress}:${c.port}`, path: "/" }), /ECONNREFUSED/, "it isn't listening on the network at all");
  assert.equal(await stop(c), 0);
});

test("LAN mode: other machines reach it by this machine's names; the terminal and folder dialog stay on the camp's machine", async (t) => {
  const c = await start({ CAMP_LAN: "1", CAMP_NAMES: "testbox" });
  assert.match(c.out(), /LAN mode: other machines on this network can reach it \(http:\/\/testbox:\d+\//);
  assert.match(c.out(), /From another machine: http:\/\/testbox:\d+\/#k=[0-9a-f]{32}/);
  const local = { address: "127.0.0.1", port: c.port, key: c.token };
  // Addressed by a name it goes by: answered. By any other name: refused, key or no key.
  assert.equal((await ask({ ...local, host: `testbox:${c.port}`, path: "/api/ping" })).status, 200);
  assert.equal((await ask({ ...local, host: `evil.example:${c.port}`, path: "/api/ping" })).status, 403);
  assert.equal((await ask({ ...local, host: `testbox:${c.port}`, path: "/api/ping", key: "0".repeat(48) })).status, 401, "the key is still needed");
  // On the camp's own machine the terminal is there, and the state says where others reach it.
  assert.equal((await ask({ ...local, host: `127.0.0.1:${c.port}`, path: "/api/term" })).status, 200);
  const state = await ask({ ...local, host: `127.0.0.1:${c.port}`, path: "/api/state?full=0" });
  assert.equal(state.json.settings.lan[0], `http://testbox:${c.port}/`);
  // A signed-in browser makes a link for another device: for this machine's name, good once.
  const made = await ask({ ...local, host: `127.0.0.1:${c.port}`, path: "/api/login/link", body: {} });
  assert.equal(made.json.minutes, 10);
  const code = made.json.link.match(new RegExp(`^http://testbox:${c.port}/#k=([0-9a-f]{32})$`))?.[1];
  assert.ok(code, made.json.link);
  assert.equal((await ask({ address: "127.0.0.1", port: c.port, host: `testbox:${c.port}`, path: "/api/login", body: { code } })).json.token, c.token);
  assert.equal((await ask({ address: "127.0.0.1", port: c.port, host: `testbox:${c.port}`, path: "/api/login", body: { code } })).status, 401);
  assert.equal((await ask({ address: "127.0.0.1", port: c.port, host: `127.0.0.1:${c.port}`, path: "/api/login/link", body: {} })).status, 401, "making a link needs the key");

  if (!lanAddress) { t.diagnostic("this machine has no network address: the from-another-machine half wasn't run"); assert.equal(await stop(c), 0); return; }
  // A browser on the camp's machine that opens it by its network address is still here: the terminal is there.
  const own = { address: lanAddress, port: c.port, host: `${lanAddress}:${c.port}`, key: c.token };
  assert.equal((await ask({ ...own, path: "/api/term" })).status, 200, "this machine by its own network address");
  // From another machine. A test can't connect from one, so a request a proxy passed on stands in:
  // it is asked the same question (fromHere), and the answer is no.
  const away = { ...own, headers: { "x-forwarded-for": "192.0.2.10" } };
  assert.equal((await ask({ ...away, path: "/api/ping" })).status, 200, "the camp itself works from there");
  assert.equal((await ask({ ...away, path: "/api/state?full=0" })).status, 200);
  for (const [path, body] of [["/api/term", undefined], ["/api/term/stream?id=x", undefined], ["/api/term/open", { cols: 80, rows: 24 }], ["/api/term/input", { id: "x", data: "whoami\r" }]] as const) {
    const r = await ask({ ...away, path, ...(body ? { body } : {}) });
    assert.equal(r.status, 403, path);
    assert.match(r.json.error, /only opens in a browser on that machine/);
  }
  assert.equal((await ask({ ...local, host: `127.0.0.1:${c.port}`, path: "/api/term" })).json.terminals.length, 0, "and nothing was opened by trying");
  // The browser's devtools too: running JS in the page, a request's headers and body, clearing.
  for (const [path, body] of [["/api/browser/evaluate", { tab: "x", expression: "document.cookie" }], ["/api/browser/request", { tab: "x", id: "1" }],
    ["/api/browser/request/body", { tab: "x", id: "1" }], ["/api/browser/clear", { tab: "x", what: "console" }]] as const) {
    const r = await ask({ ...away, path, body });
    assert.equal(r.status, 403, path);
  }
  const pick = await ask({ ...away, path: "/api/links/pick", body: {} });
  assert.match(pick.json.unsupported, /opens on the camp's own machine/);
  assert.equal(await stop(c), 0);
});

// Started where its output may be kept in a file (launchd or systemd: scripts/keep/keep.sh): no terminal and no
// star chart reading it. The line has the plain address, and no code lands in the log; a way in
// is still there (npm run outpost -- link), and the Scheduled jobs page can ask about the watcher.
import { mkdirSync as mkdirAt, mkdtempSync as tempAt } from "node:fs";
import { tmpdir as tmpAt } from "node:os";
import { signInLink } from "../../scripts/outpost.ts";
import { watchAgent, watchLabel, watchPlist, plistPath } from "../../src/services/jobs/watcher.service.ts";
test("with its output going to a file, it prints its plain address and no sign-in code; a link is still to be had, and it says whether jobs run while it's closed", async () => {
  const agents = tempAt(join(tmpAt(), "outpost-agents-"));
  mkdirAt(agents, { recursive: true });
  const { child, port } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "", CAMP_LAUNCH_AGENTS: agents, CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" });
  started.push(child);
  let text = "";
  child.stdout!.on("data", (d) => (text += d));
  child.stderr!.on("data", (d) => (text += d));
  const exited = new Promise<number | null>((ok) => child.on("exit", (code) => ok(code)));
  await new Promise<void>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${text}`)), 30_000);
    const look = () => { if (/Scheduled jobs run while this is open/.test(text)) { clearTimeout(giveUp); child.stdout!.off("data", look); ok(); } };
    child.stdout!.on("data", look);
  });
  assert.match(text, new RegExp(`is up: http://localhost:${port}/\\n`));
  assert.doesNotMatch(text, /#k=/, "no sign-in code in what may be a log");
  assert.doesNotMatch(text, /Press Enter here/);
  assert.match(text, /make a sign-in link with: npm run outpost -- link/);
  // The way in for a new browser: a link the outpost makes when asked with its key.
  const c: Camp = { child, port, code: "", token: readFileSync(join(camp, "camp", ".token"), "utf8").trim(), out: () => text, exited };
  const link = await signInLink({ name: "Tosche Station", port, dir: camp });
  const code = link.match(new RegExp(`^http://localhost:${port}/#k=([0-9a-f]{32})$`))?.[1];
  assert.ok(code, link);
  assert.equal((await login(port, code!)).status, 200);
  assert.ok(!text.includes(code!), "and that link went to whoever asked, not to the output");
  // Whether its jobs run while it's closed: looked up, nothing changed.
  const ask = async () => (await (await get(c, "/api/jobs/background")).json()) as { on: boolean; command: string | null };
  assert.equal((await ask()).on, false);
  if (process.platform === "darwin") {
    assert.match((await ask()).command ?? "", /npm run watch:install -- 'Tosche Station'$/);
    writeFileSync(plistPath(watchLabel(camp, REPO), agents), watchPlist(watchAgent(camp, "file:///tsx", REPO, {})));
    assert.deepEqual(await ask(), { on: true, command: null });
  } else assert.equal((await ask()).command, null);
  assert.equal(await stop(c), 0);
});
