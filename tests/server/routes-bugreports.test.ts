// Bug reports through the server's own routes, with a real Chrome and a little page served by this
// test: record, stop into a report, list it, read it and its pictures, draft a ticket from it,
// file that ticket, and delete the report. (Skipped where no Chrome is installed; the refusals
// that need none are pinned either way.)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../helpers/sandbox.ts";
import { pins, startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-bugreports");
const s = await startRouteServer(camp);
const { findChrome } = await import("../../src/services/browser/chrome.service.ts");
const NO_CHROME = "path" in findChrome() ? false : "no Chrome on this machine";

const site = http.createServer((req, res) => {
  if (req.url === "/api/add") { res.writeHead(500, { "content-type": "application/json" }); return res.end('{"error":"no seats"}'); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Guests</title><body style="margin:0">
<button data-testid="add" style="position:absolute;left:0;top:0;width:200px;height:80px" onclick="fetch('/api/add',{method:'POST',body:'{}'}).then(r=>r.ok||console.error('Add failed with '+r.status))">Add guest</button>`);
});
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
after(() => { site.close(); site.closeAllConnections(); });

async function until<T>(what: string, check: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waited for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("bug reports: what's turned down before anything is recorded", async () => {
  await pins(s, [
    ["GET", "/api/browser/reports", null, 200, ["reports"]],
    ["GET", "/api/browser/report?id=br-nope0000", null, 404, ["error"]],
    ["GET", "/api/browser/report/shot?id=br-nope0000&name=1.jpg", null, 404, ["error"]],
    ["POST", "/api/browser/report/draft", { id: "../../etc", cut: {}, keep: false }, 404, ["error"]],
    ["POST", "/api/browser/report/remove", { id: "br-nope0000" }, 200, ["reports"]],
    ["POST", "/api/browser/record/start", { tab: "nope" }, 404, ["error"]],
    ["POST", "/api/browser/record/note", { tab: "nope", text: "x" }, 409, ["error"]],
    ["POST", "/api/browser/record/stop", { tab: "nope" }, 409, ["error"]],
  ]);
});

test("bug reports: a ticket is drafted only with what to leave out, checked against the report, and that can be kept with it", async () => {
  const { readFileSync, existsSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { REPO } = await import("../helpers/sandbox.ts");
  const { saveReport } = await import("../../src/stores/bugreports.store.ts");
  const at = "http://localhost:5173/app";
  const picture = readFileSync(join(REPO, "tests", "fixtures", "jpeg", "shot-420.jpg"));
  const id = "br-r0utecut";
  saveReport({
    version: 1, id, title: "Save does nothing", created: "2026-12-02T15:04:00.000Z", duration: 5000, start: { url: at, title: "App" }, end: { url: at, title: "App" },
    viewport: { width: 100, height: 70, scale: 1 }, scheme: "auto", userAgent: "Chrome",
    steps: [{ n: 1, at: 0, url: at, kind: "navigate", to: at, how: "start", shot: "1.jpg" }],
    console: [{ at: 10, level: "error", text: "token-AAA is undefined" }],
    network: [{ at: 20, method: "POST", url: `${at}/save`, type: "Fetch", status: 500, responseBody: "answer-DDD" }],
  }, new Map([["1.jpg", picture]]));
  const draft = (body: object) => s.post("/api/browser/report/draft", { id, ...body });
  await pins(s, [
    ["POST", "/api/browser/report/draft", { id }, 400, ["error"]],
    ["POST", "/api/browser/report/draft", { id, cut: {} }, 400, ["error"]],
    ["POST", "/api/browser/report/draft", { id, cut: { console: [1] }, keep: false }, 400, ["error"]],
    ["POST", "/api/browser/report/draft", { id, cut: { boxes: { "1.jpg": [{ x: 0, y: 0, w: 101, h: 1 }] } }, keep: false }, 400, ["error"]],
    ["POST", "/api/browser/report/draft", { id, cut: { shots: ["2.jpg"] }, keep: false }, 400, ["error"]],
  ]);
  assert.match((await draft({ cut: { console: [1] }, keep: false })).json.error, /console names a place it doesn't have \(1\)/);

  const all = await draft({ cut: {}, keep: false });
  assert.ok(all.json.draft.description.includes("token-AAA") && all.json.draft.description.includes("answer-DDD"));
  const cut = { console: [0], bodies: [0], boxes: { "1.jpg": [{ x: 0, y: 0, w: 20, h: 20 }] } };
  const made = await draft({ cut, keep: true });
  assert.deepEqual([made.status, made.json.kept], [200, true]);
  for (const gone of ["token-AAA", "answer-DDD"]) assert.ok(!made.json.draft.description.includes(gone), gone);
  assert.match(made.json.draft.description, /Reading the report with `bug_report` leaves out the same\._$/);
  const opened = (await s.get(`/api/browser/report?id=${id}`)).json;
  assert.deepEqual(opened.cut, { shots: [], requests: [], bodies: [0], console: [0], stacks: [], typed: [], notes: [], said: [], boxes: cut.boxes }, "kept with the report, for the next draft to start from");
  assert.equal(opened.report.console.length, 1, "the report itself isn't changed");
  assert.deepEqual(readFileSync(join("camp", "bugreports", id, "shots", "1.jpg")), picture, "nor its picture");

  // One cut per report: adding to it is free; putting something back needs saying so.
  assert.equal((await draft({ cut: { ...cut, console: [0], bodies: [0], requests: [0] }, keep: true })).status, 200, "adding to it");
  const back = await draft({ cut: {}, keep: false });
  assert.deepEqual([back.status, back.json.error], [409, "That puts back some of what tickets drafted from this report before say is left out. Say so to go ahead."]);
  assert.equal((await draft({ cut: { console: [0], requests: [0] }, keep: true })).status, 409, "a box taken away");
  assert.ok(existsSync(join("camp", "bugreports", id, "cuts.json")), "the kept one is still there");
  assert.equal((await draft({ cut: {}, keep: false, replace: true })).json.kept, false);
  assert.equal((await s.get(`/api/browser/report?id=${id}`)).json.cut, undefined, "drafting without keeping, when said so, drops the one kept");
  assert.equal(existsSync(join("camp", "bugreports", id, "cuts.json")), false);

  // One that can't be read is said to be broken, and kept until the user starts over.
  writeFileSync(join("camp", "bugreports", id, "cuts.json"), "{not json");
  assert.deepEqual(Object.keys((await s.get(`/api/browser/report?id=${id}`)).json).sort(), ["cutBroken", "report"]);
  assert.equal((await draft({ cut: { console: [0] }, keep: true })).status, 409);
  assert.equal(readFileSync(join("camp", "bugreports", id, "cuts.json"), "utf8"), "{not json");
  assert.equal((await draft({ cut: { console: [0] }, keep: true, replace: true })).json.kept, true);
  assert.deepEqual((await s.get(`/api/browser/report?id=${id}`)).json.cut.console, [0]);
  await s.post("/api/browser/report/remove", { id });
});

test("bug reports: record on a page, stop into a report, read it, draft and file a ticket from it, delete it", { skip: NO_CHROME, timeout: 120_000 }, async () => {
  const tab = (await s.post("/api/browser/open", { url: `${origin}/` })).json.tab.id as string;
  await until("the page", async () => (await s.get("/api/browser")).json.tabs.find((t: any) => t.id === tab && !t.loading && t.title === "Guests"));
  const started = await s.post("/api/browser/record/start", { tab });
  assert.deepEqual([started.status, started.json.recording.tab, started.json.recording.steps], [200, tab, 1]);
  assert.equal((await s.get("/api/browser")).json.recording.tab, tab, "the browser's state says it's recording");

  for (const type of ["down", "up"]) await s.post("/api/browser/input", { tab, input: { kind: "mouse", type, x: 50, y: 40, button: "left", modifiers: 0 } });
  await until("the click", async () => (await s.get("/api/browser")).json.recording?.steps >= 2);
  assert.equal((await s.post("/api/browser/record/note", { tab, text: "", wrong: true })).json.recording.steps, 3);
  await new Promise((r) => setTimeout(r, 800)); // (the request the click made, and its answer)
  const stopped = await s.post("/api/browser/record/stop", { tab, actual: "Adding a guest does nothing", expected: "The guest is on the list" });
  assert.equal(stopped.status, 200);
  const id = stopped.json.report.id as string;
  assert.match(id, /^br-[a-z0-9]{8}$/);
  assert.equal((await s.get("/api/browser")).json.recording, undefined);

  const listed = (await s.get("/api/browser/reports")).json.reports;
  assert.deepEqual(listed.map((r: any) => [r.id, r.title, r.steps, r.failed]), [[id, "Adding a guest does nothing", 3, 1]]);
  const report = (await s.get(`/api/browser/report?id=${id}`)).json.report;
  assert.deepEqual(report.steps.map((x: any) => x.kind), ["navigate", "click", "note"]);
  assert.deepEqual([report.steps[1].target.testId, report.steps[1].target.role, report.steps[1].target.name], ["add", "button", "Add guest"]);
  assert.ok(!JSON.stringify(report).includes(camp), "nothing in it names the outpost's folder");

  const shot = await fetch(`${s.at}/api/browser/report/shot?id=${id}&name=2.jpg&t=${s.token}`);
  assert.deepEqual([shot.status, shot.headers.get("content-type")], [200, "image/jpeg"]);
  const real = Buffer.from(await shot.arrayBuffer());
  assert.deepEqual([...real.subarray(0, 2)], [0xff, 0xd8], "a JPEG");
  // Chrome's own screenshot through the block-out: it reads, its untouched blocks come back as they were, and the box's are flat.
  const { blockOut, readBlocks, touched } = await import("../../src/utils/jpegblock.ts");
  const box = { x: 0, y: 0, w: 200, h: 80 }; // (the button)
  const was = readBlocks(real), now = readBlocks(blockOut(real, [box]));
  const hit = new Set(touched(was, box).map((b) => `${b.component}:${b.index}`));
  was.components.forEach((c, ci) => c.blocks.forEach((b, i) => {
    const after = now.components[ci].blocks[i];
    assert.ok(hit.has(`${ci}:${i}`) ? after.every((v) => v === 0) : after.every((v, k) => v === b[k]), `block ${ci}:${i}`);
  }));

  const draft = (await s.post("/api/browser/report/draft", { id, cut: {}, keep: true })).json.draft;
  assert.deepEqual(draft.from, { kind: "report", id, title: "Adding a guest does nothing" });
  assert.match(draft.description, /## Steps to reproduce\n1\. Open [^\n]+\n2\. Click button "Add guest"\n\n## Expected\nThe guest is on the list\n\n## Actual\nAdding a guest does nothing/);
  assert.match(draft.description, /## What failed\n- `POST \/api\/add → 500 Internal Server Error` after step 2/);
  assert.equal((await s.get("/api/tickets")).json.tickets.length, 0, "drafting files nothing");
  const filed = (await s.post("/api/tickets", { action: "create", ...draft })).json.ticket;
  assert.deepEqual([filed.from, filed.labels], [{ kind: "report", id, title: "Adding a guest does nothing" }, ["bug"]]);

  assert.deepEqual((await s.post("/api/browser/report/remove", { id })).json.reports, []);
  assert.equal((await s.get(`/api/browser/report?id=${id}`)).status, 404);
  await s.post("/api/browser/close", { tab });
});
