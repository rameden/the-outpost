import { expect, test } from "vitest";
import { suggestReply } from "./suggest.ts";

const ending = (last: string) => `Found the leak in the session cache and wrote a patch.\n\n${last}`;

test("a Next step line becomes the reply, in your words", () => {
  expect(suggestReply(ending("**Next step:** apply the patch, then tell me to send the Security Chief."))).toBe("Apply the patch, then send the Security Chief.");
  expect(suggestReply(ending("Next step — run the migrations on staging"))).toBe("Run the migrations on staging.");
  expect(suggestReply(ending("**Next step**: say the word and I'll open the PR."))).toBe("Open the PR.");
  expect(suggestReply(ending("Next step: I'll merge your branch once you say so."))).toBe("Merge my branch.");
  expect(suggestReply(ending("Next step: run `npm test` against the fix"))).toBe("Run `npm test` against the fix.");
  // Only the step: a second sentence on the same line is something else.
  expect(suggestReply(ending("**Next step:** open the link and check the state. Still open from earlier: whether to drop the stale line. Do you want that done?")))
    .toBe("Open the link and check the state.");
});

test("a closing offer to do one thing becomes a yes", () => {
  expect(suggestReply(ending("Want me to open the PR?"))).toBe("Yes, open the PR.");
  expect(suggestReply(ending("The tests pass. Would you like me to go ahead and commit it?"))).toBe("Yes, commit it.");
  expect(suggestReply(ending("Shall I send PR #12 for review?"))).toBe("Yes, send PR #12 for review.");
});

test("asked for a word back, the reply is that word alone", () => {
  // The answer that started this: the whole sentence was offered, when all it wanted back was "go".
  expect(suggestReply(ending(`**Next step:** say "go" and I'll plan the merge, the Mira swap and the tag-update check.`))).toBe("go");
  expect(suggestReply(ending("Next step: reply `yes` and I'll open the PR."))).toBe("yes");
  expect(suggestReply(ending("Next step: just say go and I'll start."))).toBe("go");
  expect(suggestReply(ending("If that looks right, say “ship it” and I'll merge."))).toBe("ship it");
  expect(suggestReply(ending("The plan is above. Respond with 'proceed' to run it."))).toBe("proceed");
  // Further along the step's line still counts: the step itself ("answer the two decisions") is yours to do.
  expect(suggestReply(ending(`**Next step:** answer the two decisions above. If you say "push", I'll have the Engineer push the branch and the Comms Officer refresh the PR description.`))).toBe("push");
  // "say the word" asks for no word in particular: the step is still the reply.
  expect(suggestReply(ending("Next step: say the word and I'll open the PR."))).toBe("Open the PR.");
  // Two words to pick from is a choice.
  expect(suggestReply(ending(`Next step: say "merge" or "close".`))).toBeNull();
  expect(suggestReply(ending("Reply yes or no."))).toBeNull();
});

test("no clear way on offers nothing", () => {
  expect(suggestReply("Done: the cache is fixed.")).toBeNull();
  expect(suggestReply(ending("Next step: merge it or close it."))).toBeNull();                 // a choice
  expect(suggestReply(ending("Next step: decide which of the two fixes to keep."))).toBeNull();
  expect(suggestReply(ending("Next step: you review the diff."))).toBeNull();                  // yours to do
  expect(suggestReply(ending("Next step: answer the two questions above."))).toBeNull();
  expect(suggestReply(ending("Next step: which branch should this go on?"))).toBeNull();
  expect(suggestReply(ending("Want me to fix it now, or leave it for the PR?"))).toBeNull();
  expect(suggestReply(ending("Next steps:\n- Commit\n- Open the PR"))).toBeNull();             // several, not one
  expect(suggestReply(ending("Next step: send me the logs."))).toBeNull();                     // can't be turned round
});
