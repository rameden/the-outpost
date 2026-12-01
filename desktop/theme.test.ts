import assert from "node:assert/strict";
import { test } from "node:test";
import { appearanceFor } from "./theme.ts";

test("a page's light or dark becomes the app's; anything else matches the system", () => {
  assert.equal(appearanceFor("light"), "light");
  assert.equal(appearanceFor("dark"), "dark");
  assert.equal(appearanceFor(""), "system");
  assert.equal(appearanceFor("sepia"), "system");
  assert.equal(appearanceFor(undefined), "system");
  assert.equal(appearanceFor({ theme: "dark" }), "system");
});
