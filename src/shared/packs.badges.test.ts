// What theme packs call the crew's badges: every pack the camp comes with names all ten, and a
// pack of your own names what it likes and has the Guild's for the rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BADGE_IDS, PACKS, packFrom } from "./packs.ts";
import { CREW_BADGES } from "./crewbadges.ts";

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const crew = Object.fromEntries(["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"].map((who, i) => [who, { name: `Hand ${"abcdefg"[i]}`, emoji: "⚓" }]));
const mine = (badges?: unknown) => packFrom({ name: "Harbour", crew, words: { crew: "hands", quest: "errand", quests: "errands", camp: "harbour", expedition: "trip" }, ...(badges !== undefined ? { badges } : {}) }, { packs: PACKS });

test("every pack the camp comes with names all ten badges: 24 characters at most, no two alike, and its own word for one", () => {
  assert.equal(PACKS.length >= 12, true);
  assert.deepEqual(BADGE_IDS, CREW_BADGES.map((b) => b.id));
  for (const p of PACKS) {
    assert.deepEqual(Object.keys(p.badges.names), [...BADGE_IDS], p.id);
    const names = Object.values(p.badges.names);
    assert.equal(names.every((n) => n.length > 0 && n.length <= 24), true, `${p.id}: ${names.filter((n) => n.length > 24)}`);
    assert.equal(new Set(names.map(letters)).size, 10, `${p.id} has two badges alike`);
    assert.match(p.badges.badge, /^[a-z]+$/);
    assert.match(p.badges.streak, /^[a-z]+$/);
  }
  assert.equal(new Set(PACKS.map((p) => p.badges.badge)).size, PACKS.length, "each pack has its own word for a badge");
});

test("the Guild's names are the badges' own", () => {
  const guild = PACKS[0];
  assert.equal(guild.badges.badge, "badge");
  for (const b of CREW_BADGES) assert.equal(guild.badges.names[b.id], b.name.replace("{Camp}", "Camp"));
});

test("a pack of yours that says nothing of badges has the Guild's", () => {
  assert.deepEqual(mine().badges, PACKS[0].badges);
  assert.deepEqual(mine("nonsense").badges, PACKS[0].badges);
});

test("it names what it likes, and the rest stay the Guild's", () => {
  const b = mine({ badge: "Anchor", streak: "fair tide", names: { veteran: "Old Salt of the Quay", roll: "  ", nope: "Not a badge" } }).badges;
  assert.equal(b.badge, "anchor");
  assert.equal(b.streak, "fair tide");
  assert.equal(b.names.veteran, "Old Salt of the Quay");
  assert.equal(b.names.roll, "On a Roll");
  assert.equal(b.names.first, "First Steps");
  assert.deepEqual(Object.keys(b.names), [...BADGE_IDS]);
});

test("a badge's name is cut at 24 characters, and no two may be alike", () => {
  assert.equal(mine({ names: { first: "A very long name for a first badge indeed" } }).badges.names.first.length <= 24, true);
  assert.throws(() => mine({ names: { first: "Old Salt", veteran: "old-salt" } }), /Two badges can't both be called "old-salt": First Steps and Veteran need names of their own\./);
  assert.throws(() => mine({ names: { first: "Veteran" } }), /Two badges can't both be called "Veteran"/, "nor one of yours the same as one left as the Guild's");
});
