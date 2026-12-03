// Recording a bug report against a real headless Chrome, on a little app served by this test, and
// replaying it: what you do becomes steps with locators and pictures, a password never reaches
// the report, and a replay says whether the bug happened again or where behaviour diverged.
// Skipped where no Chrome is installed.
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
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
const server = { fixed: false, renamed: false, removed: false, posted: [] as string[] };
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
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(page(req.url!.includes("pw")));
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
after(() => { rec.dropRecording(); b.endBrowser(); site.close(); site.closeAllConnections(); });


const PROBE = `JSON.stringify({ active: document.activeElement && (document.activeElement.id || document.activeElement.tagName), focus: document.hasFocus(), vis: document.visibilityState, title: document.title, url: location.href, values: [...document.querySelectorAll("input")].map((i) => i.id + "=" + i.value) })`;
async function diag(what: string): Promise<void> {
  try {
    const st = b.browserState();
    const out: Record<string, unknown> = { what, tabs: st.tabs.map((t) => [t.id.slice(0, 6), t.url, t.title, t.loading]), front: st.front?.slice(0, 6) };
    for (const t of st.tabs) {
      const { send } = await b.tabDriver(t.id);
      out[t.id.slice(0, 6)] = (await send("Runtime.evaluate", { expression: PROBE, returnByValue: true })).result?.value;
      const tg = await send("Target.getTargetInfo", {}).catch((e: Error) => e.message);
      out[t.id.slice(0, 6) + "/target"] = tg?.targetInfo ? [tg.targetInfo.attached, tg.targetInfo.type] : tg;
    }
    out.steps = (rec as any).__debug?.(); out.consoleLines = b.browserState().tabs.map((t) => b.consoleOf(t.id).map((l) => l.text));
    console.error("DIAG " + JSON.stringify(out));
  } catch (e) { console.error("DIAG failed", e); }
}
async function until<T>(what: string, check: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) { await diag(what); throw new Error(`waited for ${what}`); }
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
  if (process.env.DIAG_NOW) await diag("now");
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
  for (const s of r.steps) assert.ok(s.shot && existsSync(join(REPORTS_DIR, r.id, "shots", s.shot)), `step ${s.n} has its picture`);
  assert.ok(existsSync(join(REPORTS_DIR, r.id, "shots", "end.jpg")));

  // Replayed, it stops at the password: the report doesn't have it to type.
  const replay = await replayReport(pilot, r);
  assert.deepEqual([replay.stopped?.kind, replay.stopped?.n], ["masked", 5]);
  assert.match(replay.stopped!.why, /Ask the user to type it in your tab, then replay from step 6/);
  await b.closeTab(tab);
});

test("recording: nothing is heard once it's stopped, a discarded one saves nothing, and closing the tab ends it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/app");
  await rec.startRecording(tab);
  await click(tab, 100, 60);
  await steps(2);
  assert.equal(await rec.stopRecording(tab, { discard: true }), null);
  await assert.rejects(rec.stopRecording(tab), (e: any) => e.status === 409);

  // A second recording on the same page hears each thing once (the page's recorder isn't doubled).
  await recordSaveFails(tab);
  assert.deepEqual(loadReport(plain)!.steps.map((s) => s.kind), ["navigate", "click", "type", "click"]);

  await rec.startRecording(tab);
  await b.closeTab(tab);
  assert.equal(rec.recordingNow(), undefined);
  assert.equal(b.browserState().recording, undefined);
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
