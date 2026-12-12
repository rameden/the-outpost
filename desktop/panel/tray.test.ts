import { test } from "node:test";
import assert from "node:assert/strict";
import { demoState } from "./demo.ts";
import { dotPixels, trayItems, type Item } from "./tray.ts";

const s = demoState(Date.parse("2026-12-08T15:00:00Z"));
const labels = (items: Item[]) => items.map((i) => ("separator" in i ? "-" : i.label));

test("trayItems: what's going on first, then the panel, then what can be done", () => {
  const items = labels(trayItems(s));
  assert.deepEqual(items.slice(0, 6), ["Restart to run what was pulled", "Up 3h 12m · 2 running, 1 run going", "Now: Meltwater, Mainframe", "main @ 0189b59 · 2 behind", "-", "Open panel"]);
  assert.ok(items.includes("Pull 2 commits") && items.includes("Restart Outpost") && items.includes("Stop Outpost"));
  assert.ok(!items.includes("Check out main"));
  assert.equal(items[items.length - 1], "Quit panel");
});

test("trayItems: Start when the chart is down, Check out main off main, nothing to do while something goes", () => {
  const down = { ...s, units: s.units.map((u) => (u.role === "chart" ? { ...u, active: "inactive", since: null } : u)), answering: false, outposts: [] };
  const items = labels(trayItems(down));
  assert.ok(items.includes("Start Outpost") && !items.includes("Stop Outpost"));
  assert.ok(labels(trayItems({ ...s, code: { ...s.code!, branch: "fix-it" } })).includes("Check out main"));
  const busy = trayItems({ ...s, doing: "Pulling…" }).filter((i): i is Exclude<Item, { separator: true }> => !("separator" in i) && !!i.action && !["panel", "quit", "open-chart", "show-log"].includes(i.action));
  assert.ok(busy.length && busy.every((i) => i.enabled === false));
});

test("trayItems: the Now line names the outposts up, says which are starting, and goes when none are", () => {
  const starting = { ...s, outposts: s.outposts.map((o) => (o.id === "drift" ? { ...o, starting: true } : o)) };
  assert.ok(labels(trayItems(starting)).includes("Now: Meltwater, Mainframe, Drift (starting)"));
  const none = { ...s, outposts: s.outposts.map((o) => ({ ...o, running: false })) };
  assert.ok(!labels(trayItems(none)).some((l) => l.startsWith("Now:")));
});

test("dotPixels: a round dot in the colour, on nothing", () => {
  const px = dotPixels("green", 22);
  assert.equal(px.length, 22 * 22 * 4);
  const at = (x: number, y: number) => [...px.subarray((y * 22 + x) * 4, (y * 22 + x) * 4 + 4)];
  assert.deepEqual(at(11, 11), [0x75, 0x9e, 0x1d, 255]); // BGRA
  assert.equal(at(0, 0)[3], 0);
});
