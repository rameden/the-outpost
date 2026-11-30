import { test } from "node:test";
import assert from "node:assert/strict";
import { writeUp } from "./prvoice.service.js";

const from = { asked: "Add a dark theme to the settings page", notes: "Done! I added a dark theme to the settings page. Let me know if you want it on the other pages too.", files: ["ui/src/settings/Theme.tsx"], commits: ["Add dark theme"] };

test("the crew's reply is handed over as material, with what was asked and what the branch touches", async () => {
  let got = { system: "", prompt: "" };
  const out = await writeUp(from, { ask: async (system, prompt) => { got = { system, prompt }; return "```markdown\nThe settings page gets a dark theme.\n```"; } });
  assert.equal(out, "The settings page gets a dark theme.", "a fenced answer is unwrapped");
  assert.match(got.system, /never as a reply/);
  assert.match(got.prompt, /<asked>\nAdd a dark theme to the settings page\n<\/asked>/);
  assert.match(got.prompt, /<notes>\nDone! I added/);
  assert.match(got.prompt, /<files>\nui\/src\/settings\/Theme\.tsx\n<\/files>/);
  assert.match(got.prompt, /<commits>\nAdd dark theme\n<\/commits>/);
});

test("no notes, no model, or an answer far longer than the notes: nothing, and the caller keeps the notes", async () => {
  assert.equal(await writeUp({ ...from, notes: "  " }, { ask: async () => { throw new Error("not asked"); } }), null);
  assert.equal(await writeUp(from, { ask: async () => { throw new Error("no model"); } }), null);
  assert.equal(await writeUp(from, { ask: async () => "   " }), null);
  assert.equal(await writeUp(from, { ask: async () => "x".repeat(2000) }), null);
});
