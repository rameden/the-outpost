// What the crew's browser reaches with Web access off, and in a run a trigger started, through the
// real tools, the real proxy and a real headless Chrome. Every name that isn't this machine's is
// answered by a stand-in here, so nothing goes out, and `out` is the hosts a connection was allowed for:
// the same steps are taken with Web access on, where they all arrive, so an empty list means something.
// Skipped where no Chrome is installed (crewruns.test.ts fails on CI if there's none).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";
import { connect, createServer, type Socket } from "node:net";
import { NO_CHROME, b } from "../../../tests/helpers/browser-site.ts";
const { browserFor } = await import("../../tools/browser.tool.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { startCrewProxy } = await import("./crewproxy.service.ts");
const { resolver } = await import("./address.service.ts");
const { addProject, updateProject } = await import("../projects/conversations.service.ts");

const AWAY = "http://away.invalid";
const srv = http.createServer((q, r) => {
  const u = new URL(q.url!, "http://local");
  const html = (title: string, body = "") => { r.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" }); r.end(`<!doctype html><title>${title}</title>${body}`); };
  const to = u.searchParams.get("to") ?? "";
  if (u.pathname === "/redirect") { r.writeHead(302, { location: to }); return r.end(); }
  if (u.pathname === "/link") return html("link", `<a href="${to}">Follow</a>`);
  if (u.pathname === "/tab") return html("tab", `<a href="${to}" target="_blank">Follow</a>`);
  if (u.pathname === "/goes") return html("goes", `<script>setTimeout(() => { location.href = "${to}"; }, 50)</script>`);
  // A page of this machine's that asks another host for things in every way a page can, each by a name of its own.
  if (u.pathname === "/asks") return html("asks", `<img src="http://img.away.invalid/x"><iframe src="http://frame.away.invalid/"></iframe><script>
    fetch("http://fetch.away.invalid/", { mode: "no-cors" }).catch(() => {});
    new WebSocket("ws://socket.away.invalid/");
    new Worker(URL.createObjectURL(new Blob(['fetch("http://worker.away.invalid/", { mode: "no-cors" }).catch(() => {}); new WebSocket("ws://workersocket.away.invalid/")'])));
  </script>`);
  // One that holds connections open, and asks for another when one is cut, in a way no tab's event shows (a socket).
  // Of the first two, one talks all the time and the other has said all it will; the third is a tunnel for
  // TLS, whose first word is never answered. The last is asked for and not yet let through (`waits`).
  if (u.pathname === "/held") return html("held", `<script>
    new EventSource("http://stream.away.invalid/events");
    const talks = new WebSocket("ws://socket.away.invalid/"), quiet = new WebSocket("ws://quiet.away.invalid/");
    talks.onopen = () => { talks.send("once"); setInterval(() => talks.send("more"), 50); };
    quiet.onopen = () => quiet.send("once");
    quiet.onclose = () => { new WebSocket("ws://again.away.invalid/"); new WebSocket("wss://again-secure.away.invalid/"); };
    new WebSocket("wss://secure.away.invalid/");
    new WebSocket("ws://waits.away.invalid/");
  </script>`);
  if (u.pathname === "/events") {
    r.writeHead(200, { "content-type": "text/event-stream", "access-control-allow-origin": "*" });
    const more = setInterval(() => r.write("data: more\n\n"), 50);
    held.stream = "open";
    return void r.on("close", () => { clearInterval(more); held.stream = "closed"; });
  }
  html(u.pathname === "/" ? "arrived" : u.pathname.slice(1));
});
const held: Record<string, "open" | "closed"> = {}, sockets: Duplex[] = [];
const holds = (name: string, s: Duplex) => {
  sockets.push(s);
  s.on("error", () => {});
  s.once("data", () => { held[name] = "open"; }); // (the page's first word on it: it's in use)
  s.on("data", () => {});
  s.on("end", () => { held[name] = "closed"; s.destroy(); }); // (hung up on: these are left half open by Node)
  s.on("close", () => { held[name] = "closed"; });
};
srv.on("upgrade", (q, s: Duplex) => {
  const name = q.headers.host?.split(".")[0] ?? "";
  if (name !== "socket" && name !== "quiet") return void s.destroy();
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${q.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
  holds(name, s);
});
const secure = createServer((s) => holds("secure", s)); // (says nothing back)
await new Promise<void>((ok) => secure.listen(0, "127.0.0.1", ok));
await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
const port = (srv.address() as { port: number }).port, at = `http://127.0.0.1:${port}`;
// (Every other name leads to one address of the web's, kept for documentation, and a connection to that is made to the stand-in.)
const WEB = "203.0.113.7";
resolver.lookup = async () => [WEB];
// Each kept with what was asked while it was the set in use (`afresh`): a request already under way then isn't counted as one that came after.
let out = new Set<string>(), refused = new Set<string>();
const afresh = () => { out = new Set(); refused = new Set(); };
// And what the proxy did about it: every connection it made to the web's address, and what it has sent on
// each. From sinceNow() on, sent() is whatever was connected for or said after that, which is counted at the
// proxy's own end: a word sent before may still be on its way to the stand-in then.
const dials: { to: string; s: Socket; had: number }[] = [];
const sinceNow = () => { const before = new Set(dials); for (const c of dials) c.had = c.s.bytesWritten; return () => dials.filter((c) => !before.has(c) || c.s.bytesWritten > c.had).map((c) => c.to); };
// A name whose route is worked out and then kept back until it's let go.
let waiting = 0, letGo = () => {};
const kept = new Promise<void>((ok) => { letGo = ok; });
b.crewWithin({ proxy: (seams = {}) => startCrewProxy({ ...seams,
  dial: (address, p) => {
    if (address !== WEB) return connect({ host: address, port: p });
    const s = connect({ host: "127.0.0.1", port: p === 443 ? (secure.address() as { port: number }).port : port });
    dials.push({ to: `${address}:${p}`, s, had: 0 });
    return s;
  },
  route: async (host, p) => {
    const mine = out, no = refused;
    const r = seams.route ? await seams.route(host, p) : { to: [WEB] };
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "www.google.com") ("to" in r ? mine : no).add(host); // (that one Chrome asks for by itself)
    if (host === "waits.away.invalid" && "to" in r) { waiting++; await kept; }
    return host === "www.google.com" ? { no: "Chrome's own" } : r;
  } }) });
after(() => { b.stopBrowser(); b.crewWithin(); for (const s of sockets) s.destroy(); secure.close(); srv.close(); srv.closeAllConnections(); });
setAsker(async () => { throw new Error("nobody should be asked"); });

const on = addProject("Open work").id, off = addProject("Offline work").id;
updateProject(off, { settings: { web: "off" } });
let made = 0;
function run(o: { project?: string; thread?: string; unattended?: boolean; startedBy?: string }) {
  const id = `web-${++made}`;
  const tools = Object.fromEntries(browserFor("wizard").map((t) => [(t.def as { name: string }).name, t.run!]));
  const inside = <T>(fn: () => Promise<T>) => withExpedition({ id, thread: id, ...o }, fn);
  const use = (name: string, input: Record<string, unknown> = {}) => inside(async () => { const r = await tools[name](input); return typeof r === "string" ? r : JSON.stringify(r); });
  return { use, end: () => inside(async () => b.crewDone("wizard")),
    follow: async () => { const tree = await use("browser_read", { mode: "tree" }), ref = tree.match(/^\s*(ref_\d+) link/m)?.[1]; assert.ok(ref, tree); return use("browser_click", { ref }); } };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, what: () => string) => {
  for (const by = Date.now() + 60_000; !ok(); await pause(20)) if (Date.now() > by) assert.fail(`waited a minute, and it never came: ${what()}`);
};
const opt = { skip: NO_CHROME, timeout: 240_000 };
const q = (path: string, to: string) => `${at}${path}?to=${encodeURIComponent(to)}`;
const OFF = /Web access is off for this project/, GITHUB = /started by a trigger with nobody watching/;
const ASKED = ["img", "frame", "fetch", "socket", "worker", "workersocket"].map((n) => `${n}.away.invalid`);

// Every way a crew member gets a tab to another address.
async function everyWay(r: ReturnType<typeof run>, to: string) {
  const said: Record<string, string> = {};
  said.open = await r.use("browser_open", { url: to });
  said.redirect = await r.use("browser_open", { url: q("/redirect", to) });
  await r.use("browser_open", { url: q("/link", to) });
  said.link = await r.follow();
  await r.use("browser_open", { url: q("/tab", to) });
  said.tab = await r.follow();
  await r.use("browser_open", { url: q("/goes", to) });
  await pause(600);
  said.script = await r.use("browser_read", {});
  return said;
}

test("Web access on: the stand-in is reached every way (so the tests below would see it)", opt, async () => {
  const r = run({ project: on });
  for (const [i, path] of ["open", "redirect"].entries()) {
    afresh();
    await r.use("browser_open", { url: i ? q("/redirect", AWAY) : AWAY });
    assert.deepEqual([...out], ["away.invalid"], path);
  }
  for (const path of ["/link", "/tab"]) {
    await r.use("browser_open", { url: q(path, AWAY) });
    afresh();
    await r.follow();
    await until(() => out.size > 0, () => `a page at another address, by ${path}`);
    assert.deepEqual([...out], ["away.invalid"], path);
  }
  afresh();
  await r.use("browser_open", { url: `${at}/asks` });
  await until(() => ASKED.every((h) => out.has(h)), () => `every way a page asks; so far ${[...out]}`);
  assert.deepEqual([...out].sort(), [...ASKED].sort());
  await r.end();
});

test("Web access off: no way to another address works, and the setting is why; this machine's pages open", opt, async () => {
  afresh();
  const r = run({ project: off });
  const said = await everyWay(r, AWAY);
  assert.match(said.open, OFF);
  assert.match(said.redirect, OFF);
  assert.doesNotMatch(Object.values(said).join("\n"), /title="arrived"/);
  assert.match(await r.use("browser_open", { url: `${at}/asks` }), /title="asks"/);
  await pause(1500); // (long enough for what the test above saw arrive)
  assert.deepEqual([...out], [], "nor do a local page's own requests go out");
  assert.match(await r.use("browser_open", { url: "file:///etc/hosts" }), /Not an address/);
  await r.end();
});

test("a trigger's run: GitHub's hosts can't be reached any way, other sites can", opt, async () => {
  afresh();
  const r = run({ project: on, unattended: true, startedBy: "trigger:pr-feedback" });
  for (const host of ["github.com", "api.github.com", "raw.githubusercontent.com"]) {
    const said = await everyWay(r, `http://${host}/`);
    assert.match(said.open, GITHUB, host);
    assert.match(said.redirect, GITHUB, host);
    assert.doesNotMatch(Object.values(said).join("\n"), /title="arrived"/, host);
  }
  assert.deepEqual([...out], []);
  await r.end();
});

test("turned off with a page of the web's open: the page is let go of, not read", opt, async () => {
  const p = addProject("Turned off part-way").id;
  const r = run({ project: p });
  assert.match(await r.use("browser_open", { url: AWAY }), /title="arrived"/);
  afresh();
  const sent = sinceNow();
  updateProject(p, { settings: { web: "off" } });
  for (const [name, input] of [["browser_read", {}], ["browser_screenshot", {}], ["browser_console", {}], ["browser_network", {}], ["browser_key", { key: "Enter" }]] as const)
    assert.match(await r.use(name, input), OFF, name);
  assert.match(await r.use("browser_open", { url: `${at}/again` }), /title="again"/, "and a page of this machine's opens after it");
  assert.deepEqual([...out], []);
  assert.deepEqual(sent(), []);
  await r.end();
});

test("turned off with a page of the web's open: it asks the web for nothing more and what it holds open is cut, with no call of the crew's", opt, async () => {
  const p = addProject("Turned off under a page").id;
  const r = run({ project: p }), other = run({ project: on });
  const HELD = ["socket", "quiet", "stream", "secure"], state = () => `${JSON.stringify(held)}, ${waiting} waiting, let through ${[...out]}, refused ${[...refused]}`;
  afresh();
  const first = dials.length;
  assert.match(await r.use("browser_open", { url: `${AWAY}/held` }), /title="held"/);
  await until(() => HELD.every((h) => held[h] === "open") && waiting === 1, () => `with it on, all of them open and one waiting: ${state()}`);
  afresh();
  const sent = sinceNow();
  updateProject(p, { settings: { web: "off" } });
  assert.deepEqual(dials.slice(first).filter((c) => !c.s.destroyed).map((c) => c.to), [], "closed as the setting is saved, not on a later look");
  letGo(); // (let through before, and not connected for yet)
  // Every one is closed, the silent ones too, and what the page asks for on that is turned down.
  await until(() => HELD.every((h) => held[h] === "closed") && refused.has("again.away.invalid") && refused.has("again-secure.away.invalid"),
    () => `with it off, all of them closed and what's asked for next refused: ${state()}`);
  assert.deepEqual([...out], []);
  assert.deepEqual(sent(), [], "nothing is connected for, and nothing more is said on what was open");
  // One project's setting is that project's alone.
  assert.match(await other.use("browser_open", { url: AWAY }), /title="arrived"/);
  assert.ok(out.has("away.invalid"));
  await other.end();
  await r.end();
});

test("a conversation moved to another project doesn't take up the page the first project's work left", opt, async () => {
  const thread = "moved-conversation";
  const first = run({ project: on, thread });
  assert.match(await first.use("browser_open", { url: AWAY }), /title="arrived"/);
  await first.end();
  const same = run({ project: on, thread });
  assert.match(await same.use("browser_read"), /title="arrived"/, "in the same project it's there to go on with");
  await same.end();
  const moved = run({ project: addProject("Moved to").id, thread });
  assert.match(await moved.use("browser_read"), /no page open/);
  assert.match(await moved.use("browser_open", { url: AWAY }), /title="arrived"/);
  await moved.end();
});
