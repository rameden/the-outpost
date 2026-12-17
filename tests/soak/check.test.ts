// The soak's checker on rows the soak itself never makes (no launchd watcher, nothing makes a
// trigger's hand-off throw, the night shift is off): an outpost's own folder, made by hand, as the
// checker reads one on the NUC. Times are in America/New_York (soak.json's zone).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, type Row } from "./check.ts";

const dirs: string[] = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

type Camp = { jobs?: any[]; triggers?: any[]; feed?: any[]; errors?: any[]; inbox?: string; night?: Record<string, any>; settings?: any; files?: Record<string, any> };
function outpost(c: Camp): string {
  const dir = mkdtempSync(join(tmpdir(), "soak-check-"));
  dirs.push(dir);
  const camp = join(dir, "camp");
  mkdirSync(join(camp, "night"), { recursive: true });
  const lines = (xs: any[] = []) => xs.map((x) => JSON.stringify(x)).join("\n") + "\n";
  writeFileSync(join(dir, "soak.json"), JSON.stringify({ zone: "America/New_York" }));
  writeFileSync(join(camp, "jobs.json"), JSON.stringify(c.jobs ?? []));
  writeFileSync(join(camp, "triggers.json"), JSON.stringify(c.triggers ?? []));
  writeFileSync(join(camp, "feed.jsonl"), lines(c.feed));
  writeFileSync(join(camp, "errors.jsonl"), lines(c.errors));
  writeFileSync(join(camp, "inbox.md"), c.inbox ?? "");
  if (c.settings) writeFileSync(join(camp, "settings.json"), JSON.stringify(c.settings));
  for (const [day, r] of Object.entries(c.night ?? {})) writeFileSync(join(camp, "night", `${day}.json`), typeof r === "string" ? r : JSON.stringify(r));
  for (const [name, v] of Object.entries(c.files ?? {})) writeFileSync(join(camp, name), JSON.stringify(v));
  return dir;
}
const rowsOf = (dir: string, area: Row["area"]) => check(dir).rows.filter((r) => r.area === area);
// The checker's end, with no soak records: the last event in the feed.
const endAt = (iso: string) => ({ type: "notice", who: "soak", text: "the end", time: iso });

test("a night cut short after its hours is said by the morning card: explained, naming what wasn't done", () => {
  const dir = outpost({
    night: { "2026-12-15": { day: "2026-12-15", started: "2026-12-15T06:10:00.000Z", finished: "", steps: ["tidies"], tries: 1, notes: [] } },
    feed: [endAt("2026-12-15T12:00:00.000Z")], // 07:00 local, past 05:00
  });
  const [r] = rowsOf(dir, "night");
  assert.equal(r.verdict, "explained");
  assert.match(r.what, /cut off and its hours ended before it was started again: rules, archive, housekeeping, checklists weren't done/);
});

test("a night still inside its hours at the end is pending, not a failure", () => {
  const dir = outpost({
    night: { "2026-12-15": { day: "2026-12-15", started: "2026-12-15T06:10:00.000Z", finished: "", steps: ["tidies"], tries: 1, notes: [] } },
    feed: [endAt("2026-12-15T08:00:00.000Z")], // 03:00 local
  });
  assert.equal(rowsOf(dir, "night")[0].verdict, "pending");
});

test("a night's hours that cross midnight end the next morning", () => {
  const dir = outpost({
    settings: { drive: { night: true, nightFrom: "23:00", nightTo: "04:00" } },
    night: { "2026-12-15": { day: "2026-12-15", started: "2026-12-16T04:30:00.000Z", finished: "", steps: [], tries: 1, notes: [] } },
    feed: [endAt("2026-12-16T07:00:00.000Z")], // 02:00 local on the 16th: still that night's hours
  });
  assert.equal(rowsOf(dir, "night")[0].verdict, "pending");
});

test("nights: finished is ok, three tries is explained, a chore twice fails, an unreadable record fails", () => {
  const dir = outpost({
    night: {
      "2026-12-12": { day: "2026-12-12", started: "x", finished: "y", steps: ["tidies", "rules", "archive", "housekeeping", "checklists"], tries: 1, notes: [] },
      "2026-12-13": { day: "2026-12-13", started: "x", finished: "", steps: ["tidies"], tries: 3, notes: [] },
      "2026-12-14": { day: "2026-12-14", started: "x", finished: "y", steps: ["tidies", "tidies"], tries: 2, notes: [] },
      "2026-12-15": "{ not json",
    },
    feed: [endAt("2026-12-16T12:00:00.000Z")],
  });
  const r = check(dir).rows;
  const of = (day: string, area: Row["area"] = "night") => r.find((x) => x.subject.endsWith(day) && x.area === area)!;
  assert.equal(of("2026-12-12").verdict, "ok");
  assert.equal(of("2026-12-13").verdict, "explained");
  assert.match(of("2026-12-13").what, /started 3 times and didn't finish: rules, archive, housekeeping, checklists weren't done/);
  assert.equal(of("2026-12-14", "twice").verdict, "fail");
  assert.equal(of("2026-12-15").verdict, "fail");
});

const tick = { name: "tick", schedule: "every 5m", enabled: true, created: "2026-12-15T15:00:00.000Z" };
const running = (time: string) => ({ type: "job", name: "tick", outcome: "running", time });
const partWay = (time: string, by = "the outpost closed") => ({ type: "notice", who: "tick", text: `It was part-way when ${by}, so that run didn't finish. It runs again now, from the start.`, time });

test("a slot run twice with the cut-off line between the runs is explained (F6), for the outpost and the watcher", () => {
  for (const by of ["the outpost closed", "the background watcher running it stopped (killed, crashed or the machine went down)"]) {
    const dir = outpost({
      jobs: [tick],
      feed: [running("2026-12-15T15:00:05.000Z"), partWay("2026-12-15T15:00:30.000Z", by), running("2026-12-15T15:00:31.000Z"), endAt("2026-12-15T15:03:00.000Z")],
      inbox: `\n## 12/15/2026, 10:00 AM · tick (cut off)\n\nIt was part-way when ${by}, so that run didn't finish. It runs again now, from the start.\n`,
    });
    const [r] = rowsOf(dir, "twice");
    assert.equal(r.verdict, "explained", by);
    assert.match(r.what, /1 "\(cut off\)" entry for it/);
  }
});

test("a slot run twice with no line between the runs fails", () => {
  const dir = outpost({ jobs: [tick], feed: [running("2026-12-15T15:00:05.000Z"), running("2026-12-15T15:00:31.000Z"), endAt("2026-12-15T15:03:00.000Z")] });
  assert.equal(rowsOf(dir, "twice")[0].verdict, "fail");
});

test("the inbox count leaves out a run that reached the token limit, under the same heading since #747", () => {
  const dir = outpost({
    jobs: [tick],
    feed: [running("2026-12-15T15:00:05.000Z"), partWay("2026-12-15T15:00:30.000Z"), running("2026-12-15T15:00:31.000Z"), endAt("2026-12-15T15:03:00.000Z")],
    inbox: "\n## 12/15/2026, 9:00 AM · tick (cut off)\n\nThe model reached its token limit before it finished.\n"
      + "\n## 12/15/2026, 10:00 AM · tick (cut off)\n\nIt was part-way when the outpost closed, so that run didn't finish. It runs again now, from the start.\n",
  });
  assert.match(rowsOf(dir, "twice")[0].what, /1 "\(cut off\)" entry for it/);
});

test("a watcher's slot left at the end is pending", () => {
  const dir = outpost({ jobs: [tick], files: { "watch-slot.json": { pid: 99999, slot: { name: "tick", stamp: "2026-12-15T15:00:00.000Z" } } }, feed: [endAt("2026-12-15T15:01:00.000Z")] });
  const r = check(dir).rows.find((x) => x.subject === "tick" && /watch-slot\.json/.test(x.what))!;
  assert.equal(r.verdict, "pending");
});

const trigger = (more: any) => ({ name: "issues", kind: "github-issue", link: "alpha", label: "crew", created: "2026-12-15T15:00:00.000Z", seen: [], ...more });

test("trigger tries: under three waits, three or more still kept fails", () => {
  const dir = outpost({ triggers: [trigger({ tries: { "#5": 2, "#6": 3 } })], feed: [endAt("2026-12-15T15:10:00.000Z")] });
  const r = rowsOf(dir, "triggers");
  assert.equal(r.find((x) => x.what.startsWith("#5"))!.verdict, "pending");
  assert.equal(r.find((x) => x.what.startsWith("#6"))!.verdict, "fail");
});

test("an item given up on is explained when it's in seen, and fails if it's still kept to try again", () => {
  const gave = { time: "2026-12-15T15:05:00.000Z", source: "server", what: "trigger issues", message: "gave up on #7 after 3 tries: ENOSPC" };
  const ok = outpost({ triggers: [trigger({ seen: ["#7"] })], errors: [gave], feed: [endAt("2026-12-15T15:10:00.000Z")] });
  const r1 = rowsOf(ok, "triggers").find((x) => /gave up on #7/.test(x.what))!;
  assert.equal(r1.verdict, "explained");
  assert.match(r1.what, /and in seen/);
  const bad = outpost({ triggers: [trigger({ seen: [], tries: { "#7": 1 } })], errors: [gave], feed: [endAt("2026-12-15T15:10:00.000Z")] });
  assert.equal(rowsOf(bad, "triggers").find((x) => /gave up on #7/.test(x.what))!.verdict, "fail");
});

test("trigger work kept in queue.json at the end is pending", () => {
  const dir = outpost({
    triggers: [trigger({})],
    files: { "queue.json": { queued: [{ id: "w1", label: "Issue #8", trigger: { trigger: { name: "issues", kind: "github-issue", task: "x" }, item: { id: "#8" } } }], running: [] } },
    feed: [endAt("2026-12-15T15:10:00.000Z")],
  });
  assert.equal(rowsOf(dir, "triggers").find((x) => /queue\.json/.test(x.what))!.verdict, "pending");
});

test("an event written on the end of a torn line is still read, and the torn line is reported", () => {
  const dir = outpost({ jobs: [tick], feed: [running("2026-12-15T15:00:05.000Z"), partWay("2026-12-15T15:00:30.000Z"), endAt("2026-12-15T15:03:00.000Z")] });
  // A start cut part-way (out of disk), with the rerun's start written on the end of it.
  const torn = `{"type":"expedition_start","id":"x","task":"Pick up wh${JSON.stringify(running("2026-12-15T15:00:31.000Z"))}\n`;
  writeFileSync(join(dir, "camp", "feed.jsonl"), [running("2026-12-15T15:00:05.000Z"), partWay("2026-12-15T15:00:30.000Z")].map((x) => JSON.stringify(x)).join("\n") + "\n" + torn + JSON.stringify(endAt("2026-12-15T15:03:00.000Z")) + "\n");
  const r = check(dir);
  assert.equal(r.rows.find((x) => x.area === "twice")!.verdict, "explained");
  assert.ok(r.missing.some((m) => /feed\.jsonl has 1 torn line/.test(m)));
});
