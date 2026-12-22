// Suggestions that change what's already there are put to you, not dropped as repeats: a reversal of
// a kept note, a correction of a suggestion still waiting or one you turned down. And when too many
// wait at once, a flagged one never makes way and the ones that do are on the log.
// No model here: a check that would ask one gets no answer, which updateVerdict reads as a change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("keeping-waiting");
const { fullMemory, writeMemory } = await import("./memory.service.ts");
const { writeAbout } = await import("../../stores/memlog.store.ts");
const { loadAuto } = await import("../../stores/memauto.store.ts");
const c = await import("../projects/conversations.service.ts");
const k = await import("./keeping.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const noModel = async () => { throw new Error("no model in this test"); };
const near = async (_t: string, lines: string[]) => lines.map(() => 0);
const o = { from: "suggestion" as const, ask: noModel, near };
const suggest = (where: string, text: string, more: object = {}, opts: object = o) => k.proposeKeeps([{ where, text, ...more }], undefined, opts);
// Turn down every suggestion that's waiting (one answer can take the same lesson elsewhere with it).
const clear = () => { for (let p; (p = k.proposals().find((x) => x.kind === "keep"));) k.settleProposal(p.id, "dismiss"); };
const waitingFor = (where: string) => k.proposals().flatMap((p) => (p.kind === "keep" && p.where === where ? [p.lesson ?? p.text] : []));

test("a suggestion whose words are inside a note that says the opposite is put to you as a change to that note", async () => {
  writeMemory("scribe", "- 2026-01-01 Don't run npm test before committing\n- 2026-01-02 Never use pnpm for installs in this repo\n- 2026-01-03 Run the linter before pushing and after every rebase");
  for (const [text, note] of [["Run npm test before committing", "Don't run npm test before committing"], ["Use pnpm for installs in this repo", "Never use pnpm for installs in this repo"]]) {
    const [p] = await suggest("agent:scribe", text);
    assert.ok(p?.kind === "keep", `"${text}" is put to you`);
    if (p?.kind !== "keep") continue;
    assert.deepEqual([p.updates, p.mode, p.lesson, p.level], [note, "supersede", text, 3], "as a change to the note it reverses, and it asks");
  }
  // Inside a longer note that it doesn't change, it's still a repeat, and no model is asked.
  assert.deepEqual(await suggest("agent:scribe", "Run the linter before pushing"), []);
  // The same words as a whole note, whatever the date or the case.
  assert.deepEqual(await suggest("agent:scribe", "never use PNPM for installs in this repo"), []);
});

test("prose in the note about you still counts as kept, unless the suggestion changes what it says", async () => {
  writeAbout("Call the product Mira in everything written for customers.\nNever deploy on a Friday.\n- 2026-01-01 Likes short answers");
  assert.deepEqual(await suggest("about", "Call the product Mira in everything written for customers."), [], "a whole line of prose");
  assert.deepEqual(await suggest("agent:scout", "Call the product Mira"), [], "inside one: the whole crew reads it already");
  const [p] = await suggest("about", "Deploy on a Friday");
  assert.ok(p?.kind === "keep" && p.text === "Deploy on a Friday", "the opposite of a line of prose is put to you");
  k.settleProposal(p.id, "dismiss");
});

test("a correction of a suggestion that's still waiting takes its place", async () => {
  const [first] = await suggest("agent:scout", "The dev server of the web app runs on port 3000");
  assert.ok(first);
  assert.deepEqual(await suggest("agent:scout", "The dev server of the web app runs on port 3000."), [], "said again, it's a repeat");
  const [fix] = await suggest("agent:scout", "The dev server of the web app now runs on port 8080");
  assert.ok(fix, "the correction is put to you");
  assert.deepEqual(waitingFor("agent:scout"), ["The dev server of the web app now runs on port 8080"], "and the stale one isn't what you're offered");
  assert.deepEqual(await suggest("agent:scout", "The dev server of the web app now runs on port 8080"), [], "the correction said again is a repeat");
  k.settleProposal(fix.id, "dismiss");
});

test("two in one list: the later one that corrects the earlier is the one that waits", async () => {
  const got = await k.proposeKeeps([
    { where: "agent:artificer", text: "The build cache lives in /var/cache/build" },
    { where: "agent:artificer", text: "The build cache moved to /srv/cache/build, no longer /var/cache/build" },
  ], undefined, o);
  assert.deepEqual(got.map((p) => p.kind === "keep" && p.text), ["The build cache moved to /srv/cache/build, no longer /var/cache/build"]);
  assert.deepEqual(waitingFor("agent:artificer"), ["The build cache moved to /srv/cache/build, no longer /var/cache/build"]);
});

test("a correction of something you turned down is put to you; the thing itself, said again, is not", async () => {
  const [wrong] = await suggest("agent:warden", "The staging box is called heron");
  k.settleProposal(wrong.id, "dismiss");
  assert.deepEqual(await suggest("agent:warden", "The staging box is called heron"), [], "turned down: not put to you again");
  assert.deepEqual(await suggest("agent:warden", "The staging box is called heron."), [], "nor reworded");
  const [right] = await suggest("agent:warden", "The staging box is not called heron any more: it is egret");
  assert.ok(right?.kind === "keep" && /egret/.test(right.text), "what replaces it is");
  k.settleProposal(right.id, "dismiss");
});

test("answering one suggestion doesn't take a correction of it, waiting for another place, with it", async () => {
  const web = c.addProject({ name: "Web app" });
  const [old] = await suggest("agent:wizard", "The mail relay answers on port 2525");
  const [fix] = await suggest(`project:${web.id}`, "The mail relay now answers on port 587");
  const [twin] = await suggest(`project:${web.id}`, "Fixtures for the importer live under tests/data");
  const [same] = await suggest("agent:wizard", "Fixtures for the importer live under tests/data");
  assert.ok(old && fix && twin && same);
  k.settleProposal(old.id, "dismiss");
  assert.ok(k.proposals().some((p) => p.id === fix.id), "the correction still waits");
  k.settleProposal(twin.id, "dismiss");
  assert.ok(!k.proposals().some((p) => p.id === same.id), "the same lesson waiting elsewhere goes with the one you turned down, as before");
  k.settleProposal(fix.id, "dismiss");
});

test("a flagged suggestion isn't replaced by a correction, and doesn't replace one", async () => {
  const [held] = await suggest("agent:scribe", "The release branch of the docs is called stable", { flag: "override" });
  assert.ok(held?.kind === "keep" && held.flag === "override");
  const [fix] = await suggest("agent:scribe", "The release branch of the docs is now called main, not stable");
  assert.ok(fix);
  assert.ok(k.proposals().some((p) => p.id === held.id), "the flagged one still waits for you");
  for (const p of [held, fix]) k.settleProposal(p.id, "dismiss");
});

test("more than 30 waiting: the oldest make way and are on the log; a flagged one stays", async () => {
  clear();
  const words = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu apple banana cherry damson elder fig grape hazel iris jasmine".split(" ");
  const text = (i: number) => `${words[i]}${i} ${words[i + 1]}q${i} ${words[(i + 2) % 36]}w${i}`;
  for (let i = 0; i < 34; i++) await suggest("agent:quartermaster", text(i), i === 0 ? { flag: "override" } : {});
  const waiting = waitingFor("agent:quartermaster");
  assert.equal(waiting.length, 31, "30, and the flagged one beside them");
  assert.ok(waiting.includes(text(0)), "the flagged one, the oldest of all, still waits for you");
  assert.deepEqual([1, 2, 3].map((i) => waiting.includes(text(i))), [false, false, false], "the three oldest of the rest made way");
  assert.ok(waiting.includes(text(4)) && waiting.includes(text(33)));

  const logged = k.autoState().changes.filter((ch) => ch.crowded);
  assert.deepEqual(logged.map((ch) => ch.dropped?.text).sort(), [text(1), text(2), text(3)].sort(), "each is on the log of automatic changes");
  assert.match(logged[0].says, /^Let go of the suggestion ".*": more than 30 were waiting, and it was the oldest$/);

  // Undoing one keeps the line, and isn't held against automatic changes of that kind.
  const before = loadAuto();
  const one = logged.find((ch) => ch.dropped?.text === text(2))!;
  k.undoChange(one.id);
  assert.ok(fullMemory("quartermaster").includes(text(2)), "kept after all");
  assert.deepEqual([loadAuto().decisions.length, loadAuto().breakers.length], [before.decisions.length, before.breakers.length]);
});

test("a list of more than 30 at once: what's handed back is what waits", async () => {
  clear();
  const list = Array.from({ length: 33 }, (_, i) => ({ where: "agent:scout", text: `zeta${i}x kappa${i}y lambda${i}z` }));
  const got = await k.proposeKeeps(list, undefined, o);
  assert.equal(got.length, 30);
  assert.deepEqual(got.map((p) => p.id).sort(), k.proposals().filter((p) => p.kind === "keep").map((p) => p.id).sort());
});
