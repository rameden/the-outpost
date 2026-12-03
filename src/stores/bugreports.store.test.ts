// Bug reports on disk: one folder each under camp/bugreports, self-contained, listed newest first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { BugReport } from "../shared/bugreport.ts";

enterSandbox("bugreports");
const { listReports, loadReport, newReportId, removeReport, reportShot, saveReport, REPORTS_DIR } = await import("./bugreports.store.ts");

const report = (id: string, created: string, over: Partial<BugReport> = {}): BugReport => ({
  version: 1, id, title: `Report ${id}`, created, duration: 1000, start: { url: "http://localhost:5173/", title: "App" }, end: { url: "http://localhost:5173/", title: "App" },
  viewport: { width: 1280, height: 800, scale: 1 }, scheme: "auto", userAgent: "Chrome",
  steps: [{ n: 1, at: 0, url: "http://localhost:5173/", kind: "navigate", to: "http://localhost:5173/", how: "start", shot: "1.jpg" }],
  console: [{ at: 5, level: "error", text: "boom" }, { at: 6, level: "log", text: "fine" }],
  network: [{ at: 1, method: "GET", url: "http://localhost:5173/x", type: "Fetch", status: 404 }, { at: 2, method: "GET", url: "http://localhost:5173/", type: "Document", status: 200 }],
  ...over,
});

test("ids are br- and eight letters or digits", () => {
  for (let i = 0; i < 50; i++) assert.match(newReportId(), /^br-[a-z0-9]{8}$/);
});

test("a report is saved as a folder of its own, read back as saved, and listed newest first with what went wrong counted", () => {
  assert.deepEqual(listReports(), []);
  saveReport(report("br-aaaaaaa1", "2026-12-01T10:00:00.000Z", { endShot: "end.jpg" }), new Map([["1.jpg", Buffer.from("one")], ["end.jpg", Buffer.from("end")], ["../evil.jpg", Buffer.from("no")], ["2.jpg", Buffer.from("of a step that names no picture")]]));
  saveReport(report("br-aaaaaaa2", "2026-12-02T10:00:00.000Z"), new Map());
  assert.deepEqual(readdirSync(join(REPORTS_DIR, "br-aaaaaaa1")).sort(), ["report.json", "shots"]);
  assert.deepEqual(readdirSync(join(REPORTS_DIR, "br-aaaaaaa1", "shots")).sort(), ["1.jpg", "end.jpg"], "only the pictures the report names are written");
  assert.deepEqual(loadReport("br-aaaaaaa1"), report("br-aaaaaaa1", "2026-12-01T10:00:00.000Z", { endShot: "end.jpg" }));
  assert.deepEqual(listReports().map((r) => [r.id, r.steps, r.errors, r.failed]), [["br-aaaaaaa2", 1, 1, 1], ["br-aaaaaaa1", 1, 1, 1]]);
  assert.ok(!readFileSync(join(REPORTS_DIR, "br-aaaaaaa1", "report.json"), "utf8").includes(process.cwd()), "nothing in it names this machine's folders");
});

test("pictures are served by name only, and nothing outside a report's folder", () => {
  assert.equal(reportShot("br-aaaaaaa1", "1.jpg")?.toString(), "one");
  assert.equal(reportShot("br-aaaaaaa1", "end.jpg")?.toString(), "end");
  for (const [id, name] of [["br-aaaaaaa1", "../report.json"], ["br-aaaaaaa1", "2.jpg"], ["../x", "1.jpg"], ["br-aaaaaaa1", "1.png"]]) assert.equal(reportShot(id, name), undefined);
});

test("a report from a newer Outpost is refused rather than half-read, and one that isn't a report isn't there", () => {
  saveReport(report("br-aaaaaaa3", "2026-12-03T10:00:00.000Z", { version: 2 }), new Map());
  assert.throws(() => loadReport("br-aaaaaaa3"), (e: any) => e.status === 409 && /newer Outpost/.test(e.message));
  assert.deepEqual(listReports().map((r) => r.id), ["br-aaaaaaa2", "br-aaaaaaa1"], "and it isn't listed");
  writeFileSync(join(REPORTS_DIR, "br-aaaaaaa2", "report.json"), '{"id":"br-aaaaaaa2"}');
  assert.equal(loadReport("br-aaaaaaa2"), undefined);
  assert.equal(loadReport("../../etc"), undefined);
});

test("removing a report removes its folder", () => {
  assert.equal(removeReport("br-aaaaaaa1"), true);
  assert.equal(existsSync(join(REPORTS_DIR, "br-aaaaaaa1")), false);
  assert.equal(removeReport("br-aaaaaaa1"), false);
  assert.equal(removeReport("../bugreports"), false);
});
