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
const { applyCut, checkCut, crewCopy, cutFor, cutLine, cutShot, draftWithCut, keptCutOf, mayReplace } = await import("./reportcut.service.ts");
const { allOut, covers, leavingOf, leavingText, noCut } = await import("../../shared/reportcut.ts");
const { playwrightSpec: playwrightOf, reportText, ticketDraftOf } = await import("./bugreport.service.ts");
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

test("a cut kept with the report is read back checked; one that can't be read or doesn't fit is broken, and the crew's reading then withholds all it could", () => {
  assert.equal(keptCutOf(report), undefined, "none kept");
  assert.equal(crewCopy(report).report, report, "with none kept, the crew reads the report as it is");
  const cut = cutFor(report, { console: [1] });
  keepCut(report.id, cut);
  assert.deepEqual(keptCutOf(report), cut);
  assert.ok(!reportText(crewCopy(report).report).includes("quota-BBB"));
  keepCut(report.id, { console: [7] });
  assert.equal(keptCutOf(report), "broken");
  const withheld = crewCopy(report);
  assert.match(withheld.said!, /can't be read, so everything that could be left out .* is withheld/);
  const text = reportText(withheld.report);
  for (const s of ["seat-token-AAA", "quota-BBB", "body-CCC", "answer-DDD", "secret-path-EEE", "It saves", "Nothing happens"]) assert.ok(!text.includes(s), `${s} is withheld`);
  assert.deepEqual([withheld.report.steps.map((s) => s.shot ?? null), withheld.report.endShot ?? null], [[null, null, null], null], "and every picture");
  keepCut(report.id, null);
  assert.equal(keptCutOf(report), undefined);
});

test("one cut per report: a later draft may add to the kept one, but putting anything back, or not keeping it, needs saying so", () => {
  const kept = cutFor(report, { console: [0], bodies: [0], boxes: { "1.jpg": [{ x: 0, y: 0, w: 40, h: 20 }] } });
  keepCut(report.id, kept);
  const may = (raw: object, keep = true, replace = false) => { try { mayReplace(report, cutFor(report, raw), keep, replace); return "yes"; } catch (e) { return (e as { status: number }).status; } };
  assert.equal(may({ console: [0, 1], bodies: [0], boxes: { "1.jpg": [{ x: 0, y: 0, w: 40, h: 20 }, { x: 60, y: 0, w: 10, h: 10 }] } }), "yes", "adding");
  assert.equal(may({ console: [0], requests: [0], boxes: { "1.jpg": [{ x: 0, y: 0, w: 50, h: 30 }] } }), "yes", "a body is still out when its request is; a bigger box covers a smaller");
  assert.equal(may({ console: [0], bodies: [0], shots: ["1.jpg"] }), "yes", "a picture left out keeps its boxes' parts out");
  assert.equal(may({ console: [0], bodies: [0] }), 409, "a box taken away");
  assert.equal(may({ bodies: [0], boxes: kept.boxes }), 409, "a console line put back");
  assert.equal(may({ console: [0], bodies: [0], boxes: kept.boxes }, false), 409, "not kept any more");
  assert.equal(may({}, false, true), "yes", "unless the user chose to");
  keepCut(report.id, { requests: [99] });
  assert.equal(may({ console: [0, 1], bodies: [0], boxes: kept.boxes }), 409, "a kept cut that can't be read is replaced only by starting over");
  assert.equal(may({}, true, true), "yes");
  keepCut(report.id, null);
  assert.equal(covers(noCut(), noCut()), true);
});

test("typed text, a note, what was said and a console line's stack can be left out too, and then aren't in the ticket or the crew's reading", () => {
  const r: BugReport = { ...report, steps: [...report.steps,
    { n: 4, at: 1000, url: `${at}?session=tok-QQQ`, kind: "type", target: { tag: "input", role: "textbox", name: "Card holder", css: "#holder" }, text: "ADA-LOVELACE-TTT" },
    { n: 5, at: 1100, url: at, kind: "note", text: "my phone 0777-NNN", wrong: true },
    { n: 6, at: 1200, url: at, kind: "note", text: "aside-MMM" }],
    console: [...report.console, { at: 1300, level: "error", text: "boom", stack: "at secret-stack-SSS (app.js:1)" }] };
  const before = `${reportText(r)}\n${JSON.stringify(ticketDraftOf(r))}`;
  for (const s of ["ADA-LOVELACE-TTT", "0777-NNN", "aside-MMM", "It saves", "Nothing happens", "secret-stack-SSS"]) assert.ok(before.includes(s), `${s} goes when nothing is left out`);
  const cut = checkCut(r, { typed: [3], notes: [4, 5], said: ["expected", "actual"], stacks: [2] }, size);
  const out = applyCut(r, cut);
  const after = `${reportText(out)}\n${JSON.stringify(draftWithCut(r, cut, true))}\n${playwrightOf(out)}`;
  for (const s of ["ADA-LOVELACE-TTT", "0777-NNN", "aside-MMM", "It saves", "Nothing happens", "secret-stack-SSS"]) assert.ok(!after.includes(s), `${s} is left out`);
  assert.match(after, /Type into textbox \\"Card holder\\" \(what was typed is left out\)/);
  assert.match(after, /BUG_REPORT_SECRET_2 \?\? ""\); \/\/ left out of the report/, "the test doesn't type an empty string in its place");
  assert.equal((out.steps.find((s) => s.n === 4) as { left?: true }).left, true);
  const refused = (raw: object, why: RegExp) => assert.throws(() => checkCut(r, raw, size), why);
  refused({ typed: [1] }, /step 2 has nothing typed to leave out/); // (the masked one)
  refused({ typed: [0] }, /step 1 has nothing typed/);
  refused({ notes: [3] }, /step 4 isn't a note/);
  refused({ said: ["title"] }, /no "title" to leave out/);
  refused({ said: ["actual", "actual"] }, /twice/);
  refused({ stacks: [0] }, /console line 0 has no stack/);
});

test("everything the ticket and the crew's reading (the report's text and its Playwright test) would carry is in the preview: every string of the report found in either, and every picture", () => {
  const r: BugReport = { ...report, title: "Saving the guest list fails",
    start: { url: `${at}?invite=start-tok-111`, title: "App" }, end: { url: `${at}/done?k=end-tok-222`, title: "Done" },
    from: { via: "link", at: "2026-12-03T09:00:00.000Z", name: "the save bug link" },
    steps: [...report.steps,
      { n: 4, at: 1000, url: `${at}/form?session=page-tok-333`, kind: "type", target: { tag: "input", role: "textbox", name: "Card holder", css: "#holder" }, text: "ADA-LOVELACE-TTT", shot: "4.jpg" },
      { n: 5, at: 1100, url: at, kind: "note", text: "went wrong here, phone 0777", wrong: true },
      { n: 6, at: 1200, url: at, kind: "note", text: "an aside about seat 12A" },
      { n: 7, at: 1300, url: at, kind: "navigate", to: `${at}/next?x=nav-tok-444`, how: "address" },
      { n: 8, at: 1400, url: at, kind: "select", target: { tag: "select", label: "Meal plan", css: "#meal" }, value: "veg-555", option: "Vegetarian dinner" },
      { n: 9, at: 1450, url: at, kind: "click", target: { tag: "button", role: "button", name: "Pay now", testId: "pay-btn-666", css: "#pay" }, x: 1, y: 1 },
      { n: 10, at: 1460, url: at, kind: "click", target: { tag: "span", css: "div.seat:nth-of-type(3)", hosts: ["seat-picker-777", "seat-row.first"] }, x: 1, y: 1 }],
    console: [...report.console, { at: 1300, level: "error", text: "boom at checkout", source: "https://cdn.example/app.js:10", stack: "at payWith (app.js:10)\nat onClick (app.js:2)" }, { at: 5, level: "log", text: "never-leaves-log" }],
    network: [...report.network, { at: 1500, method: "GET", url: "http://localhost:5173/fine-ok", type: "Document", status: 200, responseBody: "never-leaves-body" }] };
  const skip = new Set(["kind", "how", "level", "tag", "role", "scheme", "version", "via", "css", "userAgent", "mimeType"]);
  const leaves = (v: unknown, key = ""): string[] => typeof v === "string" ? (skip.has(key) || v.length < 4 ? [] : [v]) : Array.isArray(v) ? v.flatMap((x) => leaves(x, key)) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => leaves(x, k)) : [];
  const flat = (t: string) => t.replace(/\s+/g, " ");
  for (const [raw, keep] of [[{}, true], [{ requests: [1], console: [0], typed: [3], notes: [5], said: ["expected"], shots: ["3.jpg"] }, true], [{ bodies: [0], stacks: [2], notes: [4], said: ["actual"] }, false]] as const) {
    const cut = checkCut(r, raw, size);
    // (The crew's reading is bug_report's text and bug_report_test's: both are made from the same copy.)
    const ticket = draftWithCut(r, cut, keep), read = keep ? applyCut(r, cut) : r, reading = `${reportText(read)}\n${playwrightOf(read)}`;
    const out = flat(`${ticket.title}\n${ticket.criteria.join("\n")}\n${ticket.description}\n${reading}`);
    const shown = leavingText(leavingOf(r, cut, keep)).map(flat);
    for (const leaf of leaves(r)) {
      const l = flat(leaf);
      if (out.includes(l) || out.includes(l.slice(0, 40))) assert.ok(shown.some((s) => s.includes(l)), `${JSON.stringify(leaf)} leaves (${JSON.stringify(raw)}, keep ${keep}) but the preview doesn't show it`);
    }
    for (const s of ["never-leaves-log", "never-leaves-body"]) assert.ok(!out.includes(s), "(what fails is all that goes)");
    const pictures = leavingOf(r, cut, keep).pictures;
    for (const name of [...applyCut(keep ? r : r, keep ? cut : noCut()).steps.flatMap((s) => (s.shot ? [s.shot] : [])), ...(r.endShot && !(keep && cut.shots.includes(r.endShot)) ? [r.endShot] : [])])
      assert.ok(pictures.some((p) => p.name === name && p.goes.crew), `${name} can be handed to the crew, and the preview says so`);
  }
  // Left out and kept: marked out, going nowhere.
  const l = leavingOf(r, checkCut(r, { requests: [0], typed: [3], said: ["actual"], shots: ["1.jpg"] }, size), true);
  assert.deepEqual([l.requests[0].goes, l.steps[3].typed!.goes, l.said.find((s) => s.which === "actual")!.goes, l.pictures[0].goes], Array(4).fill({ ticket: false, crew: false }));
  // Left out but not kept: out of the ticket, still in the crew's reading.
  const n = leavingOf(r, checkCut(r, { requests: [0], typed: [3] }, size), false);
  assert.deepEqual([n.requests[0].goes, n.steps[3].typed!.goes], [{ ticket: false, crew: true }, { ticket: false, crew: true }]);
  assert.equal(allOut(r).typed.length, 1);
});


test("the ticket's line says what was left out, and whether the crew's reading leaves out the same", () => {
  const cut = checkCut(report, { shots: ["1.jpg"], boxes: { "3.jpg": [{ x: 0, y: 0, w: 5, h: 5 }] } }, size);
  assert.equal(cutLine(cut, false), "", "pictures aren't in a ticket");
  assert.equal(cutLine(cut, true), "_Left out when this was drafted from the report: 1 picture, parts of 1 picture. Reading the report with `bug_report` leaves out the same._");
  assert.equal(cutLine(checkCut(report, {}, size), true), "");
});
