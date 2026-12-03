// The recorder extension's capture (extension/recorder/src/capture.ts), without a browser: the page's messages become the same steps
// the shared code makes of them, what the page's own script says is kept only if it has the right
// shape, and the report is the one buildReport makes. (In a real browser: recorder-extension.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReportStep } from "../../src/shared/bugreport.ts";
import { addStep, buildReport, heardStep } from "../../src/shared/reportbuild.ts";
import { RECORDER_BINDING, RECORDER_SCRIPT } from "../../src/services/browser/locators.service.ts";
import { recorderSource } from "../../scripts/recorder-build.ts";
import { finish, hear, navigated, newCapture, newId, note, PENDING_SEND_MS, readLink, refused, seen, waitingSend } from "../../extension/recorder/src/capture.ts";

const at = "https://app.example.com/orders";
const T0 = Date.parse("2026-12-02T12:00:00.000Z");
const fresh = () => newCapture({ url: at, title: "Orders", viewport: { width: 1280, height: 800, scale: 2 }, userAgent: "Chrome" }, T0);
const msg = (o: object, t: number) => JSON.stringify({ url: at, t, ...o });
const name = { tag: "input", role: "textbox", name: "Name", label: "Name", css: "#name" };
const pass = { tag: "input", role: "textbox", name: "Passcode", label: "Passcode", css: "#pass" };
const save = { tag: "button", role: "button", name: "Save", css: "#save" };
const field = (type: string) => ({ tag: "input", type, auto: "", name: " ", editable: true });
// What a page's recorder says over a short visit, with one message that's nonsense and one that's huge.
const MESSAGES: [string, number][] = [
  [msg({ kind: "click", target: name, x: 100.4, y: 60 }, T0 + 500), T0 + 510],
  [msg({ kind: "type", target: name, field: field("text"), text: "A" }, T0 + 800), T0 + 805],
  [msg({ kind: "type", target: name, field: field("text"), text: "Ada" }, T0 + 900), T0 + 905],
  [msg({ kind: "type", target: pass, field: field("password"), text: "hunter22-pass" }, T0 + 1500), T0 + 1505],
  ["{not json", T0 + 1600],
  [msg({ kind: "click", target: { tag: "button" }, x: 1, y: 1 }, T0 + 1700), T0 + 1705],
  [msg({ kind: "type", target: name, field: field("text"), text: "x".repeat(40_000) }, T0 + 1800), T0 + 1805],
  [msg({ kind: "key", key: "Enter", code: "Enter", modifiers: ["shift", "hyper"], target: pass }, T0 + 2000), T0 + 2004],
  [msg({ kind: "click", target: save, x: 100, y: 230 }, T0 + 2500), T0 + 2510],
  [msg({ kind: "scroll", x: 0, y: 400 }, T0 + 3000), T0 + 3010],
];

test("the same messages make the same report here as the shared code makes of them", () => {
  const c = fresh();
  for (const [payload, now] of MESSAGES) hear(c, payload, at, now);
  note(c, "it says Not saved", true, at, T0 + 3500);
  seen(c, JSON.stringify({ k: "console", level: "error", text: "Save failed with 500" }), T0 + 2700);
  seen(c, JSON.stringify({ k: "request", at: T0 + 2520, method: "post", url: "https://app.example.com/api/save", type: "Fetch", status: 500, statusText: "Internal Server Error", ms: 40, mimeType: "application/json",
    requestBody: '{"name":"Ada","passcode":"hunter22-pass"}', responseBody: '{"error":"no table","got":{"passcode":"hunter22-pass"}}' }), T0 + 2600);
  const form = { id: "br-00000000", title: "", actual: "Not saved", expected: "Saved" };
  const mine = finish(c, { url: at, title: "Orders", at: T0 + 4000, shot: true }, form);

  // The outpost's way (recorder.service.ts), written out: heardStep, addStep, then buildReport.
  const steps: ReportStep[] = [], secrets: string[] = [];
  addStep(steps, { kind: "navigate", to: at, how: "start", at: 0, url: at });
  for (const [payload, now] of MESSAGES) { const got = heardStep(payload, at, now); if (!got) continue; if (got.secret) secrets.push(got.secret.text); addStep(steps, { ...got.step, at: got.when - T0 }); }
  addStep(steps, { kind: "note", text: "it says Not saved", wrong: true, at: 3500, url: at });
  const theirs = buildReport({
    started: T0, ended: T0 + 4000, start: { url: at, title: "Orders" }, end: { url: at, title: "Orders" }, viewport: { width: 1280, height: 800, scale: 2 }, scheme: "auto", userAgent: "Chrome",
    steps, endShot: "end.jpg", secrets,
    console: [{ tab: "", at: T0 + 2700, level: "error", text: "Save failed with 500" }],
    requests: [{ tab: "", id: "1", done: true, at: T0 + 2520, method: "POST", url: "https://app.example.com/api/save", type: "Fetch", status: 500, statusText: "Internal Server Error", ms: 40, mimeType: "application/json",
      requestBody: '{"name":"Ada","passcode":"hunter22-pass"}', responseBody: '{"error":"no table","got":{"passcode":"hunter22-pass"}}' }],
  }, form);
  assert.deepEqual(mine, theirs);

  assert.deepEqual(mine.steps.map((s) => [s.n, s.kind, s.at]), [[1, "navigate", 0], [2, "click", 500], [3, "type", 900], [4, "type", 1500], [5, "key", 2000], [6, "click", 2500], [7, "scroll", 3000], [8, "note", 3500]]);
  assert.deepEqual([(mine.steps[3] as any).text, (mine.steps[3] as any).masked, (mine.steps[4] as any).modifiers], ["", true, ["shift"]]);
  assert.ok(!JSON.stringify(mine).includes("hunter22"), "what the password field held is nowhere in it, though the request posted it");
  assert.deepEqual([mine.version, mine.title, mine.endShot, mine.network[0].requestBody], [1, "Not saved", "end.jpg", '{"name":"Ada","passcode":"[masked]"}']);
});

test("what the page's own script says is kept only in a line's or a request's shape, and only so much of it", () => {
  const c = fresh();
  const say = (o: unknown, now = T0 + 100) => seen(c, typeof o === "string" ? o : JSON.stringify(o), now);
  for (const junk of [null, 5, "{", { k: "console", level: "shout", text: "x" }, { k: "console", level: "log", text: { a: 1 } }, { k: "request", method: "GET /x", url: at, type: "Fetch" },
    { k: "request", method: "GET", url: "javascript:alert(1)", type: "Fetch" }, { k: "eval", code: "x" }, `{"k":"console","level":"log","text":"${"x".repeat(250_000)}"}`]) say(junk);
  seen(c, { k: "console", level: "log", text: "an object, not text" }, T0);
  assert.deepEqual([c.console, c.requests], [[], []]);
  say({ k: "console", level: "warn", text: "w".repeat(9000), source: "https://app.example.com/a.js:3", stack: "at a", exception: true, tab: "9", extra: 1 });
  assert.deepEqual([{ ...c.console[0], text: c.console[0].text.length }], [{ tab: "", at: T0 + 100, level: "warn", text: 5000, source: "https://app.example.com/a.js:3", stack: "at a", kind: "exception" }]);
  // A GET that worked keeps no body; one that failed keeps what it was answered; the page's own API calls keep what they sent.
  say({ k: "request", at: T0 + 50, method: "GET", url: at, type: "Fetch", status: 200, requestBody: "a", responseBody: "b", headers: { cookie: "x" } });
  say({ k: "request", at: T0 + 60, method: "GET", url: at, type: "Fetch", status: 404, responseBody: "gone" });
  say({ k: "request", at: T0 + 70, method: "POST", url: at, type: "XHR", status: 200, requestBody: "a=1", responseBody: "fine" });
  say({ k: "request", at: T0 - 999_999_999, method: "GET", url: at, type: "Image", status: 0, ms: -4, size: "big" });
  assert.deepEqual(c.requests.map(({ tab: _t, id: _i, done: _d, method: _m, url: _u, ...r }) => r), [
    { at: T0 + 50, type: "Fetch", status: 200 }, { at: T0 + 60, type: "Fetch", status: 404, responseBody: "gone" },
    { at: T0 + 70, type: "XHR", status: 200, requestBody: "a=1" }, { at: T0 + 100, type: "Image" }]);
  for (let i = 0; i < 700; i++) say({ k: "request", method: "POST", url: at, type: "Fetch", status: 500, requestBody: "x", responseBody: "y" });
  for (let i = 0; i < 500; i++) say({ k: "console", level: "log", text: `line ${i}` });
  assert.deepEqual([c.requests.length, c.console.length, c.console.at(-1)!.text, c.requests.filter((r) => r.requestBody).length <= 30], [600, 400, "line 499", true]);
});

test("a masked field stays masked when it turns to a text one, every value it held is taken out, and the bodies kept are what failed and then the newest", () => {
  const c = fresh();
  hear(c, msg({ kind: "type", target: pass, field: field("password"), text: "wrong-pass-1" }, T0 + 100), at, T0 + 100);
  hear(c, msg({ kind: "click", target: save, x: 1, y: 1 }, T0 + 200), at, T0 + 200);
  seen(c, JSON.stringify({ k: "request", at: T0 + 210, method: "POST", url: `${at}#access_token=tok123`, type: "Fetch", status: 401, requestBody: '{"p":"wrong-pass-1"}', responseBody: "no: wrong-pass-1" }), T0 + 250);
  // "Show password": the field now says it's a text one.
  const shown = hear(c, msg({ kind: "type", target: pass, field: field("text"), text: "right-pass-2" }, T0 + 300), at, T0 + 300)!;
  assert.deepEqual([(shown as any).masked, (shown as any).text], [true, ""]);
  const key = hear(c, msg({ kind: "type", target: { tag: "input", css: 'input[name="api_key"]' }, field: { ...field("text"), name: "api_key " }, text: "sk-live-0123456789" }, T0 + 400), at, T0 + 400)!;
  assert.equal((key as any).masked, true, "a field named like a credential");
  for (let i = 0; i < 80; i++) seen(c, JSON.stringify({ k: "request", at: T0 + 500 + i, method: "POST", url: at, type: "Fetch", status: 200, requestBody: `{"n":${i},"k":"sk-live-0123456789"}` }), T0 + 600 + i);
  seen(c, JSON.stringify({ k: "request", at: T0 + 700, method: "POST", url: at, type: "Fetch", status: 500, requestBody: '{"p":"right-pass-2"}', responseBody: "boom" }), T0 + 800);
  const kept = c.requests.filter((r) => r.requestBody);
  assert.equal(kept.length, 30);
  assert.deepEqual(kept.filter((r) => r.status !== 200).map((r) => r.status), [401, 500], "the early failure and the late one both keep theirs");
  // (It all lives in the extension's session storage between the worker's wakings.)
  const report = finish(JSON.parse(JSON.stringify(c)), { url: at, title: "", at: T0 + 2000 }, { id: "br-00000000" });
  assert.ok(!/wrong-pass|right-pass|sk-live|tok123/.test(JSON.stringify(report)), "neither value the password field held, nor the key, nor the token in the address");
  assert.deepEqual(report.network.filter((r) => r.status !== 200).map((r) => [r.url, r.requestBody, r.responseBody]), [[`${at}#access_token=[masked]`, '{"p":"[masked]"}', "no: [masked]"], [at, '{"p":"[masked]"}', "boom"]]);
});

test("where you send the tab is a step; where a click takes it isn't; a full recording says it was cut", () => {
  const c = fresh();
  assert.equal(navigated(c, "https://app.example.com/other", T0 + 5000)?.kind, "navigate");
  assert.equal(navigated(c, "https://app.example.com/other", T0 + 5100), null, "the same page again");
  hear(c, msg({ kind: "click", target: save, x: 1, y: 1 }, T0 + 6000), at, T0 + 6000);
  assert.equal(navigated(c, "https://app.example.com/saved", T0 + 6400), null, "the click took it there");
  assert.equal(navigated(c, "chrome://settings", T0 + 60_000), null, "not a web page");
  assert.equal(note(c, "   ", false, at, T0 + 7000), null);
  assert.deepEqual(c.steps.map((s) => s.kind), ["navigate", "navigate", "click"]);
  for (let i = 0; i < 500; i++) hear(c, msg({ kind: "click", target: { ...save, css: `#b${i}` }, x: 1, y: 1 }, T0 + 9000 + i), at, T0 + 9000 + i);
  assert.deepEqual([c.steps.length, c.cut, finish(c, { url: at, title: "", at: T0 + 20_000 }, { id: "br-00000000" }).cut], [400, true, true]);
  assert.equal(newCapture({ url: "chrome://newtab", title: "", viewport: c.viewport, userAgent: "" }, T0).steps.length, 0);
  assert.match(newId((n) => new Uint8Array(n).fill(200)), /^br-[a-z0-9]{8}$/);
});

test("an upload link is the inbox's address with a token after the #, and nothing else passes for one", () => {
  const token = "tok-en_0123456789abcdefghijklmnop";
  assert.deepEqual(readLink(`  https://mae.example.com/api/report-inbox#${token} `), { url: "https://mae.example.com/api/report-inbox", origin: "https://mae.example.com", token });
  assert.equal(readLink(`http://localhost:4747/api/report-inbox#${token}`).origin, "http://localhost:4747");
  for (const bad of ["", "not a link", "https://mae.example.com/", `https://mae.example.com/api/state#${token}`, "https://mae.example.com/api/report-inbox#short", `ftp://mae.example.com/api/report-inbox#${token}`, `https://mae.example.com/api/report-inbox?t=${token}`]) {
    assert.throws(() => readLink(bad), /isn't an upload link/, bad);
  }
});

test("a send waits for leave to reach its own address, for a couple of minutes, and for nothing else", () => {
  const pending = { form: { title: "Save fails" }, link: "https://mae.example.com/api/report-inbox#tok", origin: "https://mae.example.com", at: T0 };
  assert.equal(waitingSend(pending, ["https://mae.example.com/*"], T0 + 5000), pending, "leave for that address lets it go");
  assert.equal(waitingSend(pending, ["https://other.example.com/*"], T0 + 5000), null, "leave for another doesn't");
  assert.equal(waitingSend(pending, ["https://mae.example.com/*"], T0 + PENDING_SEND_MS + 1), null, "nor leave given long after");
  assert.equal(waitingSend(undefined, ["https://mae.example.com/*"], T0), null);
  assert.equal(waitingSend(pending, undefined, T0), null);
});

test("a refused upload says who refused it: the relay's door leaves the link good and names where to sign in", () => {
  const mae = "https://mae.example.com";
  const heads = (h: Record<string, string>) => (n: string) => h[n] ?? null;
  const google = refused(mae, 401, heads({ "x-outpost-relay": "sign-in" }), "");
  assert.equal(google.door, mae, "the sign-in is at the relay's own address");
  assert.match(google.message, /mae\.example\.com asks for a sign-in at its door/);
  assert.match(google.message, /link is still good/);
  assert.match(google.message, /press Send again/);
  assert.match(google.message, /save the report as a file/);
  const password = refused(mae, 401, heads({ "www-authenticate": 'Basic realm="restricted"' }), "");
  assert.equal(password.door, undefined, "a password door can't be signed in at for an upload");
  assert.match(password.message, /password at its door.*Save the report as a file/);
  const spent = refused(mae, 401, heads({}), "Missing or wrong camp token");
  assert.equal(spent.door, undefined);
  assert.match(spent.message, /isn't waiting for a report any more/);
  assert.equal(refused(mae, 413, heads({}), "That report is too big").message, "That report is too big");
  assert.equal(refused(mae, 502, heads({}), "").message, "mae.example.com answered 502.");
});

test("the page-side recorder the extension ships is the in-app browser's script, reporting through the extension", () => {
  const source = recorderSource();
  assert.ok(source.includes(RECORDER_SCRIPT), "the script as it is, not a copy");
  assert.ok(source.includes(`globalThis.${RECORDER_BINDING} = (payload) => send({ t: "step", payload })`));
  assert.doesNotThrow(() => new Function("chrome", source), "and it parses as one plain script");
});
