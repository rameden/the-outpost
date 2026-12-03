// Which of the elves' idle activities comes next: one that can happen now, by its share, and not the
// one just done when there's another.
import { expect, test } from "vitest";
import type { Activity, Stage } from "./activity.ts";
import { nextActivity } from "./activities.ts";

const one = (name: string, can = true, share?: number): Activity => ({ name, ms: 1000, share, can: () => can, View: () => null });
const stage = {} as Stage;

test("only one that can happen now, and none when none can", () => {
  expect(nextActivity(stage, null, () => 0, [one("a", false), one("b")])?.name).toBe("b");
  expect(nextActivity(stage, null, () => 0, [one("a", false)])).toBeNull();
});

test("not the one just done, unless it's the only one", () => {
  expect(nextActivity(stage, "a", () => 0, [one("a"), one("b")])?.name).toBe("b");
  expect(nextActivity(stage, "a", () => 0, [one("a")])?.name).toBe("a");
});

test("picked by their shares", () => {
  const all = [one("a", true, 1), one("b", true, 3)];
  expect(nextActivity(stage, null, () => 0.2, all)?.name).toBe("a");
  expect(nextActivity(stage, null, () => 0.3, all)?.name).toBe("b");
});
