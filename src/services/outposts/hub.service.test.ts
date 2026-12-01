// The star chart (src/services/outposts/hub.service.ts, scripts/launch.ts): what it says about an outpost, who it answers,
// and how it reads an outpost's sign-in link.
import { test } from "node:test";
import http from "node:http";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chartAddress, hubHostOk, hubPage, outpostFacts, runsGoing, signInLinkIn } from "./hub.service.ts";
import { startHub } from "../../../scripts/launch.ts";

test("the chart answers only to its own address on this machine", () => {
  assert.equal(hubHostOk("127.0.0.1:4700", 4700), true);
  assert.equal(hubHostOk("localhost:4700", 4700), true);
  assert.equal(hubHostOk("127.0.0.1:4747", 4700), false);
  assert.equal(hubHostOk("evil.example:4700", 4700), false);
  assert.equal(hubHostOk(undefined, 4700), false);
});

test("an outpost takes the chart's address only in the chart's own shape", () => {
  assert.equal(chartAddress("http://127.0.0.1:4700/"), "http://127.0.0.1:4700/");
  assert.equal(chartAddress("http://evil.example:4700/"), null);
  assert.equal(chartAddress("http://127.0.0.1:4700/#k=1"), null);
  assert.equal(chartAddress("javascript:alert(1)"), null);
  assert.equal(chartAddress("http://127.0.0.1:80/"), null);
  assert.equal(chartAddress(undefined), null);
});

test("an outpost's sign-in link is read out of the line it prints", () => {
  assert.equal(signInLinkIn("🏕️  Outpost Work is up: http://127.0.0.1:4748/#k=0123abcd"), "http://127.0.0.1:4748/#k=0123abcd");
  assert.equal(signInLinkIn("   Sign in with: http://127.0.0.1:5174/#k=ff00"), "http://127.0.0.1:5174/#k=ff00");
  assert.equal(signInLinkIn("   From another machine: http://mac.local:4748/#k=ff00"), null);
  assert.equal(signInLinkIn("scheduler: 3 jobs"), null);
});

test("the chart tells counts and dates about an outpost, and nothing for a new one", () => {
  const dir = mkdtempSync(join(tmpdir(), "mae-hub-"));
  assert.deepEqual(outpostFacts(dir), { crew: null, lastActive: null, since: null });
  mkdirSync(join(dir, "camp"));
  assert.equal(outpostFacts(dir).crew, 6, "the six built in, before anyone is added");
  writeFileSync(join(dir, "camp", "outpost.json"), JSON.stringify({ name: "Work", port: 4748 }));
  writeFileSync(join(dir, "camp", "crew.json"), JSON.stringify({ crew: [{ id: "a" }, { id: "b" }, { id: "wizard" }] }));
  writeFileSync(join(dir, "camp", "feed.jsonl"), "{}\n");
  const facts = outpostFacts(dir);
  assert.equal(facts.crew, 8, "six built in plus two added (a built-in's handle counts once)");
  assert.ok(facts.lastActive && Date.now() - facts.lastActive < 60_000);
  assert.ok(facts.since);
  writeFileSync(join(dir, "camp", "crew.json"), "{ not json");
  assert.equal(outpostFacts(dir).crew, null);
});

test("the runs going in an outpost are counted from the queue it keeps, and none where it keeps none", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-runs-"));
  assert.equal(runsGoing(dir), 0);
  mkdirSync(join(dir, "camp"));
  writeFileSync(join(dir, "camp", "queue.json"), JSON.stringify({ queued: [{ id: "q1", label: "waiting" }], running: [{ id: "r1", label: "one" }, { id: "r2", label: "two" }] }));
  assert.equal(runsGoing(dir), 2);
  writeFileSync(join(dir, "camp", "queue.json"), "not json");
  assert.equal(runsGoing(dir), 0);
});

test("the page carries this launch's token, and is null before a build", () => {
  const dist = mkdtempSync(join(tmpdir(), "mae-hub-dist-"));
  assert.equal(hubPage(dist, "abc"), null);
  writeFileSync(join(dist, "hub.html"), '<meta name="hub-token" content="__HUB_TOKEN__">');
  assert.equal(hubPage(dist, "abc"), '<meta name="hub-token" content="abc">');
});

test("the chart's server turns away other hosts and requests without its token", async () => {
  const port = 47000 + Math.floor(Math.random() * 900);
  const hub = startHub({ port, log: () => {} });
  const url = await hub.listen();
  try {
    assert.equal((await fetch(`${url}api/outposts`)).status, 401);
    assert.equal((await fetch(`${url}api/launch`, { method: "POST", body: "{}" })).status, 401);
    const list = await fetch(`${url}api/outposts`, { headers: { "x-hub-token": hub.token } });
    assert.equal(list.status, 200);
    const { outposts } = await list.json() as { outposts: { id: string; here: boolean }[] };
    assert.equal(outposts[0].id, "_here");
    assert.equal(outposts[0].here, true);
    assert.equal((await fetch(`${url}api/quitting`)).status, 401);
    const stops = await fetch(`${url}api/quitting`, { headers: { "x-hub-token": hub.token } });
    assert.deepEqual(await stops.json(), { stops: [] }); // it has started none, so stopping it stops none
    assert.equal((await fetch(`${url}api/releases`)).status, 401);
    const notes = await fetch(`${url}api/releases`, { headers: { "x-hub-token": hub.token } });
    assert.equal(notes.status, 200); // the release notes drawer's, read from this checkout's camp/
    assert.ok(Array.isArray(((await notes.json()) as { releases: unknown[] }).releases));
    const gone = await fetch(`${url}api/launch`, { method: "POST", headers: { "x-hub-token": hub.token, "content-type": "application/json" }, body: JSON.stringify({ id: "no-such-outpost" }) });
    assert.equal(gone.status, 404);
    assert.equal((await fetch(`http://localhost:${port + 1}/`).catch(() => ({ status: 0 }))).status, 0);
  } finally { await hub.close(); }
});

// A stand-in for an outpost someone started elsewhere: it answers POST /api/login/link, only to its own key.
function fakeOutpost(key: string, link: (port: number) => string) {
  const server = http.createServer((req, res) => {
    const ok = req.method === "POST" && req.url === "/api/login/link" && req.headers["x-camp-token"] === key;
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { link: link((server.address() as { port: number }).port) } : { error: "Not signed in" }));
  });
  return new Promise<{ port: number; close: () => Promise<void> }>((done) => server.listen(0, "127.0.0.1", () => done({
    port: (server.address() as { port: number }).port,
    close: () => new Promise<void>((shut) => { server.closeAllConnections(); server.close(() => shut()); }),
  })));
}

test("an outpost started elsewhere is launched with a link asked of it, else its plain address", async () => {
  const home = mkdtempSync(join(tmpdir(), "mae-hub-outposts-"));
  const key = randomBytes(24).toString("hex");
  const keyed = await fakeOutpost(key, (p) => `http://localhost:${p}/#k=0123abcd`);
  const refuses = await fakeOutpost(key, () => "unused");
  const keyless = await fakeOutpost(key, () => "unused");
  const place = (slug: string, port: number, token?: string) => {
    mkdirSync(join(home, slug, "camp"), { recursive: true });
    writeFileSync(join(home, slug, "camp", "outpost.json"), JSON.stringify({ name: slug, port }));
    if (token) writeFileSync(join(home, slug, "camp", ".token"), token);
  };
  place("keyed", keyed.port, key);
  place("refuses", refuses.port, randomBytes(24).toString("hex")); // a key it doesn't take
  place("keyless", keyless.port);                                  // never started, so no key yet
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  const port = 47000 + Math.floor(Math.random() * 900);
  const hub = startHub({ port, log: () => {} });
  const url = await hub.listen();
  const launch = async (id: string) => {
    const r = await fetch(`${url}api/launch`, { method: "POST", headers: { "x-hub-token": hub.token, "content-type": "application/json" }, body: JSON.stringify({ id }) });
    assert.equal(r.status, 200);
    return ((await r.json()) as { url: string }).url;
  };
  try {
    assert.equal(await launch("keyed"), `http://localhost:${keyed.port}/#k=0123abcd`);
    assert.equal(await launch("refuses"), `http://localhost:${refuses.port}/`);
    assert.equal(await launch("keyless"), `http://localhost:${keyless.port}/`);
  } finally {
    await hub.close();
    await Promise.all([keyed.close(), refuses.close(), keyless.close()]);
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

test("the chart restarts only when the desktop app started it, and answers before it goes", async () => {
  const ask = (url: string, token: string, path: string) => fetch(`${url}${path}`, { method: "POST", headers: { "x-hub-token": token, "content-type": "application/json" }, body: "{}" });
  const port = 47000 + Math.floor(Math.random() * 900);
  const terminal = startHub({ port, log: () => {} });
  const url = await terminal.listen();
  try {
    const r = await ask(url, terminal.token, "api/restart");
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /npm start again/);
  } finally { await terminal.close(); }

  let restarted = 0;
  const app = startHub({ port: port + 1, log: () => {}, restart: () => { restarted++; } });
  const appUrl = await app.listen();
  try {
    const r = await ask(appUrl, app.token, "api/restart");
    assert.equal(r.status, 200);
    await new Promise((done) => setImmediate(done));
    assert.equal(restarted, 1);
    const s = await fetch(`${appUrl}api/update`, { headers: { "x-hub-token": app.token } });
    assert.equal(((await s.json()) as { canRestart: boolean }).canRestart, true);
  } finally { await app.close(); }
});
