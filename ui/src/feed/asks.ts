// Approval cards: the wording for each kind of question the camp asks, and for how it ended.

import type { AskKind, JiraWrite } from "../types/camp.ts";
import type { AskEnd } from "../../../src/shared/askend.ts";

import { leadName } from "../utils/format.ts";
import { w } from "../utils/words.ts";
// What the page words itself on a card: the line under it where that names the pack's own words or
// carries a link (any other kind's is the catalog's AskCard's own, as its buttons' words are), and
// what a yes reads as once it's given.
const ASK_LABELS: Partial<Record<AskKind, { note?: string; done?: string }>> = {
  shell: { done: "✓ Command allowed" },
  job: { get note() { return `It runs on schedule while ${w("hq")} is open.`; }, done: "✓ Job scheduled" },
  tool: { done: "✓ Allowed" },
  browser: { note: "This is a site on the web, not one on your machine. You can watch it in the browser, and take over there.", done: "✓ Allowed on this site for this task" },
  question: { get note() { return `The ${leadName()} is waiting for your answer before planning.`; } },
};

// A write to Jira comes on one of GitHub's two kinds of card (jirawrite.tool.ts), and its ask says
// which write it is: the line under the card and its notification, where the kind's own name GitHub.
// (Kept short: every card's wording is in the first load, scripts/first-load.ts.)
const JIRA_ASKS: Record<JiraWrite, [note: string, notify: string]> = {
  create: ["This makes a new ticket in Jira under your name, exactly as written here.", "A Jira ticket to create as you"],
  comment: ["This goes on the Jira ticket under your name, exactly as written here. It is a comment only.", "A Jira comment to post as you"],
  describe: ["This replaces the ticket's description in Jira, under your name, with exactly what's written here.", "A Jira description to approve"],
};
// The line under a card's text, what a yes does and where, when the page says it; else the catalog's card says its own.
export const askNote = (kind: AskKind, jira?: JiraWrite) => (jira && JIRA_ASKS[jira]?.[0]) || ASK_LABELS[kind]?.note;
// A notification's title for a card that's waiting.
export const askNotifyTitle = (kind: AskKind, jira?: JiraWrite) => (jira && JIRA_ASKS[jira]?.[1]) || ASK_NOTIFY_TITLES[kind] || "Decision needed";

const ASK_NOTIFY_TITLES: Record<AskKind, string> = {
  plan: "Plan to approve",
  shell: "Shell command waiting",
  job: "New scheduled job",
  tool: "Connector call waiting",
  browser: "Clicking on a site, waiting",
  get question() { return `The ${leadName()} has a question`; },
  post: "A review to post as you",
  describe: "A pull request description to approve",
};

// The answer that approves a plan to start later (the camp's START_LATER), and the two that
// approve one in place of a plan from its conversation that was already waiting to start.
export const START_LATER = "later";
export const REPLACE_START = "y+replace";
export const REPLACE_LATER = "later+replace";
// The answer that keeps a pattern for commands like this one: "like:" and then the pattern (src/services/run/ask.service.ts).
export const LIKE = "like:";
export const heldAnswer = (answer: string) => [START_LATER, REPLACE_LATER].includes(answer.trim().toLowerCase());

// A card that ended without your answer, in words that can't be taken for your no (each is answered "n").
const NOT_YOURS: Record<Exclude<AskEnd, "you">, () => string> = {
  stopped: () => `Not answered (the ${w("expedition")} was stopped)`,
  closed: () => `Not answered (the ${w("camp")} was restarted)`, // read after the next start, whether it closed or was killed
  gone: () => "Not answered (what asked it had ended)",
  lapsed: () => "Lapsed (not answered in time)",
};

// What to show once an approval has closed: your answer (from the page, the terminal, or a phone),
// or how it ended without one.
export function askOutcome(kind: AskKind, answer: string, why: AskEnd = "you", jira?: JiraWrite): string {
  if (why !== "you") return NOT_YOURS[why]();
  const a = answer.toLowerCase();
  if (kind === "plan") {
    if (a === REPLACE_START) return "✓ Plan approved, in place of the one that was waiting";
    if (a === REPLACE_LATER) return "⏸ Plan approved, to start later, in place of the one that was waiting";
    return answer === "" || a === "y" ? "✓ Plan approved" : a === "n" ? "✕ Plan stopped" : heldAnswer(answer) ? "⏸ Plan approved, to start later" : `↺ Changes requested: ${answer}`;
  }
  if (kind === "question") return answer ? `You answered: ${answer}` : `Skipped: left to the ${leadName()}`;
  // A new ticket is created; Jira's other two writes end in their kind's own words.
  if (jira === "create") return a === "y" ? "✓ Created as you" : a === "n" || a === "" ? "✕ Not created" : `↺ Changes requested: ${answer}`;
  if (kind === "describe") return a === "y" ? "✓ Updated as you" : a === "n" || a === "" ? "✕ Not updated" : `↺ Changes requested: ${answer}`;
  if (kind === "post") return a === "y" ? "✓ Posted as you" : a === "n" || a === "" ? "✕ Not posted" : `↺ Changes requested: ${answer}`;
  if (a.startsWith(LIKE)) return `✓ Allowed, and won't ask again for commands like ${answer.trim().slice(LIKE.length).trim()}`;
  if (a === "always" || a === "a") return "✓ Allowed, and won't ask again for this command";
  return a === "y" ? ASK_LABELS[kind]?.done ?? "✓ Allowed" : "✕ Declined";
}
