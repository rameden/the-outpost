// Outpost Recorder (extension/recorder) in a real browser, end to end: the extension is built,
// loaded unpacked into a Chromium, and records a little app served by this test. The same clicks
// and typing are recorded on the same app by the in-app browser's recorder, and the two reports
// must hold the same steps: both are built by the same code from the same page script. The
// extension's report is then taken in both ways: as a file, and through an upload link.
//
// Skipped where there's no Chromium that loads an unpacked extension from the command line (Google
// Chrome itself no longer does: a "Chrome for Testing" build does, such as the one Playwright
// downloads, or name one in RECORDER_TEST_CHROME).
//
// One thing differs from a person's use: nobody can press the extension's toolbar button here, and
// that press ("activeTab") is what lets it into the page. The copy loaded here is given standing
// access to pages in its place (a picture of a tab takes the press or all of them). Everything after that press is the extension as it ships.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import http from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";
import { startRouteServer } from "../helpers/route-server.ts";
import type { BugReport, ReportStep } from "../../src/shared/bugreport.ts";

function extensionChrome(): string | null {
  if (process.env.RECORDER_TEST_CHROME) return existsSync(process.env.RECORDER_TEST_CHROME) ? process.env.RECORDER_TEST_CHROME : null;
  const caches = [join(homedir(), "Library", "Caches", "ms-playwright"), join(homedir(), ".cache", "ms-playwright")];
  for (const cache of caches) {
    let builds: string[] = [];
    try { builds = readdirSync(cache).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1])); } catch { continue; }
    for (const build of builds) for (const rest of [
      ["chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"],
      ["chrome-mac", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"],
      ["chrome-linux", "chrome"], ["chrome-linux64", "chrome"],
    ]) { const p = join(cache, build, ...rest); if (existsSync(p)) return p; }
  }
  return null;
}

const camp = enterSandbox("recorder-extension");
const { findChrome } = await import("../../src/services/browser/chrome.service.ts");
const { Cdp } = await import("../../src/services/browser/cdp.service.ts");
const chromium = extensionChrome();
const SKIP = !chromium ? "no Chromium here that loads an unpacked extension" : "path" in findChrome() ? false : "no Chrome on this machine";
const b = await import("../../src/services/browser/browser.service.ts");
const rec = await import("../../src/services/browser/recorder.service.ts");
const { importReport } = await import("../../src/services/browser/reportimport.service.ts");
const { loadReport, reportShot } = await import("../../src/stores/bugreports.store.ts");
const { cleanJpeg } = await import("../../src/utils/jpeg.ts");

// The app: a name, a passcode, and Save, which posts them and is answered 500.
const posted: string[] = [];
const PAGE = `<!doctype html><title>App</title><body style="margin:0;font:16px sans-serif">
<label for="name" style="position:absolute;left:0;top:0;height:30px">Name</label>
<input id="name" style="position:absolute;left:0;top:40px;width:300px;height:40px">
<label for="pass" style="position:absolute;left:0;top:100px">Passcode</label><input id="pass" type="password" style="position:absolute;left:0;top:130px;width:300px;height:40px">
<button id="save" style="position:absolute;left:0;top:200px;width:200px;height:60px">Save</button>
<p id="said" style="position:absolute;top:300px"></p>
<script>
document.getElementById("save").onclick = async () => {
  const body = JSON.stringify({ name: document.getElementById("name").value, passcode: document.getElementById("pass").value });
  const r = await fetch("/api/save", { method: "POST", headers: { "content-type": "application/json" }, body });
  if (!r.ok) console.error("Save failed with " + r.status);
  document.getElementById("said").textContent = r.ok ? "Saved" : "Not saved";
};
</script>`;
const site = http.createServer((req, res) => {
  if (req.url === "/api/save") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { posted.push(body); res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "no table", got: JSON.parse(body) })); });
    return;
  }
  // A relay's door, as scripts/relay/relay.sh's Google site answers a call from someone not signed in.
  if (req.url === "/api/report-inbox") { req.resume(); res.writeHead(401, { "x-outpost-relay": "sign-in", "cache-control": "no-store" }); return res.end(); }
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(PAGE);
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
const stops: (() => void)[] = [() => { rec.dropRecording(); b.endBrowser(); site.close(); site.closeAllConnections(); }];
after(() => { for (const stop of stops) try { stop(); } catch { /* already gone */ } });

async function until<T>(what: string, check: () => T | undefined | false | Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
// What a step is, without when it happened or its picture.
const plain = (steps: ReportStep[]) => steps.map(({ at: _at, shot: _shot, url, ...s }) => ({ ...s, url: url.replace(origin, "") }));

test("the extension records the same steps as the in-app recorder, and its report comes in as a file and through a link", { skip: SKIP, timeout: 180_000 }, async () => {
  // ---- the in-app recorder, on its own Chrome ----
  const tab = (await b.openTab(`${origin}/app`)).id;
  await until("the page", () => { const t = b.browserState().tabs.find((x) => x.id === tab); return t && !t.loading && t.title === "App"; });
  await rec.startRecording(tab);
  const click = async (x: number, y: number) => {
    await b.inputTab(tab, { kind: "mouse", type: "down", x, y, button: "left", modifiers: 0 });
    await b.inputTab(tab, { kind: "mouse", type: "up", x, y, button: "left", modifiers: 0 });
  };
  const steps = (n: number) => until(`${n} steps`, () => (rec.recordingNow()?.steps ?? 0) >= n);
  await click(100, 60); await steps(2);
  await b.inputTab(tab, { kind: "text", text: "Ada" }); await steps(3);
  await click(100, 150); await steps(4);
  await b.inputTab(tab, { kind: "text", text: "s3cret-pass" }); await steps(5);
  await click(100, 230); await steps(6);
  await until("the save to fail", () => b.consoleOf(tab).some((l) => /Save failed/.test(l.text)))
    .catch((e) => { throw new Error(`${e.message} (the page posted ${posted.length} times, the recording has ${rec.recordingNow()?.steps} steps)`); });
  rec.noteRecording(tab, "it says Not saved", true);
  const made = await rec.stopRecording(tab, { title: "Save fails", actual: "Not saved", expected: "Saved" });
  const inApp = loadReport(made!.id)!;
  b.endBrowser();

  // ---- the extension, built and loaded into a Chromium ----
  execFileSync(process.execPath, [join(REPO, "node_modules", "tsx", "dist", "cli.mjs"), join(REPO, "scripts", "recorder-build.ts")], { cwd: REPO, stdio: "pipe" });
  const ext = mkdtempSync(join(tmpdir(), "outpost-recorder-ext-")), profile = mkdtempSync(join(tmpdir(), "outpost-recorder-profile-"));
  cpSync(join(REPO, "extension", "recorder", "dist"), ext, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"], "what it asks for as it ships");
  assert.equal(manifest.host_permissions, undefined, "and no standing access to any page");
  writeFileSync(join(ext, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["<all_urls>"] })); // (in place of the toolbar press: see the top)
  const proc = spawn(chromium!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--load-extension=${ext}`, `--disable-extensions-except=${ext}`,
    "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain", "--window-size=1000,700", "about:blank"], { stdio: "ignore" });
  stops.push(() => proc.kill("SIGKILL"));
  const ws = await until("Chromium", () => { try { const [port, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n"); return port && path ? `ws://127.0.0.1:${port}${path.trim()}` : false; } catch { return false; } });
  const cdp = await Cdp.connect(ws);
  stops.push(() => cdp.close());
  const attach = async (targetId: string) => (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId as string;
  // (Chromium has service workers of its own extensions: ours is the one whose manifest says so.)
  const id = await until("the extension's worker", async () => {
    for (const t of (await cdp.send("Target.getTargets")).targetInfos.filter((x: any) => x.type === "service_worker" && /^chrome-extension:/.test(x.url))) {
      const name = await cdp.send("Runtime.evaluate", { expression: "chrome.runtime.getManifest().name", returnByValue: true }, await attach(t.targetId)).then((r: any) => r.result.value, () => "");
      if (name === "Outpost Recorder") return new URL(t.url).host;
    }
    return false;
  });
  const page = (await cdp.send("Target.createTarget", { url: `${origin}/app` })).targetId as string;
  const pageSession = await attach(page);
  const popup = await attach((await cdp.send("Target.createTarget", { url: `chrome-extension://${id}/popup.html`, background: true })).targetId);
  await cdp.send("Target.activateTarget", { targetId: page });
  // What the popup says to the worker, said from the popup's own page.
  const inPopup = async (expression: string) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, popup);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const say = (m: Record<string, unknown>) => inPopup(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  // (Asked for a moment too soon, the extension's page isn't there yet: it's opened again.)
  await until("the popup", () => inPopup("document.readyState === 'complete' && typeof chrome.runtime.sendMessage === 'function'").catch(() => cdp.send("Page.navigate", { url: `chrome-extension://${id}/popup.html` }, popup).then(() => false)));
  const [there] = await inPopup(`chrome.tabs.query({ url: ${JSON.stringify(`${origin}/*`)} }).then((t) => t.map((x) => ({ id: x.id, windowId: x.windowId, status: x.status })))`);
  await until("the app", async () => (await cdp.send("Runtime.evaluate", { expression: "document.title", returnByValue: true }, pageSession)).result.value === "App");

  const started = await say({ cmd: "start", tabId: there.id, windowId: there.windowId });
  assert.deepEqual([started.error, started.state.phase, started.state.steps], [undefined, "recording", 1], "it starts with the page it's on");
  const stepsNow = (n: number) => until(`${n} steps in the extension`, async () => ((await say({ cmd: "state" })).state.steps >= n));
  const press = async (x: number, y: number) => {
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, pageSession);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, pageSession);
  };
  const type = (text: string) => cdp.send("Input.insertText", { text }, pageSession);
  await press(100, 60); await stepsNow(2);
  await type("Ada"); await stepsNow(3);
  await press(100, 150); await stepsNow(4);
  await type("s3cret-pass"); await stepsNow(5);
  await press(100, 230); await stepsNow(6);
  await until("the save to fail", async () => (await cdp.send("Runtime.evaluate", { expression: "document.getElementById('said').textContent", returnByValue: true }, pageSession)).result.value === "Not saved");
  await new Promise((r) => setTimeout(r, 700)); // (the page's word of the failed request, and the click's picture)
  assert.equal((await say({ cmd: "note", text: "it says Not saved", wrong: true })).error, undefined);
  // Another tab's page has nothing to say to it: only the recorded tab is listened to.
  const other = await attach((await cdp.send("Target.createTarget", { url: `${origin}/other`, background: true })).targetId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 100, y: 230, button: "left", clickCount: 1 }, other);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 100, y: 230, button: "left", clickCount: 1 }, other);
  const stopped = await say({ cmd: "stop" });
  assert.deepEqual([stopped.error, stopped.state.phase, stopped.state.steps], [undefined, "stopped", 7]);

  // The popup itself, as it opens once recording has stopped: the form filled in, and Save as a file pressed.
  const form = { title: "Save fails", actual: "Not saved", expected: "Saved" };
  const downloads = mkdtempSync(join(tmpdir(), "outpost-recorder-downloads-"));
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await cdp.send("Page.reload", {}, popup);
  await until("the popup's form", () => inPopup("document.querySelector('h1')?.textContent === 'The report' && document.querySelectorAll('label').length === 4").catch(() => false));
  await inPopup(`(() => {
    const fields = [...document.querySelectorAll("label")].map((l) => l.querySelector("input, textarea"));
    ${JSON.stringify([form.title, form.actual, form.expected])}.forEach((v, i) => { fields[i].value = v; fields[i].dispatchEvent(new Event("input", { bubbles: true })); });
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Save as a file").click();
  })()`);
  const file = await until("the saved file", () => { const f = readdirSync(downloads).find((n) => n.endsWith(".zip")); return f ? join(downloads, f) : false; });
  assert.match(file, /bug-report-save-fails\.zip$/);
  assert.match(await until("the popup to say so", () => inPopup("document.querySelector('[role=status]')?.textContent")), /^Saved bug-report-save-fails\.zip to your downloads/);
  const archive = readFileSync(file);
  const packed = { name: "bug-report-save-fails.zip" };
  assert.ok(!archive.includes("s3cret-pass"), "the passcode never leaves the browser, though the page did post it");
  assert.equal(posted.filter((p) => p.includes("s3cret-pass")).length, 2, "(once for each recorder)");

  // ---- taken in as a file ----
  const got = importReport(archive, { via: "file", name: packed.name });
  const fromExt = loadReport(got.id)!;
  assert.deepEqual(plain(fromExt.steps), plain(inApp.steps), "the same steps as the in-app recorder made of the same clicks and typing");
  assert.deepEqual([fromExt.version, fromExt.title, fromExt.actual, fromExt.expected, fromExt.from?.via, fromExt.from?.name], [1, "Save fails", "Not saved", "Saved", "file", "bug-report-save-fails.zip"]);
  assert.deepEqual(fromExt.viewport, { ...fromExt.viewport, width: 1000, scale: 1 });
  const save = (r: BugReport) => r.network.filter((q) => q.url.endsWith("/api/save")).map((q) => [q.method, q.status, q.requestBody, q.responseBody]);
  assert.deepEqual(save(fromExt), save(inApp), "the failed request, with what it sent and was answered, the passcode masked in both");
  assert.match(String(save(fromExt)[0][2]), /"passcode":"\[masked\]"/);
  assert.ok(fromExt.console.some((l) => l.level === "error" && /Save failed with 500/.test(l.text)));
  const shot = fromExt.steps.find((s) => s.kind === "click" && s.shot);
  assert.ok(shot && fromExt.endShot === "end.jpg", "pictures after steps, and of the page as it was left");
  for (const r of [fromExt, inApp]) assert.deepEqual([(r.steps[4] as any).masked, r.steps[4].shot, !!r.steps[5].shot], [true, undefined, true], "but none of the masked step, from either recorder (the click after it has one: the passcode shows as dots)");
  const jpeg = cleanJpeg(reportShot(got.id, shot!.shot!)!);
  assert.deepEqual([jpeg?.width, jpeg?.height !== undefined && jpeg.height > 100], [1000, true], "a picture of the tab, at the page's own size");

  // ---- turned away at a relay's door: told to sign in there, with what was written kept for the next try ----
  const shut = await say({ cmd: "send", form, link: `${origin}/api/report-inbox#tok-en_0123456789abcdefghijklmnop` });
  assert.match(shut.error, /asks for a sign-in at its door.*link is still good.*press Send again/s);
  assert.deepEqual([shut.door, shut.sent], [origin, undefined]);
  assert.equal((await inPopup("chrome.storage.session.get('form')")).form.title, "Save fails", "the popup's form outlives the popup");
  // The same when the worker sends without the popup (the browser closed it to ask for leave): what
  // to send is told first, and how it went is kept for the popup that opens next.
  const door = `${origin}/api/report-inbox#tok-en_0123456789abcdefghijklmnop`;
  assert.equal((await say({ cmd: "sendWhenAllowed", form, link: door })).error, undefined);
  const turned = await say({ cmd: "sendAllowed" });
  assert.match(turned.error, /asks for a sign-in at its door/);
  const after = (await say({ cmd: "state" })).state;
  assert.match(after.failed, /asks for a sign-in at its door/);
  assert.equal(after.door, origin);
  assert.match((await say({ cmd: "sendAllowed" })).error, /asks for a sign-in at its door/, "asked again with nothing waiting, it says how the last one went and sends nothing");

  // ---- sent through a link ----
  const s = await startRouteServer(camp);
  const asked = await s.post("/api/browser/report/link", { name: "the save bug", origin: s.at });
  assert.equal(asked.status, 200, asked.text);
  assert.equal((await say({ cmd: "sendWhenAllowed", form, link: asked.json.link })).error, undefined);
  const [sent, twice] = await Promise.all([say({ cmd: "sendAllowed" }), say({ cmd: "sendAllowed" })]);
  assert.deepEqual([sent.error, sent.sent, twice.sent], [undefined, new URL(s.at).host, new URL(s.at).host], "asked twice at once (the popup, and the browser's word that leave was given), it's sent once");
  assert.equal((await say({ cmd: "state" })).state.failed, "");
  const listed = (await s.get("/api/browser/reports")).json.reports;
  assert.deepEqual(listed.filter((r: any) => r.from === "link").map((r: any) => [r.title, r.steps]), [["Save fails", 7]]);
  const again = await say({ cmd: "send", form, link: asked.json.link });
  assert.match(again.error, /isn't waiting for a report any more/, "the link took one report, once");
});
