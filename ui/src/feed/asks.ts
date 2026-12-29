// Approval cards: the wording for each kind of question the camp asks, and for how it ended.

import type { AskKind, JiraWrite } from "../types/camp.ts";
import type { AskEnd } from "../../../src/shared/askend.ts";

import { leadName } from "../utils/format.ts";
import { w } from "../utils/words.ts";
export const ASK_LABELS: Record<AskKind, { note: string; yes?: string; done?: string }> = {
  plan: { note: "Nothing starts until you approve.", yes: "Approve and start" },
  shell: { note: "This runs on your machine.", yes: "Run command", done: "✓ Command allowed" },
  job: { get note() { return `It runs on schedule while ${w("hq")} is open.`; }, yes: "Schedule it", done: "✓ Job scheduled" },
  tool: { get note() { return `This connector tool makes changes outside the ${w("camp")}.`; }, yes: "Allow", done: "✓ Allowed" },
  browser: { note: "This is a site on the web, not one on your machine. You can watch it in the browser, and take over there.", yes: "Allow on this site", done: "✓ Allowed on this site for this task" },
  question: { get note() { return `The ${leadName()} is waiting for your answer before planning.`; } },
  describe: { note: "This replaces the pull request's description on GitHub, under your name, with exactly what's written here. Nothing else about the pull request changes.", yes: "Update as me", done: "✓ Updated as you" },
  post: { note: "This goes on GitHub under your name, exactly as written here, where everyone on the pull request can read it. It is a comment only: it doesn't approve or block.", yes: "Post as me", done: "✓ Posted as you" },
};

// A write to Jira comes on one of GitHub's two kinds of card (jirawrite.tool.ts), and its ask says
// which write it is: these are the words that name Jira where the kind's own name GitHub.
const JIRA_ASKS: Record<JiraWrite, { note: string; notify: string; done: string; not: string }> = {
  create: { note: "This makes a new ticket in Jira under your name, exactly as written here, where everyone on the project can read it. Nothing else in Jira changes.", notify: "A Jira ticket to create as you", done: "✓ Created as you", not: "✕ Not created" },
  comment: { note: "This goes on the Jira ticket under your name, exactly as written here, where everyone who can see the ticket can read it. It is a comment only: nothing else about the ticket changes.", notify: "A Jira comment to post as you", done: "✓ Posted as you", not: "✕ Not posted" },
  describe: { note: "This replaces the ticket's description in Jira, under your name, with exactly what's written here. Nothing else about the ticket changes.", notify: "A Jira ticket's description to approve", done: "✓ Updated as you", not: "✕ Not updated" },
};
// The line under a card's text: what a yes does, and where.
export const askNote = (kind: AskKind, jira?: JiraWrite) => (jira ? JIRA_ASKS[jira]?.note : undefined) ?? ASK_LABELS[kind]?.note ?? "";
// A notification's title for a card that's waiting.
export const askNotifyTitle = (kind: AskKind, jira?: JiraWrite) => (jira ? JIRA_ASKS[jira]?.notify : undefined) ?? ASK_NOTIFY_TITLES[kind] ?? "Decision needed";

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
  const to = jira ? JIRA_ASKS[jira] : undefined;
  if (to) return a === "y" ? to.done : a === "n" || a === "" ? to.not : `↺ Changes requested: ${answer}`;
  if (kind === "describe") return a === "y" ? "✓ Updated as you" : a === "n" || a === "" ? "✕ Not updated" : `↺ Changes requested: ${answer}`;
  if (kind === "post") return a === "y" ? "✓ Posted as you" : a === "n" || a === "" ? "✕ Not posted" : `↺ Changes requested: ${answer}`;
  if (a.startsWith(LIKE)) return `✓ Allowed, and won't ask again for commands like ${answer.trim().slice(LIKE.length).trim()}`;
  if (a === "always" || a === "a") return "✓ Allowed, and won't ask again for this command";
  return a === "y" ? ASK_LABELS[kind]?.done ?? "✓ Allowed" : "✕ Declined";
}
