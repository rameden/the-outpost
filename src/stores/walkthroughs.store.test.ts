// The walkthroughs as kept (walkthroughs.store.ts): one file for each commit of a branch in a folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { Walkthrough } from "../shared/walkthrough.ts";

const camp = enterSandbox("walkstore");
const { WALKTHROUGHS_DIR, allKept, dropKept, dropOthers, keepWalkthrough, keptAt, keptFor, placeKey } = await import("./walkthroughs.store.ts");

const sha = (c: string) => c.repeat(40);
const walk = (more: Partial<Walkthrough> = {}): Walkthrough => ({
  id: "w1", link: "app", folder: `${camp}/app`, branch: "feature", base: sha("0"), head: sha("a"), built: "2026-12-29T10:00:00.000Z", size: "card", title: "One fix",
  stops: [{ title: "The fix", words: "It fixes it.", watch: [], say: "It's fixed.", check: { q: "What?", a: "That." }, script: "fix now holds.", edits: ["a.ts#fix@1"] }], notInStop: [],
  facts: { base: sha("0"), head: sha("a"), files: 1, added: 1, removed: 0, moved: [], pieces: [], uses: [], callers: [], hubs: [], repeats: [], unfollowed: [], callersCut: [] },
  checked: true, failed: [], estimate: { files: 1, lines: 1, pieces: 1, edits: 1, tokens: 4000, size: "card", model: "m" },
  took: { model: "m", seconds: 3, asks: 1, input: 3500, output: 300, costUsd: 0.01 }, ...more,
});

test("one that's kept reads back as it was, by its folder, branch and commit", () => {
  assert.equal(keptAt(`${camp}/app`, "feature", sha("a")), null);
  keepWalkthrough(walk());
  assert.deepEqual(keptAt(`${camp}/app`, "feature", sha("a")), walk());
  assert.equal(keptAt(`${camp}/app`, "feature", sha("b")), null, "another commit has none");
  assert.equal(keptAt(`${camp}/app`, "other", sha("a")), null, "nor another branch");
  assert.equal(keptAt(`${camp}/elsewhere`, "feature", sha("a")), null, "nor the same branch in another folder");
  assert.deepEqual(readdirSync(WALKTHROUGHS_DIR), [`${placeKey(`${camp}/app`, "feature")}-${"a".repeat(12)}.json`]);
});

test("a branch's kept ones come newest first, and the others go once a commit's is kept", () => {
  keepWalkthrough(walk({ id: "w2", head: sha("b"), built: "2026-12-29T11:00:00.000Z" }));
  keepWalkthrough(walk({ id: "w3", branch: "other", head: sha("c") }));
  assert.deepEqual(keptFor(`${camp}/app`, "feature").map((w) => w.id), ["w2", "w1"]);
  assert.deepEqual(allKept().map((w) => `${w.link} ${w.branch} ${w.head[0]}`).sort(), ["app feature a", "app feature b", "app other c"]);
  // A build of the earlier commit that ended late takes nothing built since it began.
  assert.equal(dropOthers(`${camp}/app`, "feature", sha("a"), "2026-12-29T10:30:00.000Z"), 0);
  assert.equal(dropOthers(`${camp}/app`, "feature", sha("b"), "2026-12-29T10:30:00.000Z"), 1);
  assert.deepEqual(keptFor(`${camp}/app`, "feature").map((w) => w.id), ["w2"]);
  assert.deepEqual(keptFor(`${camp}/app`, "other").map((w) => w.id), ["w3"], "another branch's is left");
  const other = allKept().find((w) => w.branch === "other")!;
  assert.equal(other.place, placeKey(`${camp}/app`, "other"));
  dropKept(other.file);
  assert.deepEqual(keptFor(`${camp}/app`, "other"), []);
  dropKept(other.file);        // (one that's gone already: nothing happens)
  dropKept("../settings.json"); // (and nothing that isn't one of these is ever removed)
});

test("a file that isn't a walkthrough reads as none, and is left where it is", () => {
  const name = (head: string) => `${WALKTHROUGHS_DIR}/${placeKey(`${camp}/app`, "broken")}-${head.repeat(12)}.json`;
  writeFileSync(name("d"), '{"v": 1, "id": "cut sho');
  writeFileSync(name("e"), JSON.stringify({ v: 2, ...walk({ branch: "broken", head: sha("e") }) }));
  writeFileSync(name("f"), JSON.stringify({ v: 1, id: "w9", branch: "broken" }));
  writeFileSync(`${WALKTHROUGHS_DIR}/notes.txt`, "not one of these");
  assert.equal(keptAt(`${camp}/app`, "broken", sha("d")), null);
  assert.equal(keptAt(`${camp}/app`, "broken", sha("e")), null, "written by a later version");
  assert.deepEqual(keptFor(`${camp}/app`, "broken"), []);
  assert.deepEqual(allKept().map((w) => w.branch), ["feature"]);
  assert.ok(existsSync(name("d")) && existsSync(name("f")));
});

test("the folder is one of camp's private ones: it holds a linked folder's code, which the crew's file tools don't read from there", async () => {
  const { PRIVATE_CAMP_DIRS } = await import("../services/outposts/privatecamp.service.ts");
  assert.ok(PRIVATE_CAMP_DIRS.has(WALKTHROUGHS_DIR.split("/").pop()!));
});
