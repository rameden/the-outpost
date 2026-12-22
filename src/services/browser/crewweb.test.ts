// What the crew's browser reaches with Web access off, and in a run a trigger started, through the
// real tools, the real proxy and a real headless Chrome. Every name that isn't this machine's is
// answered by a stand-in here, so nothing goes out, and `out` is the hosts a connection was made for:
// the same steps are taken with Web access on, where they all arrive, so an empty list means something.
// Skipped where no Chrome is installed (crewruns.test.ts fails on CI if there's none).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { connect } from "node:net";
import { NO_CHROME, b } from "../../../tests/helpers/browser-site.ts";
const { browserFor } = await import("../../tools/browser.tool.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { startCrewProxy } = await import("./crewproxy.service.ts");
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
  html(u.pathname === "/" ? "arrived" : u.pathname.slice(1));
});
await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
const port = (srv.address() as { port: number }).port, at = `http://127.0.0.1:${port}`;
const out = new Set<string>();
b.crewWithin({ proxy: (seams = {}) => startCrewProxy({ ...seams, dial: (address, p) => connect({ host: address, port: p === 80 ? port : p }),
  route: async (host, p) => {
    const here = host === "127.0.0.1" || host === "localhost";
    const r = seams.route ? await seams.route(host, p) : { to: ["127.0.0.1"] };
    if (!here && "to" in r && host !== "www.google.com") out.add(host); // (that one Chrome asks for by itself)
    return r;
  } }) });
after(() => { b.stopBrowser(); b.crewWithin(); srv.close(); srv.closeAllConnections(); });
setAsker(async () => { throw new Error("nobody should be asked"); });

const on = addProject("Open work").id, off = addProject("Offline work").id;
updateProject(off, { settings: { web: "off" } });
let made = 0;
function run(o: { project?: string; unattended?: boolean; startedBy?: string }) {
  const id = `web-${++made}`;
  const tools = Object.fromEntries(browserFor("wizard").map((t) => [(t.def as { name: string }).name, t.run!]));
  const inside = <T>(fn: () => Promise<T>) => withExpedition({ id, thread: id, ...o }, fn);
  const use = (name: string, input: Record<string, unknown> = {}) => inside(async () => { const r = await tools[name](input); return typeof r === "string" ? r : JSON.stringify(r); });
  return { use, end: () => inside(async () => b.crewDone("wizard")),
    follow: async () => { const tree = await use("browser_read", { mode: "tree" }), ref = tree.match(/^\s*(ref_\d+) link/m)?.[1]; assert.ok(ref, tree); return use("browser_click", { ref }); } };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await pause(50); };
const opt = { skip: NO_CHROME, timeout: 90_000 };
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
    out.clear();
    await r.use("browser_open", { url: i ? q("/redirect", AWAY) : AWAY });
    assert.deepEqual([...out], ["away.invalid"], path);
  }
  for (const path of ["/link", "/tab"]) {
    await r.use("browser_open", { url: q(path, AWAY) });
    out.clear();
    await r.follow();
    await until(() => out.size > 0);
    assert.deepEqual([...out], ["away.invalid"], path);
  }
  out.clear();
  await r.use("browser_open", { url: `${at}/asks` });
  await until(() => ASKED.every((h) => out.has(h)));
  assert.deepEqual([...out].sort(), [...ASKED].sort());
  await r.end();
});

test("Web access off: no way to another address works, and the setting is why; this machine's pages open", opt, async () => {
  out.clear();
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
  out.clear();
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
  updateProject(p, { settings: { web: "off" } });
  out.clear();
  for (const [name, input] of [["browser_read", {}], ["browser_screenshot", {}], ["browser_console", {}], ["browser_network", {}], ["browser_key", { key: "Enter" }]] as const)
    assert.match(await r.use(name, input), OFF, name);
  assert.match(await r.use("browser_open", { url: `${at}/again` }), /title="again"/, "and a page of this machine's opens after it");
  assert.deepEqual([...out], []);
  await r.end();
});
