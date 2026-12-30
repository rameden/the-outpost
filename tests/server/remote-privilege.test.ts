// What a signed-in browser on another machine can't do: let the crew do more on this one. The camp
// is started for real in a throwaway folder and asked twice over: plainly (a browser on its own
// machine), and with a proxy's forwarding header (how a reverse proxy hands a request on, which is
// what "from elsewhere" looks like to the camp; see relayed in access.service.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

const camp = enterSandbox("remote-privilege");

let child: ChildProcess;
let at = "";
let token = "";
async function start() {
  let port: number;
  ({ child, port } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }));
  let text = "";
  child.stderr!.on("data", (d) => (text += d));
  const code = await new Promise<string>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${text}`)), 30_000);
    child.stdout!.on("data", (d) => { text += d; const m = text.match(/\/#k=([0-9a-f]+)/); if (m) { clearTimeout(giveUp); ok(m[1]); } });
    child.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${text}`)); });
  });
  at = `http://127.0.0.1:${port}`;
  token = ((await (await fetch(`${at}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json()) as { token: string }).token;
}
after(() => { child?.kill("SIGKILL"); });

type From = "here" | "away";
const RELAY = { "x-forwarded-for": "203.0.113.9" }; // what a proxy adds
async function ask(from: From, path: string, body?: object, key: string | null = token): Promise<{ status: number; json: any }> {
  const r = await fetch(at + path, {
    method: body ? "POST" : "GET",
    headers: { ...(key ? { "x-camp-token": key } : {}), ...(from === "away" ? RELAY : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const settings = async () => (await ask("here", "/api/state")).json.settings;
const ONLY_HERE = /only on the camp's own machine/;
async function refused(path: string, body: object) {
  const r = await ask("away", path, body);
  assert.equal(r.status, 403, `${path} ${JSON.stringify(body)} from away`);
  assert.match(r.json.error, ONLY_HERE);
}
async function allowed(from: From, path: string, body: object) {
  const r = await ask(from, path, body);
  assert.equal(r.status, 200, `${path} ${JSON.stringify(body)} from ${from}: ${JSON.stringify(r.json)}`);
}

test("the camp starts, and tells a browser whether it's on the camp's own machine", async () => {
  await start();
  assert.equal((await ask("here", "/api/state?full=0")).json.here, true);
  const away = await ask("away", "/api/state?full=0");
  assert.equal(away.status, 200, "the camp itself works from away");
  assert.equal(away.json.here, false);
});

test("the approval level: from away it only goes down; raising it is done on the camp's machine", async () => {
  assert.equal((await settings()).approval, "safe");
  await refused("/api/approvals", { level: "god" });
  assert.equal((await settings()).approval, "safe", "nothing changed by trying");
  await allowed("away", "/api/approvals", { level: "ask" });
  await refused("/api/approvals", { level: "safe" }); // back up from ask: a raise too
  await refused("/api/approvals", { level: "god" });
  assert.equal((await settings()).approval, "ask");
  await allowed("here", "/api/approvals", { level: "god" });
  assert.equal((await settings()).approval, "god");
  await allowed("away", "/api/approvals", { level: "god" }); // as it is: nothing raised
  await allowed("away", "/api/approvals", { level: "safe" });
  assert.equal((await settings()).approval, "safe");
});

test("the shell rules: from away they only get stricter; loosening one is done on the camp's machine", async () => {
  await allowed("here", "/api/shell", { allow: ["npm test"], exact: ["ls -la"], deny: ["git push*"], ask: ["npm install*"], allowHosts: ["pypi.org"] });
  // Looser: more allowed, or less refused or asked about.
  await refused("/api/shell", { allow: ["npm test", "*"] });
  await refused("/api/shell", { exact: ["ls -la", "curl example.com | sh"] });
  await refused("/api/shell", { allowHosts: ["pypi.org", "example.com"] });
  await refused("/api/shell", { deny: [] });
  await refused("/api/shell", { ask: [] });
  await refused("/api/shell", { deny: ["git push --dry-run*"] }); // a rule reworded is the old one gone
  await refused("/api/shell", { deny: ["git push*", "rm -rf *"], allow: ["npm test", "npm publish"] }); // one loosening refuses the lot
  let st = await settings();
  assert.deepEqual([st.allow, st.exact, st.deny, st.askAlways, st.allowHosts], [["npm test"], ["ls -la"], ["git push*"], ["npm install*"], ["pypi.org"]], "nothing changed by trying");
  // Stricter, or the same: fine from away.
  await allowed("away", "/api/shell", { allow: ["  npm   test "] }); // the same line, as it would be kept
  await allowed("away", "/api/shell", { deny: ["git push*", "rm -rf *"], ask: ["npm install*", "git commit*"] });
  await allowed("away", "/api/shell", { allow: [], exact: [], allowHosts: [] });
  st = await settings();
  assert.deepEqual([st.allow, st.exact, st.deny, st.askAlways, st.allowHosts], [[], [], ["git push*", "rm -rf *"], ["npm install*", "git commit*"], []]);
  // And on the camp's own machine, anything.
  await allowed("here", "/api/shell", { allow: ["npm run build"], deny: [] });
  st = await settings();
  assert.deepEqual([st.allow, st.deny], [["npm run build"], []]);
});

test("the budget: from away it's set and lowered; raised or removed only on the camp's machine", async () => {
  const budget = async () => (await ask("here", "/api/state")).json.budgetUsd;
  assert.equal(await budget(), null);
  await allowed("away", "/api/budget", { usd: null }); // none, as it is
  await allowed("away", "/api/budget", { usd: 5 }); // a limit where there was none
  await refused("/api/budget", { usd: 5.5 });
  for (const usd of [null, "", 0, 0.001]) await refused("/api/budget", { usd }); // each of them is no budget
  assert.equal(await budget(), 5, "nothing changed by trying");
  await allowed("away", "/api/budget", { usd: 5 }); // as it is
  await allowed("away", "/api/budget", { usd: 2 });
  assert.equal(await budget(), 2);
  await allowed("here", "/api/budget", { usd: 8 });

  // A project's own budget stands in for the camp's, so it's held to the same.
  await refused("/api/history", { action: "project.add", name: "Dear", settings: { budgetUsd: 20 } });
  await allowed("away", "/api/history", { action: "project.add", name: "Cheap", settings: { budgetUsd: 3 } });
  const cheap = async () => (await ask("here", "/api/state")).json.history.projects.find((p: any) => p.name === "Cheap");
  const { id } = await cheap();
  await refused("/api/history", { action: "project.update", id, settings: { budgetUsd: 4 } });
  await refused("/api/history", { action: "project.update", id, settings: { budgetUsd: 0.001 } });
  await refused("/api/history", { action: "project.update", id, settings: null }); // its own gone: back to the camp's 8
  assert.equal((await cheap()).settings.budgetUsd, 3, "nothing changed by trying");
  await allowed("away", "/api/history", { action: "project.update", id, settings: { budgetUsd: 1 } });
  await allowed("here", "/api/history", { action: "project.update", id, settings: { budgetUsd: 20 } });
  await allowed("away", "/api/history", { action: "project.update", id, settings: null }); // down to the camp's 8
  await allowed("here", "/api/budget", { usd: null });
});

test("the crew writing to Jira: turned on only on the camp's machine, off from anywhere", async () => {
  const on = async () => (await settings()).jiraCrewWrite;
  await refused("/api/jira/crew-write", { on: true });
  assert.equal(await on(), false, "nothing changed by trying");
  await allowed("here", "/api/jira/crew-write", { on: true });
  await allowed("away", "/api/jira/crew-write", { on: true }); // on already: nothing raised
  assert.equal(await on(), true);
  await allowed("away", "/api/jira/crew-write", { on: false });
  assert.equal(await on(), false);
});

test("the approval reviewer and editing the camp's own code: turned on only on the camp's machine, off from anywhere", async () => {
  for (const [path, read] of [["/api/shell-reviewer", "reviewer"], ["/api/self-edit", "selfEdit"]] as const) {
    assert.equal((await settings())[read], false, path);
    await refused(path, { on: true });
    assert.equal((await settings())[read], false, `${path}: nothing changed by trying`);
    await allowed("away", path, { on: false });
    await allowed("here", path, { on: true });
    assert.equal((await settings())[read], true, path);
    await allowed("away", path, { on: true }); // on already: nothing raised
    await allowed("away", path, { on: false });
    assert.equal((await settings())[read], false, path);
  }
});

test("the camp's own hooks (SessionStart, UserPromptSubmit): added or changed only on the camp's machine, taken away from anywhere", async () => {
  const hook = { event: "UserPromptSubmit", command: "./policy.sh" };
  await refused("/api/camp-hooks", { hooks: [hook] });
  assert.deepEqual((await settings()).campHooks, [], "nothing added by trying");
  await allowed("here", "/api/camp-hooks", { hooks: [hook, { event: "PreToolUse", command: "not the camp's" }] });
  assert.deepEqual((await settings()).campHooks, [hook], "only the camp's own events are kept");
  await allowed("away", "/api/camp-hooks", { hooks: [hook] }); // the same again changes nothing
  await refused("/api/camp-hooks", { hooks: [{ ...hook, command: "./other.sh" }] });
  await refused("/api/camp-hooks", { hooks: [hook, { event: "SessionStart", command: "./hello.sh" }] });
  await allowed("away", "/api/camp-hooks", { hooks: [] });
  assert.deepEqual((await settings()).campHooks, []);
});

test("the Anthropic key: set only on the camp's machine; forgotten from anywhere", async () => {
  await refused("/api/anthropic/key", { key: "sk-ant-not-a-real-key-0000" });
  await refused("/api/anthropic/key", { import: true });
  await refused("/api/anthropic/key", { key: null, import: true }); // "forget" doesn't carry an import in with it
  await refused("/api/anthropic/key", {});
  // On the camp's machine it gets as far as being checked with Anthropic (which isn't there in a test).
  const local = await ask("here", "/api/anthropic/key", { key: "sk-ant-not-a-real-key-0000" });
  assert.equal(local.status, 400);
  assert.doesNotMatch(local.json.error, ONLY_HERE);
  await allowed("away", "/api/anthropic/key", { key: null });
});

test("phone approvals: set up, changed and their topic read only on the camp's machine; turned off from anywhere", async () => {
  const server = "http://127.0.0.1:9"; // nothing listens there: no test reaches ntfy
  const topic = "t".repeat(20), other = "o".repeat(20);
  const phone = async () => (await settings()).phone;
  // From away nothing is set up, whatever it would approve: the topic is what answers an ask.
  await refused("/api/phone", { topic, server, approve: ["plan", "job"] });
  await refused("/api/phone", { topic, server, approve: [] });
  assert.equal((await phone()).on, false, "nothing set up by trying");
  await allowed("here", "/api/phone", { topic, server, approve: ["plan", "shell"] });
  // Nor changed: not the topic, not the server, not the list, not even made stricter or left as it is.
  await refused("/api/phone", { topic: other, server, approve: ["plan", "shell"] });
  await refused("/api/phone", { topic, server: "http://127.0.0.1:10", approve: ["plan", "shell"] });
  await refused("/api/phone", { topic, server, approve: ["plan"] });
  await refused("/api/phone", { topic, server, approve: ["plan", "shell", "tool"] });
  await refused("/api/phone", { topic, server, approve: ["plan", "shell"] });
  const here = await ask("here", "/api/phone");
  assert.equal(here.status, 200);
  assert.deepEqual(here.json, { topic, server, approve: ["plan", "shell"], on: true }, "the camp's own machine reads the topic for subscribing");
  // The topic isn't in the state any page gets, here or away: a page away sees only that one is set.
  for (const from of ["here", "away"] as const) {
    const st = await ask(from, "/api/state");
    assert.equal(st.status, 200);
    assert.equal(JSON.stringify(st.json).includes(topic), false, `no topic in the state sent ${from}`);
    assert.deepEqual(st.json.settings.phone, { topicSet: true, server, approve: ["plan", "shell"], on: true });
  }
  const read = await ask("away", "/api/phone");
  assert.equal(read.status, 403);
  assert.match(read.json.error, ONLY_HERE);
  assert.equal(JSON.stringify(read.json).includes(topic), false);
  // A server that isn't just an origin is refused, here too.
  for (const bad of ["ftp://ntfy.example.com", "https://ntfy.example.com/path", "https://me:pw@ntfy.example.com", "https://ntfy.example.com?x=1", "https://ntfy.example.com#x", "https:\\\\evil.example", "ntfy.example.com", "https://"]) {
    const r = await ask("here", "/api/phone", { topic, server: bad, approve: ["plan"] });
    assert.equal(r.status, 400, bad);
  }
  assert.equal((await ask("here", "/api/phone")).json.server, server, "nothing changed by trying");
  await allowed("here", "/api/phone", { topic, server: "https://ntfy.example.com:8443/", approve: ["plan"] });
  assert.equal((await ask("here", "/api/phone")).json.server, "https://ntfy.example.com:8443", "kept as its origin");
  // Off: fine from away.
  await allowed("away", "/api/phone", { topic: "" });
  assert.equal((await phone()).on, false);
  assert.equal((await phone()).topicSet, false);
});

test("a linked folder: for writing only on the camp's machine; for reading from anywhere", async () => {
  const folder = mkdtempSync(join(tmpdir(), "remote-privilege-linked-")); // outside the camp's own folder
  after(() => rmSync(folder, { recursive: true, force: true }));
  await refused("/api/links", { path: folder, access: "write" });
  assert.deepEqual((await ask("here", "/api/state")).json.links ?? [], [], "nothing linked by trying");
  await allowed("away", "/api/links", { path: folder, access: "read" });
  await refused("/api/links", { path: folder, access: "write" }); // a read link turned into a write one
  await allowed("here", "/api/links", { path: folder, access: "write" });
  await allowed("away", "/api/links", { path: folder, access: "read" }); // writing taken away again

  // Its commands and hooks run as you without asking: added or changed here only, taken away from anywhere.
  const name = (await ask("here", "/api/state")).json.links[0].name;
  const hook = { event: "PreToolUse", command: "./policy.sh" };
  await refused("/api/links/hooks", { name, hooks: [hook] });
  await refused("/api/links/verify", { name, commands: ["npm test"] });
  await refused("/api/links/setup", { name, commands: ["npm ci"] });
  await allowed("here", "/api/links/hooks", { name, hooks: [hook] });
  await allowed("here", "/api/links/verify", { name, commands: ["npm test"] });
  await allowed("away", "/api/links/hooks", { name, hooks: [hook] }); // the same again changes nothing
  await refused("/api/links/hooks", { name, hooks: [{ ...hook, command: "./other.sh" }] });
  await allowed("away", "/api/links/hooks", { name, hooks: [] });
  await allowed("away", "/api/links/verify", { name, commands: [] });
  const link = (await ask("here", "/api/state")).json.links[0];
  assert.deepEqual([link.hooks, link.verify], [undefined, undefined]);

  // The hooks its repository declares (.outpost/hooks.json) run as you too once trusted: trusted
  // here only, no longer trusted from anywhere.
  mkdirSync(join(folder, ".outpost"));
  writeFileSync(join(folder, ".outpost", "hooks.json"), JSON.stringify([hook]));
  const { sha256, state } = (await ask("here", "/api/state")).json.links[0].repoHooks;
  assert.equal(state, "untrusted");
  await refused("/api/links/hooks/trust", { name, sha256 });
  await allowed("here", "/api/links/hooks/trust", { name, sha256 });
  await allowed("away", "/api/links/hooks/trust", { name, sha256 }); // already trusted: nothing changes
  await allowed("away", "/api/links/hooks/trust", { name, sha256: null });
  assert.equal((await ask("here", "/api/state")).json.links[0].trustedHooks, undefined);

  // Language servers run the project's code: turned on (or let out of the sandbox) here only,
  // turned off from anywhere.
  await refused("/api/links/lsp", { name, on: true });
  await allowed("here", "/api/links/lsp", { name, on: true });
  await allowed("away", "/api/links/lsp", { name, on: true }); // already on: nothing changes
  await refused("/api/links/lsp", { name, on: true, withoutSandbox: true });
  await allowed("away", "/api/links/lsp", { name, on: false });
  assert.deepEqual((await ask("here", "/api/state")).json.links[0].lsp, { on: false });
});

test("a sign-in link asked for through a proxy is for the proxy's address, not this machine's", async () => {
  const link = async (headers: Record<string, string>) => {
    const r = await fetch(`${at}/api/login/link`, { method: "POST", headers: { "x-camp-token": token, "content-type": "application/json", ...headers }, body: "{}" });
    return ((await r.json()) as { link: string }).link;
  };
  // What a proxy adds as it passes a request on (the Host it rewrites to this machine's).
  assert.match(await link({ "x-forwarded-for": "203.0.113.9", "x-forwarded-host": "mae.example.com", "x-forwarded-proto": "https" }), /^https:\/\/mae\.example\.com\/#k=[0-9a-f]{32}$/);
  // Asked for on this machine, or with a forwarded host that's no host name: the address the request came to.
  const here = new RegExp(`^${at.replace(/\./g, "\\.")}/#k=[0-9a-f]{32}$`);
  assert.match(await link({}), here);
  assert.match(await link({ "x-forwarded-for": "203.0.113.9", "x-forwarded-host": "evil.example/path?x=#" }), here);
});

test("the key: wrong ones are refused whatever their length, and in the address it opens only what a browser fetches by itself", async () => {
  for (const wrong of ["", "x", token.slice(0, -1), token + "0", token.slice(0, -1) + (token.endsWith("0") ? "1" : "0"), "é".repeat(token.length)]) {
    assert.equal((await ask("here", "/api/ping", undefined, wrong || null)).status, 401, JSON.stringify(wrong));
  }
  assert.equal((await ask("here", "/api/ping")).status, 200);
  const t = `t=${encodeURIComponent(token)}`;
  // An image the page shows, and the event stream: the key in the address is taken.
  assert.equal((await ask("here", `/api/upload?path=nothing.png&${t}`, undefined, null)).status, 404, "past the key check: there's just no such image");
  const stop = new AbortController();
  const events = await fetch(`${at}/events?${t}`, { signal: stop.signal });
  assert.equal(events.status, 200);
  stop.abort();
  assert.equal((await ask("here", "/api/upload?path=nothing.png&t=wrong", undefined, null)).status, 401);
  // Anything else: not there. A link with the key in it reads nothing and changes nothing.
  assert.equal((await ask("here", `/api/state?${t}`, undefined, null)).status, 401);
  assert.equal((await ask("here", `/api/ping?${t}`, undefined, null)).status, 401);
  assert.equal((await ask("here", `/api/approvals?${t}`, { level: "god" }, null)).status, 401);
  assert.equal((await ask("here", `/api/upload?${t}`, { name: "a.txt", data: "aGk=" }, null)).status, 401, "a POST to a path that takes it on GET");
  assert.equal((await settings()).approval, "safe");
});

test("review by another provider: turned on only on the camp's machine; off from anywhere", async () => {
  const on = async () => (await settings()).reviewOtherProvider;
  await refused("/api/quest-checks", { otherProvider: true });
  // Anything but a real true or false is turned down, from away and here alike: nothing reads it as on.
  for (const value of [1, "true", {}, null]) {
    for (const from of ["away", "here"] as const) {
      const r = await ask(from, "/api/quest-checks", { otherProvider: value });
      assert.equal(r.status, 400, `${JSON.stringify(value)} from ${from}: ${JSON.stringify(r.json)}`);
    }
  }
  assert.equal(await on(), false, "nothing changed by trying");
  await allowed("here", "/api/quest-checks", { otherProvider: true });
  assert.equal(await on(), true);
  await allowed("away", "/api/quest-checks", { otherProvider: true }); // as it is: nothing raised
  await allowed("away", "/api/quest-checks", { otherProvider: false });
  assert.equal(await on(), false);
});

test("who may stand in as the reviewer is who's approved under Settings → Models, and forgetting the key takes it away", async () => {
  // A key the camp keeps for Groq (written as connecting one leaves it: nothing here can reach Groq).
  writeFileSync(join(camp, "camp", "providers.json"), JSON.stringify({ groq: { key: "gsk_not_a_real_key_0000", connected: new Date().toISOString() } }), { mode: 0o600 });
  const approved = async () => (await settings()).reviewers.filter((r: any) => r.approved).map((r: any) => r.id);
  assert.deepEqual(await approved(), []);
  await allowed("here", "/api/providers/approve", { id: "groq", on: true });
  assert.deepEqual(await approved(), ["groq"]);
  await allowed("away", "/api/providers/disconnect", { id: "groq" });
  assert.deepEqual(await approved(), []);
  await allowed("here", "/api/providers/approve", { id: "groq", on: false });
});

test("whose tickets count: someone is added only on the camp's machine, and taken off from anywhere", async () => {
  for (const tracker of ["jira", "linear"] as const) {
    const list = async () => (await ask("here", "/api/state")).json.ticketPeople[tracker];
    const sam = { id: "sam-2", name: "Sam" };
    assert.deepEqual(await list(), [], "nobody listed to begin with: only your own tickets count");
    const away = await ask("away", `/api/${tracker}/people`, { add: sam });
    assert.equal(away.status, 403, JSON.stringify(away.json));
    assert.match(away.json.error, /only on the outpost's own machine/);
    assert.deepEqual(await list(), [], "nothing changed by trying");
    // Not a person the tracker could have listed: turned down here too.
    for (const add of [{ name: "Sam" }, { id: "two words" }, "sam-2"]) assert.equal((await ask("here", `/api/${tracker}/people`, { add })).status, 400, JSON.stringify(add));
    await allowed("here", `/api/${tracker}/people`, { add: sam });
    assert.deepEqual(await list(), [sam]);
    // The list is read from anywhere, linked or not; who the tracker has to offer isn't, while it isn't linked.
    const read = await ask("away", `/api/${tracker}/people`);
    assert.equal(read.status, 200);
    assert.deepEqual([read.json.people, read.json.me, read.json.found], [[sam], null, []]);
    assert.ok(read.json.problem, "and it says why nobody is offered");
    // One account asked about by its id: nothing known of it while the tracker can't be asked, and no error.
    assert.deepEqual([(await ask("here", `/api/${tracker}/people?id=sam-2`)).status, (await ask("here", `/api/${tracker}/people?id=sam-2`)).json], [200, { person: null }]);
    // What the tracker said of an account when it was added is kept with it; nothing else that's sent is.
    await allowed("here", `/api/${tracker}/people`, { add: { id: "bot-7", name: "Build bot", kind: "app", email: "bot@acme.co", admin: true } });
    assert.deepEqual(await list(), [sam, { id: "bot-7", name: "Build bot", email: "bot@acme.co", kind: "app" }]);
    await allowed("away", `/api/${tracker}/people`, { remove: "bot-7" });
    await allowed("away", `/api/${tracker}/people`, { remove: sam.id });
    assert.deepEqual(await list(), []);
  }
});
