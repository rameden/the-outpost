// Bug reports on disk: one folder each under camp/bugreports, self-contained, listed newest first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { BugReport } from "../shared/bugreport.ts";

enterSandbox("bugreports");
const { listReports, loadReport, newReportId, removeReport, reportShot, roomForReport, saveReport, sweepReports, MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS, REPORTS_DIR } = await import("./bugreports.store.ts");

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
  assert.deepEqual(readdirSync(join(REPORTS_DIR, "br-aaaaaaa1")).sort(), ["report.json", "shots", "summary.json"]);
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

// ---- written whole, swept, summarised, limited ----

const DAY = 24 * 60 * 60 * 1000;
const aged = (path: string, ms: number) => { const t = new Date(Date.now() - ms); utimesSync(path, t, t); };
const folders = () => readdirSync(REPORTS_DIR).sort();

test("a report that couldn't be written leaves nothing behind: no folder with pictures and no report", () => {
  rmSync(REPORTS_DIR, { recursive: true, force: true });
  // Its pictures are written, and then the report itself can't be (as when the disk fills).
  const broken = { ...report("br-bbbbbbb1", "2026-12-01T10:00:00.000Z"), userAgent: 10n as unknown as string };
  assert.throws(() => saveReport(broken, new Map([["1.jpg", Buffer.from("one")]])), TypeError);
  assert.deepEqual(folders(), [], "neither the report's folder nor the one it was being written in");
  assert.deepEqual(listReports(), []);
  // The same id can be saved once whatever was wrong is put right, and not saved over once it's there.
  const kept = saveReport(report("br-bbbbbbb1", "2026-12-01T10:00:00.000Z"), new Map([["1.jpg", Buffer.from("one")]]));
  assert.deepEqual([kept.id, kept.steps, kept.errors, kept.failed], ["br-bbbbbbb1", 1, 1, 1], "saving answers the report's line of the list");
  assert.deepEqual(folders(), ["br-bbbbbbb1"]);
  assert.throws(() => saveReport(report("br-bbbbbbb1", "2026-12-02T10:00:00.000Z"), new Map()), (e: any) => e.status === 409);
  assert.equal(loadReport("br-bbbbbbb1")?.created, "2026-12-01T10:00:00.000Z");
});

test("what a crash left half-written is swept, once it's old enough not to be a save under way", () => {
  // As a crash between the pictures and the report used to leave it, and as one leaves it now.
  for (const name of ["br-ccccccc1", "br-ccccccc2", ".new-br-ccccccc3", ".new-br-ccccccc4"]) {
    mkdirSync(join(REPORTS_DIR, name, "shots"), { recursive: true });
    writeFileSync(join(REPORTS_DIR, name, "shots", "1.jpg"), "left behind");
  }
  for (const name of ["br-ccccccc1", ".new-br-ccccccc3"]) aged(join(REPORTS_DIR, name), 60 * 60_000);
  // A report whose file can't be read isn't a half-written one: it's left for you to look at.
  mkdirSync(join(REPORTS_DIR, "br-ccccccc5"));
  writeFileSync(join(REPORTS_DIR, "br-ccccccc5", "report.json"), "{ not json");
  aged(join(REPORTS_DIR, "br-ccccccc5"), 60 * 60_000);
  writeFileSync(join(REPORTS_DIR, "notes.txt"), "not the store's");

  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1"], "none of them is listed");
  assert.deepEqual(sweepReports(), { unfinished: 2, old: 0 });
  assert.deepEqual(folders(), [".new-br-ccccccc4", "br-bbbbbbb1", "br-ccccccc2", "br-ccccccc5", "notes.txt"], "the old ones went; the ones that may be being written now, and everything else, stayed");
  assert.deepEqual(sweepReports(Date.now() + 60 * 60_000), { unfinished: 2, old: 0 });
  assert.deepEqual(folders(), ["br-bbbbbbb1", "br-ccccccc5", "notes.txt"]);
  rmSync(join(REPORTS_DIR, "br-ccccccc5"), { recursive: true });
  rmSync(join(REPORTS_DIR, "notes.txt"));
});

test("the list is read from each report's summary, not its report.json, and a report from before summaries gets one", () => {
  const big = report("br-ddddddd1", "2026-12-02T10:00:00.000Z", { from: { via: "link", at: "2026-12-02T10:00:00.000Z" } });
  saveReport(big, new Map());
  const path = (id: string, name: string) => join(REPORTS_DIR, id, name);
  const summary = JSON.parse(readFileSync(path("br-ddddddd1", "summary.json"), "utf8"));
  assert.deepEqual({ ...summary, kept: "", bytes: 0 }, { id: "br-ddddddd1", title: "Report br-ddddddd1", created: "2026-12-02T10:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 1, failed: 1, from: "link", version: 1, kept: "", bytes: 0 });
  assert.ok(summary.bytes > 0 && Date.now() - Date.parse(summary.kept) < 60_000);
  assert.deepEqual(listReports()[0], { id: "br-ddddddd1", title: "Report br-ddddddd1", created: "2026-12-02T10:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 1, failed: 1, from: "link" }, "what the list gives is the summary's own fields and no more");
  // Listing doesn't open report.json: one too broken to parse is still listed from its summary (and opening it says it's gone).
  writeFileSync(path("br-ddddddd1", "report.json"), "{ not json");
  assert.deepEqual(listReports().map((r) => r.id), ["br-ddddddd1", "br-bbbbbbb1"]);
  assert.equal(loadReport("br-ddddddd1"), undefined);
  writeFileSync(path("br-ddddddd1", "report.json"), JSON.stringify(big));
  // A report saved before summaries were kept: listed all the same, and given one.
  rmSync(path("br-bbbbbbb1", "summary.json"));
  assert.deepEqual(listReports().map((r) => [r.id, r.steps, r.errors, r.failed]), [["br-ddddddd1", 1, 1, 1], ["br-bbbbbbb1", 1, 1, 1]]);
  const made = JSON.parse(readFileSync(path("br-bbbbbbb1", "summary.json"), "utf8"));
  assert.deepEqual([made.id, made.version, made.bytes > 3], ["br-bbbbbbb1", 1, true]);
  // A summary that isn't this report's (copied in, or cut short) isn't believed: it's made again.
  writeFileSync(path("br-bbbbbbb1", "summary.json"), JSON.stringify({ ...made, id: "br-ddddddd1", title: "Someone else's" }));
  assert.equal(listReports().find((r) => r.id === "br-bbbbbbb1")?.title, "Report br-bbbbbbb1");
  // A report that's gone isn't listed for its summary's sake.
  rmSync(path("br-ddddddd1", "report.json"));
  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1"]);
  rmSync(join(REPORTS_DIR, "br-ddddddd1"), { recursive: true });
});

test("reports are kept for a time and up to a size: an old one is swept, and past the size a new one waits for room", () => {
  assert.deepEqual([MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS], [200, 1024 * 1024 * 1024, 90]);
  saveReport(report("br-eeeeeee1", "2020-01-01T10:00:00.000Z"), new Map([["1.jpg", Buffer.alloc(5000)]]));
  // Age is counted from when it was saved here, not from the date the report gives itself (an imported one says what it likes).
  assert.deepEqual(sweepReports(Date.now() + 89 * DAY), { unfinished: 0, old: 0 });
  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1", "br-eeeeeee1"]);

  // Size: everything kept, pictures and all.
  const limits = { count: 200, bytes: 6000, days: 90 };
  assert.throws(() => roomForReport(limits), (e: any) => e.status === 409 && /take up/.test(e.message) && /delete some/.test(e.message));
  assert.throws(() => saveReport(report("br-eeeeeee2", "2026-12-03T10:00:00.000Z"), new Map(), limits), (e: any) => e.status === 409);
  assert.equal(existsSync(join(REPORTS_DIR, "br-eeeeeee2")), false);
  assert.throws(() => roomForReport({ count: 2, bytes: 1e9, days: 90 }), (e: any) => e.status === 409 && /already 2 bug reports/.test(e.message));
  roomForReport();
  // Nothing is thrown away to make room: deleting one is what makes it.
  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1", "br-eeeeeee1"]);
  removeReport("br-eeeeeee1");
  saveReport(report("br-eeeeeee2", "2026-12-03T10:00:00.000Z"), new Map(), limits);

  assert.deepEqual(sweepReports(Date.now() + 91 * DAY), { unfinished: 0, old: 2 });
  assert.deepEqual(folders(), []);
});
