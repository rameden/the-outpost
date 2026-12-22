// Rules: the primary tier of memory. Short, imperative, durable lines, loaded into every prompt
// they apply to in full, held to a small cap per place, and changed only with the user's OK.
// Notes (about-you.md, a project's notes.md, a crew member's memory.md) stay as they are, and are
// fitted into the room the rules leave (rulesBlock below).
//
//   camp/rules.json   { version, rules, archive, tombstones }
//                     rules: every rule in force, every place ("camp", "project:<id>", "agent:<id>")
//                     archive: retired rules, each with the day it was retired. One that isn't
//                       used again for a week is taken out by the night shift (ruleopt.service.ts),
//                       leaving a tombstone
//                     tombstones: what's left of an expired rule: its id, place, words and dates,
//                       so the engine doesn't propose it again without new evidence
//
// A rule keeps its id through a reword or a move, so what's learned about it (its evidence, its
// history) stays with it. Its why is kept for the panel and never put in a crew member's prompt (the
// rule engine shows it to the small model when it rewords a rule that keeps breaking: ruleopt.service.ts).
//
// Nothing here imports the rest of the camp, so any service can use it without import cycles.

import { randomBytes } from "node:crypto";
import { changingFile, readJsonOr, writeJsonAtomic } from "../utils/atomic.js";
import { redact } from "../utils/redact.js";
import { FLAG_SAYS, flagInjection, stripInvisible } from "../utils/injection.js";
import { fixable } from "../utils/errors.js";
import { campFile } from "../config/paths.js";

export const RULES_PATH = campFile("rules.json");

export type RulePlace = "camp" | `project:${string}` | `agent:${string}`;
// Where a rule came from: a run, a note, a correction, a rating… (later phases fill these in).
export type Evidence = { kind: string; ref?: string; time: string; text?: string };
export type RuleChange = "added" | "reworded" | "merged" | "moved" | "split";
// before: the text before a reword, or the place before a move. from: the rules merged or split into this one.
export type RuleEvent = { time: string; change: RuleChange; from?: string[]; before?: string };
export type Rule = {
  id: string;
  place: RulePlace;
  text: string;
  why?: string;
  skill?: string;
  evidence: Evidence[];
  added: string;
  approvedBy: ApprovedBy;
  // What sort of rule it is (inferred from its words when absent): a preventive one (invariant or style)
  // is obeyed quietly, so it waits twice as long before it's retired for going quiet, and asks.
  kind?: RuleKind;
  // Set on the rule's card: it's never retired for going quiet.
  neverAutoRetire?: boolean;
  history: RuleEvent[];
  // The notes its approval takes out (a rule add that replaces notes). Kept until they're gone from their
  // places, so a crash between saving the rule and editing the notes is finished at the next start
  // (finishReplaced in keeping.service.ts); then cleared.
  replaced?: ReplacedNote[];
};
export type ReplacedNote = { where: string; text: string };
export type RuleKind = "contextual" | "invariant" | "style";
const RULE_KINDS: RuleKind[] = ["contextual", "invariant", "style"];
const INVARIANT_RE = /\b(never|do not|don't|must not|forbidden|always|under no circumstances|before pushing|force[- ]push)\b/i;
const STYLE_RE = /\b(tone|concise|brief|formatting|comments|naming convention|markdown|no emojis|prose)\b/i;
// A rule's kind from its words: a guardrail ("never …", "always …") is invariant, one on how things read is style.
export function inferRuleKind(text: string): RuleKind {
  if (INVARIANT_RE.test(text)) return "invariant";
  if (STYLE_RE.test(text)) return "style";
  return "contextual";
}
export const kindOfRule = (r: Pick<Rule, "kind" | "text">): RuleKind => r.kind ?? inferRuleKind(r.text);
// Who let it in: you, on its own (an automatic change, level 1), or nobody said no in its 24 hours (level 2).
export type ApprovedBy = "you" | "auto" | "unvetoed";
const APPROVERS: ApprovedBy[] = ["you", "auto", "unvetoed"];
export type RetiredRule = Rule & { retired: string; reason?: string };
// text: its words (older tombstones may not have them); reason: why it was retired.
export type Tombstone = { id: string; place: RulePlace; added: string; retired: string; removed: string; text?: string; reason?: string };
export type RulesFile = { version: 1; rules: Rule[]; archive: RetiredRule[]; tombstones: Tombstone[] };

// How many rules each kind of place may hold (decided 12/05/2026).
export const RULE_CAPS = { camp: 15, project: 20, agent: 20 } as const;
export const RULE_MAX = 200; // characters in one rule: it's one line

const PROJECT_ID = /^[a-z0-9]{1,24}$/; // as a project's id (SAFE_ID)
const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

export function kindOf(place: string): keyof typeof RULE_CAPS | null {
  if (place === "camp") return "camp";
  const [kind, id = ""] = [place.slice(0, place.indexOf(":")), place.slice(place.indexOf(":") + 1)];
  if (kind === "project" && PROJECT_ID.test(id)) return "project";
  if (kind === "agent" && AGENT_ID.test(id)) return "agent";
  return null;
}
export const capOf = (place: RulePlace) => RULE_CAPS[kindOf(place)!];
const placeName = (place: RulePlace) =>
  place === "camp" ? "camp-wide rules" : place.startsWith("project:") ? `rules for project ${place.slice(8)}` : `rules for ${place.slice(6)}`;

const PLACE_FORMS = ["camp", "project:<id>", "agent:<id>"];
export function checkPlace(place: string): RulePlace {
  if (!kindOf(place)) throw fixable(`"${place}" isn't a place for rules: use ${PLACE_FORMS.map((f) => `"${f}"`).join(", ")}.`);
  return place as RulePlace;
}
// One line, said once: blanks run together, and what isn't one line or is too long is refused.
// Hidden text (tag characters, bidi overrides, variation-selector payloads) is refused here;
// concealment and override phrase checks run in the non-user rule callers (keeping.service.ts,
// memory.service.ts) so user-written rules aren't blocked by phrase false positives. Credentials
// are redacted and invisible characters stripped: a rule goes into every prompt of its place.
export function checkText(text: string): string {
  const input = String(text ?? "");
  const flag = flagInjection(input);
  if (flag === "hidden-text") throw fixable(`A rule can't be saved because ${FLAG_SAYS[flag]}.`);
  const raw = redact(stripInvisible(input));
  if (/[\r\n]/.test(raw.trim())) throw fixable("A rule is one line: put its steps in a skill, or split it into more than one rule.");
  const one = raw.replace(/\s+/g, " ").trim().replace(/^[-*]\s+/, "");
  if (!one) throw fixable("Write the rule: one short line saying what to do.");
  if (one.length > RULE_MAX) throw fixable(`That's ${one.length} characters; a rule is at most ${RULE_MAX}. Keep the rule short and put the reason in its why.`);
  return one;
}
const cleanNote = (text: string | undefined) => (text === undefined ? undefined : redact(stripInvisible(text)).replace(/\s+/g, " ").trim());
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const replacedOf = (v: unknown): ReplacedNote[] => (Array.isArray(v) ? v : [])
  .filter((n: any) => n && typeof n.where === "string" && typeof n.text === "string").map((n: any) => ({ where: n.where, text: n.text }));
const empty = (): RulesFile => ({ version: 1, rules: [], archive: [], tombstones: [] });
const isRule = (r: any): r is Rule => !!r && typeof r.id === "string" && typeof r.text === "string" && typeof r.place === "string" && !!kindOf(r.place);

// The rules as they were last read here, for while the file can't be opened.
let good: { camp: string; raw: unknown } | null = null;

// The whole file. Missing or broken: no rules (a broken one is kept aside by readJsonOr). There but
// can't be opened: the rules as last read, so a run goes on under them, and the page and the terminal
// say so; a change to them is refused until it can be read. With none read yet it throws, naming the
// file: a run without the rules you wrote would look like any other, so it ends saying why instead.
export function loadRules(): RulesFile {
  const camp = process.cwd();
  let opened = true;
  const raw = readJsonOr(RULES_PATH, null, (err) => {
    if (good?.camp !== camp) throw err;
    opened = false;
    return structuredClone(good.raw);
  }) as any;
  if (opened) good = raw ? { camp, raw: structuredClone(raw) } : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty();
  const fix = (r: any) => {
    const { kind, neverAutoRetire, replaced, ...rest } = r;
    const notes = replacedOf(replaced);
    return { ...rest, evidence: Array.isArray(r.evidence) ? r.evidence : [], history: Array.isArray(r.history) ? r.history : [], approvedBy: APPROVERS.includes(r.approvedBy) ? r.approvedBy as ApprovedBy : "you",
      ...(RULE_KINDS.includes(kind) ? { kind: kind as RuleKind } : {}), ...(neverAutoRetire === true ? { neverAutoRetire: true } : {}),
      ...(notes.length ? { replaced: notes } : {}) };
  };
  return {
    version: 1,
    rules: (Array.isArray(raw.rules) ? raw.rules : []).filter(isRule).map(fix),
    archive: (Array.isArray(raw.archive) ? raw.archive : []).filter((r: any) => typeof r?.retired === "string" && isRule(r)).map(fix) as RetiredRule[],
    tombstones: Array.isArray(raw.tombstones) ? raw.tombstones.filter((t: any) => t && typeof t.id === "string") : [],
  };
}
// Inside a step the write waits for its end: this only says there's something to write.
let dirty = false;
const save = (_file: RulesFile) => { dirty = true; };

// Several changes as one: every change made inside fn works on the same copy of the file, which is
// written once at the end, and not at all if any of them throws (a full place, a rule that's gone).
// So a trade (add one, retire another) is one approval, never half of one. Every change to the
// rules goes through here, a single one included, and the file is read, changed and written under
// its lock: another process changing the rules meanwhile waits, and neither puts back what the
// other changed.
let open: RulesFile | null = null;
const current = () => open ?? loadRules();
export function inOneStep<T>(fn: () => T): T {
  if (open) return fn(); // already inside one
  return changingFile(RULES_PATH, () => {
    const file = loadRules();
    open = file;
    dirty = false;
    try {
      const out = fn();
      open = null;
      if (dirty) writeJsonAtomic(RULES_PATH, file);
      return out;
    } finally { open = null; }
  });
}

// One rule in force by its id, as the change under way sees it; undefined when it isn't in force.
export const ruleById = (id: string): Rule | undefined => current().rules.find((r) => r.id === id);

// The rules in force in one place, oldest first.
export function rulesFor(place: RulePlace): Rule[] {
  return current().rules.filter((r) => r.place === place);
}

function newId(file: RulesFile): string {
  const taken = new Set([...file.rules, ...file.archive, ...file.tombstones].map((r) => r.id));
  for (;;) {
    const id = `r_${randomBytes(5).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
}
function roomIn(file: RulesFile, place: RulePlace) {
  const cap = capOf(place);
  const held = file.rules.filter((r) => r.place === place).length;
  if (held >= cap) throw fixable(`The ${placeName(place)} are full (${held} of ${cap}). Retire or merge one before adding another.`);
}
function noTwin(file: RulesFile, place: RulePlace, text: string, self?: string) {
  if (file.rules.some((r) => r.place === place && r.id !== self && same(r.text, text))) throw fixable(`The ${placeName(place)} already say that.`);
}
function find(file: RulesFile, id: string): Rule {
  const rule = file.rules.find((r) => r.id === id);
  if (!rule) throw fixable(`There's no rule ${id}.`);
  return rule;
}

export function addRule(input: { place: string; text: string; why?: string; skill?: string; evidence?: Evidence[]; approvedBy?: ApprovedBy; replaced?: ReplacedNote[] }): Rule {
  return inOneStep(() => {
    const place = checkPlace(input.place);
    const text = checkText(input.text);
    const file = current();
    roomIn(file, place);
    noTwin(file, place, text);
    const time = new Date().toISOString();
    const why = cleanNote(input.why);
    const rule: Rule = {
      id: newId(file), place, text,
      ...(why ? { why } : {}),
      ...(input.skill ? { skill: input.skill } : {}),
      evidence: input.evidence ?? [],
      added: time, approvedBy: input.approvedBy ?? "you",
      history: [{ time, change: "added" }],
      ...(replacedOf(input.replaced).length ? { replaced: replacedOf(input.replaced) } : {}),
    };
    file.rules.push(rule);
    save(file);
    return rule;
  });
}

// New words for a rule; its id, evidence and history stay. why: given, it's replaced too. Its kind stays
// what it was: one inferred from the old words is written down first, so a guardrail reworded without
// "always" or "never" is still a guardrail (it keeps the longer quiet window and the retire that asks).
export function rewordRule(id: string, text: string, why?: string): Rule {
  return inOneStep(() => {
    const file = current();
    const rule = find(file, id);
    const next = checkText(text);
    noTwin(file, rule.place, next, id);
    if (next !== rule.text) {
      if (!rule.kind) rule.kind = kindOfRule(rule);
      rule.history.push({ time: new Date().toISOString(), change: "reworded", before: rule.text });
      rule.text = next;
    }
    if (why !== undefined) {
      const w = cleanNote(why);
      if (w) rule.why = w; else delete rule.why;
    }
    save(file);
    return rule;
  });
}

// Whether a rule may be retired for going quiet (set on its card). Its words and history stay as they are.
export function setNeverAutoRetire(id: string, on: boolean): Rule {
  return inOneStep(() => {
    const file = current();
    const rule = find(file, id);
    if (on) rule.neverAutoRetire = true; else delete rule.neverAutoRetire;
    save(file);
    return rule;
  });
}

// To another place, if there's room there.
export function moveRule(id: string, to: string): Rule {
  return inOneStep(() => {
    const place = checkPlace(to);
    const file = current();
    const rule = find(file, id);
    if (rule.place === place) return rule;
    roomIn(file, place);
    noTwin(file, place, rule.text, id);
    rule.history.push({ time: new Date().toISOString(), change: "moved", before: rule.place });
    rule.place = place;
    save(file);
    return rule;
  });
}

// Its replaced notes are gone from their places: it stops remembering them (in force or archived). True if it held any.
export function clearReplaced(id: string): boolean {
  return inOneStep(() => {
    const file = current();
    const rule = file.rules.find((r) => r.id === id) ?? file.archive.find((r) => r.id === id);
    if (!rule?.replaced) return false;
    delete rule.replaced;
    save(file);
    return true;
  });
}

// Out of force, into the archive with the day it was retired. It no longer loads or counts against the cap.
export function removeRule(id: string, reason?: string): RetiredRule {
  return inOneStep(() => {
    const file = current();
    const rule = find(file, id);
    file.rules = file.rules.filter((r) => r.id !== id);
    const retired: RetiredRule = { ...rule, retired: new Date().toISOString(), ...(cleanNote(reason) ? { reason: cleanNote(reason) } : {}) };
    file.archive.push(retired);
    save(file);
    return retired;
  });
}

// Two or more rules of one place as one. The first keeps its id (and so its history and evidence,
// with the others' evidence added); the others go to the archive, saying which rule took them in.
export function mergeRules(ids: string[], text: string, why?: string): Rule {
  return inOneStep(() => {
    const file = current();
    const rules = [...new Set(ids)].map((id) => find(file, id));
    if (rules.length < 2) throw fixable("Pick two or more rules to merge.");
    const [into, ...rest] = rules;
    if (rest.some((r) => r.place !== into.place)) throw fixable("Rules from different places can't be merged: move one first.");
    const next = checkText(text);
    if (file.rules.some((r) => r.place === into.place && !rules.includes(r) && same(r.text, next))) throw fixable(`The ${placeName(into.place)} already say that.`);
    const time = new Date().toISOString();
    into.history.push({ time, change: "merged", from: rest.map((r) => r.id), ...(next !== into.text ? { before: into.text } : {}) });
    into.text = next;
    into.evidence = [...into.evidence, ...rest.flatMap((r) => r.evidence)];
    if (rest.some((r) => r.neverAutoRetire)) into.neverAutoRetire = true; // never to retire on its own, if any of them was
    const w = cleanNote(why);
    if (w) into.why = w;
    file.rules = file.rules.filter((r) => !rest.includes(r));
    file.archive.push(...rest.map((r) => ({ ...r, retired: time, reason: `merged into ${into.id}` })));
    save(file);
    return into;
  });
}

// A rule with steps: the rule keeps one line, and names the skill that holds the steps.
export function splitRule(id: string, text: string, skill: string): Rule {
  return inOneStep(() => {
    const file = current();
    const rule = find(file, id);
    const next = checkText(text);
    noTwin(file, rule.place, next, id);
    rule.history.push({ time: new Date().toISOString(), change: "split", ...(next !== rule.text ? { before: rule.text } : {}) });
    rule.text = next;
    rule.skill = skill;
    save(file);
    return rule;
  });
}

// Undo: the rules a change touched, put back as they were before it. before: those rules as they
// were; after: as the change left them. A rule only in after (one the change added) is taken out
// with no trace; one in before is restored with its id, in force again and out of the archive.
// Its place's cap isn't checked: it held them all before.
export function putBack(before: Rule[], after: Rule[]): void {
  inOneStep(() => {
    const file = current();
    const was = new Set(before.map((r) => r.id));
    const added = new Set(after.filter((r) => !was.has(r.id)).map((r) => r.id));
    file.rules = file.rules.filter((r) => !added.has(r.id) && !was.has(r.id));
    file.archive = file.archive.filter((r) => !was.has(r.id) && !added.has(r.id));
    file.rules.push(...before.map((r) => structuredClone(r)));
    save(file);
  });
}

// Out of the archive for good: each becomes a tombstone (its words and dates), and it can no longer be
// put back from the archive. Ids not in the archive are skipped. The tombstones made.
export function buryRules(ids: string[], now = Date.now()): Tombstone[] {
  return inOneStep(() => {
    const file = current();
    const gone = new Set(ids);
    const out: Tombstone[] = file.archive.filter((r) => gone.has(r.id)).map((r) => ({
      id: r.id, place: r.place, added: r.added, retired: r.retired, removed: new Date(now).toISOString(), text: r.text, ...(r.reason ? { reason: r.reason } : {}) }));
    if (!out.length) return out;
    file.archive = file.archive.filter((r) => !gone.has(r.id));
    file.tombstones.push(...out);
    save(file);
    return out;
  });
}
// Undo of buryRules: the rules back in the archive as they were, and their tombstones gone.
export function unburyRules(rules: RetiredRule[]): void {
  return inOneStep(() => {
    const file = current();
    const ids = new Set(rules.map((r) => r.id));
    file.tombstones = file.tombstones.filter((t) => !ids.has(t.id));
    file.archive = [...file.archive.filter((r) => !ids.has(r.id)), ...rules.filter((r) => !file.rules.some((x) => x.id === r.id)).map((r) => structuredClone(r))];
    save(file);
  });
}

// ---------- In a prompt ----------

// One place's rules as the prompt lists them: the text only, never the why.
const lines = (rules: Rule[]) => rules.map((r) => `- ${r.text}\n`).join("");

// The Rules block for a run: camp rules, then the project's (when there is one), then the crew
// member's own, all in full. room: how many characters each place's rules take, so that place's
// notes can be fitted into what's left (the prompt doesn't grow by the rules' size).
// Which rule wins when two of them pull different ways: the narrower place.
export const RULES_PRECEDENCE = "If two rules conflict, *For you* wins over *For this project*, which wins over *Everywhere*.";

export function rulesBlock(o: { project?: string | null; agent?: string | null }): { text: string; room: { camp: number; project: number; agent: number } } {
  const { camp, project, agent } = rulesByPlace(o);
  const room = { camp: lines(camp).length, project: lines(project).length, agent: lines(agent).length };
  if (!camp.length && !project.length && !agent.length) return { text: "", room };
  const text =
    "## Rules (the user's standing rules: follow them in everything you do here)\n" +
    `${RULES_PRECEDENCE}\n` +
    (camp.length ? `### Everywhere\n${lines(camp)}` : "") +
    (project.length ? `### For this project\n${lines(project)}` : "") +
    (agent.length ? `### For you\n${lines(agent)}` : "");
  return { text: text.trimEnd(), room };
}

// The rules a run with these places is given, by place (what rulesBlock puts in its prompt).
function rulesByPlace(o: { project?: string | null; agent?: string | null }): { camp: Rule[]; project: Rule[]; agent: Rule[] } {
  const all = loadRules().rules;
  const at = (place: string) => all.filter((r) => r.place === place);
  return { camp: at("camp"), project: o.project ? at(`project:${o.project}`) : [], agent: o.agent ? at(`agent:${o.agent}`) : [] };
}
// The retired rules of a run's places, still in the archive: not in its prompt, but scored for bearing
// after it all the same, since one that bears on a run is used again and is kept from expiring.
export function archivedIn(o: { project?: string | null; agent?: string | null }): RetiredRule[] {
  const places = new Set<string>(["camp", ...(o.project ? [`project:${o.project}`] : []), ...(o.agent ? [`agent:${o.agent}`] : [])]);
  return loadRules().archive.filter((r) => places.has(r.place));
}
// The same rules in one list, in the prompt's order: what a run's rule health is scored on (rulehealth.service.ts).
export function rulesIn(o: { project?: string | null; agent?: string | null }): Rule[] {
  const { camp, project, agent } = rulesByPlace(o);
  return [...camp, ...project, ...agent];
}
