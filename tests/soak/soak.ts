// The soak for work nobody is watching.  npm run soak
//
// A throwaway outpost (tests/smoke/throwaway.ts) with a few scheduled jobs, a watch job and three
// triggers, against a stand-in GitHub (github.ts, reached through a stand-in gh) and a stand-in
// model (standin.ts), while faults are made on a timetable: GitHub failing (500s), refusing (the
// 403 rate limit) and not answering at all; the outpost killed outright and started again (what a
// reboot does to it); the model down while a watch job's run is due; its clock moved across
// midnight, back an hour and forward again, and through a real DST change in America/New_York;
// and its disk nearly full. Then check.ts reads what the outpost kept and what the stand-ins saw,
// and answers the two questions: was every due thing done or skipped with a line saying why, and
// did anything happen twice.
//
//   npm run soak                        the short mode: the whole timetable in about eight minutes
//   npm run soak -- --long              the long mode: a day's faults every day, for a week (--hours to change that)
//   npm run soak -- --long --day-minutes 60    the long mode with each "day" an hour long, to try it
//   npm run soak -- --check <folder>    only the checker, on a soak's records folder or an outpost's own folder
//   npm run soak -- --verbose           every call to the stand-ins and every line the outpost prints
//   npm run soak -- --keep              keep the throwaway outpost's folder too (its camp/ is copied either way)
//
// The clock is moved from outside the outpost's process: NODE_OPTIONS loads clock.mjs into it,
// which reads an offset from a file this writes. See clock.mjs for what that does and doesn't move.
// The disk: on macOS the outpost lives on a disk image of its own (disk.ts), which is filled; on
// Linux that needs root, so the fault is skipped and the run says so.
//
// Records (the timeline, every call to GitHub and the model, the outpost's log, a copy of its
// folder, the report) are kept in a folder under the system's temp folder; its path is printed.
// It exits 0 when the checker passes and 1 when it doesn't.

import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeThrowaway, listening, type Throwaway } from "../smoke/throwaway.ts";
import { startGithub, type Fault, type Github } from "./github.ts";
import { startStandIn, type StandIn } from "./standin.ts";
import { smallDisk, type SmallDisk } from "./disk.ts";
import { check, printReport } from "./check.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const value = (flag: string) => (has(flag) ? args[args.indexOf(flag) + 1] : undefined);
const verbose = has("--verbose");
const ZONE = "America/New_York"; // the outpost's own zone: it has DST, so a real change can be crossed
const say = (line: string) => console.log(`soak: ${line}`);
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ---------- The outpost's clock ----------
let offsetMs = 0;
let clockFile = "";
// Every move, with the real time it was made at: clock.mjs reads them to give each file the time
// the outpost's clock showed when it was written.
const moves: { real: number; offsetMs: number }[] = [];
const outpostNow = () => new Date(Date.now() + offsetMs);
function setClock(to: Date | number) {
  const real = Date.now();
  offsetMs = (typeof to === "number" ? to : to.getTime()) - real;
  moves.push({ real, offsetMs });
  writeFileSync(clockFile, JSON.stringify({ offsetMs, moves }));
}
const local = (d: Date) => d.toLocaleString("en-US", { timeZone: ZONE, hour12: false });
// The next local midnight in ZONE after `from` (no DST change falls in the hours before one here).
function nextMidnight(from: Date): Date {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(from).map((x) => [x.type, x.value]));
  const into = (Number(p.hour) % 24) * 3600 + Number(p.minute) * 60 + Number(p.second);
  return new Date(from.getTime() + (86_400 - into) * 1000 - from.getMilliseconds());
}

// ---------- What happened, in order ----------
let records = "";
let started = 0;
function note(what: string, more: Record<string, unknown> = {}) {
  const line = { real: new Date().toISOString(), outpost: outpostNow().toISOString(), offsetMs, t: Math.round((Date.now() - started) / 1000), what, ...more };
  appendFileSync(join(records, "timeline.jsonl"), JSON.stringify(line) + "\n");
  say(`${String(line.t).padStart(5)}s  ${what}${Object.keys(more).length ? ` ${JSON.stringify(more)}` : ""}  [outpost: ${local(outpostNow())}]`);
}

type World = { t: Throwaway; github: Github; model: StandIn; disk: SmallDisk | null; repos: Record<string, string> };

// ---------- The outpost, as a person (or a power cut) would treat it ----------
async function launch(w: World, why: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      const a = await w.t.outpost.launch();
      if (a.status === 200) { note("launched", { why, boot: w.t.outpost.boot }); w.t.notePid(w.t.outpost.pid()); return true; }
      note("launch failed", { why, status: a.status, body: JSON.stringify(a.body).slice(0, 300) });
    } catch (e: any) { note("launch failed", { why, error: String(e?.message ?? e).slice(0, 300) }); }
    await wait(5000);
  }
  return false;
}
async function kill(w: World) {
  const pid = w.t.outpost.pid();
  if (!pid) { note("kill: the outpost wasn't running"); return; }
  w.t.outpost.drop();
  process.kill(pid, "SIGKILL");
  for (let i = 0; i < 100 && (await listening(w.t.outpost.port)); i++) await wait(100);
  note("killed outright (a reboot, as the outpost sees one)", { pid });
}
async function restart(w: World) {
  await w.t.outpost.stop();
  for (let i = 0; i < 100 && (await listening(w.t.outpost.port)); i++) await wait(100);
  note("stopped from the chart");
  await launch(w, "a clean restart");
}
// Waits (up to a minute) until a run is going, and says which.
async function midRun(w: World) {
  for (const end = Date.now() + 60_000; Date.now() < end; await wait(500)) {
    try { const s = await w.t.outpost.state(); if (s.running?.length) { note("a run is going", { running: s.running.map((r) => r.task?.slice(0, 60)) }); return; } } catch { /* starting */ }
  }
  note("no run was going after a minute");
}
const running = async (w: World) => !!w.t.outpost.pid() && (await listening(w.t.outpost.port));
// Waits (up to `ms`) for nothing to be running or queued, so a stage's work is done before the next fault.
async function settle(w: World, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(1000)) {
    try { const s = await w.t.outpost.state(); if (!s.running?.length && !s.queued?.length) return; } catch { return; }
  }
}

function fault(w: World, f: Fault) { w.github.setFault(f); note(`GitHub: ${f === "none" ? "answering again" : f === "hang" ? "not answering at all" : f === "403" ? "refusing: rate limit (403)" : "failing (500)"}`); }
function touchWatched(w: World, n: number) {
  // A change to what the watch job watches. The outpost reads its mtime on its own clock (clock.mjs).
  const p = join(w.t.outpost.dir, "watched", "notes.txt");
  try { appendFileSync(p, `change ${n}\n`); } catch (e: any) { note("watch change couldn't be written", { error: String(e?.code ?? e) }); }
  note("watch change", { change: n });
}
function diskFull(w: World) {
  if (!w.disk) { note("disk nearly full: skipped", { why: "no disk of its own here (see disk.ts)" }); return; }
  const left = w.disk.fill(48 * 1024);
  note("disk nearly full", { leftBytes: left });
}
function diskFree(w: World) { if (!w.disk) return; w.disk.free(); note("disk freed", { leftBytes: w.disk.freeBytes() }); }

// ---------- Setting the outpost up ----------
function gitRepo(dir: string, name: string): string {
  const path = join(dir, "repos", name.split("/")[1]);
  mkdirSync(path, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: path, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "soak", GIT_AUTHOR_EMAIL: "soak@example.invalid", GIT_COMMITTER_NAME: "soak", GIT_COMMITTER_EMAIL: "soak@example.invalid" } });
  git("init", "-q", "-b", "main");
  writeFileSync(join(path, "README.md"), `# ${name}\n`);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  git("remote", "add", "origin", `https://github.com/${name}.git`);
  return realpathSync.native(path);
}
async function setUp(w: World) {
  const { outpost } = w.t;
  const ok = (what: string, a: { status: number; body: any }) => { if (a.status !== 200) throw new Error(`${what}: ${a.status} ${JSON.stringify(a.body).slice(0, 300)}`); };
  for (const [link, path] of Object.entries(w.repos)) ok(`linking ${link}`, await outpost.post("/api/links", { path, access: "read" }));
  mkdirSync(join(outpost.dir, "watched"), { recursive: true });
  writeFileSync(join(outpost.dir, "watched", "notes.txt"), "start\n");
  const job = async (j: Record<string, unknown>) => ok(`job ${j.name}`, await outpost.post("/api/jobs", { action: "save", job: j }));
  // A script-only job: each run adds a line naming the run before it, so one slot run twice shows as two lines with the same one.
  await job({ name: "tick", schedule: "every 5m", noAgent: true, script: `echo "$OUTPOST_JOB after=$OUTPOST_LAST_RUN" >> soak-marks.log && echo "tick ran"` });
  await job({ name: "digest", schedule: "every 5m", task: "Say what's new. (The soak's stand-in model answers this.)" });
  await job({ name: "watched", schedule: "every 5m", watch: ["watched"], task: "Say what changed in watched/. (The soak's stand-in model answers this.)" });
  await job({ name: "midnight", schedule: "daily 00:00", task: "The day's first look. (The soak's stand-in model answers this.)" });
  // GitHub: a repository with an issue already labelled and a pull request already commented on
  // (a new trigger notes those, it doesn't start them), and one whose pull request is redescribed on a push.
  w.github.openIssue("soak/alpha", ["crew"]);
  w.github.openIssue("soak/alpha", []);
  const pa = w.github.openPull("soak/alpha", "feature-a");
  w.github.comment("soak/alpha", pa.number);
  w.github.openPull("soak/beta", "feature-b");
  const trigger = async (t: Record<string, unknown>) => ok(`trigger ${t.name}`, await outpost.post("/api/triggers", { action: "add", trigger: t }));
  await trigger({ name: "alpha-issues", kind: "github-issue", link: "alpha", label: "crew", task: "Look into this issue and say what you'd do." });
  await trigger({ name: "alpha-prs", kind: "github-pr", link: "alpha" });
  await trigger({ name: "beta-prs", kind: "github-pr", link: "beta", describe: true });
  note("set up: 2 linked repositories, 4 jobs, 3 triggers");
}
// A job made at the outpost's present (its first slot is counted from when it was made).
async function addJob(w: World, j: Record<string, unknown>) {
  const a = await w.t.outpost.post("/api/jobs", { action: "save", job: j });
  note(`job added: ${j.name} (${j.schedule}${j.timezone ? ` ${j.timezone}` : ""})`, { ok: a.status === 200 });
}

// ---------- The timetables ----------
type Step = { at: number; what: string; do: (w: World) => Promise<void> | void };
const PULL = { alpha: 3, beta: 1 }; // the pull requests' numbers, as setUp makes them

// The short mode: every fault once, in about seven and a half minutes. Times are seconds from the start.
function shortPlan(): Step[] {
  return [
    // Made after the triggers were, but (most likely) before their first look at GitHub: see what that look does with them.
    { at: 10, what: "an issue is labelled; a comment on alpha's pull request", do: (w) => { w.github.label("soak/alpha", 2, "crew"); w.github.comment("soak/alpha", PULL.alpha); } },
    { at: 15, what: "watch change 1", do: (w) => touchWatched(w, 1) },
    { at: 25, what: "GitHub 403", do: (w) => fault(w, "403") },
    { at: 30, what: "reboot", do: async (w) => { await kill(w); await wait(8000); await launch(w, "after the reboot"); } },
    { at: 45, what: "a comment on beta's pull request", do: (w) => { w.github.comment("soak/beta", PULL.beta); } },
    { at: 85, what: "GitHub back", do: (w) => fault(w, "none") },
    { at: 88, what: "clean restart", do: (w) => restart(w) },
    { at: 110, what: "a push to beta's pull request", do: (w) => { w.github.push("soak/beta", PULL.beta); } },
    { at: 115, what: "GitHub hangs", do: (w) => fault(w, "hang") },
    { at: 118, what: "reboot", do: async (w) => { await kill(w); await wait(5000); await launch(w, "after the reboot"); } },
    { at: 140, what: "clock back an hour", do: () => { setClock(outpostNow().getTime() - 3_600_000); note("clock moved back an hour"); } },
    { at: 170, what: "clock forward an hour", do: () => { setClock(outpostNow().getTime() + 3_600_000); note("clock moved forward an hour"); } },
    { at: 175, what: "GitHub back", do: (w) => fault(w, "none") },
    { at: 180, what: "disk nearly full; a comment", do: (w) => { diskFull(w); w.github.comment("soak/alpha", PULL.alpha); } },
    { at: 190, what: "reboot on a full disk", do: async (w) => { await kill(w); await wait(3000); await launch(w, "after a reboot, the disk nearly full"); } },
    { at: 220, what: "disk freed", do: async (w) => { diskFree(w); if (!(await running(w))) await launch(w, "once the disk had room"); } },
    // The model down across the next watch run (the clock move just after makes every job due), and a change for it to see.
    { at: 228, what: "the model down; watch change 2", do: (w) => { w.model.setDown(true); note("the model: down (500s)"); touchWatched(w, 2); } },
    { at: 240, what: "DST: spring forward", do: async (w) => {
      setClock(new Date("2027-03-14T06:59:40Z")); // 01:59:40 EST; at 02:00 the clocks go to 03:00 EDT
      note("clock moved to just before the spring DST change");
      // A script job, so the model being down doesn't decide whether it ran.
      await addJob(w, { name: "spring", schedule: "daily 02:30", timezone: ZONE, noAgent: true, script: "echo spring ran" });
    } },
    { at: 295, what: "the model back", do: (w) => { w.model.setDown(false); note("the model: answering again"); } },
    { at: 300, what: "later that morning", do: () => { setClock(new Date("2027-03-14T07:59:40Z")); note("clock moved to 03:59:40 EDT, same day"); } },
    // Every job is due again after that move: the outpost goes down in the middle of their runs, and a cut-off run is meant to come back by itself.
    { at: 305, what: "reboot in the middle of a run", do: async (w) => { await midRun(w); await kill(w); await wait(4000); await launch(w, "after a reboot in the middle of a run"); } },
    { at: 330, what: "DST: fall back", do: async (w) => {
      setClock(new Date("2027-11-07T05:29:40Z")); // 01:29:40 EDT; at 02:00 EDT the clocks go back to 01:00 EST
      note("clock moved to just before 01:30 on the day the clocks go back");
      await addJob(w, { name: "fall", schedule: "daily 01:30", timezone: ZONE, noAgent: true, script: "echo fall ran" });
    } },
    { at: 375, what: "the hour again", do: () => { setClock(new Date("2027-11-07T06:29:40Z")); note("clock moved to 01:29:40 EST: the same hour, the second time"); } },
    // One more look at GitHub: whatever is still waiting is picked up now, or never.
    { at: 410, what: "clean restart", do: (w) => restart(w) },
    { at: 440, what: "the end", do: () => {} },
  ];
}

// The long mode: the same faults, spread over each day, every day. A day is `dayMs` long (24 hours,
// or less to try it). The clock isn't put anywhere: midnight comes when it comes. On the second
// day at 02:00 it goes forward an hour, and on the fifth it goes back one, as DST would.
function longPlan(days: number, dayMs: number): Step[] {
  const steps: Step[] = [];
  const h = dayMs / 24 / 1000; // seconds in one of the day's hours
  let round = 0;
  for (let d = 0; d < days; d++) {
    const at = (hour: number) => Math.round(d * 24 * h + hour * h) + 10;
    for (let hr = 0.5; hr < 24; hr += 1 / 3) {
      const r = round++;
      steps.push({ at: at(hr), what: "a GitHub event", do: (w) => {
        if (r % 3 === 0) { const i = w.github.openIssue("soak/alpha", []); w.github.label("soak/alpha", i.number, "crew"); }
        else if (r % 3 === 1) w.github.comment(r % 2 ? "soak/alpha" : "soak/beta", r % 2 ? PULL.alpha : PULL.beta);
        else w.github.push("soak/beta", PULL.beta);
      } });
    }
    for (let hr = 1.5; hr < 24; hr += 3) steps.push({ at: at(hr), what: "watch change", do: (w) => touchWatched(w, Math.round(d * 100 + hr)) });
    steps.push({ at: at(1), what: "GitHub 500", do: (w) => fault(w, "500") }, { at: at(1.5), what: "GitHub back", do: (w) => fault(w, "none") });
    steps.push({ at: at(5), what: "GitHub 403", do: (w) => fault(w, "403") }, { at: at(6), what: "GitHub back", do: (w) => fault(w, "none") });
    steps.push({ at: at(9), what: "GitHub hangs", do: (w) => fault(w, "hang") }, { at: at(9.34), what: "GitHub back", do: (w) => fault(w, "none") });
    steps.push({ at: at(12), what: "reboot", do: async (w) => { await kill(w); await wait(Math.min(120_000, h * 1000 / 30)); await launch(w, "after the reboot"); } });
    steps.push({ at: at(15), what: "the model down; a watch change", do: (w) => { w.model.setDown(true); note("the model: down (500s)"); touchWatched(w, d * 100 + 15); } },
      { at: at(15.17), what: "the model back", do: (w) => { w.model.setDown(false); note("the model: answering again"); } });
    steps.push({ at: at(18), what: "disk nearly full", do: (w) => diskFull(w) },
      { at: at(18.17), what: "reboot on a full disk", do: async (w) => { await kill(w); await wait(5000); await launch(w, "after a reboot, the disk nearly full"); } },
      { at: at(18.34), what: "disk freed", do: async (w) => { diskFree(w); if (!(await running(w))) await launch(w, "once the disk had room"); } });
    steps.push({ at: at(21), what: "clean restart", do: (w) => restart(w) });
    if (d === 1) steps.push({ at: at(2), what: "clock forward an hour (DST-like)", do: () => { setClock(outpostNow().getTime() + 3_600_000); note("clock moved forward an hour"); } });
    if (d === 4) steps.push({ at: at(2), what: "clock back an hour (DST-like)", do: () => { setClock(outpostNow().getTime() - 3_600_000); note("clock moved back an hour"); } });
    steps.push({ at: at(23.9), what: "the day's check", do: () => { const r = check(records); writeFileSync(join(records, `report-day${d + 1}.md`), printReport(r, { quiet: true })); note(`day ${d + 1} checked: ${r.pass ? "passing so far" : `${r.rows.filter((x) => x.fail).length} failing rows`}`); } });
  }
  return steps.sort((a, b) => a.at - b.at);
}

// ---------- The run ----------
async function main(): Promise<number> {
  if (has("--check")) {
    const dir = value("--check");
    if (!dir) { console.error("soak: --check needs a folder: a soak's records, or an outpost's own folder"); return 2; }
    const r = check(dir);
    console.log(printReport(r));
    return r.pass ? 0 : 1;
  }
  const long = has("--long");
  const dayMs = Number(value("--day-minutes") ?? 1440) * 60_000;
  const hours = Number(value("--hours") ?? 168);
  const plan = long ? longPlan(Math.ceil((hours * 3_600_000) / dayMs), dayMs).filter((s) => s.at * 1000 <= hours * 3_600_000) : shortPlan();

  records = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-soak-")));
  clockFile = join(records, "clock.json");
  started = Date.now();
  say(`records: ${records}`);
  writeFileSync(join(records, "soak.json"), JSON.stringify({ mode: long ? "long" : "short", zone: ZONE, started: new Date().toISOString(), platform: process.platform, hours: long ? hours : undefined, dayMs: long ? dayMs : undefined }));

  // In long mode the outpost keeps the real time to begin with; in short mode it's put a little before midnight.
  setClock(long ? Date.now() : nextMidnight(new Date()).getTime() - 120_000);
  const github = await startGithub(records, { now: outpostNow, log: verbose ? (l) => console.log(`  ‹ ${l}`) : undefined });
  const model = await startStandIn(records, { log: verbose ? (l) => console.log(`  ‹ ${l}`) : undefined });
  const made = has("--no-disk") ? { why: "--no-disk" } : smallDisk(records, 256);
  const disk = "why" in made ? null : made;
  if (!disk) note("no disk of its own", { why: (made as { why: string }).why });
  const ghScript = join(records, "gh");
  writeFileSync(ghScript, `#!/bin/sh\nexec "${process.execPath}" "${join(HERE, "gh.mjs")}" "$@"\n`);
  chmodSync(ghScript, 0o755);

  let t: Throwaway | null = null;
  let ending = false;
  const finish = async (keep: boolean) => {
    if (t) {
      try { await t.outpost.stop(); } catch { /* gone already */ }
      try { cpSync(t.outpost.dir, join(records, "outpost"), { recursive: true, filter: (src) => !src.includes(`${"/"}node_modules`) && !src.endsWith(".soak-filler") }); } catch (e: any) { say(`couldn't copy the outpost's folder: ${e?.message ?? e}`); }
      const closed = await t.close(keep);
      for (const l of closed.left) say(`left behind: ${l}`);
      if (keep) say(`the throwaway outpost is kept: ${t.tmp}`);
    }
    await github.close();
    await model.close();
    if (disk && !keep) disk.detach();
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => {
    if (ending) return;
    ending = true;
    say(`${sig}: stopping the outpost; the records so far stay in ${records}`);
    void finish(false).then(() => process.exit(130));
  });

  const log = join(records, "outpost.log");
  const before = process.env.TMPDIR;
  try {
    if (disk) process.env.TMPDIR = disk.path; // the throwaway is made in the temp folder: here, on the disk of its own
    t = await makeThrowaway({
      env: {
        ...model.env,
        CAMP_GH: ghScript,
        SOAK_GITHUB: github.url,
        SOAK_CLOCK: clockFile,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(join(HERE, "clock.mjs")).href}`.trim(),
        TZ: ZONE,
        ...(before ? { TMPDIR: before } : {}), // and everything it starts uses the usual one
      },
      log: (line) => { appendFileSync(log, `${new Date().toISOString()} ${line}\n`); if (verbose) console.log(`  | ${line}`); },
    });
  } finally { if (disk) { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before; } }

  const w: World = { t, github, model, disk, repos: { alpha: gitRepo(records, "soak/alpha"), beta: gitRepo(records, "soak/beta") } };
  github.addRepo("soak/alpha", w.repos.alpha);
  github.addRepo("soak/beta", w.repos.beta);
  writeFileSync(join(records, "soak.json"), JSON.stringify({ mode: long ? "long" : "short", zone: ZONE, started: new Date(started).toISOString(), platform: process.platform, outpostDir: t.outpost.dir, disk: !!disk, hours: long ? hours : undefined, dayMs: long ? dayMs : undefined }));
  say(`outpost ${t.outpost.name} on :${t.outpost.port} in ${t.outpost.dir}`);

  let code = 1;
  try {
    const signed = await t.chart.signIn();
    if (signed.status !== 200) throw new Error(`couldn't sign in to the chart: ${signed.status}`);
    if (!(await launch(w, "first start"))) throw new Error("the outpost didn't start");
    await setUp(w);
    for (const step of plan) {
      const due = started + step.at * 1000;
      if (Date.now() < due) await wait(due - Date.now());
      if (ending) break;
      try { await step.do(w); } catch (e: any) { note(`step failed: ${step.what}`, { error: String(e?.message ?? e).slice(0, 300) }); }
    }
    await settle(w, 60_000);
    note("the end: stopping the outpost");
  } catch (e: any) {
    note("the soak couldn't go on", { error: String(e?.message ?? e).slice(0, 500) });
  } finally {
    if (!ending) await finish(has("--keep"));
  }
  if (ending) return 130;
  const r = check(records);
  writeFileSync(join(records, "report.md"), printReport(r, { quiet: true }));
  writeFileSync(join(records, "report.json"), JSON.stringify(r, null, 2));
  console.log(printReport(r));
  say(`records and report: ${records}`);
  code = r.pass ? 0 : 1;
  return code;
}

if (existsSync(HERE)) main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
