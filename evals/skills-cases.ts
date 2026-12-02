// A labelled set of briefs for skill matching: what a crew member was asked, and the skills a careful
// person would expect them to be pointed to. evals/skills.ts scores the matcher
// (src/services/run/skillindex.service.ts) against it, offline: nothing here calls a model.
//
// The briefs are written like the Quartermaster's real ones (a goal, the repo and branch, the PR),
// and the labels from the task, not from what the matcher picks today, so a miss is a finding.
// `expect` lists every skill that should come up; any other skill that comes up is noise. An empty
// `expect` is a brief no skill fits. Only the skills tracked in this repo are scored (TRACKED), so
// skills a camp wrote for itself don't change the score.

export type SkillCase = { id: string; crew: "artificer" | "scribe" | "warden" | "scout" | "quartermaster"; brief: string; expect: string[] };

export const TRACKED = [
  "shared/commit-message", "shared/pr-description", "shared/eng-synthesis", "shared/ts-react-next",
  "artificer/pr-review-triage", "warden/pr-review", "scribe/house-style", "quartermaster/camp-cleanup",
];

export const SKILL_CASES: SkillCase[] = [
  // Committing, under every name it goes by.
  { id: "signed-commit", crew: "artificer", brief: "Goal: make ONE signed (verified) commit of the finished work in links/app on branch feat-landing, then push it.", expect: ["shared/commit-message"] },
  { id: "commit-and-push", crew: "artificer", brief: "Goal: commit and push the uncommitted send-button changes to the existing branch. Run the lint first.", expect: ["shared/commit-message"] },
  { id: "recommit", crew: "artificer", brief: "The last commit wasn't signed. Recommit it as a signed commit and force-push with lease.", expect: ["shared/commit-message"] },
  { id: "amend", crew: "artificer", brief: "Amend the last commit on branch fix-avatar to include the test file you forgot, keeping the message.", expect: ["shared/commit-message"] },
  { id: "suggest-message", crew: "scribe", brief: "Suggest a commit message for the staged changes in links/api (git diff --cached).", expect: ["shared/commit-message"] },
  // Pull request text.
  { id: "pr-title-desc", crew: "scribe", brief: "Write a new title and description for PR #331 in links/app (ticket MP-806, journalist avatars).", expect: ["shared/pr-description"] },
  { id: "pr-desc-revise", crew: "scribe", brief: "Revise the PR description for #331: drop the screenshots section and say what was tested.", expect: ["shared/pr-description"] },
  { id: "pr-desc-artificer", crew: "artificer", brief: "Goal: update the title and description of PR #331 on GitHub with the draft in camp/agents/scribe/outputs/pr331.md.", expect: ["shared/pr-description"] },
  { id: "open-pr", crew: "artificer", brief: "Goal: commit, push and open a PR for MP-823 against main in links/app.", expect: ["shared/commit-message", "shared/pr-description"] },
  // Review comments on a PR.
  { id: "pull-comments", crew: "artificer", brief: "Goal: pull the NEW review comments on PR #360 and fix the ones that are right; list the ones you disagree with.", expect: ["artificer/pr-review-triage"] },
  { id: "resolve-threads", crew: "artificer", brief: "Goal: resolve the review threads on GitHub PR #360 that the last push addressed. Don't touch the others.", expect: ["artificer/pr-review-triage"] },
  { id: "address-feedback", crew: "artificer", brief: "Address review feedback on PR #360 (branch feat-landing). Reply to each thread once it's done.", expect: ["artificer/pr-review-triage"] },
  { id: "reply-comment", crew: "artificer", brief: "Ryley approved: reply on the review comment about the hook name, and resolve it.", expect: ["artificer/pr-review-triage"] },
  // Reviewing.
  { id: "warden-pr", crew: "warden", brief: "Review pull request #265 in links/app: https://github.com/acme/app/pull/265. Report blocking issues first.", expect: ["warden/pr-review"] },
  { id: "warden-diff", crew: "warden", brief: "Review the uncommitted change in links/app (branch fix-share-modal) before it's committed.", expect: ["warden/pr-review"] },
  { id: "warden-mcp", crew: "warden", brief: "Review GitHub PR https://github.com/acme/mcp/pull/275. It is not a linked folder, so use the pull_request tool to fetch the title, diff and comments.", expect: ["warden/pr-review"] },
  // Writing.
  { id: "slack-reply", crew: "scribe", brief: "Goal: rewrite a Slack reply from Ryley to the backend team about the export format, shorter and plainer.", expect: ["scribe/house-style"] },
  { id: "readme", crew: "scribe", brief: "Update the README in links/cli so the install section matches the new npm package name.", expect: ["scribe/house-style"] },
  { id: "release-notes", crew: "scribe", brief: "Draft release notes for v2.4 from the merged PRs listed below.", expect: ["scribe/house-style"] },
  { id: "synthesis", crew: "scribe", brief: "Turn the meeting transcript and the PRD in camp/uploads/ into a one-page decision summary with open questions.", expect: ["shared/eng-synthesis"] },
  // Code that the React rules cover.
  { id: "react-component", crew: "warden", brief: "Check the new React component in src/ShareModal.tsx for accessibility problems.", expect: ["shared/ts-react-next"] },
  // The camp itself.
  { id: "cleanup", crew: "quartermaster", brief: "Do some housekeeping: old uploads and finished worktrees are taking up disk space.", expect: ["quartermaster/camp-cleanup"] },
  // Briefs no skill fits: anything that comes up here is noise.
  { id: "none-icon", crew: "artificer", brief: "In links/app, swap the sparkle icon in the thread header for the one in the attached image. Small change.", expect: [] },
  { id: "none-bug", crew: "artificer", brief: "Bug on branch MP-810: the landing page hero overlaps the nav below 768px. Find why and fix it.", expect: [] },
  { id: "none-research", crew: "scout", brief: "Find out which vector databases support hybrid search with metadata filters, with prices.", expect: [] },
  { id: "none-pdf", crew: "artificer", brief: "Goal: analyse the presentation PDF at camp/uploads/deck.pdf and list each feature it shows.", expect: [] },
  { id: "none-slides", crew: "scribe", brief: "Write slide copy for four new slides announcing the features merged after the all-hands.", expect: [] },
  { id: "none-cleanup-code", crew: "artificer", brief: "Clean up the dead code in src/utils/format.ts left over from the V2 share panel.", expect: [] },
];
