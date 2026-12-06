// The queue the page's input goes through: one at a time, in order, and while one is on its way,
// moves wait as the newest one and wheels as one wheel, their distances added up.
import { expect, test } from "vitest";
import type { BrowserInput } from "../../../src/shared/browser.ts";
import { InputQueue } from "./input.ts";

// A queue whose sends are answered only when the test says so.
function queue() {
  const sent: BrowserInput[] = [];
  const answers: (() => void)[] = [];
  const q = new InputQueue((i) => { sent.push(i); return new Promise<void>((ok) => answers.push(ok)); });
  const answer = async () => { answers.shift()!(); await Promise.resolve(); await Promise.resolve(); };
  return { q, sent, answer };
}
const wheel = (dy: number, x = 10, modifiers = 0): BrowserInput => ({ kind: "wheel", x, y: 10, dx: 0, dy, modifiers });

test("wheels that wait while one is on its way go as one, the distances added up, at the newest point", async () => {
  const { q, sent, answer } = queue();
  q.push(wheel(8));
  for (let k = 0; k < 10; k++) q.push(wheel(8, 10 + k));
  expect(sent).toEqual([wheel(8)]);
  await answer();
  expect(sent).toEqual([wheel(8), wheel(80, 19)]);
});

test("a wheel isn't added to one across a click, or one with other keys held", async () => {
  const { q, sent, answer } = queue();
  const down: BrowserInput = { kind: "mouse", type: "down", x: 1, y: 1, button: "left", modifiers: 0 };
  q.push(down);
  q.push(wheel(5));
  q.push({ ...down, type: "up" });
  q.push(wheel(5));
  q.push(wheel(5, 10, 2)); // Ctrl held: a zoom, not a scroll
  for (let k = 0; k < 5; k++) await answer();
  expect(sent).toEqual([down, wheel(5), { ...down, type: "up" }, wheel(5), wheel(5, 10, 2)]);
});
