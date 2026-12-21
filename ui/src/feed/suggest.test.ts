import { expect, test } from "vitest";
import { suggestReply } from "./suggest.ts";

const ending = (last: string) => `Found the leak in the session cache and wrote a patch.\n\n${last}`;

test("a Next step line the crew would carry out becomes the reply, in your words", () => {
  expect(suggestReply(ending("**Next step**: say the word and I'll open the PR."))).toBe("Open the PR.");
  expect(suggestReply(ending("Next step: I'll merge your branch once you say so."))).toBe("Merge my branch.");
  expect(suggestReply(ending("Next step: I'll run `npm test` against the fix"))).toBe("Run `npm test` against the fix.");
  expect(suggestReply(ending("Next step — have the Comms Officer refresh the PR description"))).toBe("Have the Comms Officer refresh the PR description.");
  expect(suggestReply(ending("**Next step:** Push `memory-write-guards` and open the PR."))).toBe("Push `memory-write-guards` and open the PR.");
  // "tell me to": what you'd send, even a single word, and not what follows it.
  expect(suggestReply(ending("**Next step:** tell me to commit. That makes one signed commit per repo."))).toBe("Commit.");
  expect(suggestReply(ending("**Next step:** tell me to commit, and the Engineer makes one signed commit on this branch."))).toBe("Commit.");
  expect(suggestReply(ending("**Next step:** apply the patch, then tell me to send the Security Chief."))).toBe("Send the Security Chief.");
  expect(suggestReply(ending("**Next step:** I'd send the Security Chief on a deeper pass of concern 1. They'd check out the branch first. Want me to?")))
    .toBe("Send the Security Chief on a deeper pass of concern 1.");
  // "whether" is what they'd find out, not a choice between two things.
  expect(suggestReply(ending("**Next step:** I can send the Scout to confirm how V2 gets its redacted gyda and whether the BFF has a batch lookup. That would remove the biggest unknown from the estimate. Want me to?")))
    .toBe("Send the Scout to confirm how V2 gets its redacted gyda and whether the BFF has a batch lookup.");
  // Only the step: a second sentence on the same line is something else.
  expect(suggestReply(ending("**Next step:** I'll open the PR and check the state. Still open from earlier: whether to drop the stale line. Do you want that done?")))
    .toBe("Open the PR and check the state.");
  // However the line is set out.
  expect(suggestReply(ending(`**Next step (about 5 minutes):** I can send the Navigator to search the open PRs. Say "search" and I'll send them.`))).toBe("search");
  expect(suggestReply(ending(`**The audit is done. Next step: reply "defaults", or change specific numbers, and I'll send the Engineer.**`))).toBe("defaults");
});

test("an offer to do one thing becomes a yes", () => {
  expect(suggestReply(ending("Want me to open the PR?"))).toBe("Yes, open the PR.");
  expect(suggestReply(ending("The tests pass. Would you like me to go ahead and commit it?"))).toBe("Yes, commit it.");
  expect(suggestReply(ending("Shall I send PR #12 for review?"))).toBe("Yes, send PR #12 for review.");
  // On the Next step line too, and for a crew member.
  expect(suggestReply(ending("Next step: do you want me to retry the uploads step?"))).toBe("Yes, retry the uploads step.");
  expect(suggestReply(ending("**Next step:** should the Comms Officer rewrite those 4 lines of the PR description? It takes about 5 minutes.")))
    .toBe("Yes, have the Comms Officer rewrite those 4 lines of the PR description.");
  expect(suggestReply(ending("**Next step:** should I have the Engineer cut a new branch off `mp-745` and open a PR? I'll assume yes only once you say so.")))
    .toBe("Yes, have the Engineer cut a new branch off `mp-745` and open a PR.");
  expect(suggestReply(ending("**Next step:** do you want the Artificer to fix the three stale items, so the placeholders can be filled in?")))
    .toBe("Yes, have the Artificer fix the three stale items.");
  // A statement first: the offer after it is the way on.
  expect(suggestReply(ending("**Next step:** the PR is ready for human review. Do you want me to leave it there?"))).toBe("Yes, leave it there.");
});

test("asked for a word back, the reply is that word alone", () => {
  // The answer that started this: the whole sentence was offered, when all it wanted back was "go".
  expect(suggestReply(ending(`**Next step:** say "go" and I'll plan the merge, the Mira swap and the tag-update check.`))).toBe("go");
  expect(suggestReply(ending("Next step: reply `yes` and I'll open the PR."))).toBe("yes");
  expect(suggestReply(ending("Next step: just say go and I'll start."))).toBe("go");
  expect(suggestReply(ending("If that looks right, say “ship it” and I'll merge."))).toBe("ship it");
  expect(suggestReply(ending("The plan is above. Respond with 'proceed' to run it."))).toBe("proceed");
  expect(suggestReply(ending(`**Next step:** say "run the mi-web-app checks" and the Engineer installs its dependencies.`))).toBe("run the mi-web-app checks");
  expect(suggestReply(ending("**Next step:** Answer with `defaults` (or your overrides) and send the approved scope to the Commander."))).toBe("defaults");
  // Further along the step's line still counts: the step itself ("answer the two decisions") is yours to do.
  expect(suggestReply(ending(`**Next step:** answer the two decisions above. If you say "push", I'll have the Engineer push the branch and the Comms Officer refresh the PR description.`))).toBe("push");
  // Two words to pick from is a choice.
  expect(suggestReply(ending(`Next step: say "merge" or "close".`))).toBeNull();
  expect(suggestReply(ending("Reply yes or no."))).toBeNull();
});

test("something only you can do offers nothing", () => {
  expect(suggestReply(ending("**Next step:** open the preview and try the 7 bullets. Tell me what you see, and I'll have the Engineer add screenshots."))).toBeNull();
  expect(suggestReply(ending("**Next step:** try Japanese input on the preview link above."))).toBeNull();
  expect(suggestReply(ending("Next step: run both services locally and click through a chat with several turns."))).toBeNull();
  expect(suggestReply(ending("Next step: paste the title and description into GAIL-2782."))).toBeNull();
  expect(suggestReply(ending("**Next step:** open the PR and skim the Description once, about 2 minutes."))).toBeNull();
  expect(suggestReply(ending("**Next step:** in about 5 minutes, run `gh pr checks 411`. If it fails again, tell me and I'll send the Engineer."))).toBeNull();
  expect(suggestReply(ending("**Next step:** once #27659 merges, run `git worktree remove ../qa` from your main checkout."))).toBeNull();
  expect(suggestReply(ending("**Next step:** send the reply and wait for his pointer."))).toBeNull();
  expect(suggestReply(ending("**Next step:** re-link the folder, and I'll send the Navigator to trace the image path."))).toBeNull();
  expect(suggestReply(ending("Next step — run the migrations on staging"))).toBeNull();
  expect(suggestReply(ending("Next step: you review the diff."))).toBeNull();
  expect(suggestReply(ending("Next step: answer the two questions above."))).toBeNull();
  expect(suggestReply(ending("Next step: decide which of the two fixes to keep."))).toBeNull();
  expect(suggestReply(ending("**Next step for you:** take the open questions to the PO."))).toBeNull();
});

test("no clear way on offers nothing", () => {
  expect(suggestReply("Done: the cache is fixed.")).toBeNull();
  expect(suggestReply(ending("Next step: merge it or close it."))).toBeNull();                 // a choice
  expect(suggestReply(ending("Next step: tell me 1 or 2, and I'll send them."))).toBeNull();
  expect(suggestReply(ending("Next step: I'll check whether to keep the cache or drop it."))).toBeNull();
  expect(suggestReply(ending("Next step: whether to drop the stale line."))).toBeNull();      // a question for you
  expect(suggestReply(ending("Next step: which branch should this go on?"))).toBeNull();
  expect(suggestReply(ending("Want me to fix it now, or leave it for the PR?"))).toBeNull();
  expect(suggestReply(ending("Next steps:\n- Commit\n- Open the PR"))).toBeNull();             // several, not one
  expect(suggestReply(ending("Next step: send me the logs."))).toBeNull();                     // can't be turned round
  expect(suggestReply(ending("That would be a good next step, and a spike could do it quickly."))).toBeNull();
});
