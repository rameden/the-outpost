// What you leave out of what's made from a report: checked against the report, applied before a
// ticket is drafted and before the crew reads it, and never able to put back what the report
// itself left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import type { BugReport } from "../../shared/bugreport.ts";

enterSandbox("reportcut");
const { saveReport, keepCut } = await import("../../stores/bugreports.store.ts");
const { applyCut, checkCut, cutFor, cutLine, cutShot, draftWithCut, keptCutOf } = await import("./reportcut.service.ts");
const { reportText, ticketDraftOf } = await import("./bugreport.service.ts");
const { Refusal } = await import("../../utils/http.ts");

const at = "http://localhost:5173/app";
const picture = readFileSync(join(REPO, "tests", "fixtures", "jpeg", "shot-420.jpg")); // 100×70
const report: BugReport = {
  version: 1, id: "br-cut00001", title: "Save does nothing", created: "2026-12-02T15:04:00.000Z", duration: 5000,
  start: { url: at, title: "App" }, end: { url: at, title: "App" }, viewport: { width: 100, height: 70, scale: 1 }, scheme: "auto", userAgent: "Chrome",
  expected: "It saves", actual: "Nothing happens",
  steps: [
    { n: 1, at: 0, url: at, kind: "navigate", to: at, how: "start", shot: "1.jpg" },
    { n: 2, at: 500, url: at, kind: "type", target: { tag: "input", role: "textbox", name: "Passcode", css: "#pass" }, text: "", masked: true }, // (masked: no picture)
    { n: 3, at: 900, url: at, kind: "click", target: { tag: "button", role: "button", name: "Save", css: "#save" }, x: 1, y: 1, shot: "3.jpg" },
  ],
  console: [
    { at: 950, level: "error", text: "TypeError: seat-token-AAA is undefined" },
    { at: 960, level: "error", text: "Save failed: quota-BBB" },
  ],
  network: [
    { at: 1000, method: "POST", url: "http://localhost:5173/api/save", type: "Fetch", status: 500, requestBody: '{"card":"body-CCC"}', responseBody: '{"error":"answer-DDD"}' },
    { at: 1100, method: "GET", url: "http://localhost:5173/api/secret-path-EEE", type: "Fetch", status: 404 },
  ],
  endShot: "end.jpg",
};
saveReport(report, new Map([["1.jpg", picture], ["3.jpg", picture], ["end.jpg", picture]]));
const size = () => ({ width: 100, height: 70 });
// What the crew's model reads of the report, and what goes into the ticket.
const both = (r: BugReport) => `${reportText(r)}\n${JSON.stringify(ticketDraftOf(r))}`;

test("with nothing left out, everything the report has goes, as before", () => {
  const all = both(applyCut(report, checkCut(report, {}, size)));
  for (const s of ["seat-token-AAA", "quota-BBB", "body-CCC", "answer-DDD", "secret-path-EEE"]) assert.ok(all.includes(s), s);
  assert.deepEqual(applyCut(report, checkCut(report, {}, size)), report);
});

test("a request, a body, a console line left out isn't in the ticket's draft or in what the crew reads", () => {
  const cut = checkCut(report, { requests: [1], bodies: [0], console: [0] }, size);
  const out = both(applyCut(report, cut));
  for (const gone of ["seat-token-AAA", "body-CCC", "answer-DDD", "secret-path-EEE"]) assert.ok(!out.includes(gone), `${gone} is left out`);
  assert.ok(out.includes("quota-BBB") && out.includes("/api/save"), "the rest is there: the request whose body went is still named");
  const draft = draftWithCut(report, cut, false);
  for (const gone of ["seat-token-AAA", "body-CCC", "answer-DDD", "secret-path-EEE"]) assert.ok(!JSON.stringify(draft).includes(gone), gone);
  assert.match(draft.description, /_Left out when this was drafted from the report: 1 request, 1 request's body, 1 console line\. The report itself still has them, and `bug_report` reads it whole\._$/);
});

test("a picture left out isn't on the report the crew reads, and isn't handed on", () => {
  const cut = checkCut(report, { shots: ["3.jpg", "end.jpg"] }, size);
  const r = applyCut(report, cut);
  assert.deepEqual([r.steps.map((s) => s.shot ?? null), r.endShot ?? null], [["1.jpg", null, null], null]);
  assert.equal(cutShot(cut, "3.jpg", picture), null);
  assert.equal(cutShot(cut, "1.jpg", picture), picture, "one not left out goes as it is");
});

test("a box on a picture is blocked out in the picture that's handed on; the stored one isn't changed", () => {
  const cut = cutFor(report, { boxes: { "1.jpg": [{ x: 0, y: 0, w: 40, h: 20 }, { x: 60, y: 50, w: 40, h: 20 }] } });
  const before = Buffer.from(picture);
  const out = cutShot(cut, "1.jpg", picture)!;
  assert.notDeepEqual(out, picture);
  assert.deepEqual(picture, before);
  assert.deepEqual(readFileSync(join("camp", "bugreports", report.id, "shots", "1.jpg")), before, "nor the file");
});

test("applying a cut changes nothing in the report it's applied to, and can't put back what the report left out", () => {
  const before = structuredClone(report);
  const r = applyCut(report, checkCut(report, { requests: [0, 1], console: [1], shots: ["1.jpg"] }, size));
  assert.deepEqual(report, before);
  assert.deepEqual(r.steps[1], report.steps[1], "the masked step is as masked as it was");
  assert.ok(JSON.stringify(r).length < JSON.stringify(report).length);
  // There's no picture of the masked step to put back, and nothing to name that would un-mask it.
  assert.throws(() => checkCut(report, { shots: ["2.jpg"] }, size), /"2\.jpg" isn't one of its pictures/);
  assert.throws(() => checkCut(report, { boxes: { "2.jpg": [{ x: 0, y: 0, w: 1, h: 1 }] } }, size), /isn't one of its pictures/);
  for (const k of ["steps", "unmask", "masked", "text", "include"]) assert.throws(() => checkCut(report, { [k]: [1] }, size), /isn't something that can be left out/, k);
});

test("a cut that doesn't fit the report is refused, never taken as nothing left out", () => {
  const refused = (raw: unknown, why: RegExp) => assert.throws(() => checkCut(report, raw, size), (e: unknown) => e instanceof Refusal && e.status === 400 && why.test(e.message), JSON.stringify(raw));
  refused(null, /isn't a list/);
  refused([1, 2], /isn't a list/);
  refused({ requests: [2] }, /requests names a place it doesn't have \(2\)/);
  refused({ requests: [-1] }, /place it doesn't have/);
  refused({ requests: [0.5] }, /place it doesn't have/);
  refused({ requests: ["0"] }, /place it doesn't have/);
  refused({ requests: [0, 0] }, /names 0 twice/);
  refused({ console: [2] }, /console names a place/);
  refused({ bodies: [1] }, /request 1 has no body/);
  refused({ shots: ["9.jpg"] }, /isn't one of its pictures/);
  refused({ shots: "1.jpg" }, /isn't a list/);
  refused({ shots: ["1.jpg", "1.jpg"] }, /twice/);
  refused({ boxes: { "1.jpg": [{ x: 90, y: 0, w: 11, h: 5 }] } }, /isn't inside it \(100×70\)/);
  refused({ boxes: { "1.jpg": [{ x: 0, y: 0, w: 0, h: 5 }] } }, /isn't inside it/);
  refused({ boxes: { "1.jpg": [{ x: 0, y: 0, w: 5, h: 5, color: "none" }] } }, /isn't x, y, w and h/);
  refused({ boxes: { "1.jpg": [] } }, /has no boxes/);
  refused({ boxes: { "1.jpg": Array.from({ length: 21 }, () => ({ x: 0, y: 0, w: 1, h: 1 })) } }, /more than 20 boxes/);
  refused({ shots: ["1.jpg"], boxes: { "1.jpg": [{ x: 0, y: 0, w: 1, h: 1 }] } }, /left out, so it has nothing to block out/);
  assert.throws(() => checkCut(report, { boxes: { "1.jpg": [{ x: 0, y: 0, w: 1, h: 1 }] } }, () => null), /isn't there/);
});

test("a picture whose parts can't be blocked out is refused when the cut is made, with a way round it", async () => {
  const prog = readFileSync(join(REPO, "tests", "fixtures", "jpeg", "shot-progressive.jpg"));
  saveReport({ ...report, id: "br-cut00002" }, new Map([["1.jpg", prog], ["3.jpg", picture], ["end.jpg", picture]]));
  const r = { ...report, id: "br-cut00002" };
  assert.throws(() => cutFor(r, { boxes: { "1.jpg": [{ x: 0, y: 0, w: 8, h: 8 }] } }), /Step 1's picture can't have parts blocked out here \(.*progressive.*\): leave it out instead\./);
  assert.deepEqual(cutFor(r, { shots: ["1.jpg"] }).shots, ["1.jpg"]);
});

test("a cut kept with the report is read back checked; one that can't be read or doesn't fit refuses the report", () => {
  assert.equal(keptCutOf(report), undefined, "none kept");
  const cut = cutFor(report, { console: [1] });
  keepCut(report.id, cut);
  assert.deepEqual(keptCutOf(report), cut);
  keepCut(report.id, { console: [7] });
  assert.throws(() => keptCutOf(report), /doesn't fit it/);
  keepCut(report.id, null);
  assert.equal(keptCutOf(report), undefined);
});

test("the ticket's line says what was left out, and whether the crew's reading leaves out the same", () => {
  const cut = checkCut(report, { shots: ["1.jpg"], boxes: { "3.jpg": [{ x: 0, y: 0, w: 5, h: 5 }] } }, size);
  assert.equal(cutLine(cut, false), "", "pictures aren't in a ticket");
  assert.equal(cutLine(cut, true), "_Left out when this was drafted from the report: 1 picture, parts of 1 picture. Reading the report with `bug_report` leaves out the same._");
  assert.equal(cutLine(checkCut(report, {}, size), true), "");
});
