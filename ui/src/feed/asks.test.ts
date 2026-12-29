// What a card says once it's closed: your own answer in its words, and every other way it can end
// (A7) in words of its own that can't be taken for your no.
import { afterEach, describe, expect, test } from "vitest";
import { askNote, askNotifyTitle, askOutcome } from "./asks.ts";
import { setWords } from "../utils/words.ts";
import { PACKS } from "../../../src/shared/packs.ts";

afterEach(() => setWords(undefined));

describe("how a card ended", () => {
  test("your own answer reads as before", () => {
    expect(askOutcome("shell", "n", "you")).toBe("✕ Declined");
    expect(askOutcome("plan", "n", "you")).toBe("✕ Plan stopped");
    expect(askOutcome("plan", "", "you")).toBe("✓ Plan approved");
    expect(askOutcome("shell", "n")).toBe("✕ Declined"); // an event from before the reason was sent
  });

  test("every other way it ends is said in its own words, for every kind, and none is a no from you", () => {
    const said = { stopped: "Not answered (the expedition was stopped)", closed: "Not answered (the camp was restarted)", gone: "Not answered (what asked it had ended)", lapsed: "Lapsed (not answered in time)" } as const;
    for (const kind of ["plan", "shell", "job", "tool", "browser", "question", "post", "describe"] as const) {
      for (const [why, words] of Object.entries(said)) {
        expect(askOutcome(kind, "n", why as keyof typeof said), `${kind}, ${why}`).toBe(words);
      }
    }
  });

  test("the words follow the pack that's on", () => {
    setWords("starship", PACKS);
    expect(askOutcome("plan", "n", "stopped")).toBe("Not answered (the voyage was stopped)");
    expect(askOutcome("plan", "n", "closed")).toBe("Not answered (the ship was restarted)");
  });
});

// A write to Jira comes on GitHub's two kinds of card (jirawrite.tool.ts): what's under it, its
// notification and how it ended say Jira, and never a pull request.
describe("a card for Jira", () => {
  test("its note says where it goes, for each write", () => {
    expect(askNote("post", "create")).toMatch(/^This makes a new ticket in Jira under your name/);
    expect(askNote("post", "comment")).toMatch(/^This goes on the Jira ticket under your name/);
    expect(askNote("describe", "describe")).toMatch(/^This replaces the ticket's description in Jira/);
    for (const [kind, jira] of [["post", "create"], ["post", "comment"], ["describe", "describe"]] as const) {
      expect(askNote(kind, jira), jira).not.toMatch(/GitHub|pull request/);
      expect(askNotifyTitle(kind, jira), jira).toBe("A Jira change to approve");
    }
  });

  test("one for GitHub is left to the catalog's card, which says GitHub (AskCard.test.tsx)", () => {
    expect(askNote("post")).toBeUndefined();
    expect(askNote("describe")).toBeUndefined();
    expect(askNotifyTitle("post")).toBe("A review to post as you");
  });

  test("a new ticket is created, or not, in its outcome", () => {
    expect(askOutcome("post", "y", "you", "create")).toBe("✓ Created as you");
    expect(askOutcome("post", "n", "you", "create")).toBe("✕ Not created");
    expect(askOutcome("post", "shorter title", "you", "create")).toBe("↺ Changes requested: shorter title");
    expect(askOutcome("post", "y", "you", "comment")).toBe("✓ Posted as you");
    expect(askOutcome("describe", "y", "you", "describe")).toBe("✓ Updated as you");
    expect(askOutcome("post", "n", "stopped", "create")).toBe("Not answered (the expedition was stopped)");
  });
});
