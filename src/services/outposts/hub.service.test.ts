// The star chart (src/services/outposts/hub.service.ts, scripts/launch.ts): what it says about an outpost, who it answers,
// and how it reads an outpost's sign-in link.
import { test } from "node:test";
import http from "node:http";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atAddress, chartAddress, chartKey, hubHostOk, hubLanEnv, hubPage, hubRoute, outpostAddress, outpostFacts, relayAddress, runsGoing, signInLinkIn, tailnetNameFor } from "./hub.service.ts";
import { startHub } from "../../../scripts/launch.ts";

test("the chart answers only to its own address on this machine", () => {
  assert.equal(hubHostOk("127.0.0.1:4700", 4700), true);
  assert.equal(hubHostOk("localhost:4700", 4700), true);
  assert.equal(hubHostOk("127.0.0.1:4747", 4700), false);
  assert.equal(hubHostOk("evil.example:4700", 4700), false);
  assert.equal(hubHostOk(undefined, 4700), false);
});

test("through a proxy, the chart answers to the names it's told, on HTTPS's port alone", () => {
  const names = ["outposts.example.app"];
  assert.equal(hubHostOk("outposts.example.app", 4700, names), true);
  assert.equal(hubHostOk("outposts.example.app:443", 4700, names), true);
  assert.equal(hubHostOk("outposts.example.app:4700", 4700, names), false);
  assert.equal(hubHostOk("mae.example.app", 4700, names), false);
  assert.equal(hubHostOk("outposts.example.app", 4700), false); // not told: refused, as before
});

test("in LAN mode, the chart answers to this machine's names with its port, and nothing else", () => {
  const names = ["nuc.local", "192.168.4.91"];
  assert.equal(hubHostOk("nuc.local:4700", 4700, [], names), true);
  assert.equal(hubHostOk("192.168.4.91:4700", 4700, [], names), true);
  assert.equal(hubHostOk("nuc.local:4747", 4700, [], names), false);
  assert.equal(hubHostOk("nuc.local", 4700, [], names), false);
  assert.equal(hubHostOk("rebound.example:4700", 4700, [], names), false); // a name pointed at this machine by a page elsewhere
});

test("the chart's LAN settings come from the environment, else this checkout's .env, and HUB_LAN decides for the chart alone", () => {
  const dotenv = "ANTHROPIC_API_KEY=sk-secret\nCAMP_LAN=1\nCAMP_NAMES=camp.home\n";
  assert.deepEqual(hubLanEnv({}, dotenv), { CAMP_LAN: "1", CAMP_HOST: undefined, CAMP_NAMES: "camp.home" }); // nothing else of .env
  assert.deepEqual(hubLanEnv({ CAMP_LAN: "0" }, dotenv).CAMP_LAN, "0");
  assert.deepEqual(hubLanEnv({ OUTPOST_LAN: "yes" }, null).CAMP_LAN, "yes");
  assert.deepEqual(hubLanEnv({ HUB_LAN: "0" }, dotenv).CAMP_LAN, "0");
  assert.deepEqual(hubLanEnv({ HUB_LAN: "1" }, null).CAMP_LAN, "1");
  assert.deepEqual(hubLanEnv({}, null), { CAMP_LAN: undefined, CAMP_HOST: undefined, CAMP_NAMES: undefined });
});

test("a request's way in decides where an outpost is for it", () => {
  const from = (host: string, remote: string, headers: Record<string, string> = {}) => ({ headers: { host, ...headers }, socket: { remoteAddress: remote } }) as never;
  assert.deepEqual(hubRoute(from("localhost:4700", "127.0.0.1"), 4700), { via: "here" });
  assert.deepEqual(hubRoute(from("nuc.local:4700", "192.168.4.20"), 4700), { via: "lan", name: "nuc.local" });
  assert.deepEqual(hubRoute(from("nuc.local:4700", "127.0.0.1"), 4700), { via: "lan", name: "nuc.local" }); // this machine, but not the chart's own address
  assert.deepEqual(hubRoute(from("localhost:4700", "192.168.4.20"), 4700), { via: "lan", name: "localhost" });
  assert.deepEqual(hubRoute(from("outposts.example.app", "127.0.0.1", { "x-forwarded-for": "203.0.113.9" }), 4700, ["outposts.example.app"]), { via: "relay", host: "outposts.example.app" });
  assert.deepEqual(hubRoute(from("127.0.0.1:4700", "127.0.0.1", { "x-forwarded-for": "203.0.113.9" }), 4700), { via: "relay", host: "127.0.0.1:4700" });
  const work = { port: 4748, slug: "work" };
  assert.equal(outpostAddress({ via: "lan", name: "nuc.local" }, work, undefined), "http://nuc.local:4748/");
  assert.equal(outpostAddress({ via: "relay", host: "outposts.example.app" }, work, "https://{slug}.example.app/"), "https://work.example.app/");
  assert.equal(outpostAddress({ via: "relay", host: "outposts.example.app" }, work, undefined), null);
  assert.equal(outpostAddress({ via: "here" }, work, "https://{slug}.example.app/"), "http://localhost:4748/");
  // From here (or through an SSH tunnel to here), a LAN-mode outpost's link to its network name is brought home.
  assert.equal(atAddress("http://op-nuc:4748/#k=abc", outpostAddress({ via: "here" }, work, undefined)!), "http://localhost:4748/#k=abc");
});

test("an outpost's relay address comes from the pattern and its slug, and keeps the sign-in code", () => {
  assert.equal(relayAddress("https://{slug}.example.app/", "mae"), "https://mae.example.app/");
  assert.equal(relayAddress("https://{slug}.example.app", "work-2"), "https://work-2.example.app/");
  assert.equal(relayAddress(undefined, "mae"), null);
  assert.equal(relayAddress("http://{slug}.example.app/", "mae"), null);          // HTTPS only
  assert.equal(relayAddress("https://example.app/{slug}/", "mae"), null);         // the slug names the host
  assert.equal(relayAddress("https://{slug}.example.app/", "evil.com/x"), null);  // a slug is a slug
  assert.equal(relayAddress("https://{slug}@evil.com/", "mae"), null);
  assert.equal(atAddress("http://localhost:4747/?arrive=1#k=abc", "https://mae.example.app/"), "https://mae.example.app/#k=abc");
  assert.equal(atAddress("http://localhost:4747/", "https://mae.example.app/"), "https://mae.example.app/");
});

test("the chart's key is kept in its file, yours alone, and made only when asked to", () => {
  const file = join(mkdtempSync(join(tmpdir(), "outpost-hub-key-")), "camp", ".chart-key");
  assert.equal(chartKey(file, false), null);
  const key = chartKey(file);
  assert.match(String(key), /^[0-9a-f]{48}$/);
  assert.equal(chartKey(file), key);
  assert.equal(statSync(file).mode & 0o777, 0o600);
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
  const dir = mkdtempSync(join(tmpdir(), "outpost-hub-"));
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
  const dist = mkdtempSync(join(tmpdir(), "outpost-hub-dist-"));
  assert.equal(hubPage(dist, "abc"), null);
  writeFileSync(join(dist, "hub.html"), '<meta name="hub-token" content="__HUB_TOKEN__">');
  assert.equal(hubPage(dist, "abc"), '<meta name="hub-token" content="abc">');
});

test("the chart's server turns away other hosts and requests without its token", async () => {
  const hub = startHub({ port: 0, log: () => {} });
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
  const home = mkdtempSync(join(tmpdir(), "outpost-hub-outposts-"));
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
  const hub = startHub({ port: 0, log: () => {} });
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

test("the chart restarts only when something will start it again, and answers before it goes", async () => {
  const ask = (url: string, token: string, path: string) => fetch(`${url}${path}`, { method: "POST", headers: { "x-hub-token": token, "content-type": "application/json" }, body: "{}" });
  const againFile = join(mkdtempSync(join(tmpdir(), "outpost-hub-again-")), ".chart-again.json");
  const terminal = startHub({ port: 0, log: () => {}, againFile });
  const url = await terminal.listen();
  try {
    const r = await ask(url, terminal.token, "api/restart");
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /npm start again/);
  } finally { await terminal.close(); }

  let restarted = 0;
  assert.equal(existsSync(againFile), false); // refused: nothing noted
  const app = startHub({ port: 0, log: () => {}, restart: () => { restarted++; }, againFile });
  const appUrl = await app.listen();
  try {
    const r = await ask(appUrl, app.token, "api/restart");
    assert.equal(r.status, 200);
    // It says which start it is, as every answer does, so a page waiting on it knows when it's back.
    const { boot } = (await r.json()) as { boot: string };
    assert.match(boot, /^[0-9a-f]{12}$/);
    assert.equal(r.headers.get("x-chart-boot"), boot);
    await new Promise((done) => setImmediate(done));
    assert.equal(restarted, 1);
    assert.deepEqual(JSON.parse(readFileSync(againFile, "utf8")), { ids: [] }); // none of its own going
    const s = await fetch(`${appUrl}api/update`, { headers: { "x-hub-token": app.token } });
    assert.equal(((await s.json()) as { canRestart: boolean }).canRestart, true);
  } finally { await app.close(); }
});

test("back from a restart, the chart starts again the outposts it had going, once", async () => {
  const home = mkdtempSync(join(tmpdir(), "outpost-hub-again-"));
  const away = await fakeOutpost(randomBytes(24).toString("hex"), () => "unused"); // already up: launching it asks for a link
  mkdirSync(join(home, "away", "camp"), { recursive: true });
  writeFileSync(join(home, "away", "camp", "outpost.json"), JSON.stringify({ name: "Away", port: away.port }));
  const againFile = join(home, ".chart-again.json");
  writeFileSync(againFile, JSON.stringify({ ids: ["away", "gone-since", 7] }));
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  const hub = startHub({ port: 0, log: () => {}, againFile });
  try {
    await hub.listen();
    assert.deepEqual(await hub.bringBack(), ["Away"]); // one no longer on the chart, and junk, are passed over
    assert.equal(existsSync(againFile), false);
    assert.deepEqual(await hub.bringBack(), []);         // once: a plain start after it brings back nothing
  } finally {
    await hub.close();
    await away.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

test("kept as a job, the chart keeps its note of the outposts going, so they come back every time it starts", async () => {
  const home = mkdtempSync(join(tmpdir(), "outpost-hub-again-"));
  const away = await fakeOutpost(randomBytes(24).toString("hex"), () => "unused");
  mkdirSync(join(home, "away", "camp"), { recursive: true });
  writeFileSync(join(home, "away", "camp", "outpost.json"), JSON.stringify({ name: "Away", port: away.port }));
  const againFile = join(home, ".chart-again.json");
  writeFileSync(againFile, JSON.stringify({ ids: ["away", "gone-since"] }));
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  const hub = startHub({ port: 0, log: () => {}, againFile, remember: true });
  try {
    await hub.listen();
    assert.deepEqual(await hub.bringBack(), ["Away"]);
    assert.deepEqual(JSON.parse(readFileSync(againFile, "utf8")), { ids: ["away"] }); // kept, now of what came back
    assert.deepEqual(await hub.bringBack(), ["Away"]);  // and the next start brings it back again
  } finally {
    await hub.close();
    await away.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

// A request as the relay's Caddy hands it over, through the tunnel: from this machine, addressed to
// the chart's relay name, with the forwarding headers Caddy adds. (fetch won't set Host, so http.request.)
function call(url: string, path: string, o: { method?: string; host?: string; headers?: Record<string, string>; body?: object } = {}) {
  const u = new URL(url);
  return new Promise<{ status: number; json: any; text: string }>((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port: u.port, path, method: o.method ?? (o.body ? "POST" : "GET"), headers: { host: o.host ?? u.host, ...(o.body ? { "content-type": "application/json" } : {}), ...o.headers } }, (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => { let json: any = null; try { json = JSON.parse(text); } catch { /* a page */ } done({ status: res.statusCode ?? 0, json, text }); });
    });
    req.on("error", fail);
    req.end(o.body ? JSON.stringify(o.body) : undefined);
  });
}
const CADDY = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": "outposts.example.app" };

test("through the relay, the chart wants its own key, set by a one-time link, and sends you to each outpost's relay address", async () => {
  const home = mkdtempSync(join(tmpdir(), "outpost-hub-relay-"));
  const key = randomBytes(24).toString("hex");
  const work = await fakeOutpost(key, (p) => `http://localhost:${p}/#k=0123abcd`);
  mkdirSync(join(home, "work", "camp"), { recursive: true });
  writeFileSync(join(home, "work", "camp", "outpost.json"), JSON.stringify({ name: "Work", port: work.port }));
  writeFileSync(join(home, "work", "camp", ".token"), key);
  const keyFile = join(mkdtempSync(join(tmpdir(), "outpost-hub-relay-key-")), ".chart-key");
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  const hub = startHub({ port: 0, log: () => {}, proxied: ["outposts.example.app"], relay: "https://{slug}.example.app/", keyFile, lan: {} });
  const url = await hub.listen();
  const relayed = { host: "outposts.example.app", headers: CADDY };
  try {
    // Served through a proxy, the key is there from the start (relay.sh chart link reads it).
    const chartsKey = hub.key();
    assert.equal(chartKey(keyFile, false), chartsKey);

    // Another name is still refused.
    assert.equal((await call(url, "/", { host: "evil.example", headers: CADDY })).status, 403);
    // The page comes without this launch's token in it.
    const page = await call(url, "/", relayed);
    assert.ok(page.status === 200 || page.status === 503);
    assert.ok(!page.text.includes(hub.token));
    // Nothing is answered without the key: not with no token, not with this launch's (that's this machine's page's alone).
    for (const headers of [CADDY, { ...CADDY, "x-hub-token": hub.token }, { ...CADDY, "x-hub-token": "0".repeat(48) }]) {
      const r = await call(url, "/api/outposts", { host: "outposts.example.app", headers });
      assert.equal(r.status, 401);
      assert.equal(r.json.signIn, true);
    }
    // A request that came through the tunnel is from elsewhere even when it's addressed to this machine (as Mae's relay sends it).
    assert.equal((await call(url, "/api/outposts", { headers: { ...CADDY, "x-hub-token": hub.token } })).status, 401);
    assert.equal((await call(url, "/api/launch", { ...relayed, headers: { ...CADDY, "x-hub-token": hub.token }, body: { id: "work" } })).status, 401);

    // relay.sh chart link: asked on this machine with the key; the link through the relay names the relay.
    const here = await call(url, "/api/login/link", { headers: { "x-hub-token": chartsKey! }, body: {} });
    assert.equal(here.status, 200);
    assert.match(here.json.link, new RegExp(`^http://localhost:${new URL(url).port}/#k=[0-9a-f]{32}$`));
    const there = await call(url, "/api/login/link", { ...relayed, headers: { ...CADDY, "x-hub-token": chartsKey! }, body: {} });
    assert.match(there.json.link, /^https:\/\/outposts\.example\.app\/#k=[0-9a-f]{32}$/);

    // The code is traded for the key, once.
    const code = here.json.link.split("#k=")[1];
    const login = await call(url, "/api/login", { ...relayed, body: { code } });
    assert.equal(login.status, 200);
    assert.equal(login.json.key, chartsKey);
    assert.equal((await call(url, "/api/login", { ...relayed, body: { code } })).status, 401);
    assert.equal((await call(url, "/api/login", { ...relayed, body: { code: "nope" } })).status, 401);

    // With the key: the chart, each outpost with its relay address, and Enter goes there.
    const withKey = { host: "outposts.example.app", headers: { ...CADDY, "x-hub-token": chartsKey! } };
    const list = await call(url, "/api/outposts", withKey);
    assert.equal(list.status, 200);
    const relays = Object.fromEntries(list.json.outposts.map((o: { id: string; address: string }) => [o.id, o.address]));
    assert.equal(relays.work, "https://work.example.app/");
    assert.equal(relays._here, "https://mae.example.app/");
    const launched = await call(url, "/api/launch", { ...withKey, body: { id: "work" } });
    assert.equal(launched.status, 200);
    assert.equal(launched.json.url, "https://work.example.app/#k=0123abcd");

    // From this machine, as ever: keyless, this launch's token, localhost addresses.
    const local = await call(url, "/api/outposts", { headers: { "x-hub-token": hub.token } });
    assert.equal(local.status, 200);
    assert.equal(local.json.outposts.find((o: { id: string }) => o.id === "work").address, undefined);
    const enter = await call(url, "/api/launch", { headers: { "x-hub-token": hub.token }, body: { id: "work" } });
    assert.equal(enter.json.url, `http://localhost:${work.port}/#k=0123abcd`);
  } finally {
    await hub.close();
    await work.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

test("through the relay with no relay addresses, the chart says so instead of sending you to this machine", async () => {
  const keyFile = join(mkdtempSync(join(tmpdir(), "outpost-hub-relay-key-")), ".chart-key");
  const hub = startHub({ port: 0, log: () => {}, proxied: ["outposts.example.app"], relay: "", keyFile, lan: {} });
  const url = await hub.listen();
  try {
    const r = await call(url, "/api/launch", { host: "outposts.example.app", headers: { ...CADDY, "x-hub-token": hub.key()! }, body: { id: "_here" } });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /no address through the relay/);
  } finally { await hub.close(); }
});

test("in LAN mode, the chart wants its own key from another machine, and Enter goes to the outpost's port on the name it came in on", async () => {
  const home = mkdtempSync(join(tmpdir(), "outpost-hub-lan-"));
  const key = randomBytes(24).toString("hex");
  const work = await fakeOutpost(key, (p) => `http://localhost:${p}/#k=0123abcd`);
  mkdirSync(join(home, "work", "camp"), { recursive: true });
  writeFileSync(join(home, "work", "camp", "outpost.json"), JSON.stringify({ name: "Work", port: work.port }));
  writeFileSync(join(home, "work", "camp", ".token"), key);
  const keyFile = join(mkdtempSync(join(tmpdir(), "outpost-hub-lan-key-")), ".chart-key");
  const before = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  // (On 127.0.0.1, with a name of its own: what a browser across the network sends looks the same to the chart.)
  let onNetwork = true;
  const hub = startHub({ port: 0, log: () => {}, proxied: [], keyFile, lan: { CAMP_LAN: "1", CAMP_HOST: "127.0.0.1", CAMP_NAMES: "nuc.test" }, reachable: async () => onNetwork });
  const url = await hub.listen();
  const port = new URL(url).port;
  const lan = { host: `nuc.test:${port}` };
  try {
    assert.equal(hub.access.lan, true);
    const chartsKey = hub.key();
    assert.equal(chartKey(keyFile, false), chartsKey); // made as it starts, for npm start -- --link

    assert.equal((await call(url, "/api/outposts", { host: `rebound.example:${port}` })).status, 403);
    const page = await call(url, "/", lan);
    assert.ok(!page.text.includes(hub.token));
    for (const headers of [{}, { "x-hub-token": hub.token }] as Record<string, string>[]) {
      const r = await call(url, "/api/outposts", { ...lan, headers });
      assert.equal(r.status, 401);
      assert.match(r.json.error, /npm start -- --link/);
    }
    // npm start -- --link asks here, with the key; a browser on the network signs in with the code.
    const made = await call(url, "/api/login/link", { headers: { "x-hub-token": chartsKey! }, body: {} });
    const code = made.json.link.split("#k=")[1];
    const login = await call(url, "/api/login", { ...lan, body: { code } });
    assert.equal(login.json.key, chartsKey);
    const asked = await call(url, "/api/login/link", { ...lan, headers: { "x-hub-token": chartsKey! }, body: {} });
    assert.match(asked.json.link, new RegExp(`^http://nuc\\.test:${port}/#k=[0-9a-f]{32}$`));

    const withKey = { ...lan, headers: { "x-hub-token": chartsKey! } };
    const list = await call(url, "/api/outposts", withKey);
    assert.equal(list.json.outposts.find((o: { id: string }) => o.id === "work").address, `http://nuc.test:${work.port}/`);
    const enter = await call(url, "/api/launch", { ...withKey, body: { id: "work" } });
    assert.equal(enter.status, 200);
    assert.equal(enter.json.url, `http://nuc.test:${work.port}/#k=0123abcd`);
    // One started elsewhere without LAN mode isn't there for that browser: said, rather than a link that goes nowhere.
    onNetwork = false;
    const shut = await call(url, "/api/launch", { ...withKey, body: { id: "work" } });
    assert.equal(shut.status, 409);
    assert.match(shut.json.error, /isn't reachable from the network/);
    // This machine, as ever.
    const enterHere = await call(url, "/api/launch", { headers: { "x-hub-token": hub.token }, body: { id: "work" } });
    assert.equal(enterHere.json.url, `http://localhost:${work.port}/#k=0123abcd`);
  } finally {
    await hub.close();
    await work.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

test("tailnetNameFor: Mae on the tailnet's own name, every other outpost on its own port, none without a tailnet", () => {
  assert.equal(tailnetNameFor("op-nuc.tail1234.ts.net.", true, 4747), "op-nuc.tail1234.ts.net");
  assert.equal(tailnetNameFor("OP-NUC.tail1234.ts.net", false, 4749), "op-nuc.tail1234.ts.net:4749");
  assert.equal(tailnetNameFor(" ", false, 4749), "");
});
