// The star chart (src/services/outposts/hub.service.ts, scripts/launch.ts): what it says about an outpost, who it answers,
// and how it reads an outpost's sign-in link.
import { test } from "node:test";
import http from "node:http";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atAddress, chartAddress, chartId, chartKey, hubHostOk, hubLanEnv, hubPage, hubRoute, outpostAddress, outpostFacts, runsGoing, signInLinkIn } from "./hub.service.ts";
import { openInBrowser, startHub } from "../../../scripts/launch.ts";

// A key file of the test's own: a chart makes its key as it starts, and the checkout's isn't a test's to make or read.
const tempKey = () => join(mkdtempSync(join(tmpdir(), "outpost-hub-key-")), ".chart-key");

test("the chart answers only to its own address on this machine", () => {
  assert.equal(hubHostOk("127.0.0.1:4700", 4700), true);
  assert.equal(hubHostOk("localhost:4700", 4700), true);
  assert.equal(hubHostOk("127.0.0.1:4747", 4700), false);
  assert.equal(hubHostOk("evil.example:4700", 4700), false);
  assert.equal(hubHostOk(undefined, 4700), false);
});

test("in LAN mode, the chart answers to this machine's names with its port, and nothing else", () => {
  const names = ["nuc.local", "192.168.4.91"];
  assert.equal(hubHostOk("nuc.local:4700", 4700, names), true);
  assert.equal(hubHostOk("192.168.4.91:4700", 4700, names), true);
  assert.equal(hubHostOk("nuc.local:4747", 4700, names), false);
  assert.equal(hubHostOk("nuc.local", 4700, names), false);
  assert.equal(hubHostOk("rebound.example:4700", 4700, names), false); // a name pointed at this machine by a page elsewhere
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
  // Passed on by a proxy (its forwarding headers): never here, even addressed to the chart from this machine.
  assert.deepEqual(hubRoute(from("127.0.0.1:4700", "127.0.0.1", { "x-forwarded-for": "203.0.113.9" }), 4700), { via: "proxy" });
  assert.deepEqual(hubRoute(from("nuc.local:4700", "192.168.4.20", { forwarded: "for=203.0.113.9" }), 4700), { via: "proxy" });
  const work = { port: 4748 };
  assert.equal(outpostAddress({ via: "lan", name: "nuc.local" }, work), "http://nuc.local:4748/");
  assert.equal(outpostAddress({ via: "here" }, work), "http://localhost:4748/");
  // From here (or through an SSH tunnel to here), a LAN-mode outpost's link to its network name is brought home.
  assert.equal(atAddress("http://op-nuc:4748/#k=abc", outpostAddress({ via: "here" }, work)), "http://localhost:4748/#k=abc");
});

test("a sign-in link moved to another address keeps its code", () => {
  assert.equal(atAddress("http://localhost:4747/?arrive=1#k=abc", "http://nuc.local:4747/"), "http://nuc.local:4747/#k=abc");
  assert.equal(atAddress("http://localhost:4747/", "http://nuc.local:4747/"), "http://nuc.local:4747/");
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

test("the page says which chart it is and nothing more, and is null before a build", () => {
  const dist = mkdtempSync(join(tmpdir(), "outpost-hub-dist-"));
  assert.equal(hubPage(dist, "abc"), null);
  writeFileSync(join(dist, "hub.html"), '<meta name="chart-id" content="__CHART_ID__">');
  assert.equal(hubPage(dist, "abc"), '<meta name="chart-id" content="abc">');
  // Which chart: the same for the same key, different for another, and nothing of the key in it.
  const key = randomBytes(24).toString("hex");
  assert.match(chartId(key), /^[0-9a-f]{12}$/);
  assert.equal(chartId(key), chartId(key));
  assert.notEqual(chartId(key), chartId(randomBytes(24).toString("hex")));
  assert.ok(!key.includes(chartId(key)));
});

// Everything the chart answers besides its page, the page's files and the trade of a sign-in code.
const KEYED: [method: "GET" | "POST", path: string][] = [
  ["GET", "/api/outposts"], ["GET", "/api/releases"], ["GET", "/api/update"], ["GET", "/api/update?fresh=1"], ["GET", "/api/quitting"],
  ["POST", "/api/login/link"], ["POST", "/api/releases/refresh"], ["POST", "/api/update"], ["POST", "/api/restart"],
  ["POST", "/api/launch"], ["POST", "/api/stop"], ["POST", "/api/new"], ["POST", "/api/anything-else"], ["GET", "/api/anything-else"],
];

test("from this machine, a request with no key gets a page with nothing to ask with, and is refused everywhere else", async () => {
  const keyFile = tempKey();
  let restarted = 0;
  const hub = startHub({ port: 0, log: () => {}, keyFile, lan: {}, restart: () => { restarted++; } });
  const url = await hub.listen();
  try {
    const key = hub.key();
    assert.equal(chartKey(keyFile, false), key); // made as it starts, for what reads it from the file
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);

    // The page, at either of this machine's names for it: no key in it, and no run of characters long enough to be one.
    for (const host of [`127.0.0.1:${new URL(url).port}`, `localhost:${new URL(url).port}`]) {
      const page = await call(url, "/", { host });
      if (page.status === 503) continue; // (the page isn't built here: nothing is served at all)
      assert.equal(page.status, 200);
      assert.ok(!page.text.includes(key));
      assert.doesNotMatch(page.text, /hub-token|__CHART_ID__/);
      const id = /<meta name="chart-id" content="([^"]*)">/.exec(page.text)?.[1];
      assert.equal(id, chartId(key));
      assert.deepEqual(page.text.match(/\b[0-9a-f]{32,}\b/g) ?? [], [], "nothing in the page that could be a key or a sign-in code");
      // What the page does carry opens nothing.
      assert.equal((await call(url, "/api/outposts", { host, headers: { "x-hub-token": id! } })).status, 401);
    }

    // Every route: no key, an empty one, one of the right shape, the key cut short and run long.
    for (const given of [undefined, "", "0".repeat(48), key.slice(0, 47), `${key}0`]) {
      for (const [method, path] of KEYED) {
        const r = await call(url, path, { method, headers: given === undefined ? {} : { "x-hub-token": given }, ...(method === "POST" ? { body: { id: "_here", name: "Made by nobody" } } : {}) });
        assert.equal(r.status, 401, `${method} ${path} with ${given === undefined ? "no key" : JSON.stringify(given)}`);
        assert.equal(r.json.signIn, true);
        assert.match(r.json.error, /npm start -- --link/);
        assert.ok(!JSON.stringify(r.json).includes(key));
      }
    }
    assert.equal(restarted, 0);

    // The one thing asked without the key: a sign-in code traded for it. A guess gets nothing.
    for (const code of ["", "0".repeat(32), chartId(key)]) {
      const r = await call(url, "/api/login", { body: { code } });
      assert.equal(r.status, 401);
      assert.equal(r.json.key, undefined);
    }

    // With the key: answered, as its page is once it has signed in.
    const list = await call(url, "/api/outposts", { headers: { "x-hub-token": key } });
    assert.equal(list.status, 200);
    assert.equal(list.json.outposts[0].id, "_here");
    assert.equal(list.json.outposts[0].here, true);
    assert.deepEqual((await call(url, "/api/quitting", { headers: { "x-hub-token": key } })).json, { stops: [] }); // it has started none, so stopping it stops none
    const notes = await call(url, "/api/releases", { headers: { "x-hub-token": key } });
    assert.equal(notes.status, 200); // the release notes drawer's, read from this checkout's camp/
    assert.ok(Array.isArray(notes.json.releases));
    assert.equal((await call(url, "/api/launch", { headers: { "x-hub-token": key }, body: { id: "no-such-outpost" } })).status, 404);
  } finally { await hub.close(); }
});

test("the browser the chart opens is signed in by a one-time link, which works once", async () => {
  const hub = startHub({ port: 0, log: () => {}, keyFile: tempKey(), lan: {} });
  const url = await hub.listen();
  try {
    const ofThisChart = new RegExp(`^http://localhost:${new URL(url).port}/#k=[0-9a-f]{32}$`);
    const link = hub.signInLink();
    assert.match(link, ofThisChart);
    const code = link.split("#k=")[1];
    const first = await call(url, "/api/login", { body: { code } });
    assert.equal(first.status, 200);
    assert.equal(first.json.key, hub.key());
    const again = await call(url, "/api/login", { body: { code } });
    assert.equal(again.status, 401);
    assert.match(again.json.error, /has been used or has lapsed/);
    assert.notEqual(hub.signInLink(), link); // a new one each time it's asked
    // npm start -- --link, asked here with the key read from its file: a link for this machine.
    const made = await call(url, "/api/login/link", { headers: { "x-hub-token": hub.key() }, body: {} });
    assert.match(made.json.link, ofThisChart);
  } finally { await hub.close(); }
});

test("the sign-in link goes to the browser where no other command can read it", () => {
  const link = "http://localhost:4700/#k=0123456789abcdef0123456789abcdef";
  type Ran = { cmd: string; args: string[]; typed: string; fail: (code: number) => void };
  const fake = () => {
    const ran: Ran[] = [];
    const run = ((cmd: string, args: string[]) => {
      const on: Record<string, (x?: unknown) => void> = {};
      const r: Ran = { cmd, args, typed: "", fail: (code) => on.exit?.(code) };
      ran.push(r);
      const child = { on: (what: string, fn: (x?: unknown) => void) => { on[what] = fn; return child; }, unref: () => {}, stdin: { on: () => {}, end: (text: string) => { r.typed += text; } } };
      return child;
    }) as unknown as Parameters<typeof openInBrowser>[2];
    return { ran, run };
  };
  // macOS: the link is in what osascript reads, never in what a command is run with.
  const mac = fake();
  openInBrowser(link, "darwin", mac.run);
  assert.deepEqual([mac.ran[0].cmd, mac.ran[0].args], ["osascript", ["-"]]);
  assert.equal(mac.ran[0].typed, `open location "${link}"\n`);
  assert.equal(mac.ran.length, 1);
  // If that fails, the plain address: no code, and the page says how to sign in.
  mac.ran[0].fail(1);
  assert.deepEqual([mac.ran[1].cmd, mac.ran[1].args], ["open", ["http://localhost:4700/"]]);
  mac.ran[0].fail(1);
  assert.equal(mac.ran.length, 2, "once");
  // Linux: a sandboxed command there can't reach the chart, so the link goes as it is.
  const linux = fake();
  openInBrowser(link, "linux", linux.run);
  assert.deepEqual([linux.ran[0].cmd, linux.ran[0].args], ["xdg-open", [link]]);
});

test("the chart's server turns away other hosts", async () => {
  const hub = startHub({ port: 0, log: () => {}, keyFile: tempKey(), lan: {} });
  const url = await hub.listen();
  try {
    const port = new URL(url).port;
    for (const host of [`evil.example:${port}`, `localhost:${Number(port) + 1}`, "localhost"]) {
      assert.equal((await call(url, "/", { host })).status, 403, host);
      assert.equal((await call(url, "/api/outposts", { host, headers: { "x-hub-token": hub.key() } })).status, 403, host);
    }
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
  const hub = startHub({ port: 0, log: () => {}, keyFile: tempKey() });
  const url = await hub.listen();
  const launch = async (id: string) => {
    const r = await fetch(`${url}api/launch`, { method: "POST", headers: { "x-hub-token": hub.key(), "content-type": "application/json" }, body: JSON.stringify({ id }) });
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
  const terminal = startHub({ port: 0, log: () => {}, againFile, keyFile: tempKey() });
  const url = await terminal.listen();
  try {
    const r = await ask(url, terminal.key(), "api/restart");
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /npm start again/);
  } finally { await terminal.close(); }

  let restarted = 0;
  assert.equal(existsSync(againFile), false); // refused: nothing noted
  const app = startHub({ port: 0, log: () => {}, restart: () => { restarted++; }, againFile, keyFile: tempKey() });
  const appUrl = await app.listen();
  try {
    const r = await ask(appUrl, app.key(), "api/restart");
    assert.equal(r.status, 200);
    // It says which start it is, as every answer does, so a page waiting on it knows when it's back.
    const { boot } = (await r.json()) as { boot: string };
    assert.match(boot, /^[0-9a-f]{12}$/);
    assert.equal(r.headers.get("x-chart-boot"), boot);
    await new Promise((done) => setImmediate(done));
    assert.equal(restarted, 1);
    assert.deepEqual(JSON.parse(readFileSync(againFile, "utf8")), { ids: [] }); // none of its own going
    const s = await fetch(`${appUrl}api/update`, { headers: { "x-hub-token": app.key() } });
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
  const hub = startHub({ port: 0, log: () => {}, againFile, keyFile: tempKey() });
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
  const hub = startHub({ port: 0, log: () => {}, againFile, remember: true, keyFile: tempKey() });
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

// A request with the Host it names. (fetch won't set Host, so http.request.)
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
const PROXIED = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": "outposts.example.app" };

test("a request a proxy passed on is turned away, even addressed to this machine with the chart's key", async () => {
  const keyFile = join(mkdtempSync(join(tmpdir(), "outpost-hub-proxy-key-")), ".chart-key");
  const hub = startHub({ port: 0, log: () => {}, keyFile, lan: {} });
  const url = await hub.listen();
  try {
    const chartsKey = hub.key();
    for (const [path, body] of [["/api/outposts", undefined], ["/api/launch", { id: "_here" }], ["/api/login/link", {}]] as const) {
      const r = await call(url, path, { headers: { ...PROXIED, "x-hub-token": chartsKey }, body });
      assert.equal(r.status, 403, path);
      assert.match(r.json.error, /isn't served through a proxy/);
    }
    assert.equal((await call(url, "/", { headers: PROXIED })).status, 403);
    // From this machine, not through a proxy: answered, with the key.
    assert.equal((await call(url, "/api/outposts", { headers: { "x-hub-token": chartsKey } })).status, 200);
  } finally { await hub.close(); }
});

test("in LAN mode, the chart wants the same key from another machine, and Enter goes to the outpost's port on the name it came in on", async () => {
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
  const hub = startHub({ port: 0, log: () => {}, keyFile, lan: { CAMP_LAN: "1", CAMP_HOST: "127.0.0.1", CAMP_NAMES: "nuc.test" }, reachable: async () => onNetwork });
  const url = await hub.listen();
  const port = new URL(url).port;
  const lan = { host: `nuc.test:${port}` };
  try {
    assert.equal(hub.access.lan, true);
    const chartsKey = hub.key();
    assert.equal(chartKey(keyFile, false), chartsKey); // made as it starts, for npm start -- --link

    assert.equal((await call(url, "/api/outposts", { host: `rebound.example:${port}` })).status, 403);
    const page = await call(url, "/", lan);
    assert.ok(!page.text.includes(chartsKey));
    for (const headers of [{}, { "x-hub-token": "0".repeat(48) }] as Record<string, string>[]) {
      const r = await call(url, "/api/outposts", { ...lan, headers });
      assert.equal(r.status, 401);
      assert.match(r.json.error, /npm start -- --link/);
    }
    // npm start -- --link asks here, with the key; a browser on the network signs in with the code.
    const made = await call(url, "/api/login/link", { headers: { "x-hub-token": chartsKey }, body: {} });
    const code = made.json.link.split("#k=")[1];
    const login = await call(url, "/api/login", { ...lan, body: { code } });
    assert.equal(login.json.key, chartsKey);
    const asked = await call(url, "/api/login/link", { ...lan, headers: { "x-hub-token": chartsKey }, body: {} });
    assert.match(asked.json.link, new RegExp(`^http://nuc\\.test:${port}/#k=[0-9a-f]{32}$`));

    const withKey = { ...lan, headers: { "x-hub-token": chartsKey } };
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
    // From this machine, with the same key: the outpost at localhost.
    const enterHere = await call(url, "/api/launch", { headers: { "x-hub-token": chartsKey }, body: { id: "work" } });
    assert.equal(enterHere.json.url, `http://localhost:${work.port}/#k=0123abcd`);
  } finally {
    await hub.close();
    await work.close();
    if (before === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = before;
  }
});

