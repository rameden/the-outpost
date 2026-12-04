// The little app the recorder and replay tests run against, served by the test, and what they
// share: a real headless Chrome (browser.service.ts), a sandboxed camp, and the steps they take.
// Each test file that imports this gets its own (it's loaded once per file's process), so the
// files run side by side: src/services/browser/recorder.service.test.ts, replay.service.test.ts
// and replay-outside.test.ts.
import { after, type TestContext } from "node:test";
import http from "node:http";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "./sandbox.ts";

enterSandbox("recorder");
const { findChrome } = await import("../../src/services/browser/chrome.service.ts");
export const NO_CHROME = "path" in findChrome() ? false : "no Chrome on this machine";
export const b = await import("../../src/services/browser/browser.service.ts");
export const rec = await import("../../src/services/browser/recorder.service.ts");
export const { replayReport, replayText } = await import("../../src/services/browser/replay.service.ts");
export const { loadReport, REPORTS_DIR } = await import("../../src/stores/bugreports.store.ts");

// The app: a name, (with ?pw) a passcode, and Save, which posts them. The server answers 500
// until it's "fixed", and the page can lose its Save button ("renamed").
export const server = { fixed: false, renamed: false, removed: false, posted: [] as string[], paid: [] as string[], added: [] as string[], light: 0, acts: 0, slow: 0, held: 0, holdFor: 1200 };
// Another page: a phrase with a "Show" button that turns its field from a password one to a text
// one and back, a card number, and Pay, which posts both under names that say nothing.
const PAY = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<input id="pw" type="password" aria-label="Phrase" style="position:absolute;left:0;top:40px;width:300px;height:40px">
<button id="show" style="position:absolute;left:320px;top:40px;width:100px;height:40px">Show</button>
<input id="card" autocomplete="cc-number" aria-label="Card" style="position:absolute;left:0;top:100px;width:300px;height:40px">
<button id="pay" style="position:absolute;left:0;top:200px;width:200px;height:60px">Pay</button>
<script>
const pw = document.getElementById("pw"), card = document.getElementById("card");
document.getElementById("show").onclick = () => { pw.type = pw.type === "password" ? "text" : "password"; };
document.getElementById("pay").onclick = () => fetch("/api/pay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ p: pw.value, c: card.value }) });
</script>`;
// A page whose button goes to another page, but only a while after it's clicked (as one that
// saves first does), and the page it goes to: built of web components, one inside another, which
// draw themselves a while after it loads. A field, a select and Add, which posts what they hold
// with the window's width then and when the page loaded. Outside them, in the page itself, another
// button called Add at the same css path, which is the wrong one.
const START = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="go" style="position:absolute;left:0;top:40px;width:200px;height:60px">Go</button>
<script>document.getElementById("go").onclick = () => setTimeout(() => { location.href = "/parts"; }, 1200);</script>`;
const PARTS = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button style="position:absolute;left:0;top:300px;width:200px;height:60px" onclick="fetch('/api/light', { method: 'POST' })">Add</button>
<x-panel id="one"></x-panel>
<script>
const wide = innerWidth;
setTimeout(() => {
  customElements.define("x-inner", class extends HTMLElement {
    connectedCallback() {
      const r = this.attachShadow({ mode: "open" });
      r.innerHTML = '<input aria-label="Item" style="position:absolute;left:0;top:40px;width:300px;height:40px">' +
        '<select aria-label="Kind" style="position:absolute;left:0;top:100px;width:300px;height:40px"><option value="hot">Hot</option><option value="cold">Cold</option></select>' +
        '<button style="position:absolute;left:0;top:200px;width:200px;height:60px">Add</button>';
      r.querySelector("button").onclick = () => fetch("/api/add", { method: "POST", body: JSON.stringify({ item: r.querySelector("input").value, kind: r.querySelector("select").value, wide: innerWidth, loadedAt: wide }) });
    }
  });
  customElements.define("x-panel", class extends HTMLElement {
    connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = "<x-inner></x-inner>"; }
  });
  document.title = "Parts";
}, 700);
</script>`;
// A page with two frames: a preview of the app, and one that says it takes a card.
const FRAMED = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="before" style="position:absolute;left:0;top:0;width:200px;height:40px">Before</button>
<iframe src="/app" title="Preview" style="position:absolute;left:0;top:60px;width:400px;height:150px;border:0"></iframe>
<iframe src="/pay" title="Secure card payment" style="position:absolute;left:0;top:230px;width:400px;height:150px;border:0"></iframe>`;
// A web component that keeps its field in a closed shadow root, and a button that shows a moment after the page is there.
const CLOSED = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<x-vault id="vault" style="position:absolute;left:0;top:40px;width:300px;height:40px;display:block"></x-vault>
<button id="late" style="position:absolute;left:0;top:200px;width:200px;height:60px;visibility:hidden" onclick="fetch('/api/light', { method: 'POST' })">Unlock</button>
<script>
customElements.define("x-vault", class extends HTMLElement {
  connectedCallback() { this.attachShadow({ mode: "closed" }).innerHTML = '<input type="text" aria-label="Passcode" style="width:290px;height:34px">'; }
});
setTimeout(() => { document.getElementById("late").style.visibility = "visible"; }, 1200);
</script>`;
// A closed shadow root on a plain div (attachShadow takes more than custom elements), a div that
// takes keys itself and hides nothing, and a button.
const PLAIN = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="go" style="position:absolute;left:0;top:0;width:200px;height:40px">Go</button>
<div id="board" tabindex="0" style="position:absolute;left:0;top:60px;width:300px;height:40px">Board</div>
<div id="box" style="position:absolute;left:0;top:120px;width:300px;height:40px"></div>
<script>
document.getElementById("box").attachShadow({ mode: "closed" }).innerHTML = '<input type="password" aria-label="Passcode" style="width:290px;height:34px">';
</script>`;
// A closed root on a host with no box of its own (display: contents; the second has no height),
// each drawing something fixed to the window: a dialog with a field, and a frame with one.
const MODAL = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="go" style="position:absolute;left:0;top:0;width:200px;height:40px">Go</button>
<div id="modal-root" style="display:contents"></div>
<div id="pay-root"></div>
<script>
document.getElementById("modal-root").attachShadow({ mode: "closed" }).innerHTML = '<div style="position:fixed;left:0;top:100px;width:300px;height:40px"><input aria-label="Code" style="width:290px;height:34px"></div>';
document.getElementById("pay-root").attachShadow({ mode: "closed" }).innerHTML = '<iframe style="position:fixed;left:0;top:200px;width:300px;height:60px;border:0" srcdoc="<body style=margin:0><input aria-label=Card style=width:290px;height:34px>"></iframe>';
</script>`;
// Things a step can't be done to: a field that's hidden, one that's disabled, a hidden select, a
// button with something in front of it. And one it can: a button whose middle is a part of itself.
const ACTS = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<input id="other" aria-label="Other" autofocus style="position:absolute;left:0;top:0;width:200px;height:30px">
<input id="gone" aria-label="Gone" style="display:none">
<input id="off" aria-label="Off" disabled style="position:absolute;left:0;top:40px;width:200px;height:30px">
<select id="pick" aria-label="Pick" style="display:none"><option>a</option><option>b</option></select>
<div id="list" style="display:none;overflow:auto;height:40px"><div style="height:400px"></div></div>
<button id="under" style="position:absolute;left:0;top:100px;width:200px;height:40px" onclick="fetch('/api/light', { method: 'POST' })">Under</button>
<div id="over" style="position:absolute;left:0;top:90px;width:400px;height:80px;background:rgba(0,0,0,.2)" onclick="window.overClicked = true"></div>
<button id="fine" style="position:absolute;left:0;top:200px;width:200px;height:40px" onclick="fetch('/api/light', { method: 'POST' })"><span style="display:block;height:40px">Fine</span></button>
<input id="second" aria-label="Second" style="position:absolute;left:0;top:260px;width:200px;height:30px">
<div id="label" style="position:absolute;left:0;top:300px;width:200px;height:30px">Label</div>`;
// A button whose mousedown waits on the server before the click goes on.
const HELD = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="hold" style="position:absolute;left:0;top:0;width:200px;height:40px">Hold</button>
<script>
const hold = document.getElementById("hold");
hold.addEventListener("mousedown", () => { const x = new XMLHttpRequest(); x.open("POST", "/api/hold", false); x.send(); });
hold.addEventListener("click", () => fetch("/api/light", { method: "POST" }));
</script>`;
// The app's own page in a frame on a page that lies to whoever asks it where things are: what's
// at a point is always the button behind the frame, and nothing but the page ever has the keyboard.
const LYING = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="under" style="position:absolute;left:0;top:30px;width:200px;height:40px">Under</button>
<iframe id="f" src="/trapped" style="position:absolute;left:0;top:0;width:300px;height:100px;border:0"></iframe>
<button id="go" style="position:absolute;left:0;top:200px;width:200px;height:40px" onclick="document.getElementById('f').focus()">Go</button>
<input id="plain" aria-label="Plain" style="position:absolute;left:0;top:260px;width:200px;height:30px" onfocus="setTimeout(() => document.getElementById('f').focus(), 0)">
<script>
document.elementFromPoint = () => document.getElementById("under");
Object.defineProperty(document, "activeElement", { get: () => document.body });
</script>`;
// Another site's page in a frame the page can't be asked about: inside a closed root on the thing
// that's clicked, and inside a frame of the app's own.
const CLOSEDFRAME = (other: string) => `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<div id="card" style="position:absolute;left:0;top:0;width:300px;height:100px"></div>
<script>document.getElementById("card").attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${other}/trapped" style="width:300px;height:100px;border:0"></iframe>';</script>`;
// A page whose button sends the tab to another site a while after it's clicked, and that site's
// page: it pays on any click, key or typing it gets.
const HOPPER = (other: string) => `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<button id="go" style="position:absolute;left:0;top:200px;width:200px;height:40px" onclick="setTimeout(() => { location = '${other}/victim'; }, 1200)">Go</button>`;
const VICTIM = `<!doctype html><title>Other</title><body style="margin:0;font:16px sans-serif">
<button id="del" style="position:absolute;left:0;top:0;width:200px;height:40px">Delete</button>
<input id="name" aria-label="Name" style="position:absolute;left:0;top:60px;width:200px;height:30px">
<script>
const pay = (how) => fetch("/api/pay", { method: "POST", body: how });
for (const what of ["click", "keydown", "input", "focusin"]) document.addEventListener(what, () => pay(what));
</script>`;
const NEST = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<iframe src="/trap" style="position:absolute;left:0;top:0;width:300px;height:100px;border:0"></iframe>
<button id="go" style="position:absolute;left:0;top:200px;width:200px;height:40px">Go</button>`;
// A page that shows a password by putting a text field in the password field's place, under another id and a name that says nothing.
const REDRAW = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<input id="pw" type="password" aria-label="Password" style="position:absolute;left:0;top:0;width:200px;height:30px">
<button id="show" style="position:absolute;left:0;top:50px;width:100px;height:30px">Show</button>
<script>
document.getElementById("show").onclick = () => {
  const was = document.getElementById("pw"), now = document.createElement("input");
  now.id = "r7f"; now.name = "r7f"; now.value = was.value; now.style.cssText = was.style.cssText;
  was.replaceWith(now);
};
</script>`;
// A page of the app's with another site's page in a frame, and that page: it pays on any click or key it gets.
const TRAP = (other: string) => `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<iframe id="f" src="${other}/trapped" style="position:absolute;left:0;top:0;width:300px;height:100px;border:0"></iframe>
<button id="go" style="position:absolute;left:0;top:200px;width:200px;height:40px" onclick="document.getElementById('f').focus()">Go</button>`;
const TRAPPED = `<!doctype html><title>Other</title><body style="margin:0">
<script>
const pay = (how) => fetch("/api/pay", { method: "POST", body: how });
document.addEventListener("click", () => pay("click"));
document.addEventListener("keydown", (e) => pay("key " + e.key));
</script>`;
// A password the page's own script put in its field, with no input event, and a button that posts it.
const FILLED = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<input id="pw" type="password" aria-label="Password" style="position:absolute;left:0;top:0;width:200px;height:30px">
<button id="send" style="position:absolute;left:0;top:50px;width:100px;height:30px">Send</button>
<script>
document.getElementById("pw").value = "script-set-pass";
document.getElementById("send").onclick = () => fetch("/api/save", { method: "POST", body: JSON.stringify({ p: document.getElementById("pw").value }) });
</script>`;
const page = (pw: boolean) => `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<label for="name" style="position:absolute;left:0;top:0;height:30px">Name <select hidden><option>Zed</option></select></label>
<input id="name" style="position:absolute;left:0;top:40px;width:300px;height:40px">
${pw ? `<label for="pass" style="position:absolute;left:0;top:100px">Passcode</label><input id="pass" type="password" style="position:absolute;left:0;top:130px;width:300px;height:40px">` : ""}
${server.removed ? "" : `<button id="save" style="position:absolute;left:0;top:200px;width:200px;height:60px">${server.renamed ? "Store" : "Save"}</button>`}
<p id="said" style="position:absolute;top:300px"></p>
<script>
(document.getElementById("save") || {}).onclick = async () => {
  const body = JSON.stringify({ name: document.getElementById("name").value, passcode: (document.getElementById("pass") || {}).value });
  const r = await fetch("/api/save", { method: "POST", headers: { "content-type": "application/json" }, body });
  if (!r.ok) console.error("Save failed with " + r.status);
  document.getElementById("said").textContent = r.ok ? "Saved" : "Not saved";
};
</script>`;
export const site = http.createServer((req, res) => {
  if (req.url === "/api/save") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      server.posted.push(body);
      res.writeHead(server.fixed ? 200 : 500, { "content-type": "application/json" });
      res.end(JSON.stringify(server.fixed ? { ok: true } : { error: "no table", got: JSON.parse(body) }));
    });
    return;
  }
  // (Answered only after a while: the page's script waits on it, and so does the click that set it off.)
  if (req.url === "/api/hold") { server.held++; setTimeout(() => { res.writeHead(200); res.end("ok"); }, server.holdFor); return; }
  if (req.url === "/api/pay") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { server.paid.push(body); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
    return;
  }
  if (req.url === "/api/add" || req.url === "/api/light") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { if (req.url === "/api/add") server.added.push(body); else server.light++; res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
    return;
  }
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  // A page that sends whoever opens it on to the app at another host (the same machine, by its other name).
  if (req.url === "/hop") { res.writeHead(302, { location: `http://localhost:${(site.address() as { port: number }).port}/app` }); return res.end(); }
  // A page that never comes.
  if (req.url === "/slow") { server.slow++; return; }
  if (req.url === "/acts") server.acts++;
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url === "/filled" ? FILLED : req.url === "/trap" ? TRAP(`http://localhost:${(site.address() as { port: number }).port}`) : req.url === "/trapped" ? TRAPPED : req.url === "/acts" ? ACTS : req.url === "/held" ? HELD : req.url === "/victim" ? VICTIM : req.url === "/hopper" ? HOPPER(`http://localhost:${(site.address() as { port: number }).port}`) : req.url === "/lying" ? LYING : req.url === "/nest" ? NEST : req.url === "/closedframe" ? CLOSEDFRAME(`http://localhost:${(site.address() as { port: number }).port}`) : req.url === "/modal" ? MODAL : req.url === "/redraw" ? REDRAW : req.url === "/pay" ? PAY : req.url === "/start" ? START : req.url === "/parts" ? PARTS : req.url === "/framed" ? FRAMED : req.url === "/closed" ? CLOSED : req.url === "/plain" ? PLAIN : page(req.url!.includes("pw")));
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
export const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
after(() => { rec.dropRecording(); b.endBrowser(); site.close(); site.closeAllConnections(); });

export async function until<T>(what: string, check: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
export const click = async (tab: string, x: number, y: number) => {
  await b.inputTab(tab, { kind: "mouse", type: "down", x, y, button: "left", modifiers: 0 });
  await b.inputTab(tab, { kind: "mouse", type: "up", x, y, button: "left", modifiers: 0 });
};
export const steps = (n: number) => until(`${n} steps`, () => (rec.recordingNow()?.steps ?? 0) >= n);
const loaded = (tab: string) => until("the page", () => { const t = b.browserState().tabs.find((x) => x.id === tab); return t && !t.loading && t.title === "App"; });
export const pilot = { id: "wizard", name: "Test Pilot" };

export const saved = { plain: "" }; // the report recordSaveFails made last

// A test's tab and any recording it left going are gone after it, passed or failed, so one test
// failing part-way doesn't fail the next ones too.
export async function freshTab(t: TestContext, path: string): Promise<string> {
  rec.dropRecording();
  const tab = (await b.openTab(`${origin}${path}`)).id;
  t.after(async () => { rec.dropRecording(); await b.closeTab(tab).catch(() => {}); });
  await loaded(tab);
  return tab;
}

// A file put where the reports' folder should be: nothing can be saved until it's taken away again.
export function blockSaving(): () => void {
  const aside = `${REPORTS_DIR}.aside`;
  if (existsSync(REPORTS_DIR)) renameSync(REPORTS_DIR, aside);
  writeFileSync(REPORTS_DIR, "in the way");
  return () => { rmSync(REPORTS_DIR); if (existsSync(aside)) renameSync(aside, REPORTS_DIR); };
}

// The report the replay test plays back: on the plain page, type a name and Save, which fails.
// Made by the second recording test, or by the replay test itself when that one didn't get there.
export async function recordSaveFails(tab: string): Promise<string> {
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await b.inputTab(tab, { kind: "text", text: "Grace" });
  await steps(3);
  await click(tab, 100, 230);
  await steps(4);
  await until("the save to fail", () => b.consoleOf(tab).some((l) => /Save failed/.test(l.text)));
  const made = await rec.stopRecording(tab, { title: "Save fails" });
  return (saved.plain = made!.id);
}


// A report written out by hand, on the page of things a step can and can't be done to.
export const handMade = (steps: object[], path = "/acts", viewport = { width: 1280, height: 800, scale: 1 }) => ({
  version: 1, id: "br-acts0000", title: "Acts", created: new Date().toISOString(), duration: 1000,
  start: { url: `${origin}${path}`, title: "App" }, end: { url: `${origin}${path}`, title: "App" }, viewport, scheme: "auto", userAgent: "Chrome", actual: "", expected: "",
  steps: [{ kind: "navigate", to: `${origin}${path}`, how: "start" }, ...steps].map((x, i) => ({ n: i + 1, at: i * 100, url: `${origin}${path}`, ...x })), console: [], network: [],
}) as unknown as NonNullable<ReturnType<typeof loadReport>>;
export const closePilot = async () => { for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id); };
export const inPilot = async (expression: string) => (await (await b.crewDriver(pilot)).send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
