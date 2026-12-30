// Bug reports on disk: one folder each under camp/bugreports, self-contained, listed newest first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { BugReport } from "../shared/bugreport.ts";

enterSandbox("bugreports");
const { listReports, loadReport, newReportId, removeReport, reportShot, roomForReport, saveReport, sweepReports, FIRST_POSSIBLE, JUMP_MS, MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS, REPORTS_DIR } = await import("./bugreports.store.ts");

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
const folders = () => readdirSync(REPORTS_DIR).filter((n) => n !== ".listed.json" && n !== ".swept.json").sort(); // .listed.json: when each report was first here; .swept.json: when the sweep last ran
// A sweep so many days on, the date having really got there: the sweep before it was the day
// before, and found past its days whatever is past them now (due; on one that isn't, it's taken
// off again); and the server has been up since two days before anything here was last listed.
const swept = join(REPORTS_DIR, ".swept.json"), listedAt = join(REPORTS_DIR, ".listed.json");
const on = (days = 0) => {
  const now = Date.now() + days * DAY, before = new Date(now - DAY).toISOString();
  writeFileSync(swept, JSON.stringify({ at: before }));
  try {
    const notes = JSON.parse(readFileSync(listedAt, "utf8"));
    if (notes && typeof notes === "object" && !Array.isArray(notes)) writeFileSync(listedAt, JSON.stringify(Object.fromEntries(Object.entries(notes).map(([id, n]) => [id, typeof n === "string" ? { first: n, due: before } : { ...(n as object), due: before }]))));
  } catch { /* none yet */ }
  return { now, up: performance.now() + 2 * DAY };
};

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
  // A folder whose report.json isn't a report (it doesn't parse, or it's another report's) is in no
  // list, so nobody could find it to delete: it goes after the same wait. One just put there stays for now.
  for (const [name, text] of [["br-ccccccc5", "{ not json"], ["br-ccccccc6", JSON.stringify(report("br-zzzzzzz1", "2026-12-01T10:00:00.000Z"))], ["br-ccccccc7", "{ not json"]]) {
    mkdirSync(join(REPORTS_DIR, name));
    writeFileSync(join(REPORTS_DIR, name, "report.json"), text);
  }
  for (const name of ["br-ccccccc5", "br-ccccccc6"]) aged(join(REPORTS_DIR, name), 60 * 60_000);
  writeFileSync(join(REPORTS_DIR, "notes.txt"), "not the store's");

  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1"], "none of them is listed");
  assert.deepEqual(readdirSync(join(REPORTS_DIR, "br-ccccccc5")), ["report.json"], "and looking at one that can't be parsed leaves no copies of it behind");
  const none = { unfinished: 0, broken: 0, old: [], held: 0, open: 0 };
  assert.deepEqual(sweepReports(), { ...none, unfinished: 2, broken: 2 });
  assert.deepEqual(folders(), [".new-br-ccccccc4", "br-bbbbbbb1", "br-ccccccc2", "br-ccccccc7", "notes.txt"], "the old ones went; the ones that may be being written now, and everything else, stayed");
  assert.deepEqual(sweepReports({ now: Date.now() + 60 * 60_000 }), { ...none, unfinished: 2, broken: 1 });
  assert.deepEqual(folders(), ["br-bbbbbbb1", "notes.txt"]);
  rmSync(join(REPORTS_DIR, "notes.txt"));
});

test("the list is read from each report's summary, which is made again when the report under it changes or isn't this outpost's own", () => {
  const big = report("br-ddddddd1", "2026-12-02T10:00:00.000Z", { from: { via: "link", at: "2026-12-02T10:00:00.000Z" } });
  saveReport(big, new Map([["1.jpg", Buffer.alloc(2000)]]));
  const path = (id: string, name: string) => join(REPORTS_DIR, id, name);
  const read = (id: string) => JSON.parse(readFileSync(path(id, "summary.json"), "utf8"));
  const summary = read("br-ddddddd1");
  assert.deepEqual({ ...summary, bytes: 0, of: 0 }, { id: "br-ddddddd1", title: "Report br-ddddddd1", created: "2026-12-02T10:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 1, failed: 1, from: "link", version: 1, bytes: 0, of: 0 });
  const onDisk = (id: string) => ["report.json", "summary.json"].reduce((n, f) => n + statSync(path(id, f)).size, 0) + readdirSync(path(id, "shots")).reduce((n, f) => n + statSync(join(path(id, "shots"), f)).size, 0);
  assert.ok(summary.bytes >= onDisk("br-ddddddd1") && summary.bytes < onDisk("br-ddddddd1") + 64, "its size is the whole folder's, the summary itself included");
  assert.deepEqual(listReports()[0], { id: "br-ddddddd1", title: "Report br-ddddddd1", created: "2026-12-02T10:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 1, failed: 1, from: "link" }, "what the list gives is the summary's own fields and no more");
  // Listing doesn't open report.json while the summary is the one made from it.
  const untouched = statSync(path("br-ddddddd1", "summary.json")).mtimeMs;
  listReports(); roomForReport();
  assert.equal(statSync(path("br-ddddddd1", "summary.json")).mtimeMs, untouched);

  // The report edited under it (its title, here): the summary is made again, and the list says the new one.
  writeFileSync(path("br-ddddddd1", "report.json"), JSON.stringify({ ...big, title: "Renamed by hand" }));
  assert.equal(listReports().find((r) => r.id === "br-ddddddd1")?.title, "Renamed by hand");
  // A summary that says the folder takes up less than nothing, or less than its report.json alone, isn't believed.
  for (const bytes of [-1e12, 5, "none", null]) {
    writeFileSync(path("br-ddddddd1", "summary.json"), JSON.stringify({ ...read("br-ddddddd1"), bytes }));
    assert.throws(() => roomForReport({ count: 200, bytes: 2500, days: 90 }), (e: any) => e.status === 409 && /take up/.test(e.message), `bytes: ${bytes}`);
    assert.ok(read("br-ddddddd1").bytes >= onDisk("br-ddddddd1"));
  }
  // A picture added or taken away: counted again.
  const before = read("br-ddddddd1").bytes;
  aged(path("br-ddddddd1", "shots"), 5000);
  writeFileSync(join(path("br-ddddddd1", "shots"), "2.jpg"), Buffer.alloc(3000));
  listReports();
  assert.ok(read("br-ddddddd1").bytes >= before + 3000);

  // A folder that has just turned up brings a summary somebody else wrote: it's made again from the
  // report, whatever it says of the title and the size, and however well it's made to fit the files.
  const dir = join(REPORTS_DIR, "br-ddddddd2");
  mkdirSync(join(dir, "shots"), { recursive: true });
  writeFileSync(join(dir, "report.json"), JSON.stringify(report("br-ddddddd2", "2026-12-02T11:00:00.000Z")));
  writeFileSync(join(dir, "shots", "1.jpg"), Buffer.alloc(4000));
  const st = statSync(join(dir, "report.json"));
  writeFileSync(join(dir, "summary.json"), JSON.stringify({ id: "br-ddddddd2", title: "Not what the report says", created: "2026-12-02T11:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 0, failed: 0, version: 1,
    bytes: st.size, of: { size: st.size, mtime: Math.round(st.mtimeMs), shots: Math.round(statSync(join(dir, "shots")).mtimeMs) } }));
  assert.deepEqual(listReports().filter((r) => r.id === "br-ddddddd2").map((r) => [r.title, r.errors]), [["Report br-ddddddd2", 1]]);
  assert.ok(read("br-ddddddd2").bytes >= 4000 + st.size);

  // A report saved before summaries were kept: listed all the same, and given one.
  rmSync(path("br-bbbbbbb1", "summary.json"));
  assert.deepEqual(listReports().map((r) => [r.id, r.steps, r.errors, r.failed]), [["br-ddddddd2", 1, 1, 1], ["br-ddddddd1", 1, 1, 1], ["br-bbbbbbb1", 1, 1, 1]]);
  const made = read("br-bbbbbbb1");
  assert.deepEqual([made.id, made.version, made.bytes > 3], ["br-bbbbbbb1", 1, true]);
  // A summary that isn't this report's (copied in, or cut short) isn't believed: it's made again.
  writeFileSync(path("br-bbbbbbb1", "summary.json"), JSON.stringify({ ...made, id: "br-ddddddd1", title: "Someone else's" }));
  assert.equal(listReports().find((r) => r.id === "br-bbbbbbb1")?.title, "Report br-bbbbbbb1");

  // A report.json that stops being a report: not listed for its summary's sake, but its room is still counted.
  writeFileSync(path("br-ddddddd1", "report.json"), "{ not json");
  assert.deepEqual(listReports().map((r) => r.id), ["br-ddddddd2", "br-bbbbbbb1"]);
  assert.equal(loadReport("br-ddddddd1"), undefined);
  assert.throws(() => roomForReport({ count: 200, bytes: 9500, days: 90 }), (e: any) => e.status === 409 && /take up/.test(e.message), "a folder in no list takes up room all the same");
  // A report that's gone isn't listed for its summary's sake.
  rmSync(path("br-ddddddd2", "report.json"));
  assert.deepEqual(listReports().map((r) => r.id), ["br-bbbbbbb1"]);
  rmSync(join(REPORTS_DIR, "br-ddddddd1"), { recursive: true });
  rmSync(join(REPORTS_DIR, "br-ddddddd2"), { recursive: true });
});

test("reports are kept for a time and up to a size: an old one is swept and said, and past the size a new one waits for room", () => {
  assert.deepEqual([MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS], [200, 1024 * 1024 * 1024, 90]);
  saveReport(report("br-eeeeeee1", "2020-01-01T10:00:00.000Z"), new Map([["1.jpg", Buffer.alloc(5000)]]));
  // Age is counted from when it was first here, not from the date the report gives itself (an imported one says what it likes).
  assert.deepEqual(sweepReports(on(89)), { unfinished: 0, broken: 0, old: [], held: 0, open: 0 });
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

  // What a sweep deletes it answers, by each one's line of the list, for whoever called to say.
  const went = sweepReports(on(91));
  assert.deepEqual([went.unfinished, went.held, went.open, went.old.map((r) => [r.id, r.title]).sort()], [0, 0, 0, [["br-bbbbbbb1", "Report br-bbbbbbb1"], ["br-eeeeeee2", "Report br-eeeeeee2"]]]);
  assert.deepEqual(folders(), []);
});

test("nothing is deleted from inside a save or a listing, a report something refers to or that was just opened is held back, and a folder copied in starts its days when it arrives", () => {
  const listed = join(REPORTS_DIR, ".listed.json");
  const firstHere = (): Record<string, { first: string; read?: string }> => JSON.parse(readFileSync(listed, "utf8"));
  // (Two days and more ago: as far back as a first time can be, reports having been kept this way only since.)
  const longAgo = new Date(FIRST_POSSIBLE + 1000).toISOString();
  const day = { count: 200, bytes: 1e12, days: 1 };
  saveReport(report("br-fffffff1", "2026-12-01T10:00:00.000Z"), new Map());
  saveReport(report("br-fffffff2", "2026-12-01T11:00:00.000Z"), new Map());
  saveReport(report("br-fffffff6", "2026-12-01T09:00:00.000Z"), new Map());
  assert.deepEqual(Object.keys(firstHere()).sort(), ["br-fffffff1", "br-fffffff2", "br-fffffff6"], "when each was first here is the outpost's own note, beside the folders");
  assert.ok(Date.now() - Date.parse(firstHere()["br-fffffff1"].first) < 60_000);

  // All three have been here longer than the day these limits allow. Listing them, checking for room and saving another delete nothing.
  writeFileSync(listed, JSON.stringify({ "br-fffffff1": longAgo, "br-fffffff2": { first: longAgo }, "br-fffffff6": { first: longAgo } }));
  assert.deepEqual(listReports().map((r) => r.id), ["br-fffffff2", "br-fffffff1", "br-fffffff6"]);
  roomForReport(day);
  saveReport(report("br-fffffff3", "2026-12-01T12:00:00.000Z"), new Map(), day);
  assert.deepEqual(listReports().map((r) => r.id), ["br-fffffff3", "br-fffffff2", "br-fffffff1", "br-fffffff6"], "only the sweep deletes, and only when it's called");
  assert.equal(firstHere()["br-fffffff1"].first, longAgo);

  // A folder copied in from another outpost, or out of a backup: its files are old, and so is whatever its own summary says.
  const copied = join(REPORTS_DIR, "br-fffffff4");
  mkdirSync(join(copied, "shots"), { recursive: true });
  writeFileSync(join(copied, "report.json"), JSON.stringify(report("br-fffffff4", "2024-01-01T10:00:00.000Z")));
  writeFileSync(join(copied, "summary.json"), JSON.stringify({ id: "br-fffffff4", title: "Report br-fffffff4", created: "2024-01-01T10:00:00.000Z", url: "http://localhost:5173/", steps: 1, errors: 1, failed: 1, version: 1, kept: "2024-01-01T10:00:00.000Z", bytes: 400 }));
  for (const path of [join(copied, "report.json"), join(copied, "summary.json"), copied]) aged(path, 400 * DAY);

  // One of the old ones is open in the page: read a moment ago.
  assert.equal(loadReport("br-fffffff6")?.id, "br-fffffff6");
  // The sweep that first finds the copied one leaves it; of the old ones, the one a ticket or a
  // conversation refers to is held back, and so is the one that's open.
  const went = sweepReports({ ...on(), limits: day, keep: (id) => id === "br-fffffff2" });
  assert.deepEqual([went.old.map((r) => r.id), went.held, went.open], [["br-fffffff1"], 1, 1]);
  assert.deepEqual(folders(), ["br-fffffff2", "br-fffffff3", "br-fffffff4", "br-fffffff6"]);
  assert.ok(Date.now() - Date.parse(firstHere()["br-fffffff4"].first) < 60_000, "its days start now");
  assert.ok(Date.now() - Date.parse(firstHere()["br-fffffff6"].read!) < 60_000, "when one was opened is kept with when it was first here");
  assert.equal(firstHere()["br-fffffff1"], undefined, "and one that's gone isn't remembered");
  assert.equal("kept" in listReports().find((r) => r.id === "br-fffffff4")!, false, "what its summary said of when it was kept isn't passed on");
  // 89 days on, the copied one and the one saved today have a day left. (The one that was open has been here
  // longer, and a day and more after it was opened it goes like the rest.)
  assert.deepEqual(sweepReports({ ...on(89), keep: (id) => id === "br-fffffff2" }).old.map((r) => r.id), ["br-fffffff6"]);
  assert.deepEqual(sweepReports({ ...on(91), keep: (id) => id === "br-fffffff2" }).old.map((r) => r.id).sort(), ["br-fffffff3", "br-fffffff4"]);
  // Once nothing refers to it any more, it goes too.
  assert.deepEqual(sweepReports({ ...on(), limits: day }).old.map((r) => r.id), ["br-fffffff2"]);

  // A note of first times that can't be read starts everyone's days again: longer, never shorter.
  saveReport(report("br-fffffff5", "2026-12-01T10:00:00.000Z"), new Map());
  writeFileSync(listed, JSON.stringify(["not", "a", "map"]));
  assert.deepEqual(sweepReports({ ...on(), limits: day }).old, []);
  assert.ok(Date.now() - Date.parse(firstHere()["br-fffffff5"].first) < 60_000);
  removeReport("br-fffffff5");
});

test("the clock isn't trusted further than it has to be: a first time from a wrong clock is set again, and nothing is swept by the sweep that set it or while the clock is plainly wrong", () => {
  const listed = join(REPORTS_DIR, ".listed.json");
  const first = (id: string): string => JSON.parse(readFileSync(listed, "utf8"))[id].first;
  const day = { count: 200, bytes: 1e12, days: 1 };
  const none = { unfinished: 0, broken: 0, old: [], held: 0, open: 0 };
  for (const n of [1, 2, 3]) saveReport(report(`br-ggggggg${n}`, "2026-12-01T10:00:00.000Z"), new Map());
  // First listed while the clock said 2001, in 2099, and at no time at all.
  writeFileSync(listed, JSON.stringify({ "br-ggggggg1": { first: "2001-01-01T00:00:00.000Z" }, "br-ggggggg2": { first: "2099-01-01T00:00:00.000Z" }, "br-ggggggg3": { first: "soon" } }));
  assert.deepEqual(sweepReports({ ...on(), limits: day }), none, "none is as old as its stamp says");
  for (const n of [1, 2, 3]) assert.ok(Math.abs(Date.now() - Date.parse(first(`br-ggggggg${n}`))) < 60_000, `br-ggggggg${n} is as of now`);
  // A sweep never deletes what it has only just put a time to, however far on its own clock is.
  writeFileSync(listed, JSON.stringify({ "br-ggggggg1": { first: "2001-01-01T00:00:00.000Z" } }));
  assert.deepEqual(sweepReports({ ...on(400), limits: day }), none);
  // While the clock says a time from before reports were kept this way, it's wrong: nothing is set again by it, and nothing swept.
  const real = new Date(FIRST_POSSIBLE + 1000).toISOString();
  writeFileSync(listed, JSON.stringify({ "br-ggggggg1": { first: real }, "br-ggggggg2": { first: real }, "br-ggggggg3": { first: real } }));
  assert.deepEqual(sweepReports({ limits: day, now: Date.parse("2001-06-01T00:00:00.000Z") }), none);
  assert.deepEqual(sweepReports({ limits: day, now: Date.parse("1970-01-02T00:00:00.000Z") }), none);
  assert.equal(first("br-ggggggg1"), real);
  // With the clock right again they're as old as they are.
  assert.deepEqual(sweepReports({ ...on(), limits: day }).old.map((r) => r.id).sort(), ["br-ggggggg1", "br-ggggggg2", "br-ggggggg3"]);
});

test("the date set a year ahead deletes nothing: not what this run has listed or opened, not on a date far past the last sweep's, not on a first sweep, and never by the first sweep to find a report old", () => {
  const listed = join(REPORTS_DIR, ".listed.json");
  const note = (id: string): { first: string; due?: string } => JSON.parse(readFileSync(listed, "utf8"))[id];
  const day = { count: 200, bytes: 1e12, days: 1 };
  const none = { unfinished: 0, broken: 0, old: [], held: 0, open: 0 };
  const all = [1, 2, 3, 4, 5].map((n) => `br-hhhhhhh${n}`);
  const real = FIRST_POSSIBLE + 1000;
  const old = () => writeFileSync(listed, JSON.stringify(Object.fromEntries(all.map((id) => [id, { first: new Date(real).toISOString() }]))));
  const restarted = () => performance.now() + 2 * DAY; // (nothing listed or opened in the server's last day up)
  for (const id of all) saveReport(report(id, "2026-12-01T10:00:00.000Z"), new Map());
  old();
  // Listed and opened a moment ago, in this run of the server: by the date they're a day old and more and were found so yesterday, and they stay.
  assert.equal(listReports().length, 5);
  assert.equal(loadReport(all[0])?.id, all[0]);
  const now = on().now;
  assert.deepEqual(sweepReports({ limits: day, now }), { ...none, open: 5 });
  // The date jumps a year. Before, this deleted all five, the one opened seconds earlier included.
  const year = now + 365 * DAY;
  assert.deepEqual(sweepReports({ now: year }), none);
  assert.deepEqual(folders(), all);
  // The year isn't taken as a year gone by: a week of it is, every first time is moved on by the rest, and what was found old before isn't held to be.
  for (const id of all) assert.ok(Math.abs(Date.parse(note(id).first) - (real + 365 * DAY - JUMP_MS)) < 5000 && note(id).due === undefined, `${id}: ${JSON.stringify(note(id))}`);
  // A day on by that date, they're nine days old by the count, and kept; and so they'd be were the server only just started.
  assert.deepEqual(sweepReports({ now: year + DAY, up: restarted() }), none);

  // No note of any sweep, the date a year ahead, and the server restarted between two sweeps. Before, the first sweep wrote its note by the wrong
  // date and the second believed it: all five went. The first has the reports' own first times to measure the date against, and counts a week.
  old();
  rmSync(swept);
  const wrong = Date.now() + 365 * DAY;
  assert.deepEqual(sweepReports({ now: wrong, up: restarted() }), none);
  assert.deepEqual(sweepReports({ now: wrong + 120_000, up: restarted() }), none);
  assert.deepEqual(sweepReports({ now: wrong + DAY, up: restarted() }), none);
  assert.deepEqual(folders(), all);
  for (const id of all) assert.ok(Math.abs(Date.parse(note(id).first) - (wrong - JUMP_MS)) < 5000, id);

  // With nothing to measure the date against at all (no note, and no time written but by this sweep), or a note from ahead of the date
  // (the clock was put back), a sweep deletes nothing for age and leaves its note.
  writeFileSync(listed, "{}");
  rmSync(swept);
  assert.deepEqual(sweepReports({ limits: day, now: wrong, up: restarted() }), none);
  assert.ok(Math.abs(Date.parse(JSON.parse(readFileSync(swept, "utf8")).at) - wrong) < 5000);
  old();
  writeFileSync(swept, JSON.stringify({ at: new Date(Date.now() + 30 * DAY).toISOString() }));
  assert.deepEqual(sweepReports({ limits: day, up: restarted() }), none);

  // And with every note in order, a report isn't deleted by the first sweep to find it past its days: that one notes when, and one most of a
  // day after deletes it. So a single sweep under a wrong date deletes nothing, whatever it had to go by.
  old();
  const t = Date.now();
  writeFileSync(swept, JSON.stringify({ at: new Date(t - 60 * 60_000).toISOString() }));
  assert.deepEqual(sweepReports({ limits: day, now: t, up: restarted() }), none);
  for (const id of all) assert.ok(Math.abs(Date.parse(note(id).due!) - t) < 5000, `${id} is noted as past its days`);
  assert.deepEqual(sweepReports({ limits: day, now: t + 19 * 60 * 60_000, up: restarted() }), none, "not yet");
  // A report that isn't past its days any more has the note taken off it.
  // (Their first time is a fixed date, so the limit is counted from it: a fixed 30 days stopped being longer on 12/30/2026.)
  const longer = { ...day, days: Math.ceil((t - real) / DAY) + 30 };
  assert.deepEqual(sweepReports({ limits: longer, now: t + 20 * 60 * 60_000, up: restarted() }), none);
  assert.equal(note(all[0]).due, undefined);
  assert.deepEqual(sweepReports({ limits: day, now: t + 21 * 60 * 60_000, up: restarted() }), none, "found past its days again: noted again");
  assert.deepEqual(sweepReports({ limits: day, now: t + 46 * 60 * 60_000, up: restarted() }).old.map((r) => r.id).sort(), all);
  assert.deepEqual(folders(), []);
});

test("a report.json that can't be read is counted for the size limit, kept its days and then swept, though it's in no list", { skip: process.getuid?.() === 0 ? "permissions don't keep this user out" : false }, () => {
  const day = { count: 200, bytes: 1e12, days: 1 };
  saveReport(report("br-iiiiiii1", "2026-12-01T10:00:00.000Z"), new Map([["1.jpg", Buffer.alloc(5000)]]));
  const dir = join(REPORTS_DIR, "br-iiiiiii1");
  rmSync(join(dir, "summary.json"));
  chmodSync(join(dir, "report.json"), 0o000);
  try {
    assert.deepEqual(listReports().map((r) => r.id), [], "it can't be listed: what it's called can't be read");
    assert.equal(loadReport("br-iiiiiii1"), undefined);
    assert.equal(existsSync(join(dir, "summary.json")), false);
    // Before, it took up room that nothing counted, and no sweep ever took it away.
    assert.throws(() => roomForReport({ count: 200, bytes: 5000, days: 90 }), (e: any) => e.status === 409 && /take up/.test(e.message));
    // It may be a report yet, so it isn't taken away as one that's broken is: it has its days from when it was first here.
    assert.deepEqual(sweepReports({ ...on(), limits: day }), { unfinished: 0, broken: 0, old: [], held: 0, open: 0 });
    assert.deepEqual(folders(), ["br-iiiiiii1"]);
    assert.deepEqual(sweepReports({ ...on(2), limits: day }), { unfinished: 0, broken: 1, old: [], held: 0, open: 0 });
    assert.deepEqual(folders(), []);
  } finally {
    try { chmodSync(join(dir, "report.json"), 0o644); } catch { /* gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
