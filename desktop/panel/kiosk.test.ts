import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import "../../docs/brand/wallpapers/scenes.js";
import { clockOf, frameGap, kioskView, modeFrom, nextPicture, pictureType, picturesIn, reopenDelay, sceneOf, screenFor, WALLPAPERS, zoomFor, type Display } from "./kiosk.ts";

test("modeFrom: --kiosk or OUTPOST_PANEL=kiosk, and the screen by its size", () => {
  assert.deepEqual(modeFrom(["electron", "panel.cjs"]), { kiosk: false, screen: null, wallpapers: null });
  assert.deepEqual(modeFrom(["electron", "panel.cjs", "--kiosk", "--screen=800x480", "--wallpapers=/home/mae/Pictures"]), { kiosk: true, screen: { width: 800, height: 480 }, wallpapers: "/home/mae/Pictures" });
  assert.deepEqual(modeFrom([], { OUTPOST_PANEL: "kiosk", OUTPOST_PANEL_SCREEN: "1024X600" }), { kiosk: true, screen: { width: 1024, height: 600 }, wallpapers: null });
  assert.equal(modeFrom(["--kiosk", "--wallpapers="]).wallpapers, null);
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

test("picturesIn and pictureType: the pictures in a folder, in order", () => {
  assert.deepEqual(picturesIn(["b.PNG", "notes.txt", "a.jpg", ".hidden.png", "c.webp", "d.jpeg", "e.gif"]), ["a.jpg", "b.PNG", "c.webp", "d.jpeg"]);
  assert.equal(pictureType("x.JPG"), "image/jpeg");
  assert.equal(pictureType("x"), null);
});

test("sceneOf: the scene one of Outpost's own wallpapers was drawn from, and none for any other picture", () => {
  assert.equal(sceneOf("outpost-neo-radar-800x480.png"), "neo-radar");
  assert.equal(sceneOf("outpost-classic-paper-dark-800x480.png"), "classic-paper-dark");
  for (const name of ["holiday.png", "outpost-neo-radar.png", "outpost-neo-radar-800x480.jpg", "outpost--800x480.png", "my-outpost-neo-radar-800x480.png"]) assert.equal(sceneOf(name), null, name);
});

test("the frame's own wallpapers each have a scene that moves, and every scene that moves has its still", () => {
  const { LIVE, names } = (globalThis as unknown as { OutpostWallpapers: { LIVE: string[]; names: string[] } }).OutpostWallpapers;
  const stills = picturesIn(readdirSync(join(import.meta.dirname, "..", "..", ...WALLPAPERS))).map(sceneOf);
  assert.deepEqual([...stills].sort(), [...LIVE].sort());
  for (const scene of LIVE) assert.ok(names.includes(scene), scene);
});

test("frameGap: thirty frames a second while they're quick to draw, fewer when they aren't, never under four", () => {
  assert.equal(frameGap(0), 1000 / 30);
  assert.equal(frameGap(5), 1000 / 30);
  assert.equal(frameGap(30), 90);
  assert.equal(frameGap(500), 250);
});

test("nextPicture: none of the last few again, never twice running", () => {
  const all = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.equal(nextPicture([], [], () => 0), null);
  assert.equal(nextPicture(["a"], ["a"], () => 0.5), "a"); // one picture: it again
  assert.equal(nextPicture(["a", "b"], ["a"], () => 0), "b");
  assert.equal(nextPicture(all, ["a", "b", "c", "d", "e", "f"], () => 0), "g");
  assert.equal(nextPicture(all, ["a", "b", "c", "d", "e", "f"], () => 0.999), "h");
  for (let i = 0; i < 50; i++) {
    const shown: string[] = [];
    for (let n = 0; n < 20; n++) {
      const p = nextPicture(all, shown, Math.random)!;
      assert.ok(!shown.slice(-6).includes(p));
      shown.push(p);
    }
  }
});

test("kioskView: a tap's dashboard goes back to the frame after a minute untouched, not while asking or doing", () => {
  assert.equal(kioskView({ view: "frame", idleMs: 600_000, asking: false, doing: false }), "frame");
  assert.equal(kioskView({ view: "dashboard", idleMs: 59_000, asking: false, doing: false }), "dashboard");
  assert.equal(kioskView({ view: "dashboard", idleMs: 60_000, asking: false, doing: false }), "frame");
  assert.equal(kioskView({ view: "dashboard", idleMs: 600_000, asking: true, doing: false }), "dashboard");
  assert.equal(kioskView({ view: "frame", idleMs: 0, asking: false, doing: true }), "dashboard");
});
