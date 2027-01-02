// A plan as the Quartermaster writes it: its numbered steps and what each waits for, how long its
// longest chain of waiting steps is, and the answers that approve one to start now or later.
import { w } from "../crew/words.service.js";

// The answer that approves a plan but holds it for later (the plan card's "Approve, start later").
export const START_LATER = "later";
// When the conversation already has a plan waiting to start, approving a new one asks whether it
// takes that one's place: these approve (to start now, or later) and set the waiting one aside.
export const REPLACE_START = "y+replace";
export const REPLACE_LATER = "later+replace";

// The longest run of steps in a plan that each wait for the one before: how many rounds the work
// takes end to end, however many of the crew there are. (Only earlier steps count in "after", so
// one pass in order is enough.)
export function longestChain(steps: PlanStepLine[]): number[] {
  const chain = new Map<number, number[]>();
  let longest: number[] = [];
  for (const s of steps) {
    const before = (s.after ?? []).map((p) => chain.get(p) ?? []).reduce((a, b) => (b.length > a.length ? b : a), [] as number[]);
    const mine = [...before, s.n];
    chain.set(s.n, mine);
    if (mine.length > longest.length) longest = mine;
  }
  return longest;
}
// Contracts, parts, joining them, the run-through and review, one round of fixes: five rounds is
// as deep as a well-made plan gets. One deeper than that is sent back once, before the user sees it.
export const DEEP_PLAN = 6;
export const widenNote = (chain: number[], steps: number) =>
  `Not shown to the user yet: this plan is a chain ${chain.length} steps long (${chain.join(" → ")}), so it takes ${chain.length} rounds end to end however many ${w("members")} there are` +
  `${steps > chain.length ? "" : ", and only one of them ever works at a time"}. Make it wider before you submit it again:\n` +
  "- Put what the other steps rely on (contracts, types, the folder layout, shared fixtures) in the first step, complete enough that no part needs another part's code.\n" +
  "- Mark every part that needs only that as coming after that one step, so they all go out together. A part that needs a neighbour builds against the contract (a stub or a fake of it), and one joining step swaps in the real thing.\n" +
  "- Fold small steps that the same person would do one after another into one step.\n" +
  "- A review, a write-up or a screenshot goes beside the work that follows it: no building step comes after a review.\n" +
  "If every one of those markers is real (each step needs what the one before it produces, not just its files to exist), submit the same plan again and it goes to the user as it is.";

// What the Quartermaster is told about (after …) once a plan with such steps stands.
export const AFTER_NOTE = " Dispatch every step you can brief now, in this one turn, the steps marked (after …) too: such a step waits and starts by itself the moment those steps are back done, " +
  "with their reports added to its brief, so nothing waits for you. (Only a step whose earlier steps weren't sent at all, or came back unfinished, is refused.)";

// A plan that is a single step: one numbered line, or (unnumbered) one line of text. One numbered line
// in all of it: a step with numbered steps of its own under it, or a second numbered list beside the
// step (picks, open questions), is more than one thing to weigh, so it isn't one, whatever the steps come to.
const NUMBERED = /^\s*\d{1,2}[.)]\s+\S/gm;
export const oneStep = (plan: string, steps: PlanStepLine[] = planSteps(plan)) =>
  (steps.length === 1 && (String(plan).match(NUMBERED) ?? []).length === 1) || (!steps.length && plan.split("\n").filter((l) => l.trim()).length === 1);

// A small change one {member} makes alone goes straight out, with no plan drawn up for it: the
// dispatch stands as a plan of one step, so a stop, a resume or a restart knows what went out, as
// for any plan. What a dispatch is, when it isn't under a plan the user approved (or none stands yet):
// "stand": a small change and nothing stands: it becomes step 1 of a plan of one step, and goes.
// "on": step 1 of the plan of one step that stands: a fix to it (follows 1), or, in a run picked up
//   from one that broke off, that step again (a step that had finished isn't sent a second time).
// null: it needs a plan: anything not small, a second piece of work, or one the user has to weigh
//   (held: it leaves out the {member} they named, or a plan of this conversation is waiting to start).
// board: the plan that stands, if one does (picked: it came from a run that broke off).
export function straight(o: { small: boolean; follows?: number; board?: { steps: number; picked: boolean }; held: boolean }): "stand" | "on" | null {
  if (!o.small || o.held) return null;
  if (!o.board) return o.follows === undefined ? "stand" : null;
  return o.board.steps === 1 && (o.follows === 1 || (o.follows === undefined && o.board.picked)) ? "on" : null;
}

// A plan as its numbered steps ("1. …", "2) …"). A line under a step that isn't numbered belongs to
// it; anything after a blank line that isn't a step (assumptions, a closing note) is left out.
// after: the steps that must finish before this one starts, when its line says so with "(after 1, 2)"
// at its start or end (the marker is taken out of the text). Only steps listed above it count: one
// that isn't in the plan, itself, or a later step is ignored, so the steps can never wait in a circle.
export type PlanStepLine = { n: number; text: string; after?: number[] };
const AFTER = /\(\s*after\s+(?:steps?\s+)?(\d{1,2}(?:\s*(?:,|&|and)\s*(?:steps?\s+)?\d{1,2})*)\s*\)/i;
const AFTER_FIRST = new RegExp(`^${AFTER.source}\\s*[:,–-]?\\s*`, "i"), AFTER_LAST = new RegExp(`\\s*${AFTER.source}\\s*[.:]?$`, "i");
// A plan can hold more than one numbered list (the picks it asks the user to weigh, then the steps):
// a line numbered 1 after a list that already has a 1 starts another. The steps are the list under a
// line that begins "Steps" (the last such, if there are several), and failing that the first list.
// A numbered line set further in than the list it's under is a step of the step above it, not of the
// plan: it's kept in that step's words, number and all, and starts no list. (Until a line of another
// kind, a heading say, comes between: what's numbered under that is a list of its own, however it's set in.)
const STEPS_HEAD = /^[\s#*_>-]*steps?\b/i;
const inset = (line: string) => (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;
export function planSteps(plan: string): PlanStepLine[] {
  type Line = { n: number; text: string; after: number[] };
  const lists: { head: string; steps: Line[] }[] = [];
  let steps: Line[] = [];
  let open = false, head = "";
  let depth = 0, under = false; // how far in the list being read is set, and whether nothing but its own lines has come since its last step
  for (const raw of String(plan).split("\n")) {
    const m = raw.match(/^\s*(\d{1,2})[.)]\s+(.+)$/);
    if (m && under && steps.length && inset(raw) > depth) steps[steps.length - 1].text += " " + raw.trim();
    else if (m) {
      const line = m[2].trim(), marked = line.match(AFTER_FIRST) ?? line.match(AFTER_LAST);
      // (A line that is nothing but its marker keeps it as its text: there'd be nothing left to show.)
      const text = marked ? line.replace(marked[0], "").trim() : line;
      const n = Number(m[1]);
      if (!steps.length || (n === 1 && steps.some((s) => s.n === 1))) { lists.push({ head, steps: (steps = []) }); depth = inset(raw); }
      steps.push({ n, text: text || line, after: marked && text ? (marked[1].match(/\d+/g) ?? []).map(Number) : [] });
      open = under = true;
    }
    else if (!raw.trim()) open = false;
    else if (open && steps.length) steps[steps.length - 1].text += " " + raw.trim();
    else { head = raw; under = false; }
  }
  steps = (lists.filter((l) => STEPS_HEAD.test(l.head)).pop() ?? lists[0])?.steps ?? [];
  const seen = new Set<number>();
  const kept = steps.filter((s) => !seen.has(s.n) && !!seen.add(s.n)).slice(0, 30);
  return kept.map((s, i) => {
    const earlier = new Set(kept.slice(0, i).map((x) => x.n));
    const after = [...new Set(s.after)].filter((n) => earlier.has(n)).sort((a, b) => a - b);
    return { n: s.n, text: s.text.replace(/\s+/g, " ").slice(0, 400), ...(after.length ? { after } : {}) };
  });
}
