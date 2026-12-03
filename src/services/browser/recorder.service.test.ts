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
const server = { fixed: false, renamed: false, removed: false, posted: [] as string[], paid: [] as string[] };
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
  if (req.url === "/api/pay") {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { server.paid.push(body); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
    return;
  }
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  // A page that sends whoever opens it on to the app at another host (the same machine, by its other name).
  if (req.url === "/hop") { res.writeHead(302, { location: `http://localhost:${(site.address() as { port: number }).port}/app` }); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url === "/pay" ? PAY : page(req.url!.includes("pw")));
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

test("recording: a card number typed before Record was pressed was never heard, and still no picture is kept while its field shows it", { skip: NO_CHROME, timeout: 90_000 }, async (t) => {
  const tab = await freshTab(t, "/pay");
  await click(tab, 100, 120); // the card's field
  await b.inputTab(tab, { kind: "text", text: "4242424242424242" });
  await rec.startRecording(tab);
  const did = async (n: number) => { await steps(n); await new Promise((r) => setTimeout(r, rec.SHOT_AFTER_MS + 300)); };
  await did(1);
  await click(tab, 370, 60); await did(2); // Show, which has nothing to do with the card
  // The page draws the field again somewhere else (its css path is another now), still saying what it is.
  const { send } = await b.tabDriver(tab);
  await send("Runtime.evaluate", { expression: `(() => { const c = document.getElementById("card"); c.removeAttribute("id"); const d = document.createElement("div"); d.appendChild(c); document.body.appendChild(d); })()` });
  await click(tab, 370, 60); await did(3);
  await send("Runtime.evaluate", { expression: `document.querySelector("[autocomplete=cc-number]").value = ""` });
  await click(tab, 370, 60); await did(4); // emptied: there's nothing to see
  const made = await rec.stopRecording(tab, { title: "Card first" });
  const r = loadReport(made!.id)!;
  assert.deepEqual(r.steps.map((s) => [s.kind, !!s.shot]), [["navigate", false], ["click", false], ["click", false], ["click", true]]);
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
