// Crew badges, counted: what each crew member has finished, how many in a row, and which badges
// (shared/crewbadges.ts) that comes to, from the quest log's lines and your ratings.
//
// How a line is read:
//   - Only the crew's work counts: never a turn of Velocity's crew member or one of the camp's own
//     small jobs.
//   - A quest is finished when its run ended "done". A failed check sends the same crew member
//     back, and each time is a line of its own with the same quest id: the quest still counts once,
//     and a fix that finishes is a "second wind". (The log doesn't say whether the checks passed in
//     the end, so a quest whose last run finished counts as finished.)
//   - A streak is finished quests in a row. A run that failed, was cut off, ran out of turns, went
//     over budget or was refused ends it; one you stopped neither adds to it nor ends it.
//   - An expedition's own line comes after its quests': when it finished and COMPANY or more of the
//     crew were sent out on it, each of them, and whoever led it, was part of a full company.
//
// Pure: it takes lines and returns counts, so tests run it on a made-up log and it never reads the
// camp. crewbadges.service.ts keeps it up with the real log; scripts/badges-count.ts prints it.

import { BADGE_COUNTS, COMPANY, CREW_BADGES, LONG_SECONDS, nextStep, stepMark, stepReached, type BadgeCount, type CrewBadge, type CrewBadgeId } from "../../shared/crewbadges.js";

// A quest log line, as far as this reads it (stores/questlog.store.ts, QuestEntry).
export type CountedLine = {
  time: string; kind: string; character: string; status: string; seconds?: number;
  project?: string; job?: string; expedition?: string; quest?: string; run?: string;
  skillUse?: { read?: string[] };
};
// A rating, as far as this reads it (services/memory/feedback.service.ts, Feedback): one per run, the latest.
export type CountedThumb = { time: string; agent: string; rating: string; auto?: boolean };

// A step of a badge, earned: when (the end of the run that did it, or the time of the rating), and which run.
export type Earned = { badge: CrewBadgeId; step: number; at: string; run?: string };
export type MemberCount = { counts: Record<BadgeCount, number>; streak: number; earned: Earned[] };

// Whose a line is, by handle: nobody's when it names no one in the crew now.
export type Who = (line: { character: string; run?: string }) => string | undefined;
// since: a handle's lines that ended before this (ms) are someone else's, who had the handle before.
export type CountOptions = { who: Who; since?: (id: string) => number | undefined };

// The crew member's handle in a run's id, "<expedition>:<quest>:<agent>:<n>" (agent.service.ts): lines
// logged since runs were stamped carry it, and older ones only the name of the day.
export function handleIn(run: string | undefined): string | undefined {
  const parts = run?.split(":") ?? [];
  const id = parts.length >= 4 ? parts[parts.length - 2] : undefined;
  return id && /^[a-z][a-z0-9]{1,19}$/.test(id) ? id : undefined;
}

type Member = { counts: Record<BadgeCount, number>; streak: number; projects: Set<string>; earned: Earned[] };
type Out = { sent: Set<string>; quests: Set<string> }; // an expedition that's still out: who was sent, and the quests seen
export type BadgeTally = {
  members: Map<string, Member>;
  out: Map<string, Out>;
  lines: number;               // lines read
  work: number;                // of those, the crew's work
  nobody: Map<string, number>; // work lines that named no one in the crew now, by the name on them
};

export const newTally = (): BadgeTally => ({ members: new Map(), out: new Map(), lines: 0, work: 0, nobody: new Map() });

const zero = (): Record<BadgeCount, number> => Object.fromEntries(BADGE_COUNTS.map((k) => [k, 0])) as Record<BadgeCount, number>;
function memberOf(t: BadgeTally, id: string): Member {
  let m = t.members.get(id);
  if (!m) t.members.set(id, (m = { counts: zero(), streak: 0, projects: new Set(), earned: [] }));
  return m;
}
// A count as it now stands, and any step of a badge that it has just reached.
function reached(m: Member, key: BadgeCount, value: number, at: string, run?: string) {
  const was = m.counts[key];
  m.counts[key] = value;
  for (const b of CREW_BADGES) {
    if (b.counts !== key) continue;
    for (let step = stepReached(b, was) + 1; step <= stepReached(b, value); step++) m.earned.push({ badge: b.id, step, at, ...(run ? { run } : {}) });
  }
}
const bump = (m: Member, key: BadgeCount, at: string, run?: string) => reached(m, key, m.counts[key] + 1, at, run);

// Lines added to a tally, in the log's order. The same tally can be given more lines later.
export function addLines(t: BadgeTally, lines: readonly CountedLine[], o: CountOptions): BadgeTally {
  for (const q of lines) {
    t.lines++;
    if (q.kind === "velocity" || q.kind === "small") continue;
    t.work++;
    const exp = q.expedition || undefined;
    // An expedition's own line (anything of it that isn't a quest): it's over, however it ended.
    const over = q.kind !== "quest" && exp ? t.out.get(exp) : undefined;
    if (q.kind !== "quest" && exp) t.out.delete(exp);
    const id = o.who(q);
    const start = Date.parse(q.time), end = (Number.isFinite(start) ? start : 0) + (q.seconds || 0) * 1000;
    const at = new Date(end).toISOString();
    const done = q.status === "done", stopped = q.status === "stopped";
    if (over && done && over.sent.size >= COMPANY) {
      for (const each of new Set(id ? [...over.sent, id] : over.sent)) if (theirs(o, each, end)) bump(memberOf(t, each), "company", at, q.run);
    }
    if (!id) { t.nobody.set(q.character, (t.nobody.get(q.character) ?? 0) + 1); continue; }
    if (!theirs(o, id, end)) continue;
    const m = memberOf(t, id);
    let again = false; // the same quest, sent back by a failed check
    if (q.kind === "quest" && exp) {
      const e = t.out.get(exp) ?? { sent: new Set<string>(), quests: new Set<string>() };
      t.out.set(exp, e);
      e.sent.add(id);
      if (q.quest) { const key = `${q.quest}|${id}`; again = e.quests.has(key); e.quests.add(key); }
    }
    if (again) {
      if (done) bump(m, "second", at, q.run);
      else if (!stopped) m.streak = 0;
      continue;
    }
    if (!done) { if (!stopped) m.streak = 0; continue; }
    bump(m, "finished", at, q.run);
    m.streak++;
    if (m.streak > m.counts.best) reached(m, "best", m.streak, at, q.run);
    if ((q.seconds || 0) >= LONG_SECONDS) bump(m, "long", at, q.run);
    if (q.job) bump(m, "jobs", at, q.run);
    if (q.project && q.project !== "general" && !m.projects.has(q.project)) { m.projects.add(q.project); bump(m, "projects", at, q.run); }
    if (q.skillUse?.read?.length) bump(m, "skilled", at, q.run);
  }
  return t;
}
const theirs = (o: CountOptions, id: string, end: number) => { const from = o.since?.(id); return from === undefined || end >= from; };

// What a tally comes to, with your ratings counted in: every crew member with anything to show, by
// handle. Ratings are counted afresh each time, since the latest one for a run replaces the one before.
export function counted(t: BadgeTally, thumbs: readonly CountedThumb[], o: CountOptions): Map<string, MemberCount> {
  const ups = new Map<string, string[]>(); // handle → when each run of theirs was rated up by hand
  for (const f of thumbs) {
    if (f.rating !== "up" || f.auto) continue;
    const id = o.who({ character: f.agent });
    const when = Date.parse(f.time);
    if (!id || !Number.isFinite(when) || !theirs(o, id, when)) continue;
    ups.set(id, [...(ups.get(id) ?? []), f.time]);
  }
  const favourite = CREW_BADGES.filter((b) => b.counts === "ups");
  const result = new Map<string, MemberCount>();
  for (const id of new Set([...t.members.keys(), ...ups.keys()])) {
    const m = t.members.get(id);
    const times = (ups.get(id) ?? []).sort();
    const earned = [...(m?.earned ?? [])];
    for (const b of favourite) b.steps.forEach((n, i) => { if (times.length >= n) earned.push({ badge: b.id, step: i + 1, at: times[n - 1] }); });
    earned.sort((a, b) => a.at.localeCompare(b.at));
    result.set(id, { counts: { ...(m?.counts ?? zero()), ups: times.length }, streak: m?.streak ?? 0, earned });
  }
  return result;
}

export const countBadges = (lines: readonly CountedLine[], thumbs: readonly CountedThumb[], o: CountOptions): Map<string, MemberCount> =>
  counted(addLines(newTally(), lines, o), thumbs, o);

// The highest step of each badge in a list of earned ones.
export function stepsOf(earned: readonly Pick<Earned, "badge" | "step">[]): Map<CrewBadgeId, number> {
  const steps = new Map<CrewBadgeId, number>();
  for (const e of earned) steps.set(e.badge, Math.max(steps.get(e.badge) ?? 0, e.step));
  return steps;
}

// ---------- The count, written out ----------
// For scripts/badges-count.ts: what each crew member would have, and how many of the crew each
// step's number would reach, so the numbers can be set against a real log. Counts, names and dates
// only: nothing of what was asked or answered. say: the pack's words put where the {tokens} stand
// (words.service.ts); left out, the text keeps its tokens.
export type CountReport = {
  lines: number; work: number; ratings: number;
  nobody: { name: string; lines: number }[];
  members: { id: string; name: string; counts: Record<BadgeCount, number>; streak: number; badges: { id: CrewBadgeId; name: string; step: number; mark: string; at: string; count: number; next?: number }[] }[];
  reach: { id: CrewBadgeId; name: string; steps: { count: number; members: number }[] }[];
};

type Say = (text: string) => string;
export function countReport(t: BadgeTally, thumbs: readonly CountedThumb[], o: CountOptions & { name: (id: string) => string; say?: Say }): CountReport {
  const all = counted(t, thumbs, o), say = o.say ?? ((text: string) => text);
  const members = [...all].map(([id, m]) => {
    const steps = stepsOf(m.earned);
    const badges = (CREW_BADGES as readonly CrewBadge[]).filter((b) => steps.has(b.id as CrewBadgeId)).map((b) => {
      const step = steps.get(b.id as CrewBadgeId)!, count = m.counts[b.counts], next = nextStep(b, count);
      return { id: b.id as CrewBadgeId, name: say(b.name), step, mark: stepMark(b, step), at: m.earned.find((e) => e.badge === b.id && e.step === step)!.at, count, ...(next ? { next } : {}) };
    });
    return { id, name: o.name(id), counts: m.counts, streak: m.streak, badges };
  }).sort((a, b) => b.counts.finished - a.counts.finished || a.name.localeCompare(b.name));
  const reach = (CREW_BADGES as readonly CrewBadge[]).map((b) => ({
    id: b.id as CrewBadgeId, name: say(b.name),
    steps: b.steps.map((count) => ({ count, members: members.filter((m) => m.counts[b.counts] >= count).length })),
  }));
  return { lines: t.lines, work: t.work, ratings: thumbs.length, nobody: [...t.nobody].map(([name, lines]) => ({ name, lines })).sort((a, b) => b.lines - a.lines), members, reach };
}

export function formatCountReport(r: CountReport, say: Say = (text) => text): string {
  const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
  const out: string[] = [say(`{Crew} badges, counted from ${n(r.lines, "line")} of the {log} (${n(r.work, "line")} of the {crew}'s work) and ${n(r.ratings, "rating")}. Nothing is written.`), ""];
  if (!r.members.length) out.push(say("Nobody in the {crew} has a finished {quest} on the {log} yet."), "");
  for (const m of r.members) {
    out.push(say(`${m.name} (@${m.id}): ${m.counts.finished.toLocaleString("en-US")} finished ${m.counts.finished === 1 ? "{quest}" : "{quests}"}, ${m.streak} in a row now, best ${m.counts.best}`));
    for (const b of m.badges) out.push(`  ${`${b.name}${b.mark ? ` ${b.mark}` : ""}`.padEnd(22)} since ${b.at.slice(0, 10)}${b.next ? `   (${b.count} of ${b.next} for the next step)` : ""}`);
    if (!m.badges.length) out.push("  No badges yet.");
    out.push("");
  }
  out.push(say("How many of the {crew} each number reaches:"));
  for (const b of r.reach) out.push(`  ${b.name.padEnd(16)} ${b.steps.map((s) => `${s.count}: ${s.members}`).join("   ")}`);
  if (r.nobody.length) {
    out.push("", say("Lines that name no one in the {crew} now, and count for nobody:"));
    for (const x of r.nobody.slice(0, 12)) out.push(`  ${(x.name || "(no name)").padEnd(22)} ${n(x.lines, "line")}`);
    if (r.nobody.length > 12) out.push(`  and ${n(r.nobody.length - 12, "other name")}`);
  }
  return out.join("\n");
}
