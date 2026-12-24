import { test } from "node:test";
import assert from "node:assert/strict";
import { draftFrom, iconFrom } from "./draft.service.ts";

const reply = (o: object) => "Here they are:\n```json\n" + JSON.stringify(o) + "\n```";
const tester = {
  name: "Tester", emoji: "🧪", color: "green", role: "Testing: writes and runs tests, and reports what fails and why.",
  persona: "Run the tests before you say anything about them.", personality: "Dry.", handles: "tests", notFor: "fixing the code",
  abilities: { web: false, write: "project", shell: true, wiki: true },
  icon: [{ circle: [10.5, 10.5, 6] }, { line: [15, 15, 20.5, 20.5] }],
};

test("a draft is read out of the reply, prose and fence around it", () => {
  const d = draftFrom(reply(tester));
  assert.equal(d.name, "Tester");
  assert.equal(d.color, "green");
  assert.deepEqual(d.abilities, { write: "project", shell: true, wiki: true });
  assert.deepEqual(d.mark, tester.icon);
});

test("a draft never pairs reading the web with changing things", () => {
  assert.deepEqual(draftFrom(reply({ ...tester, abilities: { web: true, write: "project", shell: false } })).abilities, { write: "project" });
  assert.deepEqual(draftFrom(reply({ ...tester, abilities: { web: true, write: "outputs", shell: true } })).abilities, { write: "outputs", shell: true });
  assert.deepEqual(draftFrom(reply({ ...tester, abilities: { web: true, write: "outputs" } })).abilities, { web: true, write: "outputs" });
});

test("each field is cut to what the dialog takes, and what isn't known is left out", () => {
  const d = draftFrom(reply({ ...tester, name: "N".repeat(60), role: "r".repeat(400), color: "puce", emoji: "🧪🧪🧪🧪🧪🧪", abilities: { write: "everywhere", images: true, browser: true }, icon: "<svg/>" }));
  assert.equal(d.name.length, 24);
  assert.equal(d.role.length, 160);
  assert.equal(d.color, "teal");
  assert.equal([...d.emoji].length, 4);
  assert.deepEqual(d.abilities, {});
  assert.equal(d.mark, null);
});

test("a reply with nobody in it is refused", () => {
  for (const r of ["I can't help with that.", "[1, 2]", reply({ ...tester, name: "" }), reply({ ...tester, role: " " })]) assert.throws(() => draftFrom(r), /couldn't be read/);
});

test("an icon is read alone, and a reply with nothing to draw is refused", () => {
  assert.deepEqual(iconFrom(reply({ icon: tester.icon, emoji: "🔍" })), { mark: tester.icon, emoji: "🔍" });
  assert.throws(() => iconFrom(reply({ icon: [], emoji: "🔍" })), /couldn't be read/);
});
