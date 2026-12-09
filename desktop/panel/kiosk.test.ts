import { test } from "node:test";
import assert from "node:assert/strict";
import { clockOf, modeFrom, reopenDelay, screenFor, zoomFor, type Display } from "./kiosk.ts";

test("modeFrom: --kiosk or OUTPOST_PANEL=kiosk, and the screen by its size", () => {
  assert.deepEqual(modeFrom(["electron", "panel.cjs"]), { kiosk: false, screen: null });
  assert.deepEqual(modeFrom(["electron", "panel.cjs", "--kiosk", "--screen=800x480"]), { kiosk: true, screen: { width: 800, height: 480 } });
  assert.deepEqual(modeFrom([], { OUTPOST_PANEL: "kiosk", OUTPOST_PANEL_SCREEN: "1024X600" }), { kiosk: true, screen: { width: 1024, height: 600 } });
  assert.equal(modeFrom(["--kiosk", "--screen=big"]).screen, null);
  assert.equal(modeFrom([], { OUTPOST_PANEL: "tray" }).kiosk, false);
});

const monitor: Display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true };
const touch: Display = { id: 2, bounds: { x: 1920, y: 0, width: 800, height: 480 }, primary: false };

test("screenFor: the one asked for, else the only one, else the smallest", () => {
  assert.equal(screenFor([], null), null);
  assert.equal(screenFor([touch], null), touch);
  assert.equal(screenFor([monitor, touch], null), touch);
  assert.equal(screenFor([touch, monitor], null), touch);
  assert.equal(screenFor([monitor, touch], { width: 1920, height: 1080 }), monitor);
  assert.equal(screenFor([monitor, touch], { width: 1024, height: 600 }), touch); // not there: the smallest
  const twin = { ...monitor, id: 3, primary: false };
  assert.equal(screenFor([monitor, twin], null), twin); // the same size: not the primary
});

test("zoomFor: the 800x480 layout grown to fit, both ways", () => {
  assert.equal(zoomFor({ width: 800, height: 480 }), 1);
  assert.equal(zoomFor({ width: 1600, height: 960 }), 2);
  assert.equal(zoomFor({ width: 1920, height: 1080 }), 2.25);
  assert.equal(zoomFor({ width: 1024, height: 600 }), 1.25);
  assert.equal(zoomFor({ width: 100, height: 100 }), 0.5);
});

test("reopenDelay: at once, then longer while it keeps going within a minute", () => {
  const now = 1_000_000;
  assert.equal(reopenDelay([now], now), 500);
  assert.equal(reopenDelay([now - 120_000, now - 90_000, now], now), 500); // the old ones don't count
  assert.equal(reopenDelay([now - 2_000, now], now), 1_000);
  assert.equal(reopenDelay([now - 3_000, now - 2_000, now - 1_000, now], now), 4_000);
  assert.equal(reopenDelay(Array.from({ length: 10 }, (_, i) => now - i * 1_000), now), 30_000);
});

test("clockOf: the time the box's way, the date month first", () => {
  const afternoon = new Date(2026, 11, 8, 15, 4);
  assert.deepEqual(clockOf(afternoon, true), { time: "3:04", half: "PM", date: "Tuesday, December 8" });
  assert.deepEqual(clockOf(afternoon, false), { time: "15:04", half: "", date: "Tuesday, December 8" });
  assert.deepEqual(clockOf(new Date(2027, 0, 1, 0, 30), true), { time: "12:30", half: "AM", date: "Friday, January 1" });
  assert.equal(clockOf(new Date(2027, 0, 1, 9, 5), false).time, "09:05");
  assert.equal(clockOf(new Date(2027, 0, 1, 12, 0), true).half, "PM");
});
