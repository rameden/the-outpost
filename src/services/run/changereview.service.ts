// Review before the report: whether a project has its changes reviewed, the rule the Quartermaster
// is given, the brief the camp writes when it sends the Warden itself, and what counts as a small change.
import { FINDINGS_FORMAT, REVIEW_SCOPE } from "../../config/review.js";
import { w } from "../crew/words.service.js";
import { getProject } from "../projects/conversations.service.js";
import { isDoc } from "../projects/verify.service.js";
import { reviewChangesOn } from "../outposts/settings.service.js";
import { changedFiles, checkpointDiff, NOT_KNOWN, unknownIn, type ChangedFile } from "./checkpoints.service.js";
import { currentExpeditionId } from "./context.service.js";

// Whether changes are reviewed before the report in this project: its own default if it set one, else the camp's.
export function reviewsHere(project: string | undefined): boolean {
  const own = getProject(project)?.settings?.review;
  return own ? own === "on" : reviewChangesOn();
}

// With "review changes" on in Settings, the Quartermaster has what changed looked over before it reports.
export const REVIEW_RULE =
  "## Review before you report (the user turned this on)\n" +
  "If this {expedition} changed files in a linked folder, then after the last {quest} that changed them and before your final summary, dispatch the Warden once to review the change. " +
  "Brief it with: what the user asked for, which files changed, and these two paragraphs word for word, so its findings come back in the form the user's page can show:\n\n" +
  `> ${REVIEW_SCOPE}\n>\n> ${FINDINGS_FORMAT.replace(/\n/g, "\n> ")}\n\n` +
  "- The review holds nothing else up. Send it in the same turn as whatever else is left once the last change is in (running the whole thing, a screenshot, the write-up), not in a turn of its own, and never plan a building step as coming after it.\n" +
  "- If it finds something to fix, send one fix {quest} for those: every blocker, and a \"should\" finding only when it's small and in the files already changed. " +
  "Send it to whoever wrote that code, with follows set to their step, so they fix it with the work still in front of them; findings in different people's files go to each of them in the same turn. " +
  "Then report. Don't review a second time, and don't send anyone only to check the fix: the folder's own checks run after it.\n" +
  "- If that fix {quest} comes back unfinished, don't send it again: report it as unfinished, with what's left.\n" +
  "- In your summary, say the change was reviewed and what came of it. Every finding that wasn't fixed (the other \"should\" and \"nit\" ones, any you judged wrong, anything left): end your summary with those in the same ```findings block, as they stand, so the user can decide.\n" +
  "- If it finds nothing, say in your summary that the change was reviewed and nothing was found.\n" +
  "- Skip the review when nothing in a linked folder changed, or when the change is only docs or notes.\n" +
  "- Skip it too for a small change: every {quest} that changed files went out with size \"small\", and what changed comes to no more than 3 files and 40 changed lines. " +
  "The {camp} measures that itself and doesn't send the Warden for one. Say in your summary that it wasn't reviewed because it was small.\n" +
  "- The {camp} holds you to this: if you finish and the change hasn't been reviewed, it sends the Warden itself and puts that report under your summary, with no chance for a fix.";

// The same rule, kept by the camp. With review on, a run that changed code in a linked folder
// doesn't report before a review ran: if the Quartermaster finished without one, the camp sends
// the Warden itself (this brief, written here rather than by a model) and the report goes under
// the summary. Nothing is fixed on this path: the findings go to the user to decide.
// earlier: the runs this one picked its work up from (they broke off with the same plan standing;
// planboard.store.ts). Their changes are part of what's reviewed: each run's are in its own
// checkpoints, so every file is taken once, as the earliest of them found it (created, if it was
// created before the break and changed after).
const runsOf = (earlier: string[] = []) => [...earlier, currentExpeditionId() ?? ""];
function changedAcross(earlier?: string[]): ChangedFile[] {
  const seen = new Map<string, ChangedFile>();
  for (const run of runsOf(earlier)) for (const f of changedFiles(run)) if (!seen.has(f.path)) seen.set(f.path, f);
  return [...seen.values()];
}
// A folder git gave no answer about counts as changed: what a command did there isn't known, which
// isn't the same as nothing, and it's the review that can look.
export const codeChanged = (earlier?: string[]): { path: string; change: string }[] => [
  ...changedAcross(earlier).filter((f) => f.path.startsWith("links/") && !isDoc(f.path)),
  ...[...new Set(runsOf(earlier).flatMap(unknownIn))].filter((shown) => shown.startsWith("links/")).map((shown) => ({ path: `${shown}/`, change: "git couldn't say what commands changed there" })),
];
// Everything the work changed, for measuring whether it was small: the files once each, and every
// run's diff. A file changed both before and after a break has the later change counted twice,
// which can only make a change look bigger, never small when it isn't.
export function workChanged(earlier?: string[]): { files: number; diff: string } {
  return { files: changedAcross(earlier).length, diff: runsOf(earlier).map((run) => checkpointDiff(run).diff).join("\n") };
}
export function campReviewBrief(asked: string, changed: { path: string; change: string }[]): string {
  const files = changed.slice(0, 60).map((f) => `- ${f.path} (${f.change})`).join("\n") + (changed.length > 60 ? `\n- … and ${changed.length - 60} more` : "");
  return `Review a change the ${w("crew")} just made, before the user is told it's done. Don't change any files.\n\n` +
    `What the user asked for:\n${(asked.trim() || "(not given)").split("\n").map((l) => `> ${l}`).join("\n")}\n\n` +
    `Files changed:\n${files}\n\n${REVIEW_SCOPE}\n\n${FINDINGS_FORMAT}`;
}
// A change small enough to go out unreviewed: a few lines in a few files, measured from the diff.
// A diff with nothing to count (it couldn't be made) isn't called small, nor one with a folder missing from it.
export const SMALL_FILES = 3, SMALL_LINES = 40;
export function smallChange(files: number, diff: string): { small: boolean; lines: number } {
  const lines = diff.split("\n").filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;
  return { small: files <= SMALL_FILES && lines > 0 && lines <= SMALL_LINES && !NOT_KNOWN.test(diff), lines };
}
