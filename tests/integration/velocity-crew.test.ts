// Velocity's crew member (id "outrider"): with the crew only while Velocity is on, never someone
// work is sent to, called what each theme pack calls them, and counted nowhere the seven are counted.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";

const camp = enterSandbox("velocity-crew");

const crew = await import("../../src/services/crew/crew.service.ts");
const { ROSTER, OUTRIDER_SPEC, specOf } = await import("../../src/config/roster.ts");
const { BUILT_IN, OUTRIDER } = await import("../../src/config/builtin.ts");
const { quartermasterSpec } = await import("../../src/services/run/quartermaster.service.ts");
const { makeOfferNextStep } = await import("../../src/services/run/nextstep.service.ts");
const { proposeSkill } = await import("../../src/services/skills/forge.service.ts");
const { setVelocity, velocityState } = await import("../../src/services/run/velocity.service.ts");
const { VELOCITY_PATH } = await import("../../src/stores/velocity.store.ts");
const { state } = await import("../../src/services/outposts/campstate.service.ts");
const { outpostFacts } = await import("../../src/services/outposts/hub.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { SMALL_MODEL } = await import("../../src/providers/small.provider.ts");
const { PACKS, PACK_CREW, PACK_NAMED, packFrom, packName, theName } = await import("../../src/shared/packs.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close());

const SEVEN = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"];
const tool = (name: string) => quartermasterSpec().tools.find((t) => "name" in t.def && t.def.name === name)!.def as any;
const characters = async () => (await state(false, undefined, true, null)).characters;
// Everything about the seven that reaches a prompt: what must not move when Velocity is turned on or off.
const prompts = () => JSON.stringify([
  ...BUILT_IN.map((id) => crew.identityBlock(id)),
  ...BUILT_IN.map((id) => (id === "quartermaster" ? quartermasterSpec() : ROSTER[id]).persona),
  tool("dispatch"),
]);

// The names Ryley confirmed on 12/19/2026, pack by pack.
const NAMES: Record<string, [string, string]> = {
  guild: ["Outrider", "🐎"], starship: ["Outrider", "🎛️"], newsroom: ["Anchor", "🎙️"], studio: ["Camera Operator", "🎥"],
  lab: ["Lab Assistant", "🥼"], pirate: ["Helmsman", "☸️"], winter: ["Elf", "🧝"], halloween: ["Poltergeist", "🕯️"],
  newyear: ["DJ", "🎧"], spring: ["Hare", "🐇"], autumn: ["Sheepdog", "🐕"], arcade: ["Turbo", "🏎️"],
};

test("off, as an outpost starts: they are nowhere, and the crew is the seven", async () => {
  assert.equal(velocityState().on, false);
  assert.deepEqual(crew.CREW_IDS, SEVEN);
  assert.deepEqual(Object.keys(crew.CREW), SEVEN);
  assert.equal(crew.CREW[OUTRIDER], undefined);
  assert.equal(specOf(OUTRIDER), undefined);
  assert.deepEqual((await characters()).map((c) => c.id), SEVEN);
  for (const name of ["outrider", "@outrider", "Outrider", "Anchor", "Elf", "DJ", "Camera Operator", "cameraoperator"]) assert.equal(crew.findCrew(name), undefined, name);
  assert.deepEqual(crew.mentionedCrewAll("@outrider open Orbit, and @scout look into it").map((c) => c.id), ["scout"]);
  for (const id of BUILT_IN) assert.doesNotMatch(crew.identityBlock(id), /Outrider|🐎/, id);
  assert.doesNotMatch(JSON.stringify(tool("dispatch")), /outrider/i);
});

test("turning it on seats them after everyone else, tells the page, and changes nothing the seven are told", async () => {
  crew.addMember({ name: "Cook", role: "Feeds everyone." });
  const before = prompts();
  const told: string[] = [];
  const off = onEvent((e) => { if (e.type === "changed") told.push(e.what); });
  const now = await setVelocity({ on: true });
  off();
  assert.deepEqual(told, ["velocity"]);
  assert.equal(now.on, true);
  assert.deepEqual(now.crew, { id: "outrider", name: "Outrider", called: "the Outrider", emoji: "🐎" });
  assert.equal(JSON.parse(readFileSync(VELOCITY_PATH, "utf8")).on, true);
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "cook", "outrider"], "listed, and last");
  const me = crew.CREW[OUTRIDER];
  assert.deepEqual([me.name, me.emoji, me.custom], ["Outrider", "🐎", undefined]);
  assert.match(me.role, /^Works the camp's own interface for you when you ask by voice/);
  assert.equal(prompts(), before, "the seven's prompts and the Quartermaster's dispatch are what they were");

  // The page's crew has them, marked as Velocity's, on Velocity's model.
  const list = await characters();
  assert.deepEqual(list.map((c) => c.id), [...SEVEN, "cook", "outrider"]);
  const shown = list.at(-1)!;
  assert.deepEqual([shown.name, shown.emoji, shown.custom, shown.velocity, shown.model, shown.helpers], ["Outrider", "🐎", false, true, SMALL_MODEL, false]);
  assert.ok(list.slice(0, -1).every((c) => c.velocity === undefined), "and nobody else is");
  assert.deepEqual((await state(false, undefined, true, null)).velocity, velocityState());
});

test("on, they are still never someone work is sent to", () => {
  // Not in the roster, which is who the Quartermaster plans for, dispatches to and offers a next step for.
  assert.equal(ROSTER[OUTRIDER], undefined);
  assert.deepEqual(Object.keys(ROSTER), ["scout", "scribe", "artificer", "warden", "wizard", "surveyor", "cook"]);
  const dispatch = tool("dispatch");
  assert.deepEqual(dispatch.input_schema.properties.adventurer.enum, Object.keys(ROSTER));
  assert.doesNotMatch(JSON.stringify(dispatch), /outrider/i);
  assert.doesNotMatch(quartermasterSpec().persona, /Outrider/);
  assert.doesNotMatch(JSON.stringify(makeOfferNextStep({}).def), /outrider/i);
  assert.ok(!(proposeSkill.def as any).input_schema.properties.owner.enum.includes("outrider"), "no skill is proposed for them");
  // Nobody can @ a quest at them: no name of theirs, under any pack, finds them.
  for (const p of PACKS) for (const n of [p.outrider.name, p.outrider.name.replace(/ /g, "")]) assert.equal(crew.findCrew(n), undefined, `${n} (${p.id})`);
  for (const n of ["outrider", "@outrider", "OUTRIDER"]) assert.equal(crew.findCrew(n), undefined, n);
  assert.equal(crew.mentionedCrew("@outrider review the open pull request"), undefined);
  assert.deepEqual(crew.mentionedCrewAll("@outrider and @cook, look at this").map((c) => c.id), ["cook"]);
  assert.equal(crew.takesQuests("outrider"), false);
  assert.ok([...SEVEN, "cook"].every(crew.takesQuests));
  // A member who turns work down "for the Outrider" sends the Quartermaster nowhere.
  assert.equal(crew.turnedDownFor("That's the Outrider's job.", "scout"), undefined);
  assert.equal(crew.turnedDownFor("That's the Warden's job.", "scout")?.id, "warden");
  // The others aren't told of them as a teammate; they are told who they are and who the crew is.
  for (const id of [...SEVEN, "cook"]) assert.doesNotMatch(crew.identityBlock(id), /Outrider|🐎/, id);
  const mine = crew.identityBlock(OUTRIDER);
  assert.match(mine, /^You are the Outrider 🐎 of the Adventurer's Guild camp\.$/m);
  assert.match(mine, /^- 🐎 Outrider \(you\): Works the camp's own interface/m);
  assert.match(mine, /^- 🏹 Scout: Research/m);
  // Their kit is their own: a persona that acts first, answers in one line and reads back, and only
  // the tools that work the app (tools/velocity.tool.ts), none of a quest's.
  assert.equal(specOf(OUTRIDER), OUTRIDER_SPEC);
  assert.deepEqual([OUTRIDER_SPEC.id, OUTRIDER_SPEC.name, OUTRIDER_SPEC.emoji, OUTRIDER_SPEC.model, OUTRIDER_SPEC.maxTurns], ["outrider", "Outrider", "🐎", SMALL_MODEL, 1]);
  assert.deepEqual(OUTRIDER_SPEC.tools.map((t) => ("name" in t.def ? t.def.name : "")), ["app_command", "app_go", "app_ask_crew", "app_answer", "app_say"]);
  assert.match(OUTRIDER_SPEC.persona, /Act first\.[\s\S]*one short line[\s\S]*read it back in one line/);
  assert.doesNotMatch(OUTRIDER_SPEC.persona, /Quest rules|\{crew\}/);
  // Work asked of them by their own name isn't handed to whoever's role fits it (the drive in every
  // pack sent "Ask the Elf to look up the release notes" to the Reindeer): it's the Quartermaster's.
  assert.match(OUTRIDER_SPEC.persona, /only when they named that one\. Work asked of you yourself, by your\s+name or not, goes to the Quartermaster/);
});

test("their name is taken, on or off: nobody you add can have it or their handle", async () => {
  assert.throws(() => crew.addMember({ name: "Outrider", role: "Rides." }), /already a crew member/);
  assert.throws(() => crew.addMember({ name: "Rider", id: "outrider", role: "Rides." }), /already a crew member/);
  assert.throws(() => crew.updateMember("outrider", { name: "Rider", role: "Rides." }), /original crew members/);
  assert.equal(crew.removeMember("outrider"), false);
  await setVelocity({ on: false });
  assert.throws(() => crew.addMember({ name: "Outrider", role: "Rides." }), /already a crew member/);
  assert.throws(() => crew.addMember({ name: "Rider", id: "outrider", role: "Rides." }), /already a crew member/);
  // One written into camp/crew.json by hand is skipped, as any entry that no longer makes sense is.
  writeFileSync(crew.CREW_PATH, JSON.stringify({ crew: [{ id: "outrider", name: "Mine", role: "Mine." }, { name: "Cook", role: "Feeds everyone." }] }));
  crew.loadCrew();
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "cook"]);
  await setVelocity({ on: true });
  assert.deepEqual([crew.CREW_IDS.at(-1), crew.CREW[OUTRIDER].name, crew.CREW[OUTRIDER].custom], ["outrider", "Outrider", undefined]);
});

test("turning it off takes them out again, and a camp started with it on has them from the start", async () => {
  const before = prompts();
  await setVelocity({ on: false });
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "cook"]);
  assert.equal(crew.CREW[OUTRIDER], undefined);
  assert.equal(specOf(OUTRIDER), undefined);
  assert.deepEqual((await characters()).map((c) => c.id), [...SEVEN, "cook"]);
  assert.equal(prompts(), before);
  // Their name is still theirs to be found by where history keeps it, though no message reaches them.
  assert.equal(crew.currentName("Outrider"), "Outrider");
  // The file is what says so: a camp that reads it on has them, and one that reads it off doesn't.
  writeFileSync(VELOCITY_PATH, JSON.stringify({ on: true }));
  crew.loadCrew();
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "cook", "outrider"]);
  writeFileSync(VELOCITY_PATH, JSON.stringify({ on: false }));
  crew.loadCrew();
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "cook"]);
  crew.removeMember("cook");
});

test("every pack the camp comes with names them as the plan has it, and the seven stay seven", () => {
  assert.deepEqual(PACKS.map((p) => p.id), Object.keys(NAMES));
  for (const p of PACKS) {
    assert.deepEqual([p.outrider.name, p.outrider.emoji], NAMES[p.id], p.id);
    assert.deepEqual(packName(OUTRIDER, p), p.outrider);
    assert.deepEqual(Object.keys(p.crew), SEVEN, `${p.id}: the seven, and only the seven, are its crew`);
  }
  assert.deepEqual([...BUILT_IN], SEVEN);
  assert.deepEqual([...PACK_CREW], SEVEN);
  assert.deepEqual([...PACK_NAMED], [...SEVEN, "outrider"]);
});

test("no name of theirs is anyone else's, in any pack, and each pack's name is worn when it's on", async () => {
  // The packs' own rule, with them in it: a name, a name run together or a short handle finds one crew member across every pack.
  const said = (c: { name: string; short?: string[] }) => [c.name, c.name.replace(/ /g, ""), ...(c.short ?? [])].map((n) => n.toLowerCase());
  const owner = new Map<string, string>();
  for (const p of PACKS) for (const id of PACK_NAMED) for (const n of said(packName(id, p)!)) {
    assert.ok(!owner.has(n) || owner.get(n) === id, `"${n}" (${p.id}) is ${id}, and also ${owner.get(n)}`);
    owner.set(n, id);
  }
  // And the camp's own check passes each pack as it stands beside the others (what a pack of yours is held to).
  for (const p of PACKS) {
    const beside = PACKS.filter((x) => x !== p);
    const again = packFrom({ name: `${p.name} again`, crew: p.crew, outrider: p.outrider, words: p.words }, { packs: beside });
    assert.deepEqual([again.outrider.name, again.outrider.emoji], NAMES[p.id], p.id);
  }
  await setVelocity({ on: true });
  for (const p of PACKS) {
    crew.setPack(p.id);
    assert.deepEqual([crew.CREW[OUTRIDER].name, crew.CREW[OUTRIDER].emoji], NAMES[p.id], p.id);
    assert.deepEqual([OUTRIDER_SPEC.name, OUTRIDER_SPEC.emoji], NAMES[p.id], `${p.id}: their kit is called the same`);
    assert.deepEqual(velocityState().crew, { id: "outrider", name: NAMES[p.id][0], called: p.id === "arcade" ? "Turbo" : `the ${NAMES[p.id][0]}`, emoji: NAMES[p.id][1] });
    assert.match(crew.identityBlock(OUTRIDER), new RegExp(`^You are the ${NAMES[p.id][0]} `, "m"));
    assert.equal(crew.currentName("Outrider"), NAMES[p.id][0], `${p.id}: history under the Guild's name reads under this pack's`);
    for (const id of BUILT_IN) assert.doesNotMatch(crew.identityBlock(id), new RegExp(`\\b${NAMES[p.id][0]}\\b|Outrider`), `${p.id}: ${id} isn't told of them`);
    for (const id of BUILT_IN) assert.equal(crew.CREW[id].name, p.crew[id].name, `${p.id}: ${id} is called what the pack calls them`);
    assert.equal(crew.findCrew(NAMES[p.id][0]), undefined);
  }
  // Velocity off: the pack still has its name for them, ready for when it's on.
  crew.setPack("newsroom");
  await setVelocity({ on: false });
  assert.equal(crew.CREW[OUTRIDER], undefined);
  assert.equal(velocityState().crew.name, "Anchor");
  assert.equal(crew.currentName("Outrider"), "Anchor");
  crew.setPack("guild");
});

test("someone you added before keeps a name a pack would give them, and they go by the Guild's", async () => {
  // Every pack's name for them is spoken for, as the seven's are: nobody new can take one.
  assert.throws(() => crew.addMember({ name: "Elf", role: "Wraps things." }), /already a crew member/);
  assert.throws(() => crew.addMember({ name: "Helper", id: "dj", role: "Plays things." }), /already a crew member/);
  // Someone already in camp/crew.json under one, from before Velocity, stays: theirs wins, as it does over the seven.
  writeFileSync(crew.CREW_PATH, JSON.stringify({ crew: [{ name: "Elf", role: "Wraps things." }] }));
  crew.loadCrew();
  assert.deepEqual(crew.CREW_IDS, [...SEVEN, "elf"]);
  await setVelocity({ on: true });
  crew.setPack("winter");
  assert.equal(crew.CREW.elf.name, "Elf");
  assert.equal(crew.CREW[OUTRIDER].name, "Outrider");
  assert.equal(crew.findCrew("elf")?.id, "elf");
  assert.equal(crew.currentName("Elf"), "Elf");
  crew.setPack("guild");
  crew.removeMember("elf");
  await setVelocity({ on: false });
});

// ---------- Packs of your own ----------
const OWN = {
  name: "Kitchen",
  crew: {
    quartermaster: { name: "Head Chef", emoji: "👩‍🍳" }, scout: { name: "Forager", emoji: "🍄" }, scribe: { name: "Menu Writer", emoji: "🧾" },
    artificer: { name: "Line Cook", emoji: "🍳" }, warden: { name: "Taster", emoji: "🥄" }, wizard: { name: "Saucier", emoji: "🥘" },
  },
  words: { crew: "brigade", quest: "order", quests: "orders", camp: "kitchen", expedition: "service" },
};

test("a pack of your own that gives no eighth name gets the Guild's, as a pack from before Velocity does", async () => {
  const old = packFrom(OWN, { packs: PACKS });
  assert.deepEqual(old.outrider, { name: "Outrider", emoji: "🐎" });
  assert.deepEqual(Object.keys(old.crew), SEVEN);
  // Read from camp/packs.json as an outpost from before would have left it, and worn.
  writeFileSync(crew.PACKS_PATH, JSON.stringify({ packs: [{ id: "kitchen", ...OWN }] }));
  crew.loadCrew();
  assert.deepEqual(crew.packsLeftOut(), []);
  await setVelocity({ on: true });
  crew.setPack("kitchen");
  assert.deepEqual([crew.CREW[OUTRIDER].name, crew.CREW[OUTRIDER].emoji, crew.CREW.scout.name], ["Outrider", "🐎", "Forager"]);
  crew.setPack("guild");
  await setVelocity({ on: false });
});

test("a pack of your own may name them, held to the same rule as the seven", async () => {
  const p = crew.updatePack("kitchen", { ...OWN, outrider: { name: "Expediter", emoji: "🛎️", short: ["expo"] } });
  assert.deepEqual(p.outrider, { name: "Expediter", emoji: "🛎️", short: ["expo"] });
  assert.deepEqual(JSON.parse(readFileSync(crew.PACKS_PATH, "utf8")).packs[0].outrider, { name: "Expediter", emoji: "🛎️", short: ["expo"] }, "and it's kept in the file");
  await setVelocity({ on: true });
  crew.setPack("kitchen");
  assert.deepEqual([crew.CREW[OUTRIDER].name, crew.CREW[OUTRIDER].emoji], ["Expediter", "🛎️"]);
  assert.equal(crew.currentName("expo"), "Expediter");
  crew.setPack("guild");
  await setVelocity({ on: false });
  // An emoji left out is the Guild's; a name that is somebody else's is refused, in words that say whose.
  assert.deepEqual(packFrom({ ...OWN, name: "Galley", outrider: { name: "Busser" } }, { packs: PACKS.filter((x) => x.id !== "kitchen") }).outrider, { name: "Busser", emoji: "🐎" });
  const beside = PACKS.filter((x) => x.id !== "kitchen");
  assert.throws(() => packFrom({ ...OWN, outrider: { name: "Navigator" } }, { packs: beside }), /^Error: The Outrider can't be called "Navigator": the Starship pack calls the Scout Navigator\.$/);
  assert.throws(() => packFrom({ ...OWN, outrider: { name: "Forager" } }, { packs: beside }), /^Error: The Outrider can't be called "Forager": the Scout is called Forager in this pack\.$/);
  // And the other way round: none of the seven may take a name that is theirs in a pack the camp comes with.
  assert.throws(() => packFrom({ ...OWN, crew: { ...OWN.crew, scout: { name: "Helmsman" } } }, { packs: beside }), /^Error: The Scout can't be called "Helmsman": the Pirate pack calls the Outrider Helmsman\.$/);
  assert.throws(() => packFrom({ ...OWN, crew: { ...OWN.crew, scout: { name: "Outrider" } } }, { packs: beside }), /^Error: The Scout can't be called "Outrider": that's the Outrider's own name\.$/);
  crew.removePack("kitchen");
});

test("the star chart counts the seven every outpost starts with, and whoever you added: never them", async () => {
  const dir = join(camp, "elsewhere", "an-outpost");
  mkdirSync(join(dir, "camp"), { recursive: true });
  assert.equal(outpostFacts(dir).crew, 7, "set up, nobody added");
  writeFileSync(join(dir, "camp", "velocity.json"), JSON.stringify({ on: true }));
  assert.equal(outpostFacts(dir).crew, 7, "Velocity on: still seven");
  writeFileSync(join(dir, "camp", "crew.json"), JSON.stringify({ crew: [{ id: "cook", name: "Cook", role: "Feeds everyone." }] }));
  assert.equal(outpostFacts(dir).crew, 8, "seven and the one you added");
  rmSync(dir, { recursive: true, force: true });
  assert.equal(BUILT_IN.length, 7);
});

test("a name as a sentence says it: \"the\" before most, none before a name the pack marks bare", async () => {
  await setVelocity({ on: true });
  const called = (pack: string) => { crew.setPack(pack); return [crew.calledNow("quartermaster"), crew.calledNow("scout"), crew.calledNow("wizard"), crew.calledNow(OUTRIDER)]; };
  assert.deepEqual(called("guild"), ["the Quartermaster", "the Scout", "the Wizard", "the Outrider"]);
  assert.deepEqual(called("winter"), ["Santa", "the Reindeer", "the Sleigh Pilot", "the Elf"]);
  assert.deepEqual(called("arcade"), ["the Game Master", "the Speedrunner", "Player Two", "Turbo"]);
  // A pack of your own may mark a name bare too, and a name it doesn't mark keeps its "the".
  const mine = packFrom({ name: "Mine", crew: { ...PACKS[0].crew, scout: { name: "Robin", emoji: "🐦", bare: true } }, outrider: { name: "Courier", emoji: "🏃" }, words: PACKS[0].words }, { packs: PACKS });
  assert.deepEqual([mine.crew.scout.bare, mine.outrider.bare], [true, undefined]);
  assert.equal(theName(mine.crew.scout), "Robin");
  assert.equal(theName(mine.outrider), "the Courier");
  crew.setPack("guild");
  await setVelocity({ on: false });
});
