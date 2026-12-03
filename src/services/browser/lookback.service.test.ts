// The last five minutes: what one tab's buffer keeps, trimmed by age and by the pictures' budget,
// masked as it arrives, and turned into a report with times counted from its start; then, live,
// how it gives way to a recording and drops everything when paused, and (against a real headless
// Chrome, skipped where there's none) a report made from it end to end.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("lookback");
const { findChrome } = await import("./chrome.service.ts");
const NO_CHROME = "path" in findChrome() ? false : "no Chrome on this machine";
const b = await import("./browser.service.ts");
const rec = await import("./recorder.service.ts");
const lb = await import("./lookback.service.ts");
const { buildReport } = await import("./bugreport.service.ts");
const { BUG_REPORT_VERSION } = await import("../../shared/bugreport.ts");
const { loadReport, REPORTS_DIR } = await import("../../stores/bugreports.store.ts");
const { browserLookbackOn } = await import("../outposts/settings.service.ts");
import type { Heard } from "./recorder.service.ts";
import type { BrowserRequest } from "../../shared/browser.ts";

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const calls: string[] = [];
const fakeSend = async (method: string) => {
  calls.push(method);
  if (method === "Page.addScriptToEvaluateOnNewDocument") return { identifier: "1" };
  if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
  if (method === "Page.captureScreenshot") return { data: Buffer.alloc(1000, 7).toString("base64") };
  if (method === "Runtime.evaluate") return { result: { value: { held: false, fields: [] } } }; // (asked before a picture: nothing on the page that isn't kept)
  return {};
};
const { fieldKey } = await import("../../shared/reportbuild.ts");
const loc = (css: string, extra: Record<string, string> = {}) => ({ tag: "input", css, ...extra });
const click = (when: number, url = "http://localhost:5173/app"): Heard => ({ step: { kind: "click", target: loc("#save"), x: 1, y: 2, at: 0, url }, when });
const req = (id: string, at: number, over: Partial<BrowserRequest> = {}): BrowserRequest => ({ tab: "t", id, url: "http://localhost:5173/api", method: "GET", type: "Fetch", at, done: true, status: 200, ...over });

test("a tab's buffer drops what's older than five minutes, steps, console and requests alike, and says when to look again", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "http://localhost:5173/app", title: "App" });
  t.hear(click(T0));
  t.hear(click(T0 + 2 * MIN));
  t.line({ tab: "t", level: "log", text: "early", at: T0 });
  t.line({ tab: "t", level: "error", text: "later", at: T0 + 3 * MIN });
  t.request([req("1", T0), req("2", T0 + 4 * MIN)]);
  assert.equal(t.trim(T0 + 4 * MIN), T0 + 5 * MIN, "nothing is old yet: the oldest turns five minutes old at T0+5");
  assert.equal(t.trim(T0 + 6 * MIN), T0 + 7 * MIN);
  assert.deepEqual([t.steps.length, t.console.map((l) => l.text), [...t.requests.keys()]], [1, ["later"], ["2"]]);
  assert.equal(t.trim(T0 + 20 * MIN), undefined, "all gone, nothing to look at again");
  assert.deepEqual([t.steps.length, t.console.length, t.requests.size], [0, 0, 0]);
});

test("pictures share one budget across tabs: past it the oldest go first, and their steps stay", () => {
  const a = new lb.TabLookback("a", T0, fakeSend, { url: "", title: "" });
  const c = new lb.TabLookback("c", T0, fakeSend, { url: "", title: "" });
  const k1 = a.hear(click(T0)), k2 = c.hear(click(T0 + 1000)), k3 = a.hear(click(T0 + 2000));
  k1.shot = Buffer.alloc(400); k2.shot = Buffer.alloc(400); k3.shot = Buffer.alloc(400);
  assert.equal(lb.trimShots([a, c], 1000), 800);
  assert.deepEqual([!!k1.shot, !!k2.shot, !!k3.shot], [false, true, true]);
  assert.equal(a.steps.length, 2);
  assert.equal(lb.trimShots([a, c], 100), 0);
  assert.ok(lb.SHOT_BUDGET <= 16 * 1024 * 1024, "the budget stays modest");
});

test("typing and scrolling in one place stay one step, and a buffer never holds more steps than a report can", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "", title: "" });
  const type = (text: string, when: number): Heard => ({ step: { kind: "type", target: loc("#name"), text, at: 0, url: "http://x/" }, when });
  t.hear(type("A", T0)); t.hear(type("Ada", T0 + 10));
  assert.deepEqual(t.steps.map((k) => (k.step as { text: string }).text), ["Ada"]);
  for (let i = 0; i < 450; i++) t.hear(click(T0 + 20 + i));
  assert.equal(t.steps.length, 400);
  assert.equal(t.cut, true);
});

test("masking happens as things arrive: a typed password, a token in an address, a credential in a body or a log line are never held", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "", title: "" });
  t.hear({ step: { kind: "type", target: loc("#pass", { label: "Password" }), text: "", masked: true, at: 0, url: "http://x/login" }, when: T0, secret: { css: "#pass", text: "hunter2-very-secret" } });
  t.hear({ step: { kind: "navigate", to: "http://x/cb?token=abc123&page=2", how: "address", at: 0, url: "http://x/cb?token=abc123&page=2" }, when: T0 + 1 });
  t.line({ tab: "t", level: "log", text: "logging in with hunter2-very-secret", at: T0 + 2, source: "http://x/app.js?api_key=zzz" });
  const ask = t.request([req("p", T0 + 3, { method: "POST", url: "http://x/login?password=hunter2-very-secret", status: 401 })]);
  assert.deepEqual(ask.map((r) => r.id), ["p"], "a failed POST's body is asked for");
  assert.deepEqual(t.request([req("p", T0 + 3, { method: "POST", url: "http://x/login", status: 401 })]), [], "once");
  t.body("p", JSON.stringify({ user: "ada", password: "hunter2-very-secret", note: "pw is hunter2-very-secret" }));
  const held = JSON.stringify({ steps: t.steps.map((k) => k.step), console: t.console, requests: [...t.requests.values()] });
  assert.ok(!held.includes("hunter2-very-secret"), "the password isn't anywhere it holds");
  assert.ok(!held.includes("abc123") && !held.includes("zzz"), "nor the token or key in an address");
  assert.match(t.console[0].text, /logging in with \[masked\]/);
  assert.equal(t.requests.get("p")!.requestBody, '{"user":"ada","password":"[masked]","note":"pw is [masked]"}');
  assert.equal(t.heldSecrets(), 1, "what the field holds is kept apart, for a while");
  // A minute on it's still known: the request that posts it may come that late.
  t.trim(T0 + 2 * MIN);
  assert.equal(t.heldSecrets(), 1);
  t.request([req("late", T0 + 2 * MIN, { method: "POST", status: 200 })]);
  t.body("late", "p=hunter2-very-secret&remember=1");
  assert.equal(t.requests.get("late")!.requestBody, "p=[masked]&remember=1");
  t.trim(T0 + lb.WINDOW_MS + 10);
  assert.equal(t.heldSecrets(), 0, "and forgotten once it's as old as anything here gets");
  assert.deepEqual(t.masked(), ["#pass"], "the field is still known as one that's masked");
});

test("a field judged masked stays so though it later says it's a text one, and every value it held is taken out of what arrives", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "", title: "" });
  const pass = loc("#pass", { label: "Password" });
  t.hear({ step: { kind: "type", target: pass, text: "", masked: true, at: 0, url: "http://x/login" }, when: T0, secret: { css: fieldKey("http://x/login", pass), text: "wrong-pass-1" } });
  t.hear(click(T0 + 10, "http://x/login"));
  // "Show password" was pressed: the page's script now calls it a text field, and says what it holds.
  const k = t.hear({ step: { kind: "type", target: pass, text: "right-pass-2", at: 0, url: "http://x/login" }, when: T0 + 20 });
  assert.deepEqual([(k.step as any).masked, (k.step as any).text], [true, ""]);
  t.request([req("a", T0 + 30, { method: "POST", status: 401 })]);
  t.body("a", '{"p":"wrong-pass-1"}');
  t.line({ tab: "t", level: "log", text: "trying right-pass-2 after wrong-pass-1", at: T0 + 40 });
  const held = JSON.stringify({ steps: t.steps.map((s) => s.step), console: t.console, requests: [...t.requests.values()] });
  assert.ok(!/wrong-pass|right-pass/.test(held), held);
  assert.equal(t.heldSecrets(), 2);
});

test("bodies are kept for what failed and then the newest: a chatty page's early calls don't use them all up", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "", title: "" });
  for (let i = 0; i < 60; i++) {
    assert.equal(t.request([req(`ok${i}`, T0 + i, { method: "POST" })]).length, 1, "each is asked for");
    t.body(`ok${i}`, `{"n":${i}}`);
  }
  assert.equal(t.request([req("bad", T0 + 100, { method: "POST", status: 500 })]).length, 1, "the late one that failed is asked for too");
  t.body("bad", '{"n":"the one that matters"}');
  const holding = [...t.requests.values()].filter((r) => r.requestBody).map((r) => r.id);
  assert.equal(holding.length, 40);
  assert.ok(holding.includes("bad"));
  assert.deepEqual(holding.slice(0, 2), ["ok21", "ok22"], "the oldest gave theirs up");
  for (let i = 0; i < 60; i++) { t.request([req(`more${i}`, T0 + 200 + i, { method: "POST" })]); t.body(`more${i}`, "x=1"); }
  assert.ok(t.requests.get("bad")!.requestBody, "and what failed keeps its body past newer calls that didn't");
});

test("the buffer made a report: steps numbered from 1, times counted from its start, pictures named by step, and a valid version-1 report", () => {
  const since = T0 - 2 * MIN; // began well inside the window
  const t = new lb.TabLookback("t", since, fakeSend, { url: "http://x/app", title: "App" });
  const k1 = t.hear(click(T0 - MIN, "http://x/app"));
  k1.shot = Buffer.alloc(10, 1);
  t.hear(click(T0 - 30_000, "http://x/app"));
  t.line({ tab: "t", level: "error", text: "boom", at: T0 - 20_000 });
  t.request([req("r", T0 - 25_000, { status: 500 })]);
  const g = t.gathered(T0, { text: "here" });
  assert.equal(g.started, since);
  assert.deepEqual(g.steps.map((s) => [s.n, s.kind, s.at, s.shot]), [[1, "click", MIN, "1.jpg"], [2, "click", 90_000, undefined], [3, "note", 2 * MIN, undefined]]);
  assert.deepEqual([...g.shots.keys()], ["1.jpg"]);
  const report = buildReport({ ...g, ended: T0, end: { url: "http://x/app", title: "App" }, viewport: { width: 800, height: 600, scale: 1 }, scheme: "auto", userAgent: "UA" }, { id: "br-test0001" });
  assert.equal(report.version, BUG_REPORT_VERSION);
  assert.equal(report.duration, 2 * MIN);
  assert.deepEqual([report.start, report.console.map((l) => l.at), report.network.map((r) => r.at)], [{ url: "http://x/app", title: "App" }, [100_000], [95_000]]);
  assert.equal((report.steps[2] as { wrong?: true }).wrong, true);

  // An older buffer: the report covers the last five minutes, no more.
  const old = new lb.TabLookback("t", T0 - 30 * MIN, fakeSend, { url: "http://x/first", title: "First" });
  old.hear(click(T0 - 10 * MIN, "http://x/old"));
  old.hear(click(T0 - MIN, "http://x/now"));
  const g2 = old.gathered(T0);
  assert.deepEqual([g2.started, g2.steps.map((s) => s.at), g2.start.url], [T0 - 5 * MIN, [4 * MIN], "http://x/now"]);

  // Kept from a blank tab: it starts where the first step was.
  const blank = new lb.TabLookback("t", T0 - MIN, fakeSend, { url: "", title: "about:blank" });
  blank.hear({ step: { kind: "navigate", to: "http://x/app", how: "address", at: 0, url: "http://x/app" }, when: T0 - 50_000 });
  assert.deepEqual(blank.gathered(T0).start, { url: "http://x/app", title: "" });
});

test("live: a recording holds the buffer off and it starts again empty; pausing or turning it off drops it at once", async () => {
  assert.equal(browserLookbackOn(), false, "off by default");
  assert.equal(b.browserState().lookback, undefined);
  await lb.setLookbackMode({ on: true });
  assert.equal(browserLookbackOn(), true, "kept in the settings");
  assert.ok(b.browserState().lookback);
  await lb.keepTab("t9", fakeSend);
  assert.deepEqual(rec.listening("t9"), ["lookback"]);
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  assert.equal(lb.lookbackSize().steps, 2);

  rec.lookbackHooks.recording!(true);
  assert.equal(lb.lookbackSize().steps, 0, "a recording starts clean: the buffer drops what it had");
  assert.equal(b.browserState().lookback?.held, true);
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  assert.equal(lb.lookbackSize().steps, 0, "and keeps nothing while it runs");
  rec.lookbackHooks.recording!(false);
  assert.equal(b.browserState().lookback?.held, undefined);
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  assert.equal(lb.lookbackSize().steps, 1, "after it, the buffer goes on, from empty");

  calls.length = 0;
  await lb.setLookbackMode({ paused: true });
  assert.deepEqual([lb.lookbackSize().tabs, lb.lookbackSize().steps, b.browserState().lookback?.paused], [0, 0, true]);
  assert.ok(calls.includes("Runtime.removeBinding"), "the page script comes out");
  assert.deepEqual(rec.listening("t9"), []);
  await assert.rejects(lb.reportLookback("t9"), (e: any) => e.status === 409);
  await lb.setLookbackMode({ paused: false });
  await lb.keepTab("t9", fakeSend);
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  await lb.setLookbackMode({ on: false });
  assert.deepEqual([lb.lookbackSize().tabs, browserLookbackOn(), b.browserState().lookback], [0, false, undefined]);
  rec.lookbackHooks.heard!("t9", click(Date.now()));
  assert.equal(lb.lookbackSize().steps, 0);
});

test("live: a masked step gets no picture, the one waiting is dropped, and none is taken while a masked field shows what it holds", async () => {
  // The page's answer to "is a masked field showing what it holds?", and how many pictures were taken.
  let showing: boolean | undefined = false, pictures = 0, fields: object[] = [];
  const send = async (method: string, params?: Record<string, unknown>) => {
    if (method === "Runtime.evaluate" && String(params?.expression).includes("return showing(")) return { result: { value: showing === undefined ? undefined : { held: showing, fields } } };
    if (method === "Page.captureScreenshot") pictures++;
    return fakeSend(method);
  };
  await lb.setLookbackMode({ on: true });
  await lb.keepTab("t7", send);
  const wait = () => new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 150));
  const now = () => Date.now();
  const card = { tag: "input", css: "#card", label: "Card number" };

  rec.lookbackHooks.heard!("t7", click(now()));
  await wait();
  assert.deepEqual([pictures, lb.keptTab("t7")!.steps.map((k) => !!k.shot)], [1, [true]], "an ordinary step has its picture");

  rec.lookbackHooks.heard!("t7", { step: { kind: "click", target: card, x: 1, y: 1, at: 0, url: "http://x/pay" }, when: now() });
  rec.lookbackHooks.heard!("t7", { step: { kind: "type", target: card, text: "", masked: true, at: 0, url: "http://x/pay" }, when: now(), secret: { css: fieldKey("http://x/pay", card), text: "4242424242424242" } });
  showing = true;
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.deepEqual([pictures, lb.keptTab("t7")!.steps.map((k) => !!k.shot)], [1, [true, false, false]], "none of the masked step, nor of the click whose picture was still waiting");

  rec.lookbackHooks.heard!("t7", click(now()));
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.deepEqual([pictures, lb.keptTab("t7")!.steps.at(-1)!.shot], [1, undefined], "the card number is still showing: the next step has none either");

  showing = undefined; // (the page can't say: between pages, say)
  rec.lookbackHooks.heard!("t7", { step: { kind: "click", target: loc("#other"), x: 1, y: 1, at: 0, url: "http://x/pay" }, when: now() });
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.equal(pictures, 1, "without an answer there's no picture");

  showing = false; // (the field was emptied, or the page moved on)
  rec.lookbackHooks.heard!("t7", { step: { kind: "click", target: loc("#done"), x: 1, y: 1, at: 0, url: "http://x/done" }, when: now() });
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.deepEqual([pictures, !!lb.keptTab("t7")!.steps.at(-1)!.shot], [2, true], "and pictures go on once it isn't");

  // A field nobody typed into while this was kept, which says itself what it is and shows something
  // (a card number typed before the buffer began, or in a field the page has drawn again elsewhere).
  fields = [{ tag: "input", type: "text", auto: "cc-number", name: " ", editable: true }];
  rec.lookbackHooks.heard!("t7", { step: { kind: "click", target: loc("#next"), x: 1, y: 1, at: 0, url: "http://x/done" }, when: now() });
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.deepEqual([pictures, lb.keptTab("t7")!.steps.at(-1)!.shot], [2, undefined], "no picture while it shows");
  fields = [{ tag: "input", type: "text", auto: "", name: "businessName company", editable: true }];
  rec.lookbackHooks.heard!("t7", { step: { kind: "click", target: loc("#last"), x: 1, y: 1, at: 0, url: "http://x/done" }, when: now() });
  await new Promise((r) => setTimeout(r, lb.SHOT_GAP_MS + rec.SHOT_AFTER_MS + 150));
  assert.deepEqual([pictures, !!lb.keptTab("t7")!.steps.at(-1)!.shot], [3, true], "an ordinary field showing something holds nothing back");
  await lb.setLookbackMode({ on: false });
});

test("a stale page script (from an earlier setting-up) isn't heard", () => {
  const payload = JSON.stringify({ kind: "click", target: { tag: "button", css: "#a" }, x: 1, y: 1, url: "http://x/", t: T0, g: "old" });
  assert.equal(rec.heardFrom(payload, "new", "http://x/", T0), null);
  assert.equal(rec.heardFrom(payload, "old", "http://x/", T0)?.step.kind, "click");
});

// ---- against a real Chrome ----

const posted: string[] = [];
const site = http.createServer((req, res) => {
  if (req.url === "/api/save") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { posted.push(body); res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"no table"}'); });
    return;
  }
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>App</title><body style="margin:0">
<input id="name" aria-label="Name" style="position:absolute;left:0;top:40px;width:300px;height:40px">
<input id="pass" type="password" aria-label="Passcode" style="position:absolute;left:0;top:130px;width:300px;height:40px">
<button id="save" style="position:absolute;left:0;top:200px;width:200px;height:60px">Save</button>
<script>document.getElementById("save").onclick = async () => {
  const r = await fetch("/api/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: document.getElementById("name").value, passcode: document.getElementById("pass").value }) });
  if (!r.ok) console.error("Save failed with " + r.status);
};</script>`);
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
after(() => { lb.dropLookback(); rec.dropRecording(); b.endBrowser(); site.close(); site.closeAllConnections(); });

async function until<T>(what: string, check: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const press = async (tab: string, x: number, y: number) => {
  await b.inputTab(tab, { kind: "mouse", type: "down", x, y, button: "left", modifiers: 0 });
  await b.inputTab(tab, { kind: "mouse", type: "up", x, y, button: "left", modifiers: 0 });
};
const loaded = (tab: string) => until("the page", () => { const t = b.browserState().tabs.find((x) => x.id === tab); return t && !t.loading && t.title === "App"; });
const kept = (tab: string, n: number) => until(`${n} steps kept`, () => (lb.keptTab(tab)?.steps.length ?? 0) >= n);

test("in Chrome: input waits while the buffer takes a picture, as it does for a recording's", { skip: NO_CHROME, timeout: 60_000 }, async (t) => {
  // (Chrome changes a tab's metrics while it takes a picture, and a click sent meanwhile lands
  // wrong: the buffer's pictures go through the same send as everyone's, which holds input back.)
  const tab = (await b.openTab(`${origin}/app`)).id;
  t.after(() => b.closeTab(tab).catch(() => {}));
  await loaded(tab);
  const { send } = (await b.yourTabs()).find((x) => x.id === tab)!;
  for (let i = 0; i < 5; i++) {
    const order: string[] = [];
    const shot = send("Page.captureScreenshot", { format: "jpeg", quality: 55 }).then(() => order.push("picture"));
    const click = press(tab, 5, 5).then(() => order.push("click"));
    await Promise.all([shot, click]);
    assert.deepEqual(order, ["picture", "click"], `try ${i + 1}: the click waited for the picture`);
  }
});

// A file put where the reports' folder should be: nothing can be saved until it's taken away again.
function blockSaving(): () => void {
  const aside = `${REPORTS_DIR}.aside`;
  if (existsSync(REPORTS_DIR)) renameSync(REPORTS_DIR, aside);
  writeFileSync(REPORTS_DIR, "in the way");
  return () => { rmSync(REPORTS_DIR); if (existsSync(aside)) renameSync(aside, REPORTS_DIR); };
}

test("in Chrome: two pictures asked for at once are taken one after the other, and a click after them lands where it was aimed", { skip: NO_CHROME, timeout: 60_000 }, async (t) => {
  // (Taken together, Chrome leaves the tab at the metrics it took them with, and every click after
  // lands at the wrong scale: a recording's first two pictures come that close together.)
  const tab = (await b.openTab(`${origin}/app`)).id;
  t.after(() => b.closeTab(tab).catch(() => {}));
  await loaded(tab);
  const { send } = (await b.yourTabs()).find((x) => x.id === tab)!;
  const before = posted.length;
  await Promise.all([1, 2, 3].map(() => send("Page.captureScreenshot", { format: "jpeg", quality: 55 })));
  await press(tab, 100, 230);
  await until("Save to be pressed", () => posted.length > before, 10_000);
});

test("in Chrome: a new tab is kept from its first page, and Report what just happened saves it as a report, password left out, then starts again", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  await lb.setLookbackMode({ on: true });
  const tab = (await b.openTab(`${origin}/app`)).id;
  // (Gone after it, passed or failed, so a failure part-way doesn't leave a tab or the buffer going.)
  t.after(async () => { rec.dropRecording(); await lb.setLookbackMode({ on: false }); await b.closeTab(tab).catch(() => {}); });
  await loaded(tab);
  assert.deepEqual(rec.listening(tab), ["lookback"], "kept from the moment it opened");
  await kept(tab, 1);
  // Each thing done is heard before the next: typing goes to the field the last click focused.
  await press(tab, 100, 60);
  await kept(tab, 2);
  await b.inputTab(tab, { kind: "text", text: "Ada" });
  await until("the name typed", () => lb.keptTab(tab)!.steps.some((k) => k.step.kind === "type" && k.step.text === "Ada"));
  await press(tab, 100, 150);
  await kept(tab, 4);
  await b.inputTab(tab, { kind: "text", text: "s3cret-pass" });
  await kept(tab, 5);
  await press(tab, 100, 230);
  await kept(tab, 6);
  await until("the save to fail", () => lb.keptTab(tab)!.console.some((l) => /Save failed/.test(l.text)));
  await until("its body", () => lb.keptTab(tab)!.requests.size && [...lb.keptTab(tab)!.requests.values()].some((r) => r.requestBody));
  assert.ok(!JSON.stringify([...lb.keptTab(tab)!.requests.values()]).includes("s3cret-pass"), "masked as it arrived");

  // A report that couldn't be saved leaves the buffer as it was, to be tried again.
  const unblock = blockSaving();
  try { await assert.rejects(lb.reportLookback(tab, { actual: "Save fails", wrong: "after Save" })); } finally { unblock(); }
  assert.equal(lb.keptTab(tab)!.steps.length, 6, "nothing was dropped");

  const made = await lb.reportLookback(tab, { actual: "Save fails", wrong: "after Save" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => s.kind), ["navigate", "click", "type", "click", "type", "click", "note"]);
  assert.ok(r.steps.every((s, i) => s.n === i + 1 && s.at >= 0 && s.at <= r.duration), "numbered from 1, timed from the start");
  assert.ok(r.steps.slice(0, -1).some((s) => s.shot), "with pictures");
  for (const s of r.steps) if (s.shot) assert.ok(existsSync(join(REPORTS_DIR, r.id, "shots", s.shot)));
  assert.ok(posted.at(-1)!.includes("s3cret-pass"), "the page did post it");
  assert.ok(!readFileSync(join(REPORTS_DIR, r.id, "report.json"), "utf8").includes("s3cret-pass"), "the report doesn't hold it");
  const post = r.network.find((q) => q.method === "POST")!;
  assert.deepEqual([post.status, post.requestBody], [500, '{"name":"Ada","passcode":"[masked]"}']);
  assert.equal(lb.keptTab(tab)!.steps.length, 0, "and it starts again, empty");

  // Record while it's on: the recording starts clean and hears the tab once; the buffer waits.
  await press(tab, 100, 60);
  await kept(tab, 1);
  await rec.startRecording(tab);
  assert.deepEqual([lb.lookbackSize().steps, b.browserState().lookback?.held], [0, true]);
  assert.deepEqual(rec.listening(tab).sort(), ["lookback", "record"], "one page script, shared");
  await press(tab, 100, 230);
  await until("the recording's step", () => (rec.recordingNow()?.steps ?? 0) >= 2);
  assert.equal(lb.lookbackSize().steps, 0);
  const recorded = await rec.stopRecording(tab, { title: "Recorded" });
  assert.deepEqual(loadReport(recorded!.id)!.steps.map((s) => s.kind), ["navigate", "click"], "each thing once");
  assert.deepEqual(rec.listening(tab), ["lookback"]);
  await press(tab, 100, 60);
  await kept(tab, 1);

  // Paused: dropped at once, and the page goes unheard.
  await lb.setLookbackMode({ paused: true });
  assert.deepEqual([lb.lookbackSize().tabs, rec.listening(tab)], [0, []]);
  await lb.setLookbackMode({ on: false });
  await b.closeTab(tab);
});

test("what a masked field holds now is remembered for as long as the tab is on its page, and for up to an hour on another page of its site: the request that posts it comes later", () => {
  const t = new lb.TabLookback("t", T0, fakeSend, { url: "http://x/login", title: "" });
  const pass = loc("#pass", { label: "Password" });
  let at = "http://x/login";
  t.here = () => at;
  const typed = (text: string, when: number) => t.hear({ step: { kind: "type", target: pass, text: "", masked: true, at: 0, url: "http://x/login" }, when, secret: { css: fieldKey("http://x/login", pass), text } });
  typed("first-try-pass", T0);
  t.hear(click(T0 + 10, "http://x/login"));
  typed("slow-typed-pass", T0 + 20);
  // Six minutes on, still on the page: everything else from then is gone, and so is what the field
  // held before, but not what it holds now.
  assert.equal(t.trim(T0 + 6 * MIN), undefined, "nothing left to grow old: what the field holds is kept while the page is");
  assert.deepEqual([t.steps.length, t.heldSecrets()], [0, 1]);
  // Hours on, the tab left open on the sign-in page with the password still in its field: it's kept, and the post is scrubbed.
  assert.equal(t.trim(T0 + 6 * 60 * MIN), undefined);
  assert.equal(t.heldSecrets(), 1, "a secret is kept for as long as its field still holds it");
  t.request([req("hours", T0 + 6 * 60 * MIN, { method: "POST", status: 401, url: "http://x/api/login" })]);
  t.body("hours", '{"p":"slow-typed-pass"}');
  assert.equal(t.requests.get("hours")!.requestBody, '{"p":"[masked]"}');
  t.requests.delete("hours");
  t.request([req("late", T0 + 6 * MIN, { method: "POST", status: 401, url: "http://x/api/login?p=slow-typed-pass" })]);
  t.body("late", '{"user":"ada","p":"slow-typed-pass","was":"first-try-pass"}');
  const late = t.requests.get("late")!;
  assert.deepEqual([late.url, late.requestBody], ["http://x/api/login?p=[masked]", '{"user":"ada","p":"[masked]","was":"first-try-pass"}'], "the one in the field is taken out; the one from before the window is no longer known");
  // A form in several pages: the tab has gone on to the next page of the site, and the last one posts what the first asked for.
  at = "http://x/signup/3";
  assert.equal(t.trim(T0 + 12 * MIN), T0 + 20 + lb.HOLD_MS, "on another page of the site it's kept on a guess, and not for ever");
  assert.equal(t.heldSecrets(), 1, "still the site it was typed on");
  t.request([req("wizard", T0 + 12 * MIN, { method: "POST", url: "http://x/api/signup" })]);
  t.body("wizard", '{"p":"slow-typed-pass"}');
  assert.equal(t.requests.get("wizard")!.requestBody, '{"p":"[masked]"}');
  // An hour after it was typed it's forgotten, the tab being on another page than its field's.
  t.trim(T0 + 20 + lb.HOLD_MS - 1);
  assert.equal(t.heldSecrets(), 1);
  t.trim(T0 + 20 + lb.HOLD_MS + 1);
  assert.equal(t.heldSecrets(), 0);
  // The tab has gone to another site, and nothing from that one is left in the buffer: forgotten.
  at = "http://x/login";
  typed("third-pass", T0 + 70 * MIN);
  at = "http://elsewhere.example/home";
  t.trim(T0 + 76 * MIN);
  assert.equal(t.heldSecrets(), 0);
  at = "http://x/login";
  // …but not while a step from that page is still in the buffer.
  typed("another-pass", T0 + 80 * MIN);
  at = "http://elsewhere.example/home";
  t.hear(click(T0 + 84 * MIN, "http://x/login"));
  t.trim(T0 + 86 * MIN);
  assert.equal(t.heldSecrets(), 1, "its own step is too old, but the page's later one isn't");
});
