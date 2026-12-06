import { test } from "node:test";
import assert from "node:assert/strict";
import { askFrom, BAR, barBounds, countLabel, findBarPage, MOST_TEXT } from "./find.ts";

test("askFrom: what the bar may ask, and nothing else", () => {
  assert.deepEqual(askFrom({ do: "find", text: "camp", forward: true, fresh: true }), { do: "find", text: "camp", forward: true, fresh: true });
  assert.deepEqual(askFrom({ do: "find", text: "camp", forward: false }), { do: "find", text: "camp", forward: false, fresh: false });
  assert.deepEqual(askFrom({ do: "close" }), { do: "close" });
  for (const bad of [null, "find", 3, {}, { do: "find" }, { do: "find", text: 7 }, { do: "reload" }, { do: "find", text: "x".repeat(MOST_TEXT + 1) }]) {
    assert.equal(askFrom(bad), null, JSON.stringify(bad));
  }
});

test("countLabel: which match of how many, or none", () => {
  assert.equal(countLabel("", 0, 0), "");
  assert.equal(countLabel("camp", 0, 0), "No matches");
  assert.equal(countLabel("camp", 3, 12), "3 of 12");
  assert.equal(countLabel("camp", 0, 4), "1 of 4"); // Electron's first report can say 0 before it has picked one
});

test("barBounds: the top right corner, and never wider than the window", () => {
  assert.deepEqual(barBounds({ width: 1400, height: 900 }), { x: 1400 - BAR.width - BAR.right, y: BAR.top, width: BAR.width, height: BAR.height });
  const narrow = barBounds({ width: 300, height: 600 });
  assert.equal(narrow.x + narrow.width + BAR.right, 300);
  assert.ok(narrow.x >= 0);
});

test("the bar's page runs no script of its own: its preload does what it does", () => {
  const page = findBarPage();
  assert.equal(/<script/i.test(page), false);
  assert.match(page, /default-src 'none'/);
  for (const id of ["text", "count", "previous", "next", "close"]) assert.match(page, new RegExp(`id="${id}"`));
});

test("the bar follows the window's light or dark, or stays dark when told (the star chart)", () => {
  assert.match(findBarPage(), /prefers-color-scheme: dark/);
  assert.doesNotMatch(findBarPage(true), /prefers-color-scheme/);
  assert.match(findBarPage(true), /color-scheme: dark;/);
});
