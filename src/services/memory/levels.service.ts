// How much of memory's upkeep happens without you: the automation levels (decided 12/05/2026).
//
// Each kind of change to memory gets a level, set by how many prompts it reaches and whether it can be
// undone without loss:
//   1  automatic: applied at once, logged with its before and after, undoable in one click for 7 days
//   2  automatic unless you say no: shown on the page and in the morning brief, and applied 24 hours after you were first
//      shown it (vetoclock.service.ts) unless you veto it
//   3  always asks you: it waits in the Inbox until you approve it
//
// This file is only the decisions, with no files and no camp: what level a change gets, given the
// table, your record on that kind and that source, the circuit breaker and the setting. keeping.service.ts
// applies them (and keeps the record in stores/memauto.store.ts). A producer marks each change with
// what it is (its kind), whether it passed the lossless check (lossless.service.ts), where it came from,
// and, for a rule drafted from evidence, how strong that evidence is.

export type Level = 1 | 2 | 3;
export type AutoKind =
  // Notes
  | "note-drop"        // a new note dropped: a note or rule already says it (by meaning, 0.72 and up)
  | "note-hygiene"     // a doubled date or an empty line put right
  | "note-merge"       // notes merged, in one place or across places
  | "note-covered"     // a note dropped that a rule or a broader place covers
  | "note-archive"     // a stale note moved to the archive
  | "tombstone-clear"  // an expired tombstone cleared
  | "note-keep"        // a suggested note kept
  | "note-fold"        // a suggested note folded into the note it updates
  // Rules
  | "rule-tighten"     // reworded shorter, saying the same
  | "rule-reword"      // reworded to say plainly what runs kept getting wrong (it broke in 2 or more runs)
  | "rule-narrow"      // moved to a narrower place
  | "rule-retire-quiet"   // retired after 8 weeks without bearing on a run (it still gets its 7 days in the archive)
  | "rule-retire-project" // retired with its project, when the project is archived
  | "rule-retire-gone"    // retired because what it's about (a path it names) is gone
  | "rule-retire-against" // retired (or narrowed) because your corrections went against it
  | "rule-add"         // a new rule (level 2 on strong evidence, else 3)
  | "rule-merge"       // two or more rules that say the same, as one
  | "rule-trade"       // a strong rule in, the place's weakest out, at the cap
  | "rule-generalize"  // narrow rules into one broader rule
  | "rule-widen"       // moved to a wider place (camp most of all)
  | "rule-split";      // steps split out into a skill

// level: where it starts. lossless: it needs the check to pass, or it asks. area: which half of the setting turns it on.
export type LevelRow = { level: Level; area: "notes" | "rules"; lossless?: boolean; says: string };
export const LEVELS: Record<AutoKind, LevelRow> = {
  "note-drop": { level: 1, area: "notes", says: "Dropped a note already kept" },
  "note-hygiene": { level: 1, area: "notes", says: "Put a note's date right" },
  "note-merge": { level: 1, area: "notes", lossless: true, says: "Merged notes" },
  "note-covered": { level: 1, area: "notes", lossless: true, says: "Dropped a note a rule covers" },
  "note-archive": { level: 1, area: "notes", says: "Archived a stale note" },
  "tombstone-clear": { level: 1, area: "notes", says: "Cleared an expired tombstone" },
  "note-keep": { level: 3, area: "notes", says: "Kept a suggested note" },
  "note-fold": { level: 3, area: "notes", lossless: true, says: "Updated a note with a new lesson" },
  "rule-tighten": { level: 1, area: "rules", lossless: true, says: "Reworded a rule shorter" },
  "rule-reword": { level: 3, area: "rules", lossless: true, says: "Reworded a rule runs kept breaking" },
  "rule-narrow": { level: 1, area: "rules", says: "Moved a rule to a narrower place" },
  "rule-retire-quiet": { level: 1, area: "rules", says: "Retired a rule that went quiet" },
  "rule-retire-project": { level: 1, area: "rules", says: "Retired a rule with its project" },
  "rule-retire-gone": { level: 2, area: "rules", says: "Retired a rule whose subject is gone" },
  "rule-retire-against": { level: 3, area: "rules", says: "Retired a rule your corrections went against" },
  "rule-add": { level: 3, area: "rules", says: "Added a rule" },
  "rule-merge": { level: 2, area: "rules", lossless: true, says: "Merged rules" },
  "rule-trade": { level: 2, area: "rules", lossless: true, says: "Traded a rule at the cap" },
  "rule-generalize": { level: 3, area: "rules", says: "Generalized rules" },
  "rule-widen": { level: 3, area: "rules", says: "Moved a rule to a wider place" },
  "rule-split": { level: 3, area: "rules", says: "Split a rule's steps into a skill" },
};
export const AUTO_KINDS = Object.keys(LEVELS) as AutoKind[];
export const isAutoKind = (k: unknown): k is AutoKind => typeof k === "string" && k in LEVELS;

// Who suggests notes: each keeps two records, its new notes and its updates to a note (folds), and earns
// each on its own at TRUST_AT. They aren't one record because they aren't one question: a source's new
// notes can be mostly turned down while its updates are mostly approved, and together neither is earned.
export type KeepFrom = "suggestion" | "crew" | "review" | "retro" | "debrief" | "pr-study" | "remember";
export const FROM_SAYS: Record<KeepFrom, string> = {
  suggestion: "suggestions after a run", crew: "lessons after delegated work", review: "the learning review",
  retro: "the weekly retro", debrief: "ticket debriefs", "pr-study": "PR studies", remember: "notes about you saved with remember",
};

// The setting (memoryCare.auto): off, notes only, or notes and rules (the default).
export type AutoSetting = "off" | "notes" | "notes+rules";
export const AUTO_SETTINGS: AutoSetting[] = ["off", "notes", "notes+rules"];

export const TRUST_AT = 0.8, TRUST_OVER = 20;  // approved at 80% or more over the last 20 decisions
export const BREAKER_AT = 2, BREAKER_DAYS = 7; // undone or vetoed twice in a week: down a level until you raise it again
export const UNDO_DAYS = 7;                     // how long an automatic change can be undone
export const VETO_HOURS = 24;                   // how long a level-2 change waits for your no
export const AUTO_MAX = 20;                     // automatic changes in any 24 hours (a night's worth): past it, they ask
// A strong rule (level 2): this much evidence, over this many days, at least one of it a correction or a note on a rating.
export const STRONG_PIECES = 5, STRONG_DAYS = 3;

// One decision on a change: yours (approve or turn down), or an undo or a veto of an automatic one.
// bulk: one of several answered with one click ("Approve all", "Keep all", "Dismiss all"). It isn't a look at this
// change on its own, so it doesn't count toward trust's rate; it still counts for the breaker, and what was
// dismissed that way holds a record back from being earned while there's more of it than was kept (trust).
export type Decision = { time: string; kind: AutoKind; from?: string; ok: boolean; by: "you" | "undo" | "veto"; bulk?: true };
// What a rule's evidence comes to. external: every piece of it came from outside the camp's own
// work with you (a PR study's reviewers, a ticket's debrief), so it's never added without asking.
export type Strength = { pieces: number; days: number; strong: boolean; external?: true };
// What a producer says of its change. supersede: a fold whose new point changes what the note said
// (port 3000 → 8080), not one that adds to it.
// projectSteps: a project's rule that carries steps, which would go live as everyone's skill (there are no project skills).
// broke: a reword drafted because runs kept breaking the rule, which changes what the rule asks of the crew
// (a tighten only says the same in fewer words).
export type Mark = { kind: AutoKind; lossless?: boolean; from?: string; against?: boolean; preventive?: boolean; evidence?: Strength; underCap?: boolean; supersede?: boolean; projectSteps?: boolean; broke?: boolean };

// A record's approval rate over its last TRUST_OVER decisions: earned when there are that many and the rate is TRUST_AT or more.
// A bulk answer isn't one of them: twenty clicks of "Approve all" earn nothing, and a queue cleared with
// "Dismiss all" isn't twenty turn-downs against the sources in it.
// It's a different thing when most of what a record brought was cleared away: twenty kept one by one
// beside a hundred and sixty dismissed at a click isn't a record that's kept without asking. So it isn't
// earned while more of it was dismissed in bulk, since the first of the decisions the rate is over,
// than was approved among them. What was swept away before those is behind it.
function lately(decisions: Decision[], match: (d: Decision) => boolean): { last: Decision[]; kept: number; swept: number } {
  const mine = decisions.filter(match);
  const last = mine.filter((d) => !d.bulk).slice(-TRUST_OVER);
  const swept = mine.slice(last.length ? mine.indexOf(last[0]) : 0).filter((d) => d.bulk && !d.ok).length;
  return { last, kept: last.filter((d) => d.ok).length, swept };
}
export function trust(decisions: Decision[], match: (d: Decision) => boolean): { rate: number; n: number; earned: boolean } {
  const { last, kept, swept } = lately(decisions, match);
  const rate = last.length ? kept / last.length : 0;
  return { rate, n: last.length, earned: last.length >= TRUST_OVER && rate >= TRUST_AT && swept <= kept };
}
// Whether that alone keeps a record from being earned, for a card to say so.
export function sweptMost(decisions: Decision[], match: (d: Decision) => boolean): boolean {
  const { last, kept, swept } = lately(decisions, match);
  return last.length >= TRUST_OVER && kept / last.length >= TRUST_AT && swept > kept;
}

// A source's record on one of the two things it suggests: its new notes, or its updates to a note.
export const keepTrust = (decisions: Decision[], from: string, kind: "note-keep" | "note-fold") => trust(decisions, (d) => d.from === from && d.kind === kind);

// The breaker's keys: a kind, or a source.
export const kindKey = (k: AutoKind) => `kind:${k}`;
export const fromKey = (f: string) => `from:${f}`;
// Whether undos and vetoes in the last week trip the breaker for this key. raised: when you last
// raised it again (what came before that is forgiven).
export function trips(decisions: Decision[], key: string, now = Date.now(), raised = 0): boolean {
  const since = Math.max(raised, now - BREAKER_DAYS * 86_400_000);
  return decisions.filter((d) => !d.ok && d.by !== "you" && new Date(d.time).getTime() >= since && (kindKey(d.kind) === key || (!!d.from && fromKey(d.from) === key))).length >= BREAKER_AT;
}

// The breakers a change answers to: its source's, and its kind's (a kept note or an update to one goes by its source alone: two undone from one source put both of its records back to asking).
export const breakerKeys = (kind: AutoKind, from?: string): string[] =>
  (kind === "note-keep" || kind === "note-fold") && from ? [fromKey(from)] : [kindKey(kind), ...(from ? [fromKey(from)] : [])];
export const strongEnough = (s?: Strength) => !!s && s.pieces >= STRONG_PIECES && s.days >= STRONG_DAYS && s.strong;

// The level a change gets, and why: a clause that ends "Put to you because …" on a card that asks, and
// sits in brackets after "Applies on its own … unless you turn it down" on one that waits.
// tripped: the breaker keys that are down; recent: automatic changes made in the last 24 hours, with the
// held ones that you've been shown and that are waiting out their day (soon: how many of recent those are),
// since they'll be made within it. unseen: held ones you haven't been shown. Those aren't changes made, and
// can wait for good, so they never use up the day's limit; as many again may wait, and past that a change
// that would join them is put to you instead.
export function levelOf(mark: Mark, ctx: { setting: AutoSetting; decisions: Decision[]; tripped: Set<string>; recent: number; soon?: number; unseen?: number }): { level: Level; why: string } {
  const row = LEVELS[mark.kind];
  if (!row) return { level: 3, why: "it isn't a change the levels know" };
  if (row.lossless && mark.lossless !== true) return { level: 3, why: "the lossless check didn't pass" };
  if (mark.against) return { level: 3, why: "it goes against one of your corrections" };
  // A reword for a rule that keeps breaking changes what the rule means: no trust or setting lowers it.
  if (mark.broke) return { level: 3, why: "it changes what a rule says, after runs kept breaking it" };
  // A fold that replaces what a note said always asks: no source earns that (the breaker and the setting only ever ask too).
  if (mark.supersede && mark.kind === "note-fold") return { level: 3, why: "it replaces what a note said" };
  // A project's rule with steps: they'd go live as everyone's skill, so it always asks.
  if (mark.projectSteps) return { level: 3, why: "its steps would go live as a skill for everyone, not just this project" };
  // A guardrail or a style rule is obeyed without a trace, so going quiet says little: retiring one for it,
  // or trading one out as the weakest at the cap, always asks.
  if ((mark.kind === "rule-retire-quiet" || mark.kind === "rule-trade") && mark.preventive) return { level: 3, why: "it's a rule that guards against something, and those can go quiet while they work" };
  // A rule drafted only from what came from outside (PR studies, ticket debriefs) always asks: neither
  // strong evidence nor trust in the kind lowers it.
  if ((mark.kind === "rule-add" || mark.kind === "rule-trade") && mark.evidence?.external) return { level: 3, why: "all of its evidence came from PR studies or ticket debriefs, not from your own work here" };
  const keep = mark.kind === "note-keep" || mark.kind === "note-fold";
  let level: Level = row.level;
  let why = mark.kind === "note-fold" ? `updates from here ask until you've approved ${Math.round(TRUST_AT * TRUST_OVER)} of the last ${TRUST_OVER}`
    : keep ? `notes from here ask until you've kept ${Math.round(TRUST_AT * TRUST_OVER)} of the last ${TRUST_OVER}`
    : mark.kind === "rule-add" ? "the evidence isn't strong enough to add it on its own"
    : `changes like this ask until you've approved ${Math.round(TRUST_AT * TRUST_OVER)} of the last ${TRUST_OVER}`;
  if (mark.kind === "rule-add" && strongEnough(mark.evidence) && mark.lossless === true && mark.underCap !== false) { level = 2; why = "strong evidence"; }
  // Earned: a source whose new notes you keep 80% of the time keeps them on its own, and one whose
  // updates you approve that often makes those on its own (each by its own record: keepTrust); any other
  // kind you approve that often moves down one level.
  if (keep) {
    if (mark.from && keepTrust(ctx.decisions, mark.from, mark.kind as "note-keep" | "note-fold").earned) { level = 1; why = "its source earned it"; }
    else if (mark.from && sweptMost(ctx.decisions, (d) => d.from === mark.from && d.kind === mark.kind)) why = "more from here was dismissed at one click than you kept one by one";
  }
  else if (level > 1 && trust(ctx.decisions, (d) => d.kind === mark.kind).earned) { level = (level - 1) as Level; why = "you approve most changes like it"; }
  else if (level > 1 && level === row.level && sweptMost(ctx.decisions, (d) => d.kind === mark.kind)) why = "more changes like it were dismissed at one click than you approved one by one";
  if (breakerKeys(mark.kind, mark.from).some((key) => ctx.tripped.has(key))) { level = Math.min(3, level + 1) as Level; why = "you undid or turned down two like it this week"; }
  if (level < 3 && (ctx.setting === "off" || (ctx.setting === "notes" && row.area === "rules"))) return { level: 3, why: ctx.setting === "off" ? "changes on their own are off in Settings → Memory" : "Settings → Memory lets only notes change on their own" };
  if (level < 3 && ctx.recent >= AUTO_MAX) return { level: 3, why: ctx.soon ? `the last day's automatic changes and the ones waiting out their 24 hours come to ${ctx.recent}, and ${AUTO_MAX} is the most in a day` : `there have been ${AUTO_MAX} automatic changes in the last day` };
  if (level === 2 && (ctx.unseen ?? 0) >= AUTO_MAX) return { level: 3, why: `${ctx.unseen} changes are already waiting for you to see them` };
  return { level, why };
}
