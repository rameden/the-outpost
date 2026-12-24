// The theme pack's nouns: what this page calls the crew, a quest, the camp and an expedition.
// The Guild pack's are the originals; another pack (Settings → General → Theme pack) swaps them.
// The whole page reads from here: every label, hint, empty state and message that says crew, quest,
// expedition or camp as a noun goes through w() or a(), so a pack renames it everywhere. Fixed names
// (Outpost, the outpost's own name) and identifiers are not packs' to change. The crew's names, the
// Quartermaster's included, come from the pack too: leadName() and nameNow() in format.ts.
// An expedition is the whole request; a quest is one crew member's piece of it; the camp is the running thing.
// The pack's phrases go with them where one word won't do (src/shared/packs.ts, PackPhrases): w("member")
// "adventurer", w("log") "quest log", w("ready") "The camp is set", w("close") "break camp",
// w("closing") "Breaking camp", w("back") "returns to camp", w("depart") "sets out", w("hq") "mission control".
//
// The page sets the pack when the camp's state loads or changes (App.tsx); until then it's Guild.

export type Words = {
  crew: string; quest: string; quests: string; camp: string; expedition: string;
  member: string; log: string; ready: string; close: string; closing: string; back: string; depart: string; hq: string;
};
// What a pack calls the crew's badges (src/shared/packs.ts, PackBadges): its word for one, its word for
// finishing in a row, and the badges' names by id. A pack that names none has the Guild's.
export type BadgeWords = { badge: string; streak: string; names: Record<string, string> };
type PackLine = { id: string; name?: string; words: Pick<Words, "crew" | "quest" | "quests" | "camp" | "expedition"> & Partial<Words>; palette?: string; badges?: Partial<BadgeWords> };
const GUILD_BADGES: BadgeWords = { badge: "badge", streak: "streak", names: {} };
let badgesNow: BadgeWords = GUILD_BADGES;
// The active pack's: a badge it doesn't name is called what the Guild calls it (crewbadges.ts fills that in).
export const badgeWords = (): BadgeWords => badgesNow;

const GUILD: Words = {
  crew: "crew", quest: "quest", quests: "quests", camp: "camp", expedition: "expedition",
  member: "adventurer", log: "quest log", ready: "The camp is set", close: "break camp", closing: "Breaking camp",
  back: "returns to camp", depart: "sets out", hq: "mission control",
};
let now: Words = GUILD;

export const cap = (word: string) => (word ? word[0].toUpperCase() + word.slice(1) : word);
// More than one of a word, as English usually has it: "voyage" → "voyages", "story" → "stories".
export const many = (word: string) => (/[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(word) ? `${word}es` : `${word}s`);

// The phrases a pack's words make when it doesn't give its own: phrasesFor in src/shared/packs.ts, which the
// camp uses when a pack is saved, so the page and the camp say the same.
export const phrasesFor = (w: { crew: string; quest: string; camp: string }): Omit<Words, "crew" | "quest" | "quests" | "camp" | "expedition"> => ({
  member: `${w.crew} member`, log: `${w.quest} log`, ready: `The ${w.camp} is set`, close: `close the ${w.camp}`,
  closing: `Closing the ${w.camp}`, back: `returns to the ${w.camp}`, depart: "sets out", hq: "mission control",
});

// The active pack, from the camp's state. An id the page doesn't know leaves the Guild's words.
let packOn = { id: "guild", name: "Guild" };
// The theme pack that's on: its id and name (the crew dialog keeps a name for each).
export const packNow = () => packOn;
export function setWords(pack: string | undefined, packs: PackLine[] = []) {
  const p = packs.find((x) => x.id === pack);
  packOn = p ? { id: p.id, name: p.name ?? p.id } : { id: "guild", name: "Guild" };
  badgesNow = { badge: p?.badges?.badge || GUILD_BADGES.badge, streak: p?.badges?.streak || GUILD_BADGES.streak, names: p?.badges?.names ?? {} };
  const words = packs.find((p) => p.id === pack)?.words;
  if (!words) { now = GUILD; return; }
  const core = { ...GUILD, ...words }; // a pack from an older camp may not have every phrase: its words make them
  now = { ...core, ...phrasesFor(core), ...Object.fromEntries(Object.entries(words).filter(([, v]) => v)) };
}

// One of the nouns as the active pack says it: w("quest") → "mission"; w("Quest") → "Mission";
// w("quests") and w("Quests") for more than one; and the same for crew, camp and expedition
// ("expeditions" → "voyages").
export type Noun = "crew" | "quest" | "quests" | "camp" | "camps" | "expedition" | "expeditions"
  | "member" | "members" | "log" | "ready" | "close" | "closing" | "back" | "depart" | "hq";
export function w(noun: Noun | Capitalize<Noun>): string {
  const key = noun.toLowerCase() as Noun;
  const word = key === "camps" ? many(now.camp) : key === "expeditions" ? many(now.expedition) : key === "members" ? many(now.member) : now[key];
  return noun[0] === noun[0].toUpperCase() ? cap(word) : word;
}
// "an expedition", "a voyage": the noun with the article that goes with it. a("Quest") starts a
// sentence: "A mission".
export function a(noun: Noun | Capitalize<Noun>): string {
  const word = w(noun.toLowerCase() as Noun);
  const an = /^[aeiou]/i.test(word) ? "an" : "a";
  return `${noun[0] === noun[0].toUpperCase() ? cap(an) : an} ${word}`;
}

// The pack's nouns for a part that says them itself (the catalog's StatusStack, FindingsDock, CutOff and
// AskCard take them as `words`).
export const wordsNow = () => ({ crew: now.crew, quest: now.quest, quests: now.quests, camp: now.camp, expedition: now.expedition });

// Where an idle crew member is: "At camp" for the Guild, "At the ship", "At the newsroom" for the rest
// (a pack's camp word is a place with an article; only "camp" reads without one).
export const atCamp = (): string => (now.camp.toLowerCase() === "camp" ? `At ${now.camp}` : `At the ${now.camp}`);

// Text the camp keeps (a notice in the feed, an approval's title) is written with {tokens} where
// the pack's words go, so it reads in whichever pack is on when it's shown, not the one it was
// written under: fillWords("⏳ The Scout's {quest} is waiting") → "⏳ The Scout's mission is waiting".
// The same tokens as say() in src/services/crew/words.service.ts: {crew}, {Quest}, {a quest}, {An expedition}, {members}, {hq}…
// Names are format.ts's to change (namesNow); shown() in shown.ts does both.
const NOUNS = "crew|quests?|camps?|expeditions?|members?|log|ready|close|closing|back|depart|hq";
const TOKEN = new RegExp(`\\{(an? |An? )?(${NOUNS}|${NOUNS.replace(/(^|\|)(\w)/g, (_m, bar: string, c: string) => bar + c.toUpperCase())})\\}`, "g");
export const fillWords = (text: string): string =>
  text.replace(TOKEN, (_m, art: string | undefined, noun: string) =>
    art ? a((art[0] === "A" ? cap(noun) : noun) as Noun) : w(noun as Noun));
