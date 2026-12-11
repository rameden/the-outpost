// What a card says once it's closed: your own answer in its words, and every other way it can end
// (A7) in words of its own that can't be taken for your no.
import { afterEach, describe, expect, test } from "vitest";
import { askOutcome } from "./asks.ts";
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
