// Theme packs: what the camp's own crew are called, and the few nouns and colours that go with
// the names. The Guild pack is the original. A pack only changes what things are called and how
// they look: ids ("quartermaster", "scout"…) never change, so memory, history, settings and
// skills stay filed where they were whichever pack is on.
// Pure data, no imports: the server, the crew and the page (through /api/state) all read it.
//
// The packs that come with the camp are here. You can make more (Settings → Appearance → New pack…): those
// are kept in camp/packs.json, checked by packFrom below, and joined on after these by
// crew.service.ts, which reads and writes the file.

import { OUTPOST } from "../config/outpost.js"; // the packs' places are named for the outpost (read as they're used, so a rename shows at once)
import { OUTRIDER } from "../config/builtin.js";
import { oneLine as line, oneWord } from "../utils/text.js";
import { CREW_BADGES, type CrewBadgeId } from "./crewbadges.js";

export const PACK_CREW = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard", "surveyor"] as const;
export type PackCrewId = (typeof PACK_CREW)[number];
// Everyone a pack names: the seven, and Velocity's crew member, who is with the crew only while
// Velocity is on and so is kept apart from the seven (`outrider`, beside `crew`).
export const PACK_NAMED = [...PACK_CREW, OUTRIDER] as const;

export type PackWords = {
  crew: string;        // the team
  quest: string;       // one piece of work sent to one crew member
  quests: string;
  camp: string;        // the place it all happens
  expedition: string;  // one request, planned and carried out
} & PackPhrases;

// The phrases that go with the words, where swapping one word wouldn't read ("break camp" isn't
// "break ship"). A pack of yours may leave them out: phrasesFor() makes them from its words.
export type PackPhrases = {
  member: string;      // one of the crew, as a noun: "adventurer", "officer"
  log: string;         // the record of past work: "quest log", "ship's log"
  ready: string;       // what the camp says once it's up, a sentence: "The camp is set"
  close: string;       // shutting it all down, a verb phrase: "break camp", "power down"
  closing: string;     // the same, under way, starting a sentence: "Breaking camp"
  back: string;        // a crew member coming back, after their name: "returns to camp"
  depart: string;      // a crew member going out on a quest, after their name: "sets out"
  hq: string;          // the page you watch it all from: "mission control", "the bridge"
};
export const PHRASE_KEYS = ["member", "log", "ready", "close", "closing", "back", "depart", "hq"] as const satisfies readonly (keyof PackPhrases)[];

// Phrases for a pack that didn't give them, made from its words.
export const phrasesFor = (w: { crew: string; quest: string; camp: string }): PackPhrases => ({
  member: `${w.crew} member`,
  log: `${w.quest} log`,
  ready: `The ${w.camp} is set`,
  close: `close the ${w.camp}`,
  closing: `Closing the ${w.camp}`,
  back: `returns to the ${w.camp}`,
  depart: "sets out",
  hq: "mission control",
});

// What a pack calls someone. short: other one-word names they answer to (after @). was: what the
// Guild pack called them before it called them this (the Wizard was the Test Pilot for a while).
// bare: a name said without "the" before it, as a person's is: "Santa", not "the Santa".
export type PackName = { name: string; emoji: string; short?: string[]; was?: string[]; bare?: boolean };

// A name as a sentence says it: "the Scout", "Santa".
export const theName = (n: { name: string; bare?: boolean }): string => (n.bare ? n.name : `the ${n.name}`);

// What a pack calls the crew's badges (crewbadges.ts): its word for one ("commendation"), its word
// for finishing in a row ("streak"), and each badge's name, by the badge's id. A badge is kept by
// its id, so switching packs renames every one at once and switching back loses nothing.
export type PackBadges = { badge: string; streak: string; names: Record<CrewBadgeId, string> };
export const BADGE_IDS = CREW_BADGES.map((b) => b.id) as readonly CrewBadgeId[];
// The ten names, in the order of CREW_BADGES: first, veteran, roll, secondwind, longmarch, nightwatch, travelled, bythebook, favourite, company.
const named = (badge: string, streak: string, ...names: string[]): PackBadges => ({ badge, streak, names: Object.fromEntries(BADGE_IDS.map((id, i) => [id, names[i]])) as Record<CrewBadgeId, string> });

export type Pack = {
  id: string;
  name: string;
  about: string;                 // one line for the settings row
  badges: PackBadges;            // what it calls the crew's badges (a pack of yours that names none has the Guild's)
  crew: Record<PackCrewId, PackName>;   // what each of the seven is called
  outrider: PackName;            // what Velocity's crew member is called, while Velocity is on (not one of the seven)
  words: PackWords;
  place: string;                 // "You are the Scout of <place>."
  palette?: string;              // the colours this pack puts on when you choose it (colours you choose afterwards win)
  orb?: boolean;                 // it recolours the orb (ui/src/styles/layout.css, under [data-pack="<id>"])
  custom?: boolean;              // one of yours (camp/packs.json): it can be changed and deleted, and never has orb colours
};

// The colours a pack may suggest (the page's palettes: ui/src/stores/themes.store.ts).
export const PACK_PALETTES = ["camp", "harbor", "moss", "heather", "ochre"] as const;

export const DEFAULT_PACK = "guild";

export const PACKS: Pack[] = [
  {
    id: "guild",
    name: "Guild",
    about: "An adventurer's guild camp. The original.",
    badges: named("badge", "streak", "First Steps", "Veteran", "On a Roll", "Second Wind", "Long March", "Night Watch", "Well Travelled", "By the Book", "Camp Favourite", "Full Company"),
    crew: {
      quartermaster: { name: "Quartermaster", emoji: "🧭" },
      scout: { name: "Scout", emoji: "🏹" },
      scribe: { name: "Scribe", emoji: "🪶" },
      artificer: { name: "Artificer", emoji: "🔨" },
      warden: { name: "Warden", emoji: "🛡️" },
      wizard: { name: "Wizard", emoji: "🪄", was: ["Test Pilot"] },
      surveyor: { name: "Surveyor", emoji: "📐" },
    },
    outrider: { name: "Outrider", emoji: "🐎" },
    words: {
      crew: "crew", quest: "quest", quests: "quests", camp: "camp", expedition: "expedition",
      member: "adventurer", log: "quest log", ready: "The camp is set", close: "break camp", closing: "Breaking camp", back: "returns to camp", depart: "sets out", hq: "mission control",
    },
    place: "the Adventurer's Guild camp",
  },
  {
    id: "starship",
    name: "Starship",
    about: "A ship and its bridge crew.",
    badges: named("commendation", "streak", "Maiden Voyage", "Service Stripes", "Warp Streak", "Course Corrected", "Deep Space", "Graveyard Shift", "Star Hopper", "Regulation", "Commander's Commendation", "All Stations"),
    crew: {
      quartermaster: { name: "Commander", emoji: "🚀" },
      scout: { name: "Navigator", emoji: "🔭", short: ["nav"] },
      scribe: { name: "Comms Officer", emoji: "📡", short: ["comms"] },
      artificer: { name: "Engineer", emoji: "🔧" },
      warden: { name: "Security Chief", emoji: "🛡️", short: ["security"] },
      wizard: { name: "Test Pilot", emoji: "🛸", short: ["pilot"] },
      surveyor: { name: "Chief Engineer", emoji: "⚛️", short: ["chief"] },
    },
    outrider: { name: "Outrider", emoji: "🎛️" },
    words: {
      crew: "crew", quest: "mission", quests: "missions", camp: "ship", expedition: "voyage",
      member: "officer", log: "ship's log", ready: "All stations ready", close: "power down", closing: "Powering down", back: "returns to the ship", depart: "launches", hq: "the bridge",
    },
    get place() { return `the starship ${OUTPOST.name}`; },
    palette: "harbor",
    orb: true,
  },
  {
    id: "newsroom",
    name: "Newsroom",
    about: "A paper going to press.",
    badges: named("prize", "run", "First Byline", "Old Hand", "Hot Streak", "Second Edition", "Long Read", "Night Desk", "Foreign Desk", "Style Guide", "Editor's Pick", "Whole Newsroom"),
    crew: {
      quartermaster: { name: "Editor", emoji: "📰" },
      scout: { name: "Reporter", emoji: "🔎" },
      scribe: { name: "Columnist", emoji: "✍️" },
      artificer: { name: "Typesetter", emoji: "🖨️" },
      warden: { name: "Fact Checker", emoji: "✅", short: ["checker"] },
      wizard: { name: "Stringer", emoji: "⚡" },
      surveyor: { name: "Ombudsman", emoji: "⚖️" },
    },
    outrider: { name: "Anchor", emoji: "🎙️" },
    words: {
      crew: "staff", quest: "story", quests: "stories", camp: "newsroom", expedition: "assignment",
      member: "staffer", log: "morgue", ready: "The newsroom is open", close: "put the paper to bed", closing: "Putting the paper to bed", back: "files back", depart: "heads out", hq: "the city desk",
    },
    get place() { return `the ${OUTPOST.name} newsroom`; },
    palette: "ochre",
    orb: true,
  },
  {
    id: "studio",
    name: "Studio",
    about: "A film crew on set.",
    badges: named("award", "run", "First Slate", "Old Pro", "In the Can", "Reshoot", "Long Take", "Night Shoot", "On Location", "To the Script", "Director's Cut", "Full Call Sheet"),
    crew: {
      quartermaster: { name: "Director", emoji: "🎬" },
      scout: { name: "Location Scout", emoji: "📍", short: ["locations"] },
      scribe: { name: "Screenwriter", emoji: "📝" },
      artificer: { name: "Set Builder", emoji: "🛠️", short: ["builder"] },
      warden: { name: "Script Supervisor", emoji: "📋", short: ["continuity"] },
      wizard: { name: "Stunt Double", emoji: "🤸", short: ["stunt"] },
      surveyor: { name: "Script Doctor", emoji: "🩺", short: ["doctor"] },
    },
    outrider: { name: "Camera Operator", emoji: "🎥" },
    words: {
      crew: "crew", quest: "scene", quests: "scenes", camp: "studio", expedition: "shoot",
      member: "crew member", log: "shot log", ready: "Places, everyone", close: "call it a wrap", closing: "Calling it a wrap", back: "is back on set", depart: "heads to set", hq: "video village",
    },
    get place() { return `the ${OUTPOST.name} film studio`; },
    palette: "heather",
    orb: true,
  },
  {
    id: "lab",
    name: "Lab",
    about: "A research lab and its team.",
    badges: named("citation", "run", "First Result", "Tenured", "Reproducible", "Revise and Resubmit", "Longitudinal", "Overnight Run", "Field Work", "By Protocol", "Most Cited", "Whole Lab"),
    crew: {
      quartermaster: { name: "Lab Lead", emoji: "🧪", short: ["lead"] },
      scout: { name: "Field Researcher", emoji: "🔬", short: ["field"] },
      scribe: { name: "Author", emoji: "📓" },
      artificer: { name: "Technician", emoji: "⚙️", short: ["tech"] },
      warden: { name: "Peer Reviewer", emoji: "🧐", short: ["peer"] },
      wizard: { name: "Tinkerer", emoji: "⚗️" },
      surveyor: { name: "Professor", emoji: "🎓", short: ["prof"] },
    },
    outrider: { name: "Lab Assistant", emoji: "🥼" },
    words: {
      crew: "team", quest: "experiment", quests: "experiments", camp: "lab", expedition: "study",
      member: "researcher", log: "lab notebook", ready: "The lab is open", close: "lock up the lab", closing: "Locking up the lab", back: "is back at the bench", depart: "gets to work", hq: "the lab office",
    },
    get place() { return `the ${OUTPOST.name} research lab`; },
    palette: "moss",
    orb: true,
  },
  {
    id: "pirate",
    name: "Pirate",
    about: "A pirate ship and her crew.",
    badges: named("doubloon", "streak", "First Plunder", "Old Salt", "Fair Winds", "Righted Ship", "Long Voyage", "Dog Watch", "Seven Seas", "By the Code", "Commodore's Favour", "All Hands"),
    crew: {
      quartermaster: { name: "Commodore", emoji: "🏴‍☠️" },
      scout: { name: "Spyglass", emoji: "🔭" },
      scribe: { name: "Logkeeper", emoji: "📜" },
      artificer: { name: "Rigger", emoji: "🪢" },
      warden: { name: "First Mate", emoji: "⚓", short: ["mate"] },
      wizard: { name: "Powder Monkey", emoji: "🧨", short: ["monkey"] },
      surveyor: { name: "Carpenter", emoji: "🪚" },
    },
    outrider: { name: "Helmsman", emoji: "☸️" },
    words: {
      crew: "crew", quest: "raid", quests: "raids", camp: "ship", expedition: "voyage",
      member: "hand", log: "ship's log", ready: "All hands aboard", close: "drop anchor", closing: "Dropping anchor", back: "comes back aboard", depart: "sets sail", hq: "the quarterdeck",
    },
    get place() { return `the pirate ship ${OUTPOST.name}`; },
    palette: "harbor",
    orb: true,
  },
  // The holiday packs (and the arcade). Each shares its id with a decoration (ui/src/utils/seasons.ts), and choosing one
  // in Settings puts that decoration on with it.
  {
    id: "winter",
    name: "Winter",
    about: "Santa's workshop at the North Pole.",
    badges: named("ornament", "streak", "First Snow", "Evergreen", "Snowball", "Dug Out", "Long Night", "Midnight Clear", "Sleigh Miles", "Checked Twice", "Nice List", "All the Reindeer"),
    crew: {
      quartermaster: { name: "Santa", emoji: "🎅", bare: true },
      scout: { name: "Reindeer", emoji: "🦌" },
      scribe: { name: "List Keeper", emoji: "📜", short: ["keeper"] },
      artificer: { name: "Toymaker", emoji: "🧸" },
      warden: { name: "Nutcracker", emoji: "💂" },
      wizard: { name: "Sleigh Pilot", emoji: "🛷", short: ["pilot"] },
      surveyor: { name: "Mrs Claus", emoji: "🤶", bare: true },
    },
    outrider: { name: "Elf", emoji: "🧝" },
    words: {
      crew: "crew", quest: "delivery", quests: "deliveries", camp: "workshop", expedition: "sleigh ride",
      member: "elf", log: "nice list", ready: "The workshop is humming", close: "close the workshop", closing: "Closing the workshop", back: "returns to the workshop", depart: "takes the sleigh", hq: "the North Pole",
    },
    get place() { return `the ${OUTPOST.name} workshop at the North Pole`; },
    palette: "harbor",
    orb: true,
  },
  {
    id: "halloween",
    name: "Halloween",
    about: "A haunted manor and its residents.",
    badges: named("charm", "streak", "First Fright", "Old Haunt", "Spellbound", "Back from the Dead", "Witching Hours", "Midnight Rounds", "Door to Door", "By the Grimoire", "Best Treat", "Full Coven"),
    crew: {
      quartermaster: { name: "Count", emoji: "🧛" },
      scout: { name: "Bat", emoji: "🦇" },
      scribe: { name: "Ghostwriter", emoji: "👻", short: ["ghost"] },
      artificer: { name: "Mad Scientist", emoji: "🧟", short: ["scientist"] },
      warden: { name: "Gravekeeper", emoji: "🪦" },
      wizard: { name: "Black Cat", emoji: "🐈‍⬛", short: ["cat"] },
      surveyor: { name: "Butler", emoji: "🗝️" },
    },
    outrider: { name: "Poltergeist", emoji: "🕯️" },
    words: {
      crew: "crew", quest: "trick", quests: "tricks", camp: "manor", expedition: "haunting",
      member: "ghoul", log: "grimoire", ready: "The manor is awake", close: "lock the crypt", closing: "Locking the crypt", back: "creeps back to the manor", depart: "slips into the night", hq: "the tower",
    },
    get place() { return `the haunted manor of ${OUTPOST.name}`; },
    palette: "heather",
    orb: true,
  },
  {
    id: "newyear",
    name: "New Year",
    about: "A New Year's Eve party, counting down.",
    badges: named("medal", "streak", "First Footing", "Auld Acquaintance", "Kept It Up", "Fresh Start", "Long Countdown", "Midnight Shift", "Round the World", "By the Calendar", "Toast of the Year", "Full Chorus"),
    crew: {
      quartermaster: { name: "Host", emoji: "🥂" },
      scout: { name: "Herald", emoji: "📯" },
      scribe: { name: "Toastmaster", emoji: "🎤", short: ["toast"] },
      artificer: { name: "Firework Maker", emoji: "🎆", short: ["fireworks"] },
      warden: { name: "Timekeeper", emoji: "⏳" },
      wizard: { name: "Bell Ringer", emoji: "🔔", short: ["ringer"] },
      surveyor: { name: "Sommelier", emoji: "🍾" },
    },
    outrider: { name: "DJ", emoji: "🎧" },
    words: {
      crew: "crew", quest: "resolution", quests: "resolutions", camp: "party", expedition: "countdown",
      member: "guest", log: "year in review", ready: "The party's started", close: "call it a night", closing: "Calling it a night", back: "comes back to the party", depart: "heads out", hq: "the ballroom",
    },
    get place() { return `the ${OUTPOST.name} New Year's Eve party`; },
    palette: "ochre",
    orb: true,
  },
  {
    id: "spring",
    name: "Spring",
    about: "A garden waking up in spring.",
    badges: named("rosette", "streak", "First Bloom", "Perennial", "In Full Bloom", "Second Spring", "Long Season", "Dawn Chorus", "Far Afield", "By the Almanac", "Best in Show", "Whole Garden"),
    crew: {
      quartermaster: { name: "Head Gardener", emoji: "🌷", short: ["gardener"] },
      scout: { name: "Bumblebee", emoji: "🐝", short: ["bee"] },
      scribe: { name: "Songbird", emoji: "🐦", short: ["bird"] },
      artificer: { name: "Potter", emoji: "🪴" },
      warden: { name: "Weeder", emoji: "🌿" },
      wizard: { name: "Kite Flyer", emoji: "🪁", short: ["kite"] },
      surveyor: { name: "Pruner", emoji: "✂️" },
    },
    outrider: { name: "Hare", emoji: "🐇" },
    words: {
      crew: "gardeners", quest: "seedling", quests: "seedlings", camp: "garden", expedition: "planting",
      member: "gardener", log: "garden journal", ready: "The garden is blooming", close: "close the garden gate", closing: "Closing the garden gate", back: "comes back to the garden", depart: "sets off down the path", hq: "the greenhouse",
    },
    get place() { return `the ${OUTPOST.name} garden in spring`; },
    palette: "moss",
    orb: true,
  },
  {
    id: "autumn",
    name: "Autumn",
    about: "A farm at harvest, with the leaves turning.",
    badges: named("ribbon", "streak", "First Harvest", "Old Oak", "Bumper Crop", "Late Bloomer", "Long Evening", "Harvest Moon", "Migration", "Old Recipe", "Blue Ribbon", "Barn Raising"),
    crew: {
      quartermaster: { name: "Farmer", emoji: "🌾" },
      scout: { name: "Squirrel", emoji: "🐿️" },
      scribe: { name: "Almanac Keeper", emoji: "📖", short: ["almanac"] },
      artificer: { name: "Cider Maker", emoji: "🍎", short: ["cider"] },
      warden: { name: "Owl", emoji: "🦉" },
      wizard: { name: "Leaf Jumper", emoji: "🍂", short: ["jumper"] },
      surveyor: { name: "Old Oak", emoji: "🌳", short: ["oak"] },
    },
    outrider: { name: "Sheepdog", emoji: "🐕" },
    words: {
      crew: "farmhands", quest: "chore", quests: "chores", camp: "farm", expedition: "harvest",
      member: "farmhand", log: "almanac", ready: "The barn doors are open", close: "shut the barn", closing: "Shutting the barn", back: "comes back to the barn", depart: "heads into the fields", hq: "the farmhouse",
    },
    get place() { return `the ${OUTPOST.name} farm at harvest time`; },
    palette: "ochre",
    orb: true,
  },
  // Not a holiday, but dressed like one: it has a decoration of its own (with no dates, so only
  // when you choose it).
  {
    id: "arcade",
    name: "Retro Arcade",
    about: "A neon arcade after hours, all in pixels.",
    badges: named("achievement", "chain", "Press Start", "High Score", "Combo", "Extra Life", "Marathon", "After Hours", "World Map", "Strategy Guide", "Fan Favourite", "Co-op"),
    crew: {
      quartermaster: { name: "Game Master", emoji: "🕹️" },
      scout: { name: "Speedrunner", emoji: "🏃", short: ["runner"] },
      scribe: { name: "Scorekeeper", emoji: "🏆" },
      artificer: { name: "Cabinet Tech", emoji: "🔧", short: ["tech"] },
      warden: { name: "Referee", emoji: "🏁", short: ["ref"] },
      wizard: { name: "Player Two", emoji: "👾", short: ["p2"], bare: true },
      surveyor: { name: "Final Boss", emoji: "👑", short: ["boss"] },
    },
    outrider: { name: "Turbo", emoji: "🏎️", bare: true },
    words: {
      crew: "players", quest: "level", quests: "levels", camp: "arcade", expedition: "playthrough",
      member: "player", log: "high score table", ready: "Player one, ready", close: "close the arcade", closing: "Closing the arcade", back: "returns to the arcade", depart: "presses start", hq: "the control panel",
    },
    get place() { return `the ${OUTPOST.name} arcade`; },
    palette: "heather",
    orb: true,
  },
];

// The camp's own, above, whatever has been joined on since.
const BUILT_IN_PACKS: readonly Pack[] = [...PACKS];
export const isBuiltInPack = (id: unknown) => BUILT_IN_PACKS.some((p) => p.id === id);
// Yours (camp/packs.json), after the camp's own. PACKS is the same array throughout, so everyone
// who imported it sees them.
export const customPacks = (): Pack[] => PACKS.slice(BUILT_IN_PACKS.length);
export function setCustomPacks(yours: Pack[]) { PACKS.splice(BUILT_IN_PACKS.length, PACKS.length, ...yours); }

export const isPack = (id: unknown): id is string => typeof id === "string" && PACKS.some((p) => p.id === id);
export const packById = (id: unknown): Pack => PACKS.find((p) => p.id === id) ?? PACKS[0];

// Every form of a pack name someone might type after @: "comms officer" as it's said,
// "commsofficer" run together, and the pack's short forms.
export function nameAliases(c: PackName): string[] {
  const said = c.name.toLowerCase();
  return [...new Set([said, said.replace(/[^a-z0-9]/g, ""), ...(c.short ?? [])])];
}
// What a pack calls one of the camp's own: one of the seven, or Velocity's crew member.
export const packName = (id: string, pack: Pack): PackName | undefined => (id === OUTRIDER ? pack.outrider : (pack.crew as Record<string, PackName>)[id]);
export const packAliases = (id: string, pack: Pack): string[] => { const c = packName(id, pack); return c ? nameAliases(c) : []; };

// ---------- Packs of your own ----------
// What was typed in the dialog, or written by hand in camp/packs.json.
// (extras: where a pack written before the Test Pilot was one of the six named them, under their handle.)
// (outrider: Velocity's crew member, { name, emoji, short }. A pack that leaves them out, as every pack
// from before Velocity does, gets the Guild's name for them.)
export type PackInput = { id?: unknown; name?: unknown; about?: unknown; crew?: unknown; outrider?: unknown; extras?: unknown; words?: unknown; place?: unknown; palette?: unknown; badges?: unknown };
// A name that's spoken for outside the packs: one of the seven's own handles, someone you added,
// a reserved word. id: whose it is ("" for nobody's). why: the rest of the sentence, given the
// handle, e.g. "@dev already finds the Artificer".
export type Taken = { id: string; forms: string[]; why: (form: string) => string };

const letters = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const PACK_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HANDLE = /^[a-z][a-z0-9]{1,19}$/;
const WORDS: [Exclude<keyof PackWords, keyof PackPhrases>, string][] = [["crew", "the crew"], ["quest", "a quest"], ["quests", "more than one quest"], ["camp", "the camp"], ["expedition", "an expedition"]];

// Everything a name is found by: as it's said, run together, its short handles, and its letters
// alone (how the page files a colour under it, so "Agent 7" and "Agent 8" would be one name there).
const formsOf = (c: PackName) => [...new Set([...nameAliases(c), letters(c.name)])].filter(Boolean);
// What the camp calls someone when it has to say who it means: their Guild name.
const guildSays = (who: string) => { const c = packName(who, PACKS[0]); return c ? `the ${c.name}` : `@${who}`; };
const everyoneIn = (p: Pick<Pack, "crew" | "outrider">): [string, PackName][] => [...Object.entries(p.crew), [OUTRIDER, p.outrider]];

// Who each name belongs to already: form → whose, and how to say so.
function spokenFor(packs: Pack[], taken: Taken[]) {
  const claims = new Map<string, { who: string; why: string }>();
  const claim = (form: string, who: string, why: string) => { if (form && !claims.has(form)) claims.set(form, { who, why }); };
  for (const t of taken) for (const f of t.forms) { claim(f, t.id, t.why(f)); claim(letters(f), t.id, t.why(f)); }
  for (const p of packs) for (const [who, c] of everyoneIn(p)) {
    const why = p === PACKS[0] ? `that's ${guildSays(who)}'s own name` : `the ${p.name} pack calls ${guildSays(who)} ${c.name}`;
    for (const f of formsOf(c)) claim(f, who, why);
  }
  return claims;
}

// One crew member's name in a pack, as typed. label: "the Scout".
function nameFrom(raw: unknown, label: string, emoji: string): PackName {
  const r = obj(raw);
  const name = line(r.name, 24);
  const Label = label[0].toUpperCase() + label.slice(1);
  if (!name) throw new Error(`${Label} needs a name in this pack.`);
  if (!/^[a-z]/i.test(name) || letters(name).length < 2) throw new Error(`${Label} can't be called "${name}": a name starts with a letter (a to z) and has at least two, so it can be typed after @.`);
  const short = [...new Set((Array.isArray(r.short) ? r.short : String(r.short ?? "").split(/[,\s]+/)).map((x) => oneWord(String(x)).slice(0, 20)))]
    .filter((x) => HANDLE.test(x) && x !== oneWord(name)).slice(0, 4);
  return { name, emoji: [...String(r.emoji ?? "").trim()].slice(0, 4).join("") || emoji, ...(short.length ? { short } : {}), ...(r.bare === true ? { bare: true } : {}) };
}

// Check a pack of your own and turn it into one the camp can wear. Throws with a message for the
// dialog (or for the log, when it's read from camp/packs.json).
//   packs: every pack it has to live beside (the camp's own, and yours);
//   taken: the names spoken for outside the packs (crew.service.ts knows them);
//   editing: the id of the pack this replaces, which stays its id.
export function packFrom(input: PackInput, opts: { packs: Pack[]; taken?: Taken[]; editing?: string }): Pack {
  const raw = obj(input);
  const name = line(raw.name, 24);
  if (!name) throw new Error("Give the pack a name.");
  const beside = opts.packs.filter((p) => p.id !== opts.editing);
  const twin = beside.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (twin) throw new Error(`There's already a pack called ${twin.name}. Give yours another name.`);
  const typed = line(raw.id, 60);
  const id = opts.editing ?? (typed || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""));
  if (!id) throw new Error("Give the pack a name with a letter or a digit in it: its id is made from the name.");
  if (!PACK_ID.test(id) || id.length > 30) throw new Error(`A pack's id is lowercase letters, digits and dashes, 30 at most, like "pirate-ship". "${id}" isn't.`);
  if (isBuiltInPack(id)) throw new Error(`"${id}" is one of the packs the camp comes with. Give yours another ${typed ? "id" : "name"}.`);
  if (beside.some((p) => p.id === id)) throw new Error(`There's already a pack with the id "${id}". Give this one another ${typed ? "id" : "name"}.`);

  const guild = PACKS[0];
  // A pack written when the Test Pilot was someone you added named them under "extras", or not at
  // all: that name, or else the Guild's, so a pack from before still reads.
  const given = { ...obj(raw.crew) };
  const before = obj(obj(raw.extras).wizard);
  if (!line(obj(given.wizard).name, 24)) given.wizard = line(before.name, 24) ? before : guild.crew.wizard;
  // The Surveyor joined the camp's own after packs were being written: one from before calls them what the Guild does.
  if (!line(obj(given.surveyor).name, 24)) given.surveyor = guild.crew.surveyor;
  const crew = Object.fromEntries(PACK_CREW.map((who) => [who, nameFrom(given[who], guildSays(who), guild.crew[who].emoji)])) as Record<PackCrewId, PackName>;
  // Velocity's crew member: the name given, or else the Guild's, so a pack from before Velocity still reads.
  const outrider = nameFrom(line(obj(raw.outrider).name, 24) ? raw.outrider : guild.outrider, guildSays(OUTRIDER), guild.outrider.emoji);

  // No name, run-together name or short handle may find two crew members: not in this pack, not
  // across packs, and never one that someone you added already has.
  const claims = spokenFor(beside, opts.taken ?? []);
  const mine = { id, name, about: "", crew, outrider, words: guild.words, place: "" };
  for (const [who, c] of everyoneIn(mine)) {
    for (const f of formsOf(c)) {
      const has = claims.get(f);
      if (has && has.who !== who) {
        const what = (c.short ?? []).includes(f) ? `answer to @${f}` : `be called "${c.name}"`;
        throw new Error(`${guildSays(who)[0].toUpperCase()}${guildSays(who).slice(1)} can't ${what}: ${has.why}.`);
      }
      if (!has) claims.set(f, { who, why: `${guildSays(who)} is called ${c.name} in this pack` });
    }
  }

  const said = obj(raw.words);
  const core = {} as Record<(typeof WORDS)[number][0], string>;
  for (const [key, what] of WORDS) {
    core[key] = line(said[key], 24);
    if (!core[key]) throw new Error(`Say what this pack calls ${what}.`);
  }
  // The phrases are yours to give or leave: any left out are made from the words.
  const made = phrasesFor(core);
  const words = { ...core, ...Object.fromEntries(PHRASE_KEYS.map((k) => [k, line(said[k], 40) || made[k]])) } as PackWords;
  // What it calls the crew's badges: all of it yours to give or leave. Anything left out is the
  // Guild's. A badge's name is held to what a crew member's is: 24 characters, and no two alike.
  const given2 = obj(raw.badges), theirNames = obj(given2.names);
  const badges: PackBadges = {
    badge: line(given2.badge, 24).toLowerCase() || guild.badges.badge,
    streak: line(given2.streak, 24).toLowerCase() || guild.badges.streak,
    names: Object.fromEntries(BADGE_IDS.map((b) => [b, line(theirNames[b], 24) || guild.badges.names[b]])) as Record<CrewBadgeId, string>,
  };
  const seen = new Map<string, string>();
  for (const b of BADGE_IDS) {
    const key = letters(badges.names[b]) || badges.names[b].toLowerCase();
    const twin = seen.get(key);
    if (twin) throw new Error(`Two badges can't both be called "${badges.names[b]}": ${guild.badges.names[twin as CrewBadgeId]} and ${guild.badges.names[b]} need names of their own.`);
    seen.set(key, b);
  }
  const palette = line(raw.palette, 20);
  if (palette && !(PACK_PALETTES as readonly string[]).includes(palette)) throw new Error(`"${palette}" isn't one of the colours a pack can suggest: ${PACK_PALETTES.join(", ")}.`);
  return {
    id, name,
    about: line(raw.about, 80) || "A pack of your own.",
    badges,
    crew,
    outrider,
    words,
    place: line(raw.place, 60) || `the ${OUTPOST.name} ${words.camp}`,
    ...(palette && palette !== "camp" ? { palette } : {}),
    custom: true,
  };
}

// ---------- Names a pack of yours used to give ----------
// Change a name in a pack of yours, or delete the pack, and history is still written with the old
// name. So the old names are kept (camp/packs.json, "retired"), by crew id or handle, and go on
// finding who they meant, after @ and for the colour of an old message, until somebody is given
// the name again.
export type Retired = Record<string, string[]>;
export const RETIRED: Retired = {};

// What's kept after a change: the names in `was` (a pack as it stood before), and whatever was
// kept already, less any that a pack or a crew member has now.
export function setRetired(kept: unknown, was: Pack[], taken: Taken[] = []) {
  const claims = spokenFor(PACKS, taken);
  const all: Retired = {};
  for (const [who, names] of Object.entries(obj(kept))) if (Array.isArray(names)) all[who] = names.map((n) => line(n, 24));
  for (const p of was) for (const [who, c] of everyoneIn(p)) all[who] = [...(all[who] ?? []), c.name, ...(c.short ?? [])];
  for (const who of Object.keys(RETIRED)) delete RETIRED[who];
  const seen = new Set<string>();
  for (const [who, names] of Object.entries(all)) {
    if (!HANDLE.test(who)) continue;
    const free = names.filter((n) => {
      const forms = formsOf({ name: n, emoji: "" });
      if (!letters(n) || forms.some((f) => claims.has(f) || seen.has(f))) return false;
      for (const f of forms) seen.add(f);
      return true;
    });
    if (free.length) RETIRED[who] = free.slice(-24);
  }
}
export const retiredAliases = (who: string): string[] => (RETIRED[who] ?? []).flatMap((n) => nameAliases({ name: n, emoji: "" }));
