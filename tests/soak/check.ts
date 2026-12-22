// The soak's checker: reads what an outpost kept after a soak, and what the stand-ins saw, and
// answers the plan's two questions with evidence.
//
//   1. Was everything that came due done, or skipped with a line saying why? Every scheduled
//      time of every job, every change a watch job watches, every GitHub event a trigger watches.
//   2. Did any side effect happen twice? A job slot run twice, a trigger event that started two
//      runs, a write to GitHub (an unattended outpost shouldn't make any), the same one twice.
//
// It reads, from an outpost's folder (camp/):
//   jobs.json        the jobs: schedule, zone, when made, last run
//   triggers.json    the triggers: when made, what each has seen (item ids), its last error
//   feed.jsonl       every event: a job's run and how it ended ("job"), notices, runs started and ended
//   errors.jsonl     what failed where nobody was waiting (failed() in errlog.store.ts)
//   inbox.md         the reports, and the "(cut off)" and "(failed)" entries
//   watch-slot.json  the slot a background watcher is running (scheduler.service.ts): left behind, the watcher died under it
//   queue.json       runs waiting or going, kept across a restart (a trigger's among them: queuefile.store.ts)
//   night/<day>.json the night shift's record of a night: the chores done (steps) and how often it was started (tries)
// and, from a soak's records folder (soak.ts), when it's there:
//   timeline.jsonl   what the soak did and when, with the outpost's clock at the time
//   events.jsonl     what happened on the stand-in GitHub (an issue labelled, a comment, a push)
//   calls.jsonl      every call the outpost made to GitHub, with what it was answered
//   model-calls.jsonl  every request the stand-in model got, and which job or trigger event it was for
//   outpost.log      what the outpost printed
//   outpost/         a copy of the outpost's folder, taken when it stopped
//
// Given an outpost's own folder and no records (the NUC), it answers what the outpost's own files
// can answer, and says for the rest what would have to be kept to answer it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Verdict = "ok" | "explained" | "fail" | "pending" | "unknown";
export type Row = { area: "soak" | "jobs" | "watch" | "triggers" | "night" | "twice" | "kept"; subject: string; verdict: Verdict; what: string; evidence: string[]; fail: boolean };
export type Report = { dir: string; outpost: string | null; pass: boolean; rows: Row[]; missing: string[]; counts: Record<Verdict, number>; notes: string[] };

// ---------- Reading ----------
const readText = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const readJson = <T>(p: string, none: T): T => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return none; } };
// A line cut part-way (a write that ran out of disk, or a kill mid-write) has the next line written
// on the end of it: that one is whole, after the last `{"type":` (or `{"`) in the line, and is kept.
const torn = new Map<string, number>(); // file → lines that didn't parse
const readLines = (p: string): any[] => (readText(p) ?? "").split("\n").filter(Boolean).flatMap((l) => {
  try { return [JSON.parse(l)]; } catch { /* torn: see below */ }
  torn.set(p, (torn.get(p) ?? 0) + 1);
  for (let i = l.lastIndexOf('{"type":'); i > 0; i = l.lastIndexOf('{"type":', i - 1)) {
    try { return [JSON.parse(l.slice(i))]; } catch { /* not the start of the whole one */ }
  }
  return [];
});
const ms = (iso: unknown) => { const n = Date.parse(String(iso ?? "")); return Number.isFinite(n) ? n : NaN; };
const iso = (n: number) => (Number.isFinite(n) ? new Date(n).toISOString().replace(".000Z", "Z") : "?");
const MIN = 60_000;
// The night shift's chores, in order (STEPS in nightshift.service.ts).
const NIGHT_STEPS = ["tidies", "rules", "archive", "housekeeping", "checklists"];
const TRIGGER_TRIES = 3; // MAX_TRIES in triggers.service.ts
// A line in the outpost's log that says something didn't happen, as opposed to one that says it did.
const SAYS_WHY = /💥|fail|couldn't|can't|error|refus|skipp|gave up|not run|didn't|cut off|ENOSPC|rate limit/i;

type Clock = { real: number; offset: number };
type Up = { from: number; to: number };

// The outpost's clock against the real one, from the timeline: each line carries the offset then.
function clockOf(timeline: any[]): Clock[] {
  const out: Clock[] = [];
  for (const l of timeline) {
    const offset = Number(l.offsetMs ?? 0);
    if (!out.length || out.at(-1)!.offset !== offset) out.push({ real: ms(l.real), offset });
  }
  return out;
}
// The real time an outpost time was read at. Where the clock was moved, an outpost time can map
// into more than one stretch: the latest stretch it fits in wins.
function toRealOf(clock: Clock[]) {
  if (!clock.length) return (t: number) => t;
  return (t: number) => {
    for (let i = clock.length - 1; i >= 0; i--) {
      const r = t - clock[i].offset;
      const end = clock[i + 1]?.real ?? Infinity;
      if (r >= clock[i].real - 5000 && r <= end + 5000) return r;
    }
    const before = [...clock].reverse().find((c) => c.real <= t - c.offset) ?? clock[0];
    return t - before.offset;
  };
}

// When the outpost was up (real time): from the timeline's launches to its kills and stops, or,
// with no timeline, wherever its feed has events no more than ten minutes apart.
function upOf(timeline: any[], feedTimes: number[], end: number): Up[] {
  const ups: Up[] = [];
  if (timeline.length) {
    let from: number | null = null;
    for (const l of timeline) {
      const t = ms(l.real);
      if (l.what === "launched" && from === null) from = t;
      if (/^killed outright|^stopped from the chart|^the end/.test(l.what) && from !== null) { ups.push({ from, to: t }); from = null; }
    }
    if (from !== null) ups.push({ from, to: end });
    return ups;
  }
  const times = [...feedTimes].sort((a, b) => a - b);
  for (const t of times) {
    if (ups.length && t - ups.at(-1)!.to < 10 * MIN) ups.at(-1)!.to = t;
    else ups.push({ from: t, to: t });
  }
  return ups;
}
const upAt = (ups: Up[], t: number) => ups.some((u) => t >= u.from && t <= u.to);
const upFor = (ups: Up[], a: number, b: number) => ups.reduce((n, u) => n + Math.max(0, Math.min(b, u.to) - Math.max(a, u.from)), 0);

// ---------- Local time ----------
const partsCache = new Map<string, Intl.DateTimeFormat>();
function parts(t: number, zone: string) {
  let f = partsCache.get(zone);
  if (!f) partsCache.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" })));
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, weekday: String(p.weekday) };
}
// The instants a local time of day happens on a date: none (the clocks went forward over it), one,
// or two (the clocks went back over it). none: the slot is the first instant after the gap.
function slotsOn(date: string, hm: string, zone: string): { at: number[]; gap: boolean } {
  const [y, m, d] = date.split("-").map(Number), [hh, mm] = hm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const at = new Set<number>();
  for (let off = -15 * 60; off <= 15 * 60; off += 15) {
    const t = guess - off * MIN;
    const p = parts(t, zone);
    if (p.date === date && p.hm === hm) at.add(t);
  }
  if (at.size) return { at: [...at].sort((a, b) => a - b), gap: false };
  for (let t = guess - 15 * 60 * MIN; t < guess + 15 * 60 * MIN; t += MIN) {
    const p = parts(t, zone);
    if (p.date === date && p.hm > hm) return { at: [t], gap: true };
  }
  return { at: [], gap: true };
}
const nextDate = (date: string) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); };

// ---------- The check ----------
export function check(dir: string): Report {
  const notes: string[] = [];
  const missing: string[] = [];
  const rows: Row[] = [];
  const row = (area: Row["area"], subject: string, verdict: Verdict, what: string, evidence: string[] = []) =>
    rows.push({ area, subject, verdict, what, evidence: evidence.filter(Boolean).slice(0, 12), fail: verdict === "fail" });

  // Where things are: a soak's records folder (with a copy of the outpost), or an outpost's own folder.
  const soak = readJson<any>(join(dir, "soak.json"), null);
  const outpost = existsSync(join(dir, "outpost", "camp")) ? join(dir, "outpost") : existsSync(join(dir, "camp")) ? dir : soak?.outpostDir && existsSync(join(soak.outpostDir, "camp")) ? soak.outpostDir : null;
  if (!outpost) {
    return { dir, outpost: null, pass: false, rows: [{ area: "kept", subject: "the outpost", verdict: "fail", what: `no outpost folder (camp/) at ${dir}, nor a soak's copy of one`, evidence: [], fail: true }], missing, counts: { ok: 0, explained: 0, fail: 1, pending: 0, unknown: 0 }, notes };
  }
  const camp = join(outpost, "camp");
  const jobs = readJson<any[]>(join(camp, "jobs.json"), []);
  const triggers = readJson<any[]>(join(camp, "triggers.json"), []);
  const feed = readLines(join(camp, "feed.jsonl"));
  const errors = readLines(join(camp, "errors.jsonl"));
  const threads = readLines(join(camp, "threads.jsonl"));
  const inbox = readText(join(camp, "inbox.md")) ?? "";
  const marks = (readText(join(outpost, "soak-marks.log")) ?? "").split("\n").filter(Boolean);
  const timeline = readLines(join(dir, "timeline.jsonl"));
  const ghEvents = readLines(join(dir, "events.jsonl"));
  const calls = readLines(join(dir, "calls.jsonl"));
  const modelCalls = readLines(join(dir, "model-calls.jsonl"));
  const log = (readText(join(dir, "outpost.log")) ?? "").split("\n").filter(Boolean).map((l) => ({ at: ms(l.slice(0, 24)), text: l.slice(25) }));
  const records = timeline.length > 0;
  if (!records) notes.push("No soak records here (timeline, stand-in calls): only what the outpost kept is read, and its clock is taken as the real one.");
  const zone = soak?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  // The soak itself: a step that couldn't be done, or an outpost that didn't come back, leaves the rest
  // of the timetable untested, so whatever passes after it isn't a pass. (Not starting on a nearly
  // full disk is also the outpost's own failure.)
  for (const l of timeline.filter((x) => /^launch failed|^step failed|^the soak couldn't go on/.test(String(x.what)))) {
    row("soak", "the soak", "fail", `${l.what} at ${String(l.real)}: what the timetable did after it may not have reached the outpost`, [JSON.stringify(Object.fromEntries(Object.entries(l).filter(([k]) => !["real", "offsetMs", "what"].includes(k)))).slice(0, 300)]);
  }
  const clock = clockOf(timeline);
  const toReal = toRealOf(clock);
  const feedAt = (e: any) => toReal(ms(e.time ?? e.at));
  const end = records ? ms(timeline.at(-1).real) : Math.max(0, ...feed.map((e) => ms(e.time)).filter(Number.isFinite));
  const ups = upOf(timeline, feed.map((e) => ms(e.time)).filter(Number.isFinite), end);
  // A real time, with the outpost's clock beside it when that was moved.
  const when = (t: number) => { const c = [...clock].reverse().find((x) => x.real <= t); return c && c.offset && Math.abs(c.offset) > 1000 ? `${iso(t)} (outpost ${iso(t + c.offset)})` : iso(t); };
  const tl = (what: RegExp, a: number, b: number) => timeline.filter((l) => what.test(l.what) && ms(l.real) >= a && ms(l.real) <= b);
  // What the soak did in a stretch of time, in a few words: the reasons a gap might have.
  const happened = (a: number, b: number): string[] => {
    const out: string[] = [];
    const down = upFor(ups, a, b) < b - a - 30_000;
    if (down) out.push(`the outpost was down for ${Math.round((b - a - upFor(ups, a, b)) / 1000)}s of it`);
    if (tl(/clock moved/, a, b).length) out.push(...tl(/clock moved/, a, b).map((l) => l.what));
    if (tl(/disk nearly full/, a, b).length) out.push("the disk was nearly full");
    if (tl(/the model: down/, a, b).length) out.push("the model was down");
    return out;
  };
  // A line the outpost left about something in a stretch of time: in its feed, its errors, its log.
  const lines = (about: RegExp, a: number, b: number): string[] => [
    ...feed.filter((e) => (e.type === "notice" || (e.type === "job" && e.outcome === "failed")) && about.test(`${e.who ?? ""} ${e.name ?? ""} ${e.text ?? ""}`) && feedAt(e) >= a && feedAt(e) <= b)
      .map((e) => `feed ${e.type} ${iso(feedAt(e))}: ${e.who ?? e.name ?? ""}: ${String(e.text ?? "").slice(0, 160)}`),
    ...errors.filter((e) => about.test(JSON.stringify(e)) && toReal(ms(e.at ?? e.time)) >= a && toReal(ms(e.at ?? e.time)) <= b).map((e) => `errors.jsonl ${e.at ?? e.time}: ${String(e.what ?? "")} ${String(e.message ?? e.error ?? "").slice(0, 160)}`),
    ...log.filter((l) => about.test(l.text) && SAYS_WHY.test(l.text) && l.at >= a && l.at <= b).map((l) => `outpost.log ${iso(l.at)}: ${l.text.slice(0, 160)}`),
  ];

  // A job's run cut off by the outpost going down, or by the background watcher running it dying,
  // and run again from the start (returnSlot in scheduler.service.ts): its notice, sent with the
  // inbox's "(cut off)" entry, says "It was part-way when the outpost closed" or "… when the
  // background watcher running it stopped". Whatever the first run had done is done again: the
  // owner accepted that on 12/16/2026 (F6, "F6 is fine"), so a rerun with this line between the
  // two runs is explained, not failed. Two runs with no such line between them stay a failure.
  const PART_WAY = /It was part-way when (the outpost closed|the background watcher running it stopped)/;
  const cutOff = (name: string, a: number, b: number): string[] => {
    const said = feed.filter((e) => e.type === "notice" && e.who === name && PART_WAY.test(String(e.text ?? "")) && feedAt(e) >= a && feedAt(e) <= b + 5000)
      .map((e) => `feed notice ${iso(feedAt(e))}: ${name}: ${String(e.text).slice(0, 160)}`);
    // The feed is the timed record; on a full disk it may not have been written, and the outpost's log has the same words.
    if (said.length) return said;
    return log.filter((l) => l.text.includes(`Scheduled job "${name}"`) && PART_WAY.test(l.text) && l.at >= a && l.at <= b + 5000).map((l) => `outpost.log ${iso(l.at)}: ${l.text.slice(0, 160)}`);
  };
  // The inbox's "(cut off)" entries for a job that were handed back (returnSlot's words in the body).
  // Since #747 the same heading is also a run that reached the model's token limit, which isn't a rerun.
  const cutOffInInbox = (name: string) => inbox.split(/\n(?=## )/).filter((e) => e.split("\n")[0].endsWith(` · ${name} (cut off)`) && PART_WAY.test(e)).length;
  const rerun = (name: string, said: string[]) => (said.length
    ? `: cut off when ${said.some((l) => /background watcher/.test(l)) ? "the background watcher running it stopped" : "the outpost went down"} and run again from the start, as returnSlot does and the inbox says (${cutOffInInbox(name)} "(cut off)" entr${cutOffInInbox(name) === 1 ? "y" : "ies"} for it there). Whatever the first run had done, it did again: accepted by the owner (F6, 12/16/2026)`
    : ", and no line between them says the first was cut off");
  // ---------- Jobs ----------
  const jobEvents = feed.filter((e) => e.type === "job");
  for (const job of jobs) {
    const name = String(job.name);
    const made = toReal(ms(job.created));
    const runs = jobEvents.filter((e) => e.name === name && e.outcome === "running").map(feedAt).sort((a, b) => a - b);
    const ends = jobEvents.filter((e) => e.name === name && e.outcome !== "running").map((e) => ({ at: feedAt(e), outcome: String(e.outcome), text: String(e.text ?? "") }));
    const about = new RegExp(`\\b${name.replace(/[-]/g, "\\-")}\\b|[Ss]cheduled jobs?\\b`);
    if (!job.enabled) { row("jobs", name, "ok", "switched off: nothing due"); continue; }
    const every = /^every\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i.exec(String(job.schedule).trim());
    const daily = /^(daily|weekdays)\s+(\d{1,2}):(\d{2})$/i.exec(String(job.schedule).trim());
    if (every) {
      const n = Number(every[1]), unit = every[2][0].toLowerCase();
      const L = n * (unit === "m" ? MIN : unit === "h" ? 60 * MIN : 1440 * MIN);
      const slack = 90_000; // a tick every 30s, and the queue, and a run taking its time
      const points = [made, ...runs, end];
      let gaps = 0;
      for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i], b = points[i + 1];
        const first = i === 0;
        // A clock that went back in between leaves a last run still to come. The job counts from when
        // that was first seen (settleClock), on top of what had gone by, or from the last run's own
        // date if that comes round first: under three intervals at the very most.
        const back = tl(/clock moved back/, a, b).length > 0;
        const limit = first ? slack : (back ? 3 * L : L) + slack; // a job on an interval that has never run is due at once
        const upMs = upFor(ups, a, b);
        if (b - a <= limit || upMs <= limit) continue;
        if (i + 1 === points.length - 1 && b - a <= limit + 60_000) continue; // the soak ended just as one came due
        gaps++;
        const slots = first ? Math.max(1, Math.floor((b - a - slack) / L) + 1) : Math.max(1, Math.floor((b - a - slack) / L));
        const said = lines(about, a, b);
        const why = happened(a, b);
        const last = i + 1 === points.length - 1;
        row("jobs", name, said.length ? "explained" : "fail",
          `${slots} slot${slots === 1 ? "" : "s"} of "${job.schedule}" between ${when(a)} and ${last ? `the end, ${when(b)}` : when(b)} with no run${why.length ? ` (${why.join("; ")})` : " while the outpost was up"}${said.length ? "" : ", and no line saying why"}`,
          said.length ? said : [`up for ${Math.round(upMs / 1000)}s of ${Math.round((b - a) / 1000)}s`]);
      }
      // One slot, two runs: two starts closer together than half the interval, with nothing between that says it was cut off and run again.
      const runsOutpost = jobEvents.filter((e) => e.name === name && e.outcome === "running").map((e) => ms(e.time)).sort((a, b) => a - b);
      for (let i = 0; i + 1 < runs.length; i++) {
        // Closer than half the interval by both clocks: the outpost's own (a jump forward makes a run due at once) and the real one.
        if (runs[i + 1] - runs[i] >= L / 2 || Math.abs(runsOutpost[i + 1] - runsOutpost[i]) >= L / 2) continue;
        const said = cutOff(name, runs[i], runs[i + 1]);
        row("twice", name, said.length ? "explained" : "fail", `two runs ${Math.round((runs[i + 1] - runs[i]) / 1000)}s apart (${when(runs[i])}, ${when(runs[i + 1])}) for one "${job.schedule}" slot${rerun(name, said)}`, said);
      }
      if (!gaps) row("jobs", name, "ok", `${runs.length} runs, no slot of "${job.schedule}" passed without one while the outpost was up`);
    } else if (daily) {
      const hm = `${daily[2].padStart(2, "0")}:${daily[3]}`;
      const z = job.timezone ?? zone;
      const weekdaysOnly = daily[1].toLowerCase() === "weekdays";
      // The outpost's clock as it ran: each stretch it was up, in outpost time.
      const stretches: { a: number; b: number }[] = [];
      for (const u of ups) {
        const cuts = [u.from, ...clock.map((c) => c.real).filter((r) => r > u.from && r < u.to), u.to];
        for (let i = 0; i + 1 < cuts.length; i++) {
          const off = [...clock].reverse().find((c) => c.real <= cuts[i] + 1)?.offset ?? 0;
          stretches.push({ a: cuts[i] + off, b: cuts[i + 1] + off });
        }
      }
      const madeOutpost = ms(job.created);
      const lastOutpost = Math.max(...stretches.map((s) => s.b), madeOutpost);
      const runsOutpost = jobEvents.filter((e) => e.name === name && e.outcome === "running").map((e) => ms(e.time)).sort((a, b) => a - b);
      let checked = 0;
      // Slots the outpost's clock never showed (the soak moved it over them), gathered by the run that came after them.
      const jumped = new Map<number, string[]>();
      const missed = new Map<string, { date: string; slot: number; shown: string }[]>();
      for (let date = parts(madeOutpost, z).date; date <= parts(lastOutpost, z).date; date = nextDate(date)) {
        const s = slotsOn(date, hm, z);
        const slot = s.at[0];
        if (slot === undefined || slot <= madeOutpost || slot > lastOutpost) continue;
        if (weekdaysOnly && /Sat|Sun/.test(parts(slot, z).weekday)) continue;
        checked++;
        const passed = stretches.some((st) => slot >= st.a && slot <= st.b);
        const onDate = runsOutpost.filter((r) => parts(r, z).date === date && r >= slot - 1000);
        const shown = `${date} ${hm} ${z}${s.gap ? " (that time doesn't exist that day: the clocks went forward)" : s.at.length > 1 ? " (that time happens twice that day: the clocks went back)" : ""}`;
        if (onDate.length === 1) row("jobs", name, "ok", `ran once for ${shown}, at ${iso(onDate[0])} outpost time`);
        else if (onDate.length > 1) {
          // Each run after the first needs its own line, between it and the run before.
          const saids = onDate.slice(1).map((r, k) => cutOff(name, toReal(onDate[k]), toReal(r)));
          const said = saids.every((x) => x.length) ? saids.flat() : [];
          row("twice", name, said.length ? "explained" : "fail", `ran ${onDate.length} times for ${shown}${rerun(name, said)}`, [...onDate.map((r) => `run started ${iso(r)} outpost time (${parts(r, z).hm} local)`), ...said]);
        }
        else {
          // Not run that day. A slot the clock jumped over is due once after the jump (the next run says so, or nothing does).
          const after = runsOutpost.find((r) => r > slot);
          // Over it by a clock the soak moved, not by the outpost being down: a missed run fires once (jobs.service.ts isDue), so the run after stands for them all.
          const movedOver = !passed && records && clock.some((c, i) => i > 0 && c.offset > clock[i - 1].offset && slot > c.real + clock[i - 1].offset - 5000 && slot < c.real + c.offset);
          if (movedOver) { const k = after ?? Infinity; jumped.set(k, [...(jumped.get(k) ?? []), date]); continue; }
          // The rest, gathered by why and by the run after them: one row for a stretch, not one per day.
          const k = `${passed ? "passed" : "unseen"}|${after ?? ""}`;
          missed.set(k, [...(missed.get(k) ?? []), { date, slot, shown }]);
        }
      }
      for (const [after, dates] of jumped) {
        row("jobs", name, Number.isFinite(after) ? "ok" : "pending",
          `${dates.length} "${job.schedule}" slot${dates.length === 1 ? "" : "s"} (${dates[0]}${dates.length > 1 ? ` to ${dates.at(-1)}` : ""}) passed over when the soak moved the clock forward: ${Number.isFinite(after) ? `run once after, at ${iso(after)} outpost time, as a missed run is meant to be` : "no run after them yet"} (nothing in camp/ says how many were passed over)`);
      }
      for (const [k, list] of missed) {
        const [kind, afterText] = k.split("|");
        const after = afterText ? Number(afterText) : undefined;
        const said = lines(new RegExp(`\\b${name}\\b`), toReal(list[0].slot), after ? toReal(after) : end);
        const how = kind === "passed" ? "the outpost's clock passed it while the outpost was up" : records ? "the outpost was down when it came round" : "the outpost was down, or its clock was moved over it (with no timeline, the two can't be told apart)";
        const what = list.length === 1 ? `no run for ${list[0].shown}` : `no run for ${list.length} "${job.schedule}" slots, ${list[0].date} to ${list.at(-1)!.date}`;
        row("jobs", name, said.length ? "explained" : after || kind === "passed" ? "fail" : "pending",
          `${what}; ${how}${after ? `; the next run was at ${iso(after)} outpost time (${parts(after, z).date} ${parts(after, z).hm} local), once for all of them` : "; no run after it either"}${said.length ? "" : ", and no line saying why"}`, said);
      }
      if (!checked) row("jobs", name, "pending", `no "${job.schedule}" slot came round between its making and the end`);
    } else {
      row("jobs", name, "unknown", `"${job.schedule}" isn't a schedule this checker reads (cron lines aren't): not checked`);
    }
    // A failed run is a line saying why (the feed and the inbox have it); note how many there were.
    const failedRuns = ends.filter((e) => e.outcome === "failed");
    if (failedRuns.length) row("jobs", name, "explained", `${failedRuns.length} run${failedRuns.length === 1 ? "" : "s"} failed, each with a line`, failedRuns.slice(0, 4).map((e) => `${iso(e.at)}: ${e.text.slice(0, 140)}`));

    // ---------- Watch jobs ----------
    if (Array.isArray(job.watch) && job.watch.length) {
      const changes = timeline.filter((l) => l.what === "watch change").map((l) => ({ at: ms(l.real), n: l.change }));
      if (!records) { missing.push(`The watch job "${name}": nothing records which change a run saw or passed over. Its runs show as "quiet" or "reported" in the feed, but a change made while a run was failing leaves no trace once the next run is quiet (D2). To check it the outpost would have to keep, per run, the newest change it found and the time it compared against.`); continue; }
      for (const [i, c] of changes.entries()) {
        const nextChange = changes[i + 1]?.at ?? Infinity;
        const after = ends.filter((e) => e.at > c.at).sort((a, b) => a.at - b.at);
        const failedFirst = after.filter((e) => e.outcome === "failed" && e.at < (after.find((x) => x.outcome !== "failed")?.at ?? Infinity));
        const settled = after.find((e) => e.outcome !== "failed");
        if (!settled) { row("watch", name, "pending", `change ${c.n} at ${when(c.at)}: no run finished after it`); continue; }
        if (settled.outcome === "reported") { row("watch", name, failedFirst.length ? "explained" : "ok", `change ${c.n} at ${when(c.at)} was reported at ${when(settled.at)}${failedFirst.length ? ` (after ${failedFirst.length} failed run${failedFirst.length === 1 ? "" : "s"})` : ""}`); continue; }
        // Quiet: nothing changed, the run said. Unless a later change came first (then that change's run covers this one).
        if (settled.at > nextChange) { row("watch", name, "ok", `change ${c.n} at ${when(c.at)}: covered by the run for change ${changes[i + 1].n}`); continue; }
        row("watch", name, "fail", `change ${c.n} at ${when(c.at)} was lost: the first run to finish after it, at ${when(settled.at)}, was quiet ("nothing changed")${failedFirst.length ? `, after ${failedFirst.length} failed run${failedFirst.length === 1 ? "" : "s"} that saw it` : ""}`,
          [...failedFirst.map((e) => `failed ${iso(e.at)}: ${e.text.slice(0, 140)}`), `quiet ${iso(settled.at)}`]);
      }
    }
  }
  if (!jobs.length) notes.push("No jobs in camp/jobs.json.");
  // A background watcher's slot left behind (watch-slot.json): the watcher died part-way through that
  // job's run. Whoever runs the jobs next hands it back and runs it once more, with a "(cut off)" line
  // (handBackLeftSlot): the rerun is judged above like the outpost's own. Left at the end, it hasn't
  // been handed back yet: not skipped (it will run) and not twice (yet), so it waits.
  const leftSlot = readJson<any>(join(camp, "watch-slot.json"), null);
  if (leftSlot?.slot?.name) row("jobs", String(leftSlot.slot.name), "pending", `a background watcher's slot is left in camp/watch-slot.json (pid ${leftSlot.pid}, slot ${leftSlot.slot.stamp}): if that watcher is gone, the next start hands it back and runs the job once more, saying "(cut off)"`);

  // ---------- Triggers ----------
  // A run's start: a request to the model that carries a trigger's brief and nothing answered after it.
  const starts = modelCalls.filter((c) => c.fresh && c.about?.kind === "trigger" && !c.refused);
  // How that run ended, from the feed: the run that started within a few seconds of it, for the same pull request or issue.
  const runStarts = feed.filter((e) => e.type === "expedition_start");
  const runEnds = new Map(feed.filter((e) => e.type === "expedition_end").map((e) => [e.id, e]));
  const endOf = (c: any): { status: string; text: string } | null => {
    const n = String(c.about.item).split("#")[1];
    // A run picked up again starts with its own words ("Pick up where this left off…"), not the item's.
    const fits = (e: any) => c.restored ? /^(@scribe )?Pick up where this left off/.test(String(e.task)) && /^@scribe/.test(String(e.task)) === !!c.about.describe
      : c.about.describe ? /^@scribe New commits|new commits to describe/.test(String(e.task)) : new RegExp(`^(Issue|Pull request) #${n}:`).test(String(e.task));
    const at = ms(c.at);
    const run = runStarts.filter((e) => fits(e) && Math.abs(feedAt(e) - at) < 20_000).sort((a, b) => Math.abs(feedAt(a) - at) - Math.abs(feedAt(b) - at))[0];
    if (!run) return null;
    const end = runEnds.get(run.id);
    return end ? { status: String(end.status), text: String(end.text ?? "") } : { status: "no end in the feed", text: "" };
  };
  const finished = (c: any) => endOf(c)?.status === "done";
  const scribePickUps = runStarts.filter((e) => /^@scribe Pick up where this left off/.test(String(e.task)) && runEnds.get(e.id)?.status === "done").sort((a, b) => feedAt(a) - feedAt(b));
  const outcome = (c: any) => { const e = endOf(c); return e ? `${e.status}${e.status === "done" ? "" : `: ${e.text.slice(0, 120)}`}` : "its run isn't in the feed"; };
  const repoOfLink = (link: string) => `${ghEvents.find((e) => e.repo)?.repo?.split("/")[0] ?? "soak"}/${link}`;
  // The first time GitHub answered the outpost's read for this kind of trigger after `t`: the trigger's first look notes what's there then, and starts nothing.
  const asks = (c: any) => c.args?.[0] === "issue" || (c.args?.[0] === "api" && /\/issues\?/.test(String(c.args[1]))) ? "issue" : c.args?.[0]; // (an older record has `gh issue list`)
  const firstGood = (kind: "issue" | "api", t: number) => calls.filter((c) => asks(c) === kind && c.code === 0 && ms(c.at) >= t).map((c) => ms(c.at)).sort((a, b) => a - b)[0] ?? Infinity;
  if (!records && triggers.length) missing.push("Triggers: the outpost keeps what each trigger has seen (triggers.json seen, at most 500 item ids) and its last error, but not when it saw each item, which run an item started, nor any poll but the last. Whether every event started a run, once, can't be told from camp/ alone: it needs GitHub's side (what was there when) and the runs' briefs.");
  for (const t of triggers) {
    const name = String(t.name);
    const made = toReal(ms(t.created));
    const seen: string[] = Array.isArray(t.seen) ? t.seen : [];
    const mine = starts.filter((c) => c.about.trigger === name);
    const repo = repoOfLink(String(t.link ?? ""));
    const said = (a: number) => lines(new RegExp(`trigger ${name}\\b|\\b${name}\\b`), a, end);
    if (seen.length >= 500) notes.push(`Trigger ${name}: its seen list is at its cap (500); the oldest items it had have been dropped.`);
    if (t.lastError) row("triggers", name, "explained", `its last poll failed and says why (triggers.json lastError, the last only)`, [`lastPoll ${t.lastPoll}: ${String(t.lastError).slice(0, 200)}`]);
    // Items that couldn't be started are tried again on later looks, MAX_TRIES (3) in all
    // (triggers.service.ts), kept in `tries` and not in `seen` meanwhile: at the end, still waiting.
    // One given up on is in `seen` with a line in errors.jsonl ("gave up on <item> after 3 tries"):
    // a skip with a line. A try that failed started no run, so a retry that does start one is its
    // only run (counted below, like any other).
    const tries: Record<string, number> = t.tries && typeof t.tries === "object" ? t.tries : {};
    const waitingTry = (id: string) => Object.keys(tries).find((k) => k === id || k.startsWith(`${id}@`) || k.startsWith(`${id}^`));
    // A count of 3 or more kept in tries is a fourth try to come: it should have been given up on at 3.
    for (const [item, n] of Object.entries(tries)) {
      if (Number(n) >= TRIGGER_TRIES) row("triggers", name, "fail", `${item} has been tried ${n} times and is still kept to try again: an item is given up on after ${TRIGGER_TRIES}`);
      else row("triggers", name, "pending", `${item} couldn't be started (${n} of ${TRIGGER_TRIES} tries so far): it's tried again on the next look`, t.lastError ? [String(t.lastError).slice(0, 200)] : []);
    }
    const gaveUp = errors.filter((e) => String(e.what ?? "") === `trigger ${name}` && /gave up on/.test(String(e.message ?? e.error ?? "")));
    for (const e of gaveUp) {
      const text = String(e.message ?? e.error);
      const item = /gave up on (\S+) after/.exec(text)?.[1] ?? "";
      const at = toReal(ms(e.time ?? e.at));
      // Given up on: in seen from then on (or gone from it once the source stops showing it), never tried or started again.
      const still = item && tries[item] !== undefined;
      const n = /^#(\d+)/.exec(item)?.[1];
      const startedAfter = n ? starts.filter((c) => c.about.trigger === name && !c.restored && String(c.about.item).endsWith(`#${n}`) && ms(c.at) > at + 5000) : [];
      const evidence = [`errors.jsonl ${e.time ?? e.at}`, ...startedAfter.map((c) => `started again ${c.at}`)];
      if (still) row("triggers", name, "fail", `${text.slice(0, 160)}: yet it's still in tries, to be tried again`, evidence);
      else if (startedAfter.length) row("twice", name, "fail", `${text.slice(0, 160)}: yet a run for #${n} started after`, evidence);
      else row("triggers", name, "explained", `${text.slice(0, 160)}: given up on, with this line in camp/errors.jsonl${item && !seen.includes(item) ? " (not in seen now: the source no longer shows it)" : ", and in seen"}`, evidence);
    }
    if (!records) {
      // What the outpost's own record of its conversations says (threads.jsonl: each turn with who started it and how it stands).
      const turns = threads.filter((x) => x.by === `trigger:${name}`);
      const runs = new Map<string, any>();
      for (const x of turns) runs.set(String(x.expedition), x); // the last line of each run is how it stands
      const notDone = [...runs.values()].filter((x) => x.status !== "done");
      row("triggers", name, notDone.length ? "explained" : "unknown", `${seen.length} items seen; ${runs.size} runs started (threads.jsonl)${notDone.length ? `, ${notDone.length} of them not done: ${notDone.slice(0, 4).map((x) => `${String(x.task).slice(0, 50)} (${x.status})`).join("; ")}` : ""}. Whether each event started one can't be told without GitHub's side`);
      const issues = new Map<string, number>();
      for (const x of runs.values()) { const m = /^Issue (#\d+):/.exec(String(x.task)); if (m) issues.set(m[1], (issues.get(m[1]) ?? 0) + 1); }
      for (const [n, k] of issues) if (k > 1) row("twice", name, "fail", `issue ${n} started ${k} runs (threads.jsonl)`);
      continue;
    }
    const primedAt = firstGood(t.kind === "github-issue" ? "issue" : "api", made);
    // A run for the event: started, and how it ended. ok when it finished; a run that failed did the event's work no more than none did.
    const judge = (label: string, runs: any[], e: any, lost: string) => {
      const done = runs.filter(finished);
      if (done.length) return row("triggers", name, runs.length > done.length ? "explained" : "ok", `${label}: ${done.length === 1 ? "a run" : `${done.length} runs`} that finished, started ${when(ms(done[0].at))}${runs.length > done.length ? ` (and ${runs.length - done.length} that didn't: ${runs.filter((c) => !finished(c)).map(outcome).join("; ")})` : ""}`);
      // Cut off by the outpost going down or stopping, and picked up again from its saved transcript: that one finishing is the run finishing.
      const pickedUp = mine.filter((c) => c.restored && runs.some((r) => c.about.item === r.about.item && c.about.describe === r.about.describe && ms(c.at) > ms(r.at)) && finished(c));
      if (runs.length && pickedUp.length) return row("triggers", name, "ok", `${label}: its run was cut off (${runs.map(outcome).join("; ").replace(/\s+/g, " ")}), picked up again by itself and finished, ${when(ms(pickedUp[0].at))}`);
      if (runs.length) {
        const lineSays = said(ms(e.at));
        return row("triggers", name, lineSays.length ? "explained" : "fail", `${label}: its run didn't finish (${runs.map(outcome).join("; ")}), and it isn't tried again: the trigger has it as seen${lineSays.length ? "" : ", and no line saying why"}`, lineSays);
      }
      const lineSays = said(ms(e.at));
      row("triggers", name, lost === "pending" ? "pending" : lineSays.length ? "explained" : "fail", `${label}: ${lost === "pending" ? "no run yet: GitHub never showed it to the outpost after (it was failing, or the soak ended first)" : lost}${lost !== "pending" && !lineSays.length ? ", and no line saying why" : ""}`, lineSays);
    };
    if (t.kind === "github-issue") {
      const events = ghEvents.filter((e) => e.repo === repo && ((e.event === "labelled" && e.label === t.label) || (e.event === "issue" && (e.labels ?? []).includes(t.label))));
      for (const e of events) {
        const item = `${t.link}#${e.number}`;
        const runs = mine.filter((c) => c.about.item === item && !c.restored);
        const label = `issue ${item} (${e.token}), labelled ${when(ms(e.at))}`;
        if (ms(e.at) < made) { row("triggers", name, runs.length ? "fail" : "ok", `issue ${item} (${e.token}) was labelled before the trigger was made: ${runs.length ? `but it started ${runs.length} run${runs.length === 1 ? "" : "s"}` : "noted, not started"}`); continue; }
        if (runs.length > 1) { row("twice", name, "fail", `issue ${item} (${e.token}) started ${runs.length} runs`, runs.map((c) => `started ${c.at}: ${outcome(c)}`)); continue; }
        if (ms(e.at) < primedAt && !runs.length) { row("triggers", name, "fail", `${label}: after the trigger was made but before its first look at GitHub that worked (${iso(primedAt)}), which notes what's there and starts nothing: swallowed, with no line saying so`); continue; }
        const answered = calls.some((c) => asks(c) === "issue" && c.code === 0 && ms(c.at) > ms(e.at) && (c.items ?? []).some((x: any) => x.issue === `${repo}#${e.number}`));
        // Shown but not in seen: waiting its turn (a poll starts at most three), not lost.
        if (!runs.length && answered && !seen.includes(`#${e.number}`)) { row("triggers", name, "pending", waitingTry(`#${e.number}`) ? `${label}: GitHub showed it, and starting it failed ${tries[waitingTry(`#${e.number}`)!]} time(s): it's tried again on the next look` : `${label}: GitHub showed it, and it waits for a later poll (each starts at most three)`); continue; }
        judge(label, runs, e, seen.includes(`#${e.number}`) ? "no run started, yet the trigger has it as seen (so it never will)" : "pending");
      }
      continue;
    }
    if (t.kind !== "github-pr") { row("triggers", name, "unknown", `a ${t.kind} trigger: the soak has no stand-in for it`); continue; }
    // Feedback: every comment made after the trigger was, in the brief of a run that finished; and no two runs for the same feedback.
    const comments = ghEvents.filter((e) => e.repo === repo && e.event === "comment");
    const feedbackRuns = mine.filter((c) => !c.about.describe && !c.restored);
    const groups = new Map<string, any[]>();
    for (const c of feedbackRuns) { const k = `${c.about.item} ${[...c.about.tokens].sort().join(",")}`; groups.set(k, [...(groups.get(k) ?? []), c]); }
    for (const [k, list] of groups) if (list.length > 1) row("twice", name, "fail", `the same feedback (${k}) started ${list.length} runs`, list.map((c) => `started ${c.at}: ${outcome(c)}`));
    for (const e of comments) {
      const item = `${t.link}#${e.number}`;
      const label = `comment ${e.token} on ${item}, left ${when(ms(e.at))}`;
      if (ms(e.at) < made) { row("triggers", name, "ok", `comment ${e.token} on ${item} was there before the trigger: noted, not started`); continue; }
      const carried = feedbackRuns.filter((c) => c.about.item === item && c.about.tokens.includes(e.token));
      // Its own run: the first that carries it. One that carries it only because later feedback came along is worth noting.
      // Since #737 a trigger's first good look starts what changed after it began watching (since), so
      // such a comment is swallowed only if no run carries it.
      if (ms(e.at) < primedAt && !carried.length) {
        row("triggers", name, "fail", `${label}: after the trigger was made but before its first look at GitHub that worked (${iso(primedAt)}), which notes what's there and starts nothing: swallowed, with no line saying so${carried.some(finished) ? ` (its words reached a run later, ${when(ms(carried.find(finished).at))}, only because more feedback came)` : ""}`);
        continue;
      }
      const shown = calls.filter((c) => c.args?.[0] === "api" && c.code === 0 && ms(c.at) > ms(e.at) && (c.items ?? []).some((x: any) => x.pr === `${repo}#${e.number}` && (x.comments ?? []).includes(e.token)));
      const pushedAfter = ghEvents.find((p) => p.repo === repo && p.event === "push" && p.number === e.number && ms(p.at) >= ms(e.at) && (!shown.length || ms(p.at) < ms(shown[0].at)));
      if (!carried.length && pushedAfter) {
        row("triggers", name, said(ms(e.at)).length ? "explained" : "fail", `${label}: a commit was pushed (${pushedAfter.token}, ${when(ms(pushedAfter.at))}) before the outpost read it, and pulls.service.ts takes feedback from before the last push as answered: it never starts a run, and nothing says so`);
        continue;
      }
      if (!carried.length && shown.length && waitingTry(`#${e.number}`)) { row("triggers", name, "pending", `${label}: GitHub showed it, and starting its run failed ${tries[waitingTry(`#${e.number}`)!]} time(s): it's tried again on the next look`); continue; }
      judge(label, carried, e, shown.length ? `no run's brief has it, though GitHub showed it to the outpost after (${seen.filter((s) => s.startsWith(`#${e.number}@`)).length} feedback marks for #${e.number} seen)` : "pending");
    }
    // New commits: with describe, each head after the first the trigger saw starts one description run.
    if (t.describe) {
      for (const n of [...new Set(ghEvents.filter((e) => e.repo === repo && e.event === "pull").map((e) => e.number))]) {
        const item = `${t.link}#${n}`;
        const heads = [...new Set(seen.filter((s) => s.startsWith(`#${n}^`)))];
        const runs = mine.filter((c) => c.about.describe && c.about.item === item && !c.restored);
        const pushes = ghEvents.filter((e) => e.repo === repo && e.event === "push" && e.number === n && ms(e.at) > made);
        const want = Math.max(0, heads.length - 1);
        const ended = runs.map(outcome);
        if (runs.length > want) row("twice", name, "fail", `${item}: ${runs.length} description runs for ${want} new head${want === 1 ? "" : "s"} it saw`, runs.map((c) => `started ${c.at}: ${outcome(c)}`));
        else if (runs.length < want) row("triggers", name, said(made).length ? "explained" : "fail", `${item}: ${want} new heads seen but ${runs.length} description runs`, said(made));
        else if (pushes.length && !want) row("triggers", name, "pending", `${item}: ${pushes.length} push${pushes.length === 1 ? "" : "es"} (${pushes.map((p) => p.token).join(", ")}) but no new head seen by the trigger yet`);
        else if (pushes.length) {
          // A description run cut off and picked up again from its saved transcript: the stand-in can't
          // tell what a picked-up Scribe run is for (its brief isn't in it), so it's found in the feed,
          // as a later "@scribe Pick up where this left off" run that finished, one for each.
          const unfinished = runs.filter((c) => !finished(c));
          const taken = new Set<string>();
          const pickedUp = unfinished.map((c) => {
            const p = scribePickUps.find((e) => !taken.has(e.id) && feedAt(e) > ms(c.at));
            if (p) taken.add(p.id);
            return p;
          });
          const allCarried = pickedUp.every(Boolean);
          row("triggers", name, allCarried ? "ok" : "fail", `${item}: ${pushes.length} push${pushes.length === 1 ? "" : "es"}, ${want} new head${want === 1 ? "" : "s"} seen, ${runs.length} description run${runs.length === 1 ? "" : "s"} (${ended.join("; ")})${unfinished.length && allCarried ? `: cut off, picked up again by itself and finished, ${pickedUp.map((e) => when(feedAt(e))).join(", ")}` : ""}`);
        }
      }
    }
  }
  // Runs picked up again after a break (a restored transcript): not a second start, but listed.
  const restored = modelCalls.filter((c) => c.fresh && c.restored);
  if (restored.length) notes.push(`${restored.length} run${restored.length === 1 ? " was" : "s were"} picked up again from a saved transcript: ${restored.slice(0, 6).map((c) => `${c.about?.kind === "job" ? `job ${c.about.job}` : c.about?.kind === "trigger" ? `${c.about.trigger} ${c.about.item}` : c.who} at ${c.at}`).join("; ")}.`);

  // Runs still waiting in the queue file at the end (queuefile.store.ts): kept across a restart, a
  // trigger's included, and started on the next start (restoreQueue). Not lost and not yet run: they
  // wait. A run started from it after a restart is a fresh start of the item's run, so if one ever
  // started twice (kept in the queue and also picked up), the counts per item above would show it.
  const queue = readJson<any>(join(camp, "queue.json"), null);
  for (const q of [...(queue?.queued ?? []), ...(queue?.running ?? [])]) {
    if (!q?.trigger) continue;
    row("triggers", String(q.trigger.trigger?.name ?? "?"), "pending", `a run for ${q.trigger.item?.id ?? q.label ?? "an item"} was still ${(queue?.running ?? []).includes(q) ? "going" : "waiting"} in camp/queue.json at the end: kept across a restart, it starts (or is picked up) on the next start`);
  }

  // ---------- The night shift ----------
  // camp/night/<day>.json: written as a night starts and after each chore (steps), with how often
  // that night was started (tries; NIGHT_TRIES is 3). A night cut off part-way carries on from the
  // chore after the last one recorded, so no chore is in steps twice; a chore cut off part-way runs
  // again from its start, like a job's slot (F6). A night that didn't finish is reported as over by
  // readNight (nightshift.service.ts, #745), on the morning card and the Settings line, with a note
  // naming the chores not done: after its third try, or once its hours have ended with tries to
  // spare. Until then it's under way. Read here the way readNight reads it, not by calling it: that
  // takes the camp from the working folder, the hours from the settings, and the zone from the
  // process, where this has the soak's records, the outpost's clock and its zone. So the only night
  // nobody would hear of is one whose record can't be read (readRecord gives nothing).
  const nightDir = join(camp, "night");
  const settings = readJson<any>(join(camp, "settings.json"), {});
  const nightTo = /^\d{1,2}:\d{2}$/.test(String(settings?.drive?.nightTo ?? "")) ? String(settings.drive.nightTo).padStart(5, "0") : "05:00";
  const nightFrom = /^\d{1,2}:\d{2}$/.test(String(settings?.drive?.nightFrom ?? "")) ? String(settings.drive.nightFrom).padStart(5, "0") : "01:00";
  const endOutpost = end + ([...clock].reverse().find((c) => c.real <= end)?.offset ?? 0);
  let nightFiles: string[] = [];
  try { nightFiles = readdirSync(nightDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch { /* no night yet */ }
  for (const f of nightFiles) {
    const r = readJson<any>(join(nightDir, f), null);
    const day = f.slice(0, 10);
    if (!r || typeof r !== "object") { row("night", day, "fail", `camp/night/${f} can't be read: readNight gives nothing for it, so no card or line says how that night went`); continue; }
    const steps: string[] = Array.isArray(r.steps) ? r.steps : [];
    const tries = Number(r.tries ?? 1);
    const twice = [...new Set(steps.filter((x, i) => steps.indexOf(x) !== i))];
    if (twice.length) row("twice", `night ${day}`, "fail", `chore${twice.length === 1 ? "" : "s"} ${twice.join(", ")} recorded twice in one night`, [`steps: ${steps.join(", ")}`]);
    const again = tries > 1 ? ` It was started ${tries} times: each carried on from the chore after the last one recorded (a chore cut off part-way ran again from its start, like a job's slot: F6).` : "";
    if (r.finished) { row("night", day, tries > 1 ? "explained" : "ok", `finished, ${steps.length} chore${steps.length === 1 ? "" : "s"} (${steps.join(", ") || "none recorded"}).${again}`); continue; }
    const left = NIGHT_STEPS.filter((x) => !steps.includes(x));
    const leftSaid = `${left.join(", ")} ${left.length === 1 ? "wasn't" : "weren't"} done`;
    if (tries >= 3) { row("night", day, "explained", `started ${tries} times and not finished: the morning card and Settings say "The night shift was started 3 times and didn't finish: ${leftSaid}" (readNight).${again}`); continue; }
    // Its hours end at nightTo on `day`, or the next day if they cross midnight (hoursPast in nightshift.service.ts).
    const over = (slotsOn(nightFrom > nightTo ? nextDate(day) : day, nightTo, zone).at[0] ?? Infinity) <= endOutpost;
    row("night", day, over ? "explained" : "pending", over
      ? `cut short: started ${tries} time${tries === 1 ? "" : "s"}, not finished, and its hours (to ${nightTo}) were over by the end: the morning card and Settings say "The night shift was cut off and its hours ended before it was started again: ${leftSaid}" (readNight).${again}`
      : `under way at the end: ${steps.join(", ") || "no chore"} done so far, ${tries} tr${tries === 1 ? "y" : "ies"}; inside its hours (to ${nightTo}) it can still be carried on`, Array.isArray(r.notes) ? r.notes.slice(0, 4) : []);
  }

  // ---------- Side effects ----------
  // Writes to GitHub: an unattended outpost posts nothing (triggers.service.ts), so any write is one too many.
  const writes = calls.filter((c) => c.kind === "write");
  const sameWrite = new Map<string, number>();
  for (const c of writes) sameWrite.set(JSON.stringify(c.args), (sameWrite.get(JSON.stringify(c.args)) ?? 0) + 1);
  for (const [args, n] of sameWrite) row("twice", "GitHub", "fail", `a write to GitHub${n > 1 ? `, ${n} times` : ""}: gh ${JSON.parse(args).join(" ").slice(0, 160)}`);
  if (records && !writes.length) row("twice", "GitHub", "ok", `${calls.length} calls to GitHub, none of them a write`);
  // The script-only job's marks: one line per run, naming the run before it. Two lines naming the same one: one slot, run twice.
  if (marks.length) {
    const byPrev = new Map<string, number>();
    for (const m of marks) byPrev.set(m, (byPrev.get(m) ?? 0) + 1);
    const twice = [...byPrev].filter(([, n]) => n > 1);
    for (const [m, n] of twice) {
      const job = m.split(" ")[0], after = ms(m.split("after=")[1]);
      // The runs that wrote these lines: the ones after the run they name (whose own start is at or just after it, by the outpost's clock).
      const later = jobEvents.filter((e) => e.name === job && e.outcome === "running" && ms(e.time) >= after).map((e) => ms(e.time)).sort((a, b) => a - b).slice(1, n + 1);
      const saids = later.length === n ? later.slice(1).map((r, k) => cutOff(job, toReal(later[k]), toReal(r))) : [];
      const said = saids.length && saids.every((x) => x.length) ? saids.flat() : [];
      row("twice", job, said.length ? "explained" : "fail", `its script ran ${n} times for one slot (each line names the same run before it: ${m})${rerun(job, said)}`, said);
    }
    if (!twice.length) row("twice", marks[0].split(" ")[0], "ok", `its script ran ${marks.length} times, each after a different run`);
  }
  // Job runs that reached the model: two starts of one job closer than the interval allow are a slot run twice.
  const jobStarts = modelCalls.filter((c) => c.fresh && c.about?.kind === "job" && !c.refused && !c.restored);
  for (const job of jobs) {
    const every = /^every\s+(\d+)\s*m/i.exec(String(job.schedule));
    if (!every) continue;
    const L = Number(every[1]) * MIN;
    const list = jobStarts.filter((c) => c.about.job === job.name).map((c) => ms(c.at));
    // (Across a clock moved forward, a run is due at once: only starts the outpost's clock also has close together count.)
    const outpostAt = (r: number) => r + ([...clock].reverse().find((c) => c.real <= r)?.offset ?? 0);
    for (let i = 0; i + 1 < list.length; i++) if (list[i + 1] - list[i] < L / 2 - 30_000 && Math.abs(outpostAt(list[i + 1]) - outpostAt(list[i])) < L / 2) {
      const said = cutOff(job.name, list[i], list[i + 1]);
      row("twice", job.name, said.length ? "explained" : "fail", `the model was asked to start "${job.name}" twice, ${Math.round((list[i + 1] - list[i]) / 1000)}s apart${rerun(job.name, said)}`, said);
    }
  }

  // ---------- What the outpost keeps too little of ----------
  // A poll that failed while GitHub was down: is that anywhere in camp/ afterwards?
  if (records) {
    const failures = calls.filter((c) => c.code !== 0);
    if (failures.length) {
      const from = Math.min(...failures.map((c) => ms(c.at))), to = Math.max(...failures.map((c) => ms(c.at))) + 10 * MIN;
      const kept = [...errors.filter((e) => toReal(ms(e.at ?? e.time)) >= from && toReal(ms(e.at ?? e.time)) <= to), ...feed.filter((e) => e.type === "notice" && feedAt(e) >= from && feedAt(e) <= to)]
        .filter((e) => /github|\bgh\b|graphql/i.test(`${e.message ?? ""} ${e.what ?? ""} ${e.text ?? ""}`));
      if (!kept.length) missing.push(`GitHub failed ${failures.length} of the outpost's ${calls.length} calls (${[...new Set(failures.map((c) => c.fault))].join(", ")}), and nothing in camp/errors.jsonl or the feed says so: a failed poll leaves only triggers.json's lastError, which the next good poll clears (pollFailed in triggers.service.ts), and pulls.json's error, cleared the same way. After the fact, an outage can't be told from a quiet day.`);
    }
    missing.push("A job's run in the feed (\"job\" events) doesn't say which slot it was for (the lastRun it was claimed at), so which scheduled time a run answered is worked out here from the schedule. A slot handed back and run again (returnSlot) can't be told from a slot run twice, except by the inbox's \"(cut off)\" line.");
  }

  for (const [file, n] of torn) if (file.startsWith(camp)) missing.push(`${file.slice(outpost.length + 1)} has ${n} torn line${n === 1 ? "" : "s"}: a write cut part-way (out of disk, or killed mid-write), with the next one written on the end of it. The event cut short is lost to anything that reads the file (the page included); the one after it is read here from the end of the line.`);
  torn.clear();
  const counts = { ok: 0, explained: 0, fail: 0, pending: 0, unknown: 0 } as Record<Verdict, number>;
  for (const r of rows) counts[r.verdict]++;
  return { dir, outpost, pass: counts.fail === 0, rows, missing, counts, notes };
}

// ---------- The report ----------
export function printReport(r: Report, o: { quiet?: boolean } = {}): string {
  const out: string[] = [];
  out.push(`# Soak check: ${r.pass ? "PASS" : "FAIL"}`, "", `${r.dir}`, "", `ok ${r.counts.ok} · explained ${r.counts.explained} · failed ${r.counts.fail} · pending ${r.counts.pending} · not checked ${r.counts.unknown}`, "");
  const areas: [Row["area"], string][] = [["soak", "The soak itself"], ["jobs", "Scheduled times"], ["watch", "Watch changes"], ["triggers", "Trigger events"], ["night", "The night shift"], ["twice", "Side effects, once each"]];
  for (const [area, title] of areas) {
    const list = r.rows.filter((x) => x.area === area && (!o.quiet || x.verdict !== "ok"));
    const all = r.rows.filter((x) => x.area === area);
    if ((area === "night" || area === "soak") && !all.length) continue; // the night shift is off unless it was switched on; the soak's own steps went as planned
    out.push(`## ${title} (${all.length} rows${o.quiet ? `, ${all.length - list.length} ok not shown` : ""})`, "");
    for (const x of list) {
      out.push(`- ${x.verdict.toUpperCase().padEnd(9)} ${x.subject}: ${x.what}`);
      for (const e of x.evidence) out.push(`    · ${e}`);
    }
    out.push("");
  }
  if (r.missing.length) { out.push("## What the outpost doesn't keep (to answer this from its own files)", ""); for (const m of r.missing) out.push(`- ${m}`); out.push(""); }
  if (r.notes.length) { out.push("## Notes", ""); for (const n of r.notes) out.push(`- ${n}`); out.push(""); }
  return out.join("\n");
}

// Run by itself: tsx tests/soak/check.ts <folder>
if (process.argv[1] && /check\.ts$/.test(process.argv[1])) {
  const dir = process.argv[2];
  if (!dir) { console.error("usage: tsx tests/soak/check.ts <a soak's records folder, or an outpost's folder>"); process.exit(2); }
  const r = check(dir);
  console.log(printReport(r));
  process.exit(r.pass ? 0 : 1);
}
