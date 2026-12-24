// A crew member's colour and who they are go by id, whatever a theme pack calls them now or
// called them when a line of history was written.
import { beforeEach, expect, test } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import { briefFrom, calledEver, cClass, clock, crewId, crewName, dayLabel, guessLine, handlesNow, isLead, leadName, moneySaid, moneyShort, nameNow, namesNow, setCrewColors, shown, takesQuests, when } from "./format.ts";
import { setWords } from "./words.ts";

const crewOf = (pack: string) => {
  const p = PACKS.find((x) => x.id === pack)!;
  return Object.entries(p.crew).map(([id, c]) => ({ id, name: c.name, emoji: c.emoji, role: "" }));
};
beforeEach(() => setCrewColors([]));

test("before the page knows its crew, the Guild's names and the ids still find their colours", () => {
  expect(cClass("Scout")).toBe("c-scout");
  expect(cClass("quartermaster")).toBe("c-quartermaster");
  expect(cClass("Navigator")).toBe("");
  expect(cClass(undefined)).toBe("");
  expect(leadName()).toBe("Quartermaster");
});

test("under Starship, the new names and the old ones both give the member's own colour", () => {
  setCrewColors(crewOf("starship"), PACKS);
  expect(["Commander", "Navigator", "Comms Officer", "Engineer", "Security Chief"].map(cClass))
    .toEqual(["c-quartermaster", "c-scout", "c-scribe", "c-artificer", "c-warden"]);
  // History written under the Guild pack keeps its colours.
  expect(["Quartermaster", "Scout", "Scribe", "Artificer", "Warden"].map(cClass))
    .toEqual(["c-quartermaster", "c-scout", "c-scribe", "c-artificer", "c-warden"]);
  expect([crewId("comms"), crewId("Comms Officer"), crewId("scribe"), crewId("Nobody")]).toEqual(["scribe", "scribe", "scribe", undefined]);
  expect([isLead("Commander"), isLead("Quartermaster"), isLead("Navigator")]).toEqual([true, true, false]);
  expect([leadName(), nameNow("Scout"), nameNow("Navigator"), nameNow("Somebody")]).toEqual(["Commander", "Navigator", "Navigator", "Somebody"]);
  expect(calledEver("scout")).toEqual(["Scout", "Navigator", "Reporter", "Location Scout", "Field Researcher", "Spyglass", "Reindeer", "Bat", "Herald", "Bumblebee", "Squirrel", "Speedrunner"]);
});

test("crewName gives an id the name its member has now, or their default name before the crew has loaded", () => {
  expect([crewName("scout"), crewName("wizard"), crewName("nobody")]).toEqual(["Scout", "Wizard", "nobody"]);
  setCrewColors(crewOf("starship"), PACKS);
  expect([crewName("scout"), crewName("artificer")]).toEqual(["Navigator", "Engineer"]);
});

test("back under Guild, a name from the Starship pack still finds its colour", () => {
  setCrewColors(crewOf("guild"), PACKS);
  expect([cClass("Engineer"), cClass("Artificer"), nameNow("Engineer")]).toEqual(["c-artificer", "c-artificer", "Artificer"]);
});

test("someone you added keeps their own name and colour, even when a pack uses the name", () => {
  setCrewColors([...crewOf("guild"), { id: "nav", name: "Navigator", emoji: "🧿", role: "", custom: true, color: "teal" },
    { id: "ace", name: "Test Pilot", emoji: "🛩️", role: "", custom: true, color: "gold" }], PACKS);
  expect(cClass("Navigator")).toBe("c-x-teal");
  expect(crewId("Navigator")).toBeUndefined();
  expect(calledEver("scout")).toEqual(["Scout", "Reporter", "Location Scout", "Field Researcher", "Spyglass", "Reindeer", "Bat", "Herald", "Bumblebee", "Squirrel", "Speedrunner"]);
  // "Test Pilot" is what the Guild called the Wizard for a while; someone you added with that name is not them.
  expect([cClass("Test Pilot"), crewId("Test Pilot"), nameNow("Test Pilot")]).toEqual(["c-x-gold", undefined, "Test Pilot"]);
  expect(cClass("Scout")).toBe("c-scout");
});

test("the Wizard is the sixth of the camp's own: every name any pack has given them, old ones too, finds their colour and who they are now", () => {
  const all = ["wizard", "Wizard", "Test Pilot", "pilot", "Stringer", "Stunt Double", "stunt", "Tinkerer", "Powder Monkey", "monkey"];
  setCrewColors(crewOf("starship"), PACKS);
  expect(all.map(cClass)).toEqual(Array(all.length).fill("c-wizard"));
  expect(all.map((n) => crewId(n))).toEqual(Array(all.length).fill("wizard"));
  expect(["Wizard", "Tinkerer", "Test Pilot"].map(nameNow)).toEqual(Array(3).fill("Test Pilot"));
  expect(calledEver("wizard")).toEqual(["Wizard", "Test Pilot", "Stringer", "Stunt Double", "Tinkerer", "Powder Monkey", "Sleigh Pilot", "Black Cat", "Bell Ringer", "Kite Flyer", "Leaf Jumper", "Player Two"]);
  // Under Newsroom, the Guild's "Wizard" and its old "Test Pilot" are the Stringer.
  setCrewColors(crewOf("newsroom"), PACKS);
  expect([nameNow("Test Pilot"), nameNow("Wizard"), cClass("Stringer"), isLead("Stringer")]).toEqual(["Stringer", "Stringer", "c-wizard", false]);
  // Before the page knows its crew, the Guild's name for them still finds the colour.
  setCrewColors([]);
  expect([cClass("wizard"), calledEver("wizard")]).toEqual(["c-wizard", ["Wizard"]]);
});

// A pack of your own (camp/packs.json) comes to the page in the same list as the camp's own, and
// the names it gave before it was changed or deleted come beside it.
const PIRATES = {
  id: "pirates", name: "Pirates", custom: true,
  crew: { quartermaster: { name: "Captain", emoji: "🦜" }, scout: { name: "Lookout", emoji: "🔭", short: ["spy"] }, scribe: { name: "Chronicler", emoji: "📜" }, artificer: { name: "Shipwright", emoji: "🪚" }, warden: { name: "Bosun", emoji: "⚓" }, wizard: { name: "Sea Witch", emoji: "🌊" } },
};

test("a pack of your own gives its names the crew's colours, whichever pack is on", () => {
  const withMine = [...PACKS, PIRATES];
  setCrewColors(Object.entries(PIRATES.crew).map(([id, c]) => ({ id, name: c.name, emoji: c.emoji, role: "" })), withMine);
  expect(["Captain", "Lookout", "Chronicler", "Shipwright", "Bosun", "spy", "Scout", "Navigator"].map(cClass))
    .toEqual(["c-quartermaster", "c-scout", "c-scribe", "c-artificer", "c-warden", "c-scout", "c-scout", "c-scout"]);
  expect([leadName(), isLead("Captain"), nameNow("Navigator"), nameNow("Scout")]).toEqual(["Captain", true, "Lookout", "Lookout"]);
  // Back under the Guild, history written as the Lookout is still the Scout's.
  setCrewColors(crewOf("guild"), withMine);
  expect([cClass("Lookout"), nameNow("Lookout"), crewId("Bosun")]).toEqual(["c-scout", "Scout", "warden"]);
  expect(calledEver("scout")).toContain("Lookout");
  // The Wizard's name in it, too.
  expect([cClass("Sea Witch"), nameNow("Sea Witch"), crewId("Sea Witch")]).toEqual(["c-wizard", "Wizard", "wizard"]);
});

test("names a pack of yours gave before it was changed or deleted keep their colour in history", () => {
  const before = { scout: ["Lookout", "spy"], quartermaster: ["Captain"], wizard: ["Sea Witch"], gone: ["Cabin Boy"], scribe: ["Navigator", "Wizard"] };
  setCrewColors(crewOf("guild"), PACKS, before);
  expect(["Lookout", "Captain", "Sea Witch"].map(cClass)).toEqual(["c-scout", "c-quartermaster", "c-wizard"]);
  expect(["Lookout", "Captain", "Sea Witch"].map(nameNow)).toEqual(["Scout", "Quartermaster", "Wizard"]);
  expect(calledEver("scout")).toContain("Lookout");
  expect(calledEver("wizard")).toContain("Sea Witch");
  // Someone who isn't in the camp any more has no colour to give; and an old name never takes one
  // that somebody has now (a pack's, or someone you added).
  expect(cClass("Cabin Boy")).toBe("");
  expect([crewId("Navigator"), cClass("Test Pilot"), nameNow("Test Pilot")]).toEqual(["scout", "c-wizard", "Wizard"]);
  // Without them (an older camp), nothing changes.
  setCrewColors(crewOf("guild"), PACKS);
  expect(cClass("Lookout")).toBe("");
});

// Text the camp kept is shown in the pack that's on now, whichever pack was on when it was written.
test("a line written on the starship reads in the Guild's words after a switch, and back again", () => {
  setCrewColors(crewOf("guild"), PACKS);
  setWords("guild", PACKS);
  try {
    expect(namesNow("❓ The Commander asks: which branch?")).toBe("❓ The Quartermaster asks: which branch?");
    expect(namesNow("The Comms Officer and the Navigator are done")).toBe("The Scribe and the Scout are done");
    expect(shown("The {camp} was restarted while the {quest} was running.")).toBe("The camp was restarted while the quest was running.");
    // Someone's own words, in quotes, stay as they were written.
    expect(namesNow('a job called "Commander report" ran')).toBe('a job called "Commander report" ran');
    expect(handlesNow("@navigator look at the logs, (@pilot too) but not me@navigator")).toBe("@scout look at the logs, (@wizard too) but not me@navigator");
    setCrewColors(crewOf("starship"), PACKS);
    setWords("starship", PACKS);
    expect(shown("❓ The Quartermaster asks: start {a quest}?")).toBe("❓ The Commander asks: start a mission?");
    expect(shown("The {camp} was restarted.")).toBe("The ship was restarted.");
    expect(handlesNow("@scout and @artificer")).toBe("@navigator and @engineer");
    expect(handlesNow("@nobody stays")).toBe("@nobody stays");
  } finally { setWords(undefined); }
});

test("someone you added keeps their name, even one a pack gives one of the seven", () => {
  setCrewColors([...crewOf("guild"), { id: "nav", name: "Navigator", emoji: "🧿", role: "", custom: true, color: "teal" }], PACKS);
  expect(namesNow("The Navigator and the Commander")).toBe("The Navigator and the Quartermaster");
});

// Dates on the page read month / day / year, whatever the browser's language. 5 November: the day
// and the month differ, so the order shows.
test("dates on the page read month, day, year", () => {
  const fifth = new Date(2026, 10, 5, 21, 44, 37).toISOString();
  expect(when(fifth)).toBe("11/05/2026, 9:44 PM");
  expect(clock(fifth)).toBe("9:44 PM");
  expect(dayLabel(fifth)).toBe("Thu, 11/05/2026");
});

test("on a weekend, Home calls the latest brief Friday's; an older one goes by its date", () => {
  expect(briefFrom("2026-11-27", "2026-11-28")).toBe("Friday's brief"); // Saturday
  expect(briefFrom("2026-11-27", "2026-11-29")).toBe("Friday's brief"); // Sunday
  expect(briefFrom("2026-11-23", "2026-11-29")).toBe("Monday's brief"); // six days back
  expect(briefFrom("2026-11-20", "2026-11-28")).toBe("the brief from 11/20/2026");
  expect(briefFrom("2026-11-28", "2026-11-28")).toBe("the brief from 11/28/2026");
});

test("the Surveyor has a colour of their own under every pack's name for them", () => {
  const names = [...new Set(PACKS.map((p) => p.crew.surveyor.name))];
  expect(names).toHaveLength(12);
  setCrewColors(crewOf("starship"), PACKS);
  expect(["surveyor", ...names].map(cClass)).toEqual(Array(13).fill("c-surveyor"));
  expect(["Surveyor", "Old Oak", "chief"].map((n) => crewId(n))).toEqual(Array(3).fill("surveyor"));
  expect([nameNow("Surveyor"), nameNow("Butler"), cClass("Engineer")]).toEqual(["Chief Engineer", "Chief Engineer", "c-artificer"]);
  expect(calledEver("surveyor")).toEqual(names);
  // Before the page knows its crew, the Guild's name for them still finds the colour.
  setCrewColors([]);
  expect([cClass("surveyor"), cClass("Surveyor"), calledEver("surveyor")]).toEqual(["c-surveyor", "c-surveyor", ["Surveyor"]]);
});

// Velocity's crew member is with the crew only while Velocity is on, and is never sent a quest.
test("the Outrider has a colour of their own under every pack's name for them, and is nobody a quest goes to", () => {
  const outrider = (pack: string) => { const p = PACKS.find((x) => x.id === pack)!; return { id: "outrider", name: p.outrider.name, emoji: p.outrider.emoji, role: "", velocity: true }; };
  setCrewColors([...crewOf("winter"), outrider("winter")], PACKS);
  expect(["outrider", "Outrider", "Elf", "Helmsman", "Turbo", "Lab Assistant"].map(cClass)).toEqual(Array(6).fill("c-outrider"));
  expect(["Outrider", "Anchor", "Elf"].map((n) => crewId(n))).toEqual(Array(3).fill("outrider"));
  expect([nameNow("Outrider"), nameNow("Helmsman"), isLead("Elf")]).toEqual(["Elf", "Elf", false]);
  expect(calledEver("outrider")).toEqual([...new Set(PACKS.map((p) => p.outrider.name))]); // the Guild and the starship both say Outrider
  // The seven stay the seven: nobody else's names moved.
  expect(calledEver("wizard")).toHaveLength(12);
  expect([takesQuests(outrider("winter")), takesQuests({ id: "outrider" }), takesQuests({ id: "scout" }), takesQuests({ id: "cartographer" })]).toEqual([false, false, true, true]);
  // With Velocity off they're not in the crew, and history that names them keeps its colour.
  setCrewColors(crewOf("guild"), PACKS);
  expect([cClass("Outrider"), cClass("Elf")]).toEqual(["c-outrider", "c-outrider"]);
});

test("an amount with a guess in it says so: in words where there's room, shortly where there isn't, and not at all when there's none", () => {
  expect([moneySaid(4), moneyShort(4), guessLine(0), guessLine(undefined)]).toEqual(["$4.00", "$4.00", "", ""]);
  expect(moneySaid(4, 1.5)).toBe("$4.00 (includes a guess: $1.50 on a model whose price wasn't known)");
  expect([moneyShort(4, 1.5), moneyShort(1.5, 1.5)]).toEqual(["$4.00 (part guess)", "$1.50 (a guess)"]);
  expect(guessLine(1.5)).toBe("It includes a guess: $1.50 on a model whose price wasn't known.");
});
