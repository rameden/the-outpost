// Recording a bug report against a real headless Chrome, on a little app served by this test, and
// replaying it: what you do becomes steps with locators and pictures, a password never reaches
// the report, and a replay says whether the bug happened again or where behaviour diverged.
// Skipped where no Chrome is installed.
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("recorder");
const { findChrome } = await import("./chrome.service.ts");
const NO_CHROME = "path" in findChrome() ? false : "no Chrome on this machine";
const b = await import("./browser.service.ts");
const rec = await import("./recorder.service.ts");
const { replayReport, replayText } = await import("./replay.service.ts");
const { loadReport, REPORTS_DIR } = await import("../../stores/bugreports.store.ts");

// The app: a name, (with ?pw) a passcode, and Save, which posts them. The server answers 500
// until it's "fixed", and the page can lose its Save button ("renamed").
const server = { fixed: false, renamed: false, removed: false, posted: [] as string[], paid: [] as string[], added: [] as string[], light: 0, acts: 0, slow: 0, held: 0, holdFor: 1200 };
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
const site = http.createServer((req, res) => {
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
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
after(() => { rec.dropRecording(); b.endBrowser(); site.close(); site.closeAllConnections(); });

async function until<T>(what: string, check: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const click = async (tab: string, x: number, y: number) => {
  await b.inputTab(tab, { kind: "mouse", type: "down", x, y, button: "left", modifiers: 0 });
  await b.inputTab(tab, { kind: "mouse", type: "up", x, y, button: "left", modifiers: 0 });
};
const steps = (n: number) => until(`${n} steps`, () => (rec.recordingNow()?.steps ?? 0) >= n);
const loaded = (tab: string) => until("the page", () => { const t = b.browserState().tabs.find((x) => x.id === tab); return t && !t.loading && t.title === "App"; });
const pilot = { id: "wizard", name: "Test Pilot" };

let plain = "";

// A test's tab and any recording it left going are gone after it, passed or failed, so one test
// failing part-way doesn't fail the next ones too.
async function freshTab(t: TestContext, path: string): Promise<string> {
  rec.dropRecording();
  const tab = (await b.openTab(`${origin}${path}`)).id;
  t.after(async () => { rec.dropRecording(); await b.closeTab(tab).catch(() => {}); });
  await loaded(tab);
  return tab;
}

// A file put where the reports' folder should be: nothing can be saved until it's taken away again.
function blockSaving(): () => void {
  const aside = `${REPORTS_DIR}.aside`;
  if (existsSync(REPORTS_DIR)) renameSync(REPORTS_DIR, aside);
  writeFileSync(REPORTS_DIR, "in the way");
  return () => { rmSync(REPORTS_DIR); if (existsSync(aside)) renameSync(aside, REPORTS_DIR); };
}

// The report the replay test plays back: on the plain page, type a name and Save, which fails.
// Made by the second recording test, or by the replay test itself when that one didn't get there.
async function recordSaveFails(tab: string): Promise<string> {
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await b.inputTab(tab, { kind: "text", text: "Grace" });
  await steps(3);
  await click(tab, 100, 230);
  await steps(4);
  await until("the save to fail", () => b.consoleOf(tab).some((l) => /Save failed/.test(l.text)));
  const made = await rec.stopRecording(tab, { title: "Save fails" });
  return (plain = made!.id);
}

test("recording: clicks and typing become steps with locators and pictures, and a password is never kept", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/app?pw");
  assert.deepEqual(await rec.startRecording(tab).then((r) => [r.tab, r.steps]), [tab, 1], "it starts with the page it's on");
  assert.equal(b.browserState().recording?.tab, tab, "and the browser's state says so");
  await assert.rejects(rec.startRecording(tab), (e: any) => e.status === 409);

  await click(tab, 100, 60);
  await steps(2);
  await b.inputTab(tab, { kind: "text", text: "Ad" });
  await b.inputTab(tab, { kind: "text", text: "a" });
  await steps(3);
  await click(tab, 100, 150);
  await steps(4);
  await b.inputTab(tab, { kind: "text", text: "s3cret-pass" });
  await steps(5);
  rec.noteRecording(tab, "about to save", false);
  await click(tab, 100, 230);
  await steps(7);
  await until("the save to fail", () => b.consoleOf(tab).some((l) => /Save failed/.test(l.text)));
  rec.noteRecording(tab, "", true);
  assert.throws(() => rec.noteRecording(tab, "  ", false), (e: any) => e.status === 400);

  const made = await rec.stopRecording(tab, { actual: "Save says Not saved", expected: "It says Saved" });
  assert.ok(made);
  assert.equal(b.browserState().recording, undefined);
  const r = loadReport(made.id)!;
  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "type", "click", "type", "note", "click", "note"]);
  const [, c1, t1, , t2, , c3, wrong] = r.steps as any[];
  assert.deepEqual([c1.target.role, c1.target.name, c1.target.label, c1.target.css], ["textbox", "Name", "Name", "#name"]);
  assert.deepEqual([t1.text, t1.masked], ["Ada", undefined], "typing is one step, holding what the field ended with");
  assert.deepEqual([t2.text, t2.masked, t2.target.label], ["", true, "Passcode"]);
  assert.deepEqual([c3.target.role, c3.target.name, c3.target.tag], ["button", "Save", "button"]);
  assert.equal(wrong.wrong, true);
  assert.ok(r.steps.every((s) => s.url.startsWith(origin)));

  const raw = readFileSync(join(REPORTS_DIR, r.id, "report.json"), "utf8");
  assert.ok(server.posted[0].includes("s3cret-pass"), "the page did post it");
  assert.ok(!raw.includes("s3cret-pass"), "but the report doesn't hold it anywhere");
  const post = r.network.find((q) => q.method === "POST")!;
  assert.deepEqual([post.status, post.requestBody], [500, '{"name":"Ada","passcode":"[masked]"}']);
  assert.match(post.responseBody!, /"error":"no table"/);
  assert.ok(r.console.some((l) => l.level === "error" && /Save failed with 500/.test(l.text)));
  assert.deepEqual([r.actual, r.expected, r.title, r.viewport.width > 0], ["Save says Not saved", "It says Saved", "Save says Not saved", true]);
  // Every step has its picture but the masked one. (The passcode shows as dots, so the steps after it keep theirs.)
  for (const s of r.steps) {
    if (s.n === 5) assert.ok(!s.shot && !existsSync(join(REPORTS_DIR, r.id, "shots", "5.jpg")), "the masked step has no picture");
    else assert.ok(s.shot && existsSync(join(REPORTS_DIR, r.id, "shots", s.shot)), `step ${s.n} has its picture`);
  }
  assert.ok(existsSync(join(REPORTS_DIR, r.id, "shots", "end.jpg")));

  // Replayed, it stops at the password: the report doesn't have it to type.
  const replay = await replayReport(pilot, r);
  assert.deepEqual([replay.stopped?.kind, replay.stopped?.n], ["masked", 5]);
  assert.match(replay.stopped!.why, /Ask the user to type it in your tab, then replay from step 6/);
  await b.closeTab(tab);
});

test("recording: a masked step has no picture, nor any step while a masked field shows what it holds, and a field turned to text stays masked", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/pay");
  await rec.startRecording(tab);
  // (Each step's picture is taken a moment after it: wait for that before the next, so which steps have one is certain.)
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const paid = (n: number) => until(`payment ${n}`, () => server.paid.length >= n);
  await did(1);
  await click(tab, 100, 60); await did(2); // the phrase's field
  await b.inputTab(tab, { kind: "text", text: "first-phrase-1" }); await did(3);
  await click(tab, 100, 230); await did(4); await paid(1); // Pay, with the phrase as dots
  await click(tab, 370, 60); await did(5); // Show: it can be read now
  await click(tab, 290, 60); await did(6);
  await b.inputTab(tab, { kind: "text", text: "-and-more" }); await did(7); // typed into what now says it's a text field
  await click(tab, 370, 60); await did(8); // hidden again
  await click(tab, 100, 230); await did(9); await paid(2);
  await click(tab, 100, 120); await did(10); // the card's field, still empty
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" }); await did(11);
  await click(tab, 100, 230); await did(12); await paid(3); // Pay, with the card number showing
  const made = await rec.stopRecording(tab, { title: "Pay" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "type", "click", "click", "click", "type", "click", "click", "click", "type", "click"]);
  assert.deepEqual([3, 7, 11].map((n) => [(r.steps[n - 1] as any).masked, (r.steps[n - 1] as any).text]), [[true, ""], [true, ""], [true, ""]], "the phrase stays masked once its field says it's a text one");
  const sent = server.paid.map((p) => JSON.parse(p) as { p: string; c: string });
  assert.equal(sent[0].p, "first-phrase-1");
  assert.ok(sent[1].p !== sent[0].p && sent[1].p.includes("-and-more"), sent[1].p);
  assert.equal(sent[2].c, "4242424242424242");
  const raw = readFileSync(join(REPORTS_DIR, r.id, "report.json"), "utf8");
  for (const secret of [sent[0].p, sent[1].p, "4242424242424242"]) assert.ok(!raw.includes(secret), `${secret} isn't in the report, though the page posted it`);
  assert.deepEqual(r.network.filter((q) => q.method === "POST").map((q) => q.requestBody), ['{"p":"[masked]","c":""}', '{"p":"[masked]","c":""}', '{"p":"[masked]","c":"[masked]"}'], "each value the phrase held is taken out, not only the last");

  const shots = r.steps.filter((s) => s.shot).map((s) => s.n);
  assert.deepEqual(shots, [1, 2, 4, 8, 9, 10], "no picture of a masked step (3, 7, 11), nor while the phrase could be read (5, 6) or the card number (12)");
  for (const s of r.steps) assert.equal(existsSync(join(REPORTS_DIR, r.id, "shots", `${s.n}.jpg`)), shots.includes(s.n), `step ${s.n}'s picture`);
  assert.deepEqual([r.endShot, existsSync(join(REPORTS_DIR, r.id, "shots", "end.jpg"))], [undefined, false], "nor of the page as it was left, the card number still showing");
});

test("recording: nothing is heard once it's stopped, a discarded one saves nothing, and closing the tab ends it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/app");
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await steps(2);
  assert.equal(await rec.stopRecording(tab, { discard: true }), null);
  await assert.rejects(rec.stopRecording(tab), (e: any) => e.status === 409);

  // A recording that couldn't be saved isn't lost with the error: it's still there, still
  // recording, and Save works once whatever stopped it is put right.
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await steps(2);
  const unblock = blockSaving();
  try {
    await assert.rejects(rec.stopRecording(tab, { title: "Kept though it couldn't be saved" }));
    assert.deepEqual([rec.recordingNow()?.tab, rec.recordingNow()?.steps, b.browserState().recording?.steps], [tab, 2, 2], "what was recorded is still held");
    assert.deepEqual(rec.listening(tab), ["record"]);
    await click(tab, 100, 150);
    await steps(3);
  } finally { unblock(); }
  const retried = await rec.stopRecording(tab, { title: "Kept though it couldn't be saved" });
  assert.deepEqual(loadReport(retried!.id)!.steps.map((s) => s.kind), ["navigate", "click", "click"]);
  assert.ok(loadReport(retried!.id)!.steps.some((s) => s.shot && existsSync(join(REPORTS_DIR, retried!.id, "shots", s.shot))), "its pictures too");
  assert.equal(rec.recordingNow(), undefined);

  // A second recording on the same page hears each thing once (the page's recorder isn't doubled).
  await recordSaveFails(tab);
  assert.deepEqual(loadReport(plain)!.steps.map((s) => s.kind), ["navigate", "click", "type", "click"]);

  await rec.startRecording(tab);
  await b.closeTab(tab);
  assert.equal(rec.recordingNow(), undefined);
  assert.equal(b.browserState().recording, undefined);
});

test("replay: a report from outside does nothing until it's allowed, on a local page as much as any; allowed, it's told the sites once and goes on", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!plain) await recordSaveFails(await freshTab(t, "/app"));
  const theirs = { ...loadReport(plain)!, from: { via: "file" as const, at: "2026-12-03T09:00:00.000Z", name: "from-a-stranger.zip" } };
  const scout = { id: "scout", name: "Scout" };
  const posted = server.posted.length, acted: string[] = [];
  // (The page is on 127.0.0.1, where acting is otherwise free at every approval level.)
  const unasked = await replayReport(scout, theirs, { gate: async (what) => { acted.push(what); return undefined; } });
  assert.deepEqual([unasked.stopped?.kind, unasked.stopped?.n, unasked.steps.filter((s) => s.ok).length], ["refused", 1, 0]);
  assert.match(unasked.stopped!.why, /came from outside this outpost, and nobody was asked/);
  const refused = await replayReport(scout, theirs, { outside: async () => "The user didn't allow it." });
  assert.deepEqual([refused.stopped?.kind, refused.stopped?.why], ["refused", "The user didn't allow it."]);
  assert.match(replayText(theirs, refused), /Replayed 0 of 4 steps[\s\S]*Stopped at step 1: The user didn't allow it\./);
  assert.deepEqual([acted, server.posted.length, b.browserState().tabs.some((x) => x.crew?.id === "scout")], [[], posted, false], "nothing was opened, clicked or posted");

  const told: string[][] = [];
  const allowed = await replayReport(scout, theirs, { outside: async (hosts) => { told.push(hosts); return undefined; } });
  assert.deepEqual(told, [[new URL(origin).host]], "asked once, with the sites its steps open and act on");
  assert.deepEqual([allowed.stopped, allowed.steps.map((s) => s.ok)], [undefined, [true, true, true, true]]);
  assert.equal(server.posted.length, posted + 1);
  for (const x of b.browserState().tabs.filter((x) => x.crew?.id === "scout")) await b.closeTab(x.id).catch(() => {});
});

test("replay: the same failure again is a reproduction; fixed, it isn't; a changed page diverges at the step it changed", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!plain) await recordSaveFails(await freshTab(t, "/app"));
  const r = loadReport(plain)!;
  const asked: string[] = [];
  const again = await replayReport(pilot, r, { gate: async (what) => { asked.push(what); return undefined; } });
  assert.equal(again.stopped, undefined);
  assert.deepEqual(again.steps.map((s) => s.ok), [true, true, true, true]);
  assert.equal(again.steps[3].said, "found by role and name");
  assert.deepEqual(again.reproduced, ["POST /api/save → 500 Internal Server Error", "Console error: Save failed with 500"]);
  assert.equal(JSON.parse(server.posted.at(-1)!).name, "Grace", "it typed what was recorded");
  assert.deepEqual(asked, ['Click textbox "Name"', 'Type "Grace" into textbox "Name"', 'Click button "Save"'], "each acting step goes by the gate; opening a page doesn't");
  assert.match(replayText(r, again), /✓ 4\. Click button "Save" — found by role and name\n\nReproduced: every step went through/);
  assert.ok(b.browserState().tabs.some((t) => t.crew?.id === "wizard"), "in a tab of their own");

  server.fixed = true;
  const fixed = await replayReport(pilot, r);
  assert.deepEqual([fixed.stopped, fixed.reproduced.length, fixed.missing.length], [undefined, 0, 2]);
  assert.match(replayText(r, fixed), /Not reproduced: every step went through/);

  // Renamed, the button is still found where it was, and the replay says it's a guess.
  server.renamed = true;
  const renamed = await replayReport(pilot, r);
  assert.equal(renamed.stopped, undefined);
  assert.match(renamed.steps[3].said!, /^found only by its CSS path: nothing there is button "Save" any more/);

  server.removed = true;
  const changed = await replayReport(pilot, r);
  assert.deepEqual([changed.stopped?.kind, changed.stopped?.n], ["diverged", 4]);
  assert.match(replayText(r, changed), /✗ 4\. Click button "Save"[^\n]*\n\nBehaviour diverged at step 4: button "Save" isn't on the page/);

  const refused = await replayReport(pilot, r, { gate: async () => "The user didn't allow it." });
  assert.deepEqual([refused.stopped?.kind, refused.stopped?.n, refused.steps.filter((s) => s.ok).length], ["refused", 2, 1]);
});

test("replay: a click that goes to its page late isn't a divergence, things inside web components are found where they were recorded, and the tab is the recording's size meanwhile", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/start");
  const { send, viewport } = await b.tabDriver(tab);
  await rec.startRecording(tab);
  // (Clicked at once: the start's picture and this click's are due together, and are taken one
  // after the other. Taken at once they left Chrome's scale wrong, and after the next page every
  // click landed at twice its coordinates: the click on the field below would miss it.)
  await click(tab, 100, 70); // Go: the page changes 1.2 seconds on
  await steps(2);
  // (The components are there once the page calls itself Parts.)
  for (let i = 0; ; i++) {
    const at = (await send("Runtime.evaluate", { expression: "location.pathname + ' ' + document.title", returnByValue: true }).catch(() => null))?.result?.value;
    if (at === "/parts Parts") break;
    assert.ok(i < 200, `waited for the components: ${at}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  await click(tab, 100, 60); // the field, two shadow roots down
  await steps(3);
  await b.inputTab(tab, { kind: "text", text: "Tea" });
  await steps(4);
  // (A select's own menu isn't a thing a click at a point chooses from: it's set as a page's own menu would set it.)
  await send("Runtime.evaluate", { expression: `(() => { const s = document.querySelector("#one").shadowRoot.querySelector("x-inner").shadowRoot.querySelector("select"); s.value = "cold"; s.dispatchEvent(new Event("input", { bubbles: true, composed: true })); s.dispatchEvent(new Event("change", { bubbles: true })); })()` });
  await steps(5);
  await click(tab, 100, 230); // Add, in the component (the page's own Add is lower down)
  await steps(6);
  await until("the item added", () => server.added.length === 1);
  const made = await rec.stopRecording(tab, { title: "Adding in a component" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "click", "type", "select", "click"], "a choice in a component's select is heard, once");
  const inside = r.steps.slice(2).map((s) => (s as any).target as { css: string; hosts?: string[]; role?: string; name?: string });
  assert.deepEqual(inside.map((l) => [l.hosts, l.css]), [[["#one", "x-inner"], "input"], [["#one", "x-inner"], "input"], [["#one", "x-inner"], "select"], [["#one", "x-inner"], "button"]], "each with the hosts it's inside, and its path within the last of them");
  assert.deepEqual([inside[3].role, inside[3].name, (r.steps[1] as any).target.hosts], ["button", "Add", undefined]);
  assert.equal(JSON.parse(server.added[0]).wide, viewport.width);

  // Replayed at another size than the tab's, by a crew member with no tab yet.
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);
  const small = { ...r, viewport: { width: 640, height: 500, scale: 1 } };
  const again = await replayReport(pilot, small);
  assert.equal(again.stopped, undefined, JSON.stringify(again.stopped));
  assert.deepEqual(again.steps.map((s) => [s.ok, s.said]), [[true, undefined], ...Array(5).fill([true, "found by role and name"])]);
  assert.deepEqual([server.added.length, server.light], [2, 0], "the component's Add was clicked, not the page's own");
  assert.deepEqual(JSON.parse(server.added[1]), { item: "Tea", kind: "cold", wide: 640, loadedAt: 640 }, "typed and chosen in the component, on a page that loaded at the recording's size");
  const width = async () => (await (await b.crewDriver(pilot)).send("Runtime.evaluate", { expression: "innerWidth", returnByValue: true })).result.value;
  assert.equal(await width(), viewport.width, "and the tab has its own size back");

  // A report from before hosts were kept, or a component that's somewhere else now: found by what
  // it is and said to be a guess, and never by a css path that's another thing's out of its root.
  const bare = { ...r, steps: r.steps.map((s) => ("target" in s && s.target ? { ...s, target: { ...s.target, hosts: undefined } } : s)) } as typeof r;
  const guessed = await replayReport(pilot, bare, { until: 4 });
  assert.equal(guessed.stopped, undefined, JSON.stringify(guessed.stopped));
  assert.match(guessed.steps[3].said!, /^found by role and name, but not in the part of the page the recording had it in \(it's inside a component now, or the recording didn't say which\): this may not be the same thing$/);
  const pathOnly = { ...r, steps: r.steps.map((s) => (s.n === 6 ? { ...s, target: { tag: "button", css: "button", hosts: ["#gone"] } } : s)) } as typeof r;
  const lost = await replayReport(pilot, pathOnly);
  assert.deepEqual([lost.stopped?.kind, lost.stopped?.n, server.light], ["diverged", 6, 0], "the page's own button, at that css path, isn't clicked in its place");

  // Somewhere else for good is still a divergence, said once it's been waited for.
  const elsewhere = { ...r, steps: r.steps.map((s) => (s.n >= 3 ? { ...s, url: `${origin}/other` } : s)) } as typeof r;
  const diverged = await replayReport(pilot, elsewhere, { until: 2 });
  assert.deepEqual([diverged.stopped?.kind, diverged.stopped?.n], ["diverged", 2]);
  assert.match(diverged.stopped!.why, /After it the page is at \S+\/parts; in the recording it was at \S+\/other\./);
});

test("recording: focus going into a frame leaves a note, since what's done in one isn't recorded, and one that takes a card keeps pictures back while it shows", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/framed");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 100, 20); await did(2); // Before
  await click(tab, 100, 120); await did(3); // the preview's name field: in a frame
  await b.inputTab(tab, { kind: "text", text: "typed in the preview" });
  await click(tab, 100, 20); await did(4);
  await click(tab, 100, 350); await did(5); // the card frame's card field
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" });
  await click(tab, 100, 20); await did(6);
  const made = await rec.stopRecording(tab, { title: "Frames" });
  const r = loadReport(made!.id)!;
  const host = new URL(origin).host;

  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).frame]), [["navigate", undefined], ["click", undefined], ["note", true], ["click", undefined], ["note", true], ["click", undefined]], "nothing typed in a frame is a step");
  assert.equal((r.steps[2] as any).text, `Focus went into a frame here (${host}): what's done inside a frame isn't recorded, so there may be steps missing.`);
  assert.equal((r.steps[4] as any).text, `Focus went into a frame here (${host}): what's done inside a frame isn't recorded, so there may be steps missing. It looks like one that takes a payment or a sign-in, so no picture is kept while it's showing.`);
  assert.ok(!JSON.stringify(r).includes("4242424242424242") && !JSON.stringify(r).includes("typed in the preview"));
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2, 3, 4], "pictures until something was done in the card's frame, and none after, with it still on the page");
  assert.equal(r.endShot, undefined);

  // Replayed, the note says what it can't do.
  const again = await replayReport(pilot, r);
  assert.deepEqual(again.steps.map((s) => s.said), [undefined, "found by role and name", "not replayed: what was done in the frame isn't in the report", "found by role and name", "not replayed: what was done in the frame isn't in the report", "found by role and name"]);
});

test("recording: a card number typed before Record was pressed is told at the first click, masked, and no picture is kept while its field shows it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/pay");
  await click(tab, 100, 120); // the card's field
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" });
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 370, 60); await did(3); // Show, which has nothing to do with the card: what the card's field holds is told before it
  // The page draws the field again somewhere else (its css path is another now), still saying what it is.
  const { send } = await b.tabDriver(tab);
  await send("Runtime.evaluate", { expression: `(() => { const c = document.getElementById("card"); c.removeAttribute("id"); const d = document.createElement("div"); d.appendChild(c); document.body.appendChild(d); })()` });
  await click(tab, 370, 60); await did(4);
  await send("Runtime.evaluate", { expression: `document.querySelector("[autocomplete=cc-number]").value = ""` });
  await click(tab, 370, 60); await did(5); // emptied: there's nothing to see
  const made = await rec.stopRecording(tab, { title: "Card first" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, !!s.shot]), [["navigate", undefined, false], ["type", true, false], ["click", undefined, false], ["click", undefined, false], ["click", undefined, true]]);
  assert.ok(!JSON.stringify(r).includes("4242"));
  assert.equal(r.endShot, "end.jpg");
});

test("only a request with something to keep counts toward the bodies kept: one that never got an answer has nothing", () => {
  const q = (over: object) => ({ tab: "t", id: "1", url: "http://x/api", method: "GET", type: "Fetch", at: 1, done: true, ...over }) as any;
  assert.equal(rec.hasBody(q({ error: "net::ERR_CONNECTION_REFUSED" })), false, "a GET that failed to connect");
  assert.equal(rec.hasBody(q({ status: 200 })), false);
  assert.equal(rec.hasBody(q({ status: 500 })), true, "what a failed one was answered");
  assert.equal(rec.hasBody(q({ status: 500, done: false })), false);
  assert.equal(rec.hasBody(q({ method: "POST", status: 200 })), true, "what the page's own call sent");
  assert.equal(rec.hasBody(q({ method: "POST", type: "Document", error: "net::ERR_FAILED" })), true, "what a failed form post sent");
  assert.equal(rec.hasBody(q({ method: "POST", type: "Document", status: 200 })), false);
  assert.equal(rec.hasBody(q({ status: 200, requestBody: "kept already" })), true);
});

test("replay: a report from outside acts only on the sites that were named: not on a step that names none, not on what the tab was showing, not where a page sent it on to", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  if (!plain) await recordSaveFails(await freshTab(t, "/app"));
  const from = { via: "link" as const, at: "2026-12-03T09:00:00.000Z" };
  Object.assign(server, { renamed: false, removed: false }); // (the app as it was recorded, whatever an earlier test left)
  const r = loadReport(plain)!;
  const host = new URL(origin).host;
  const save = r.steps[3] as Extract<typeof r.steps[number], { kind: "click" }>;
  const posted = () => server.posted.length;
  const before = posted();
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);

  // The crew member's tab is showing the app, as it might be anyone's local app.
  await b.crewOpen(pilot, `${origin}/app`);
  // A click that says no page: it would be done wherever the tab is, and the asking would name nowhere.
  const asked: string[][] = [];
  const blind = { ...r, from, steps: [{ ...save, n: 1, url: "" }] };
  const no = await replayReport(pilot, blind, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([no.stopped?.kind, no.stopped?.n, asked, posted()], ["refused", 1, [], before], "refused before anyone is asked, and nothing clicked");
  assert.match(no.stopped!.why, /Step 1 of this report, which came from outside this outpost, doesn't say which page it's done on/);

  // A click that names a page is done on that page, opened first: not on the one the tab was showing.
  await b.crewOpen(pilot, `${origin}/pay`);
  const first = { ...r, from, steps: [{ ...save, n: 1 }], end: { url: save.url, title: "" } };
  const done = await replayReport(pilot, first, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([done.stopped, asked, posted()], [undefined, [[host]], before + 1], JSON.stringify(done.stopped));
  assert.equal(new URL((await b.crewLogs(pilot)).tab.url).pathname, "/app");

  // A page that sends the tab on to a site nobody was asked about: the next step isn't done there.
  const hop = { ...r, from, steps: [{ ...r.steps[0], to: `${origin}/hop`, url: `${origin}/hop` }, { ...save, n: 2, url: `${origin}/hop` }] };
  const sent = await replayReport(pilot, hop, { outside: async (hosts) => { asked.push(hosts); return undefined; } });
  assert.deepEqual([sent.stopped?.kind, sent.stopped?.n, asked.at(-1), posted()], ["refused", 2, [host], before + 1], JSON.stringify(sent.stopped));
  assert.match(sent.stopped!.why, new RegExp(`^The tab is at localhost:\\d+, which isn't one of the sites the user was told this report acts on \\(${host.replace(/\./g, "\\.")}\\)\\. The step wasn't done\\.$`));
  // (The same steps in a report recorded here go by the old rule: the step is tried, and where the page then is tells.)
  const here = await replayReport(pilot, { ...hop, from: undefined });
  assert.notEqual(here.stopped?.kind, "refused");
});

test("recording: keys typed into a closed root on a plain div are one note and never key steps, AltGr's too, and pictures wait; a div that takes keys itself loses its keys and keeps its pictures", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/plain");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const press = async (key: string, code: string, modifiers = 0) => {
    await b.inputTab(tab, { kind: "key", type: "down", key, code, modifiers });
    await b.inputTab(tab, { kind: "key", type: "up", key, code, modifiers });
  };
  await did(1);
  await click(tab, 100, 20); await did(2);
  await press("j", "KeyJ"); await did(3); // at a button: nothing can be hidden in one
  await click(tab, 100, 80); await did(4);
  await press("j", "KeyJ"); await press("k", "KeyK"); await did(5); // at the board: it may be the board's own key, or a field's in a root that can't be seen
  await click(tab, 100, 140); await did(6); // the passcode field: the page's recorder is told of the div, not of the field in it
  await press("@", "KeyQ", 3); // (ctrl and alt: AltGr)
  for (const ch of "hunter2") await press(ch, /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);
  await did(7);
  await press("Enter", "Enter"); await did(8);
  const made = await rec.stopRecording(tab, { title: "A closed root on a div" });
  const r = loadReport(made!.id)!;

  const said = "A page can keep a field there where the recorder can't tell what it is, so the keys aren't recorded";
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).key, (s as any).closed, (s as any).target?.css]), [
    ["navigate", undefined, undefined, undefined], ["click", undefined, undefined, "#go"], ["key", "j", undefined, "#go"],
    ["click", undefined, undefined, "#board"], ["note", undefined, true, undefined],
    ["click", undefined, undefined, "#box"], ["note", undefined, true, undefined], ["key", "Enter", undefined, "#box"],
  ]);
  assert.equal((r.steps[4] as any).text, `Keys were typed at <div> here. ${said}.`);
  assert.equal((r.steps[6] as any).text, `Keys were typed at <div> here. ${said}, and no picture is kept while it's showing.`);
  const kept = JSON.stringify(r);
  assert.ok(!/hunter|"key":"[@hunter2k]"/.test(kept), "none of the keys typed there is anywhere in the report");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2, 3, 4, 5, 6], "pictures until keys were typed into the closed root, and none after");
  assert.equal(r.endShot, undefined);
});

test("recording: a closed root on a host with no box of its own holds pictures back all the same, and so does a frame inside one", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  let tab = await freshTab(t, "/modal");
  await rec.startRecording(tab);
  await did(1);
  await click(tab, 100, 20); await did(2);
  await click(tab, 100, 117); await did(3); // the dialog's field: the recorder is told of #modal-root, which has no box at all
  for (const ch of "zq7") { await b.inputTab(tab, { kind: "key", type: "down", key: ch, code: "" }); await b.inputTab(tab, { kind: "key", type: "up", key: ch, code: "" }); }
  await did(4);
  await click(tab, 100, 20); await did(5);
  let r = loadReport((await rec.stopRecording(tab, { title: "A dialog in a closed root" }))!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).closed, (s as any).target?.css]), [["navigate", undefined, undefined], ["click", undefined, "#go"], ["click", undefined, "#modal-root"], ["note", true, undefined], ["click", undefined, "#go"]]);
  assert.ok(String((r.steps[3] as any).text).endsWith("and no picture is kept while it's showing."));
  assert.deepEqual([r.steps.filter((s) => s.shot).map((s) => s.n), r.endShot], [[1, 2, 3], undefined], "no picture once keys went into it: its own box says nothing of what its root draws");

  // A frame inside a closed root: the page's recorder can't see there's a frame at all.
  await b.closeTab(tab);
  tab = await freshTab(t, "/modal");
  await rec.startRecording(tab);
  await did(1);
  await click(tab, 100, 217); await did(2); // into the frame's field: the click is the frame's own page's, and all this page knows is that focus has gone where it can't be followed
  await b.inputTab(tab, { kind: "text", text: "4111111111111111" });
  await click(tab, 100, 20); await did(3);
  r = loadReport((await rec.stopRecording(tab, { title: "A frame in a closed root" }))!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).frame, (s as any).target?.css]), [["navigate", undefined, undefined], ["note", true, undefined], ["click", undefined, "#go"]]);
  assert.ok(String((r.steps[1] as any).text).endsWith("It's inside a part of the page the recorder can't see into, so no picture is kept while that part is on the page."));
  assert.deepEqual([r.steps.filter((s) => s.shot).map((s) => s.n).filter((n) => n > 1), r.endShot], [[], undefined], "the card number typed in it is in no picture");
  assert.ok(!JSON.stringify(r).includes("4111"));
});

test("recording: a password field the page draws again as a text field under a new id isn't pictured, and what's typed on into it is masked", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/redraw");
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 100, 15); await did(2);
  await b.inputTab(tab, { kind: "text", text: "hunter2-first" }); await did(3);
  await click(tab, 50, 65); await did(4); // Show: the password is on the page in a field nobody has heard of
  await click(tab, 100, 15); await did(5);
  await b.inputTab(tab, { kind: "text", text: "X" }); await did(6);
  const made = await rec.stopRecording(tab, { title: "Drawn again" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).target?.css]), [
    ["navigate", undefined, undefined], ["click", undefined, "#pw"], ["type", true, "#pw"], ["click", undefined, "#show"], ["click", undefined, "#r7f"], ["type", true, "#r7f"],
  ]);
  assert.ok(!JSON.stringify(r).includes("hunter2"), "what was typed is nowhere in the report");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2], "no picture once the masked field was lost track of with another field showing something");
  assert.equal(r.endShot, undefined);
});

test("recording: a redrawn password field typed over with something else altogether is masked all the same, by what it held before the first edit", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/redraw");
  await rec.startRecording(tab);
  await steps(1);
  await click(tab, 100, 15); await steps(2);
  await b.inputTab(tab, { kind: "text", text: "hunter2-first" }); await steps(3);
  await click(tab, 50, 65); await steps(4);
  await click(tab, 100, 15); await steps(5);
  const { send } = await b.tabDriver(tab);
  await send("Runtime.evaluate", { expression: `document.getElementById("r7f").select()` });
  await b.inputTab(tab, { kind: "text", text: "correct horse" }); await steps(6);
  const made = await rec.stopRecording(tab, { title: "Typed over" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).text]).at(-1), ["type", true, ""]);
  assert.ok(!/hunter2|correct horse/.test(JSON.stringify(r)), "neither what it held nor what was typed over it is in the report");
});

test("recording: a password put in its field by a script, with nothing typed, is still taken out of the request that posts it", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/filled");
  await rec.startRecording(tab);
  const posted = server.posted.length;
  await steps(1);
  await click(tab, 50, 65);
  await until("the post", () => server.posted.length === posted + 1);
  await steps(3);
  await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300));
  const made = await rec.stopRecording(tab, { title: "Filled in" });
  const r = loadReport(made!.id)!;
  assert.equal(server.posted.at(-1), '{"p":"script-set-pass"}');
  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).masked, (s as any).target?.css]), [["navigate", undefined, undefined], ["type", true, "#pw"], ["click", undefined, "#send"]], "what the field held is a masked step before the click that sent it");
  assert.ok(!JSON.stringify(r).includes("script-set-pass"), "and is nowhere in the report");
  assert.equal(r.network.find((q) => q.url.endsWith("/api/save"))?.requestBody, '{"p":"[masked]"}');
});

test("recording: keys typed at a web component that keeps its fields closed are one note and never key steps; replay waits for a button to show before it's clicked", { skip: NO_CHROME, timeout: 120_000 }, async (t) => {
  const tab = await freshTab(t, "/closed");
  const { send } = await b.tabDriver(tab);
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  const press = async (key: string, code: string) => {
    await b.inputTab(tab, { kind: "key", type: "down", key, code, modifiers: 0 });
    await b.inputTab(tab, { kind: "key", type: "up", key, code, modifiers: 0 });
  };
  await did(1);
  await click(tab, 100, 60); await did(2); // the passcode field: the page's recorder is told of the component, not of the field in it
  for (const ch of "hunter2") await press(ch, /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);
  await did(3);
  await press("Enter", "Enter"); await did(4);
  await until("the button to show", async () => (await send("Runtime.evaluate", { expression: "getComputedStyle(document.getElementById('late')).visibility", returnByValue: true })).result.value === "visible" || undefined).catch(() => {});
  await new Promise((r) => setTimeout(r, 1300));
  const light = server.light;
  await click(tab, 100, 230); await did(5);
  await until("the click to reach the page", () => server.light === light + 1);
  const made = await rec.stopRecording(tab, { title: "A closed component" });
  const r = loadReport(made!.id)!;

  assert.deepEqual(r.steps.map((s) => [s.kind, (s as any).key, (s as any).closed]), [["navigate", undefined, undefined], ["click", undefined, undefined], ["note", undefined, true], ["key", "Enter", undefined], ["click", undefined, undefined]],
    "seven keys typed there are one note; a key that types nothing is still a step");
  assert.equal((r.steps[2] as any).text, "Keys were typed at <x-vault> here. A page can keep a field there where the recorder can't tell what it is, so the keys aren't recorded, and no picture is kept while it's showing.");
  assert.equal((r.steps[1] as any).target.css, "#vault");
  assert.deepEqual(r.steps.filter((s) => s.shot).map((s) => s.n), [1, 2], "pictures until keys were typed there, and none after, with what was typed still showing");
  assert.equal(r.endShot, undefined);

  // Replayed from the last click on a page just opened: the button is there at once and shows 1.2 seconds on.
  for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id);
  const again = await replayReport(pilot, r, { from: 5 });
  assert.equal(again.stopped, undefined, JSON.stringify(again.stopped));
  assert.equal(server.light, light + 2, "clicked once it was showing");
  // The whole of it: the note says what it can't do.
  const whole = await replayReport(pilot, r);
  assert.equal(whole.stopped, undefined, JSON.stringify(whole.stopped));
  assert.equal(whole.steps[2].said, "not replayed: what was typed there isn't in the report");
});

// A report written out by hand, on the page of things a step can and can't be done to.
const handMade = (steps: object[], path = "/acts", viewport = { width: 1280, height: 800, scale: 1 }) => ({
  version: 1, id: "br-acts0000", title: "Acts", created: new Date().toISOString(), duration: 1000,
  start: { url: `${origin}${path}`, title: "App" }, end: { url: `${origin}${path}`, title: "App" }, viewport, scheme: "auto", userAgent: "Chrome", actual: "", expected: "",
  steps: [{ kind: "navigate", to: `${origin}${path}`, how: "start" }, ...steps].map((x, i) => ({ n: i + 1, at: i * 100, url: `${origin}${path}`, ...x })), console: [], network: [],
}) as unknown as NonNullable<ReturnType<typeof loadReport>>;
const closePilot = async () => { for (const x of b.browserState().tabs) if (x.crew?.id === pilot.id) await b.closeTab(x.id); };
const inPilot = async (expression: string) => (await (await b.crewDriver(pilot)).send("Runtime.evaluate", { expression, returnByValue: true })).result.value;

test("replay: a step isn't done to a thing that's hidden, disabled or under something else, and what was to be typed never goes to whatever had the keyboard", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const loads = server.acts, light = server.light;
  const at = (css: string, tag = "input") => ({ tag, css });
  // Typed into a field that's there and hidden: before, the text went into the field that had the keyboard and the step was a ✓.
  const gone = await replayReport(pilot, handMade([{ kind: "type", target: at("#gone"), text: "Ada" }]));
  assert.deepEqual([gone.stopped?.n, gone.stopped?.kind, gone.steps.map((x) => x.ok)], [2, "diverged", [true, false]]);
  assert.match(gone.stopped!.why, /is on the page but isn't showing, so nothing was typed\.$/);
  assert.deepEqual(await inPilot("[document.getElementById('other').value, document.getElementById('gone').value]"), ["", ""], "nothing was typed anywhere");
  assert.equal(server.acts, loads + 1, "and a crew member with no tab has the first page opened once, not twice");
  const off = await replayReport(pilot, handMade([{ kind: "type", target: at("#off"), text: "Ada" }]));
  assert.match(off.stopped!.why, /doesn't take the keyboard \(it may be disabled\), so nothing was typed\.$/);
  assert.deepEqual(await inPilot("[document.getElementById('other').value, document.getElementById('off').value]"), ["", ""]);
  // Chosen in a select, a key pressed at, and scrolled: none is done to what isn't showing.
  const pick = await replayReport(pilot, handMade([{ kind: "select", target: at("#pick", "select"), value: "b", option: "b" }]));
  assert.deepEqual([pick.stopped?.kind, /isn't showing, so nothing was chosen in it\.$/.test(pick.stopped!.why), await inPilot("document.getElementById('pick').value")], ["diverged", true, "a"]);
  const key = await replayReport(pilot, handMade([{ kind: "key", key: "x", code: "KeyX", modifiers: [], target: at("#gone") }]));
  assert.deepEqual([key.stopped?.kind, /isn't showing, so the key wasn't pressed\.$/.test(key.stopped!.why), await inPilot("document.getElementById('other').value")], ["diverged", true, ""]);
  const scroll = await replayReport(pilot, handMade([{ kind: "scroll", x: 0, y: 100, target: at("#list", "div") }]));
  assert.deepEqual([scroll.stopped?.kind, /isn't showing, so it couldn't be scrolled\.$/.test(scroll.stopped!.why)], ["diverged", true]);

  // A button with something in front of it: before, the click landed on what was in front and the step was a ✓.
  const under = await replayReport(pilot, handMade([{ kind: "click", target: at("#under", "button"), x: 100, y: 120 }]));
  assert.deepEqual([under.stopped?.n, under.stopped?.kind], [2, "diverged"]);
  assert.match(under.stopped!.why, /is showing, but something else on the page \(<div>\) is in front of it, so a click wouldn't reach it\.$/);
  assert.deepEqual([await inPilot("window.overClicked === true"), server.light], [false, light], "nothing was clicked");
  // A click that would land on a part of the thing is a click on it.
  const fine = await replayReport(pilot, handMade([{ kind: "click", target: at("#fine", "button"), x: 100, y: 220 }, { kind: "type", target: at("#other"), text: "Ada" }]));
  assert.equal(fine.stopped, undefined, JSON.stringify(fine.stopped));
  assert.deepEqual([server.light, await inPilot("document.getElementById('other').value")], [light + 1, "Ada"]);
});

test("replay: a key is pressed at the thing it was pressed at, given the keyboard first, and not at all if that doesn't take it", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const x = (target: object) => ({ kind: "key", key: "x", code: "KeyX", modifiers: [], target });
  // The page gives another field the keyboard as it loads. Before, the key went to that one and the step was a ✓.
  const at = await replayReport(pilot, handMade([x({ tag: "input", css: "#second" })]));
  assert.equal(at.stopped, undefined, JSON.stringify(at.stopped));
  assert.deepEqual(await inPilot(`[document.getElementById("other").value, document.getElementById("second").value]`), ["", "x"]);
  // A thing that's showing and can't have the keyboard: the key isn't pressed.
  const not = await replayReport(pilot, handMade([x({ tag: "div", css: "#label" })]));
  assert.deepEqual([not.stopped?.n, not.stopped?.kind], [2, "diverged"], JSON.stringify(not.stopped));
  assert.match(not.stopped!.why, /doesn't have the keyboard and didn't take it, so the key wasn't pressed/);
  assert.deepEqual(await inPilot(`[document.getElementById("other").value, document.getElementById("second").value]`), ["", ""]);
});

test("replay: stopped with a click on its way, it waits for the click to land and says the step was done, so picking up doesn't click twice", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const report = handMade([{ kind: "click", target: { tag: "button", css: "#hold" }, x: 100, y: 20 }], "/held");
  const run = async (land?: number) => {
    const stop = new AbortController(), held = server.held;
    const going = replayReport(pilot, report, { signal: stop.signal, ...(land ? { limits: { land } } : {}) });
    await until("the click to be on its way", () => server.held === held + 1);
    stop.abort();
    return going;
  };
  const light = server.light;
  const got = await run();
  // Before, it answered "stopped" at once, at step 2 with nothing said of it, and the click landed after: replayed from step 2, a second click.
  assert.deepEqual([got.stopped?.n, got.stopped?.ran, got.cut], [2, "yes", true], JSON.stringify(got.stopped));
  assert.match(got.stopped!.why, /^The replay was stopped\. This step had been done by then: to go on, replay from step 3\.$/);
  assert.deepEqual(got.steps.map((s) => [s.n, s.ok]), [[1, true], [2, false]]);
  await until("the click's own request", () => server.light === light + 1);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(server.light, light + 1, "one click");
  // A click that hasn't landed when the waiting is over: it isn't said to have been done, or not to have been.
  const lost = await run(150);
  assert.deepEqual([lost.stopped?.n, lost.stopped?.ran, lost.cut], [2, "unknown", true], JSON.stringify(lost.stopped));
  assert.match(lost.stopped!.why, /Whether this step was done can't be told/);
  await until("that click's request", () => server.light === light + 2);
});

test("replay: it ends. A step that doesn't finish stops it, and so do its steps taking too long in all, the run being stopped and the tab being closed", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  const stuck = handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 0, y: 0 }], "/slow");
  const timed = async (o: Parameters<typeof replayReport>[2]) => { const t = Date.now(); const got = await replayReport(pilot, stuck, o); return { got, took: Date.now() - t }; };
  // The page never comes: before, each of these waited its ten seconds out and went on to the next step.
  const step = await timed({ limits: { step: 800 } });
  assert.deepEqual([step.got.stopped?.n, step.got.stopped?.kind, step.got.cut, step.took < 6000], [1, "failed", true, true], JSON.stringify(step));
  assert.match(step.got.stopped!.why, /^This step hadn't finished after 1 seconds, so the replay stopped[^\n]* This step hadn't been done: to go on, replay from this step\.$/);
  assert.equal(step.got.stopped!.ran, "no");
  const slow = server.slow;
  const whole = await timed({ limits: { whole: -1 } });
  assert.deepEqual([whole.got.stopped?.n, whole.got.cut, server.slow], [1, true, slow], "nothing more is done once its time is up");
  assert.match(whole.got.stopped!.why, /which is as long as a replay may run, so it stopped\. This step hadn't been done: to go on, replay from this step\.$/);

  const stop = new AbortController();
  setTimeout(() => stop.abort(), 500);
  const stopped = await timed({ signal: stop.signal });
  assert.deepEqual([stopped.got.stopped?.why.slice(0, 23), stopped.got.cut, stopped.took < 6000], ["The replay was stopped.", true, true], JSON.stringify(stopped));
  const before = server.slow;
  const never = await timed({ signal: stop.signal });
  assert.deepEqual([never.got.stopped?.why.slice(0, 23), never.got.stopped?.ran, server.slow], ["The replay was stopped.", "no", before], "stopped already: nothing is opened");

  setTimeout(() => void closePilot(), 500);
  const closed = await timed({});
  assert.deepEqual([closed.got.stopped?.why.slice(0, 42), closed.got.cut, closed.took < 6000], ["The tab was closed, so the replay stopped.", true, true], JSON.stringify(closed));

  // Waiting to be told a step may be done isn't the step taking long.
  const light = server.light;
  const patient = await replayReport(pilot, handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 100, y: 220 }]), { limits: { step: 4000 }, gate: async () => { await new Promise((r) => setTimeout(r, 4500)); return undefined; } });
  assert.deepEqual([patient.stopped, patient.cut, server.light], [undefined, undefined, light + 1]);
});

test("replay: at the end the tab has the size the browser has it down as then, not the size it had at the start", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  await closePilot();
  await b.crewOpen(pilot, `${origin}/acts`);
  const tab = b.crewPage(pilot.id)!.id;
  const was = (await b.tabDriver(tab)).viewport;
  const report = handMade([{ kind: "click", target: { tag: "button", css: "#fine" }, x: 100, y: 220 }], "/acts", { width: 640, height: 500, scale: 1 });
  let during = 0;
  // Partway through, the crew member's turn at the tab ends and the panel is made smaller: the tab takes that size there and then.
  const got = await replayReport(pilot, report, { gate: async () => {
    during = await inPilot("innerWidth");
    b.crewDone(pilot.id);
    await b.resizeTab(tab, was.width - 120, was.height - 60, was.scale);
    return undefined;
  } });
  assert.equal(got.stopped, undefined, JSON.stringify(got.stopped));
  assert.equal(during, 640, "the recording's size while it's replayed");
  assert.deepEqual([(await b.tabDriver(tab)).viewport.width, await inPilot("[innerWidth, innerHeight]")], [was.width - 120, [was.width - 120, was.height - 60]], "the size the panel asked for meanwhile, not the one from before the replay");
  // A resize asked for while the crew member has the tab is held, and the tab takes it when they let go.
  await replayReport(pilot, report, { gate: async () => { await b.resizeTab(tab, was.width - 200, was.height - 60, was.scale); return undefined; } });
  assert.equal(await inPilot("innerWidth"), was.width - 120, "put back as the browser has it");
  b.crewDone(pilot.id);
  await until("the held size to be applied", async () => (await (await b.tabDriver(tab)).send("Runtime.evaluate", { expression: "innerWidth", returnByValue: true })).result.value === was.width - 200 || undefined);
});

test("replay: a report from outside does nothing on a page that holds a frame at a site it didn't name, wherever the frame is, and nothing to or in a frame of a site it did", { skip: NO_CHROME, timeout: 180_000 }, async () => {
  await closePilot();
  const from = { via: "link" as const, at: new Date().toISOString() };
  const yes = async () => undefined;
  const paid = server.paid.length;
  const settle = () => new Promise((r) => setTimeout(r, 700));
  const other = `localhost:${(site.address() as { port: number }).port}`;
  const outside = async (steps: object[], path: string) => { const got = await replayReport(pilot, { ...handMade(steps, path), from }, { outside: yes }); await settle(); return got; };
  const go = { kind: "click", target: { tag: "button", css: "#go" }, x: 100, y: 220 }, frame = { tag: "iframe", css: "#f" };
  const key = (k: string, target?: object) => ({ kind: "key", key: k, code: k === "Enter" ? "Enter" : `Key${k.toUpperCase()}`, modifiers: [], ...(target ? { target } : {}) });

  // Another site's page in a frame. The frames are read from Chrome, so it makes no odds what the step is done to: the page's own button
  // (which hands the keyboard to the frame), the frame, a thing with the frame in a closed root where the page can't be asked about it, or
  // a page with the frame inside a frame of its own.
  const strange = new RegExp(`^The page holds a frame at ${other.replace(".", "\\.")}, which isn't one of the sites the user was told this report acts on \\(127\\.0\\.0\\.1:\\d+\\)\\.[^\\n]* The step wasn't done\\.$`);
  for (const [what, steps, path] of [
    ["the page's own button", [go, key("x"), key("Enter")], "/trap"],
    ["the frame, clicked", [{ kind: "click", target: frame, x: 100, y: 50 }], "/trap"],
    ["the frame, typed into", [{ kind: "type", target: frame, text: "x" }], "/trap"],
    ["a thing with the frame in its closed root", [{ kind: "click", target: { tag: "div", css: "#card" }, x: 100, y: 50 }], "/closedframe"],
    ["a frame inside a frame", [go], "/nest"],
  ] as const) {
    const got = await outside([...steps], path);
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [2, "refused", paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, strange, what);
  }
  // Both sites named, and one in a frame on the other: Chrome runs that frame apart, and what frames it holds in turn can't be read from the tab.
  const both = await outside([{ kind: "navigate", to: `http://${other}/plain`, how: "link" }, { kind: "navigate", to: `${origin}/trap`, how: "link" }, go], "/trap");
  assert.deepEqual([both.stopped?.n, both.stopped?.kind, server.paid.length], [4, "refused", paid], JSON.stringify(both.stopped));
  assert.match(both.stopped!.why, /^The page holds a frame \(at localhost:\d+\) that Chrome runs apart from the page[^\n]* The step wasn't done\.$/);

  // A page that sends the tab to another site on a timer, and a next step for a thing that's only on that site's page. The step waits for
  // its thing, the tab gets there meanwhile, and before, the click (the text, the key) landed on the site nobody named. Where the tab is
  // is read again once the waiting is over; nothing is done there, the keyboard given to its field included.
  const elsewhere = new RegExp(`^The tab is at ${other.replace(".", "\\.")}, which isn't one of the sites the user was told this report acts on \\(127\\.0\\.0\\.1:\\d+\\)\\. The step wasn't done\\.$`);
  const name = { tag: "input", css: "#name" };
  for (const [what, step] of [
    ["a click", { kind: "click", target: { tag: "button", css: "#del" }, x: 100, y: 20 }],
    ["text", { kind: "type", target: name, text: "x" }],
    ["a key", key("x", name)],
    ["a scroll", { kind: "scroll", target: name, x: 0, y: 10 }],
  ] as const) {
    const got = await outside([go, step], "/hopper");
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [3, "refused", paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, elsewhere, what);
  }

  // A frame of the site that was named, on a page whose script answers for it: nothing at a point but its button, and nothing with the keyboard but the page.
  // It's asked in a world of the replay's own, where that script has changed nothing.
  const isFrame = /is a frame, which is another page inside this one[^\n]*The step wasn't done\.$/, inFrame = /^The keyboard is in a frame on the page[^\n]*(The key wasn't pressed|Nothing was typed)\.$/;
  const plain = { tag: "input", css: "#plain" };
  for (const [what, steps, n, kind, why] of [
    ["the frame, clicked", [{ kind: "click", target: frame, x: 100, y: 50 }], 2, "refused", isFrame],
    ["the frame, typed into", [{ kind: "type", target: frame, text: "x" }], 2, "refused", isFrame],
    ["the frame, a key at it", [key("x", frame)], 2, "refused", isFrame],
    ["a button behind the frame", [{ kind: "click", target: { tag: "button", css: "#under" }, x: 100, y: 50 }], 2, "diverged", /\(<iframe>\) is in front of it, so a click wouldn't reach it\.$/],
    ["keys after the page gave the frame the keyboard", [go, key("x"), key("Enter")], 3, "refused", inFrame],
    ["a key at a field that hands the keyboard on when it gets it", [key("x", plain)], 2, "refused", inFrame],
    ["text for that field", [{ kind: "type", target: plain, text: "x" }], 2, "refused", inFrame],
  ] as const) {
    const got = await outside([...steps], "/lying");
    assert.deepEqual([got.stopped?.n, got.stopped?.kind, server.paid.length], [n, kind, paid], `${what}: ${JSON.stringify(got.stopped)}`);
    assert.match(got.stopped!.why, why, what);
  }
  // A report recorded here is replayed as it was: the frame takes its click.
  const own = await replayReport(pilot, handMade([{ kind: "click", target: { tag: "iframe", css: "#f" }, x: 100, y: 50 }], "/trap"));
  await until("the frame's page to get the click", () => server.paid.length === paid + 1);
  assert.equal(own.stopped, undefined, JSON.stringify(own.stopped));
});
