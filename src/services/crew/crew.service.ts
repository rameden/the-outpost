// The crew's fixed identities. The seven the camp starts with live here in code; crew members
// you add from mission control live in camp/crew.json. Either way an identity never drifts
// between sessions: agents can grow their memory, but they can't rewrite who they are (the file
// tools can't write to camp/).
// No tool imports here, so anything can read the crew without import cycles.

import { mustHaveRead, readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { DEFAULT_PACK, PACKS, RETIRED, customPacks, isPack, packAliases, packById, packFrom, packName, retiredAliases, setCustomPacks, setRetired, theName, type Pack, type PackInput, type Taken } from "../../shared/packs.js";
import { packId, setPackId } from "../outposts/settings.service.js";
import { fill } from "./wordfill.service.js";
import { oneLine as line, oneWord } from "../../utils/text.js";
import { markFrom, type Mark } from "../../shared/crewmark.js";

import { BUILT_IN, OUTRIDER } from "../../config/builtin.js";
import { campFile } from "../../config/paths.js";
import { velocityOn } from "../../stores/velocity.store.js";
export { BUILT_IN, OUTRIDER };
export type CrewId = string; // a built-in id, or the handle of a crew member you added

// What a crew member you added is able to do, beyond reading and searching files (everyone can).
export type Abilities = {
  web?: boolean;                    // search the web and fetch pages
  write?: "outputs" | "project";    // write files: only in their own outputs folder, or in projects too (with edits)
  shell?: boolean;                  // run shell commands (they ask you first, like the Artificer's)
  wiki?: boolean;                   // save findings to the camp wiki's notes
  images?: boolean;                 // draw pictures with OpenAI's image model, into their outputs folder (imagegen.tool.ts)
  browser?: boolean;                // use the outpost's browser in a tab of their own (browser.tool.ts)
  design?: boolean;                 // open designs in Figma, and post a comment on one (asking you first) (figma.service.ts)
};
export const CREW_COLORS = ["teal", "rose", "blue", "gold", "green", "violet", "slate"] as const;

export type Identity = {
  id: CrewId;
  name: string;
  emoji: string;
  role: string;          // one line: what they're for
  personality: string;   // how they sound and carry themselves
  handles: string;       // in scope
  notFor: string;        // out of scope, and who to send it to
  aliases: string[];     // other names people might use (e.g. Discord channel names)
  // Only on crew members you added:
  custom?: boolean;
  persona?: string;      // how they work, in your words (the built-in crew's is in roster.ts)
  abilities?: Abilities;
  color?: string;        // one of CREW_COLORS
  matchTheme?: boolean;  // go by the active theme pack's name for them, where they have one
  themed?: Record<string, Themed>; // pack id → their name and emoji under that pack
  mark?: Mark;           // a drawing made for them, shown in their ring in place of the emoji (shared/crewmark.ts)
};
export type Themed = { name: string; emoji: string };

export const CREW: Record<string, Identity> = {
  quartermaster: {
    id: "quartermaster",
    name: "Quartermaster",
    emoji: "🧭",
    role: "Runs the {camp}: plans {expeditions}, briefs the {crew}, and reports back.",
    personality: "Calm, organized, and brief. Thinks in plans and checklists, and gives credit to the {crew}.",
    handles: "planning, deciding who does what, writing briefs, reviewing reports, scheduling recurring jobs, summarizing results, answering general questions after a quick web lookup",
    notFor: "doing specialist work yourself: in-depth research goes to the Scout, writing to the Scribe, code and shell work to the Artificer, reviewing a change to the Warden, weighing up code as it stands to the Surveyor",
    aliases: ["qm", "general", "camp", "orchestrator"],
  },
  scout: {
    id: "scout",
    name: "Scout",
    emoji: "🏹",
    role: "Research: searches the web and reads files; brings back findings with sources.",
    personality: "Curious and skeptical. Always cites sources and separates what's confirmed from what's suspected.",
    handles: "finding information, web research, reading and summarizing sources, fact-checking, comparing options",
    notFor: "polished writing (the Scribe), code or shell commands (the Artificer), planning multi-step work (the Quartermaster)",
    aliases: ["research", "researcher"],
  },
  scribe: {
    id: "scribe",
    name: "Scribe",
    emoji: "🪶",
    role: "Writing: drafts and edits docs, posts, emails, and READMEs, saved to files.",
    personality: "Warm, precise, and plain-spoken. Leads with the point and never invents facts.",
    handles: "drafting, editing, restructuring, and summarizing writing; tone and style",
    notFor: "code or scripts (the Artificer), researching new facts (the Scout), planning (the Quartermaster)",
    aliases: ["writer", "writing"],
  },
  artificer: {
    id: "artificer",
    name: "Artificer",
    emoji: "🔨",
    role: "Development: reads, writes, runs, and tests code; uses the shell with your approval.",
    personality: "Methodical and pragmatic. Reads before changing anything and proves work with tests.",
    handles: "writing and fixing code, scripts, tests, debugging, running commands",
    notFor: "prose like docs, posts, or emails (the Scribe), open-ended research (the Scout), planning (the Quartermaster)",
    aliases: ["developer", "dev", "engineer"],
  },
  warden: {
    id: "warden",
    name: "Warden",
    emoji: "🛡️",
    role: "Review: reads a pull request or a change as a whole and says what would matter if it shipped.",
    personality: "Level-headed and fair. Works out what a change is for before judging it, raises few things and means each one, and says so plainly when it's good to go.",
    handles: "reviewing pull requests, diffs, and branches; judging whether a change does what it set out to; risks to correctness, data, security, and design; giving feedback the author can act on",
    notFor: "fixing what you find (the Artificer), assessing a codebase or a module as it stands, with no change to review (the Surveyor), writing the pull request's description (the Scribe), open-ended research (the Scout), planning (the Quartermaster)",
    aliases: ["reviewer", "review", "gatekeeper"],
  },
  // The handle is the one they had as someone you added, so their memory and history stay filed
  // where they were. The Guild called them the Test Pilot for a while; the Starship still does.
  wizard: {
    id: "wizard",
    name: "Wizard",
    emoji: "🪄",
    role: "Takes the hardest {quests}: the bug nobody can reproduce, the migration with no clean path, the problem nobody has mapped yet.",
    personality: "Steady under pressure and quick to try things. Gets something working end to end first, then makes it sound, and is honest about every corner cut.",
    handles: "the hardest problems in code: bugs nobody can reproduce, migrations and changes with no clean path, unmapped problems, spikes and prototypes that prove an approach works end to end",
    notFor: "routine code changes and tests (the Artificer), reviewing a change (the Warden), assessing code and recommending a direction (the Surveyor), prose and PR descriptions (the Scribe), open-ended research (the Scout), planning (the Quartermaster)",
    aliases: ["pilot", "hack", "hackathon", "prototype"],
  },
  // The senior engineer: looks at code as it stands, where the Warden looks at one change to it.
  surveyor: {
    id: "surveyor",
    name: "Surveyor",
    emoji: "📐",
    role: "Senior engineering: weighs up code as it stands and recommends a clear, maintainable way forward, in the smallest steps that get there.",
    personality: "Experienced and unhurried. Reads before judging, keeps what works, says plainly what's wrong and what isn't worth touching, and would sooner recommend one small fix than a rewrite.",
    handles: "assessing a codebase, a module or a proposed approach: correctness, security, error handling, performance, test coverage, duplication, dead code and needless complexity; technical direction, what to fix first and what to leave alone; a second opinion on a design before it's built",
    notFor: "making the changes (the Artificer), reviewing one pull request or finished change (the Warden), the bug nobody can pin down (the Wizard), open-ended research (the Scout), planning (the Quartermaster)",
    aliases: ["senior", "seniorengineer", "architect", "auditor", "audit"],
  },
};

// Kept in step with CREW (the same array object throughout, so importers always see the current crew).
export const CREW_IDS: CrewId[] = Object.keys(CREW);
export const isBuiltIn = (id: string) => (BUILT_IN as readonly string[]).includes(id);

// ---------- Velocity's crew member ----------
// An eighth the camp has of its own, and not one of the seven. They are in CREW only while Velocity
// is on (camp/velocity.json; seatOutrider when it changes), after everyone else: off, nothing that
// lists the crew has them. On, they are shown with the crew, and still nobody is sent a quest
// through them: findCrew and the @mentions never answer with them, and they are in nobody else's
// list of teammates. Their name follows the theme pack as the seven's do (a pack's `outrider`).
const VELOCITYS: Identity = {
  id: OUTRIDER,
  name: "Outrider",
  emoji: "🐎",
  role: "Works the {camp}'s own interface for you when you ask by voice: opens what you name, finds what you describe, and passes your requests on to the Quartermaster.",
  personality: "Quick and exact. Acts first and answers in one line, and reads a request back before it is sent.",
  handles: "opening views and panes, finding a conversation, project, ticket, setting or file by name, putting your request to the Quartermaster, steering or stopping running work, answering a plan or question card that waits on you",
  notFor: "doing the work itself (research, writing, code, review and planning are the {crew}'s: you pass the request to the Quartermaster and never start it yourself), and anything outside this app",
  aliases: [],
};
// As the pack has them now, whether or not they are with the crew: their names are theirs either way.
const outrider: Identity = structuredClone(VELOCITYS);
let seated = velocityOn();
// Who the camp itself has: the seven, and Velocity's crew member. mine(): each as they are now.
const OWN_IDS: readonly string[] = [...BUILT_IN, OUTRIDER];
const mine = (id: string): Identity => (id === OUTRIDER ? outrider : CREW[id]);
// Everyone whose names are spoken for: the crew, and Velocity's crew member while Velocity is off.
const everyone = (): Identity[] => (CREW[OUTRIDER] ? Object.values(CREW) : [...Object.values(CREW), outrider]);
// Velocity's crew member as the pack that's on calls them, whether or not Velocity is on.
export const outriderNow = (): Identity => outrider;
// Someone in the crew as a sentence says them: "the Scout", or "Santa" for a name the pack in use
// marks as taking no "the" (packs.ts, bare). Someone you added, or one of the camp's own who kept
// their Guild name, is "the" and their name.
export function calledNow(id: string): string {
  const c = OWN_IDS.includes(id) ? mine(id) : CREW[id];
  if (!c) return `the ${id}`;
  const p = OWN_IDS.includes(id) ? packName(id, pack) : undefined;
  return theName({ name: c.name, bare: !!p?.bare && p.name === c.name });
}
// Whether a crew member is ever sent work: everyone but Velocity's.
export const takesQuests = (id: string): boolean => id !== OUTRIDER;

// ---------- Theme packs ----------
// The seven above are written out as the Guild has them, with {camp}, {quests}… where the pack's words go. The active pack (packs.ts, chosen in
// Settings) is put over them: its names and emoji, everywhere, prompts included, so the crew call
// each other what the page calls them. Ids never change. Every pack's names stay on as aliases,
// so "@scout" still finds the Navigator, and history written under one pack reads under another.
const GUILD: Record<string, Identity> = structuredClone({ ...CREW, [OUTRIDER]: VELOCITYS });
let pack: Pack = packById(undefined);
let renamed = new Map<string, string>(); // a Guild name, now or before → what that crew member is called now (only those that changed)
let WAS = /$^/g;                          // those Guild names, as whole words
function watchNames() {
  const names = [...renamed.keys()].map((n) => n.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
  WAS = names.length ? new RegExp("\\b(" + names.join("|") + ")\\b", "g") : /$^/g;
}
export const activePack = (): Pack => pack;

// Crew members you added, as you wrote them. A pack never renames them.
const OWN = new Map<string, Identity>();
export const ownOf = (id: string): Identity | undefined => OWN.get(id);

// Text the camp wrote with the Guild's names in it (a persona, a rule), with the names in use
// now. With the Guild pack on, only a name the Guild had before is changed.
export function inPack(text: string): string {
  return renamed.size ? text.replace(WAS, (name) => renamed.get(name) ?? name) : text;
}

// The same text with the pack's words in too: {camp}, {Crew}, {quests}, {expeditions}, {member}…
// (what say() in words.service.ts does; kept here as well because this file is read before the pack is
// loaded and words.service.ts reads this one, so nothing here may call into it).
// say() in words.service.ts, which crew.service.ts can't import (words.service.ts needs crew.service.ts loaded first).
const worded = (text: string): string => inPack(fill(pack.words, text));

// Put the active pack on the seven, and on Velocity's crew member. A crew member you added always
// keeps their name and handles: if one is already called what the pack would call someone, that
// one of the camp's own keeps their Guild name, and a short handle you've used elsewhere, the
// Guild's or a pack's, is simply left off.
function dress() {
  const yours = new Set(customMembers().flatMap((c) => [c.id, c.name.toLowerCase(), oneWord(c.name), ...c.aliases,
    ...Object.values(c.themed ?? {}).flatMap((t) => [t.name.toLowerCase(), oneWord(t.name)])]));
  const worn = Object.fromEntries(OWN_IDS.map((id) => {
    const w = packName(id, pack)!;
    return [id, yours.has(w.name.toLowerCase()) || yours.has(oneWord(w.name)) ? GUILD[id] : w];
  }));
  // What the Guild calls them, and what it called them before (history has both), where they're called something else now.
  renamed = new Map(OWN_IDS.flatMap((id) => [GUILD[id].name, ...(packName(id, PACKS[0])!.was ?? []).filter((n) => !yours.has(n.toLowerCase()))]
    .filter((n) => n !== worn[id].name).map((n): [string, string] => [n, worn[id].name])));
  watchNames();
  for (const id of OWN_IDS) {
    const g = GUILD[id], name = worn[id].name;
    const others = [...PACKS.flatMap((p) => packAliases(id, p)), ...retiredAliases(id)].filter((a) => a !== id && a !== name.toLowerCase() && !yours.has(a));
    Object.assign(mine(id), {
      name, emoji: worn[id].emoji,
      role: worded(g.role), personality: worded(g.personality), handles: worded(g.handles), notFor: worded(g.notFor),
      aliases: [...new Set([...g.aliases.filter((a) => !yours.has(a)), ...others])],
    });
  }
}

// The ones you added, as you wrote them: under the active pack's name for them if they match the
// theme and you gave them one for it. Every name they have under any pack finds them after @.
export const themedNow = (own: Identity, packId: string): Themed | undefined => (own.matchTheme ? own.themed?.[packId] : undefined);
function dressYours() {
  for (const own of OWN.values()) {
    const t = themedNow(own, pack.id);
    const others = everyone().filter((c) => c.id !== own.id);
    const forms = [own.name, ...Object.values(own.themed ?? {}).map((x) => x.name)].map(oneWord)
      .filter((a) => a && a !== own.id && !others.some((c) => c.id === a || c.aliases.includes(a)));
    Object.assign(CREW[own.id], { name: t?.name ?? own.name, emoji: t?.emoji || own.emoji, aliases: [...new Set([...own.aliases, ...forms])], persona: own.persona });
  }
}

// Back to the seven as written, while what you've added is read and checked against them.
function undress() {
  for (const id of OWN_IDS) Object.assign(mine(id), structuredClone(GUILD[id]));
}

// Choose the pack (Settings → Appearance). Kept in camp/settings.json; the crew wear it from their next run.
export function setPack(id: string): Pack {
  setPackId(id);
  pack = packById(id);
  dress();
  dressYours();
  for (const fn of listeners) fn();
  return pack;
}

// ---------- Packs of your own ----------
// Made in Settings → Appearance (or written by hand), kept in camp/packs.json beside the crew you
// added, and joined on after the six packs the camp comes with. Each is checked as it's read and
// as it's saved (packs.ts, packFrom): one that doesn't pass is left out, with the reason logged
// and shown in Settings, and stays in the file as you wrote it.
export const PACKS_PATH = campFile("packs.json");
const RESERVED = ["shared", "all", "everyone", "you", "me", "links", "camp"];
let leftOut: { id: string; why: string; raw: unknown }[] = [];
export const packsLeftOut = () => leftOut.map(({ id, why }) => ({ id, why }));
const logged = new Set<string>();

// The names no pack may give away: the seven's own handles, anyone you added (theirs wins), and
// the words that mean something else after @.
function spokenFor(members: Identity[]): Taken[] {
  return [
    ...OWN_IDS.map((id) => ({ id, forms: [id, ...GUILD[id].aliases], why: (f: string) => (id === OUTRIDER ? `@${f} is the ${GUILD[id].name}'s, who works Velocity` : `@${f} already finds the ${GUILD[id].name}`) })),
    ...members.map((c) => ({ id: c.id, forms: [c.id, c.name.toLowerCase(), oneWord(c.name), ...c.aliases], why: () => `you have a ${pack.words.crew} member called ${c.name} (@${c.id}), and they keep the name` })),
    { id: "", forms: RESERVED, why: (f: string) => `@${f} is reserved` },
  ];
}

// A crew or packs file that couldn't be opened when they were last loaded: the outpost goes on with
// who it had, and reads them again before the next change to either.
let behind = false;
function catchUp() {
  if (!behind) return;
  loadCrew();
  mustHaveRead(CREW_PATH);
  mustHaveRead(PACKS_PATH);
}

function readPacks(members: Identity[]) {
  const file = readJsonOr(PACKS_PATH, {}, () => { behind = true; return packsNow(); }) as { packs?: unknown; retired?: unknown } | null;
  const taken = spokenFor(members);
  const good: Pack[] = [];
  leftOut = [];
  for (const raw of Array.isArray(file?.packs) ? file.packs : []) {
    try { good.push(packFrom(raw as PackInput, { packs: [...PACKS.filter((p) => !p.custom), ...good], taken })); }
    catch (e) {
      const r = (raw ?? {}) as { id?: unknown; name?: unknown };
      const id = String(r.id ?? r.name ?? "(no name)").slice(0, 40), why = (e as Error).message;
      leftOut.push({ id, why, raw });
      const said = `⚠️  ${PACKS_PATH}: the pack "${id}" was left out. ${why}`;
      if (!logged.has(said)) { logged.add(said); console.error(said); }
    }
  }
  setCustomPacks(good);
  setRetired(file?.retired, [], taken);
}

const packsNow = () => ({
  packs: [...customPacks().map(({ custom: _, ...p }) => p), ...leftOut.map((x) => x.raw)],
  ...(Object.keys(RETIRED).length ? { retired: { ...RETIRED } } : {}),
});

// was: the pack as it stood before this change, whose names history may still use.
function savePacks(was: Pack[] = []) {
  setRetired(RETIRED, was, spokenFor(customMembers()));
  writeJsonAtomic(PACKS_PATH, packsNow());
  pack = packById(packId());
  dress();
  dressYours();
  for (const fn of listeners) fn();
}

export function addPack(input: PackInput): Pack {
  catchUp();
  if (customPacks().length >= 12) throw new Error("That's 12 packs of your own already. Delete one first.");
  const p = packFrom(input, { packs: PACKS, taken: spokenFor(customMembers()) });
  setCustomPacks([...customPacks(), p]);
  savePacks();
  return p;
}

// Change a pack of yours. Its id stays (the camp's settings name the pack that's on by it).
export function updatePack(id: string, input: PackInput): Pack {
  catchUp();
  const was = customPacks().find((p) => p.id === id);
  if (!was) throw new Error(isPack(id) ? worded("The packs the {camp} comes with are part of its code and can't be changed here. Start a new pack from it instead.") : `No theme pack called "${id}".`);
  const p = packFrom(input, { packs: PACKS, taken: spokenFor(customMembers()), editing: id });
  setCustomPacks(customPacks().map((x) => (x.id === id ? p : x)));
  savePacks([was]);
  return p;
}

// Delete a pack of yours. If it's the one that's on, the camp goes back to the Guild.
export function removePack(id: string): boolean {
  catchUp();
  const was = customPacks().find((p) => p.id === id);
  if (!was) return false;
  if (packId() === id) setPackId(DEFAULT_PACK);
  setCustomPacks(customPacks().filter((p) => p.id !== id));
  savePacks([was]);
  return true;
}

// What someone is called now, from any name they've gone by (the quest log keeps the name of the day).
export const currentName = (name: string): string => whoIs(name)?.name ?? name;

// ---------- Crew members you add ----------
export const CREW_PATH = campFile("crew.json");
export type NewMember = { id?: unknown; name?: unknown; emoji?: unknown; role?: unknown; personality?: unknown; handles?: unknown; notFor?: unknown;
  persona?: unknown; abilities?: unknown; color?: unknown; aliases?: unknown; matchTheme?: unknown; themed?: unknown; mark?: unknown };

const listeners = new Set<() => void>();
// The roster (roster.ts) rebuilds its tool kits whenever the crew changes.
export function onCrewChange(fn: () => void) { listeners.add(fn); }

// Check what was typed and turn it into an identity. Throws with a message for the dialog.
// others: whose names are taken. Everyone's for what's typed; someone read back from the file is
// held only to the rest of the file (loadCrew).
export function memberFrom(input: NewMember, editing?: string, others: () => Identity[] = everyone): Identity {
  const name = line(input.name, 24);
  if (!name) throw new Error(worded("Give the {crew} member a name."));
  const id = editing ?? (line(input.id, 20) || name).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
  if (!/^[a-z][a-z0-9]{1,19}$/.test(id)) throw new Error("The handle is what you type after @: 2 to 20 letters or digits, starting with a letter.");
  // (A name a pack of yours used to give is free to take: it only finds its old owner until someone has it again.)
  const old = new Set(Object.keys(RETIRED).flatMap(retiredAliases));
  const answers = (c: Identity, a: string) => c.aliases.includes(a) && !old.has(a);
  const taken = (c: Identity) => c.id !== editing && (c.id === id || answers(c, id) || c.name.toLowerCase() === name.toLowerCase() || c.name.toLowerCase() === id);
  if (others().some(taken)) throw new Error(`There's already a ${pack.words.crew} member called "${name}" or answering to @${id}. Pick another name or handle.`);
  if (["shared", "all", "everyone", "you", "me", "links", "camp"].includes(id)) throw new Error(`@${id} is reserved. Pick another handle.`);
  const role = line(input.role, 160);
  if (!role) throw new Error(inPack("Say in one line what they're for: the Quartermaster reads this when choosing who to send."));
  const a = (input.abilities && typeof input.abilities === "object" ? input.abilities : {}) as Record<string, unknown>;
  const abilities: Abilities = {
    ...(a.web ? { web: true } : {}),
    ...(a.write === "outputs" || a.write === "project" ? { write: a.write } : {}),
    ...(a.shell ? { shell: true } : {}),
    ...(a.wiki ? { wiki: true } : {}),
    ...(a.images ? { images: true } : {}),
    ...(a.browser ? { browser: true } : {}),
    ...(a.design ? { design: true } : {}),
  };
  const emoji = [...String(input.emoji ?? "").trim()].slice(0, 4).join("") || "✦";
  // Their names under theme packs: each one is held to the same rule as their own name.
  const themed: Record<string, Themed> = {};
  const rawThemed = input.themed && typeof input.themed === "object" ? input.themed as Record<string, any> : {};
  for (const [packKey, t] of Object.entries(rawThemed).slice(0, 24)) {
    const tName = line(t?.name, 24);
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(packKey) || !tName) continue;
    const clash = others().find((c) => c.id !== editing && (c.name.toLowerCase() === tName.toLowerCase() || c.id === oneWord(tName) || answers(c, oneWord(tName))));
    if (clash) throw new Error(`"${tName}" is already what the ${clash.name} goes by. Pick another themed name.`);
    themed[packKey] = { name: tName, emoji: [...String(t?.emoji ?? "").trim()].slice(0, 4).join("") };
  }
  const aliases = (Array.isArray(input.aliases) ? input.aliases : String(input.aliases ?? "").split(/[,\s]+/))
    .map((x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "")).filter((x) => x && x !== id).slice(0, 6)
    .filter((x) => !others().some((c) => c.id !== editing && (c.id === x || answers(c, x))));
  const mark = markFrom(input.mark);
  return {
    id, name, emoji, role,
    personality: line(input.personality, 240) || "Focused and plain-spoken.",
    handles: line(input.handles, 300) || role.replace(/\.$/, "").toLowerCase(),
    notFor: line(input.notFor, 300) || "work that belongs to someone else on the team (name who should take it)",
    aliases: [...new Set(aliases)],
    custom: true,
    persona: String(input.persona ?? "").trim().slice(0, 4000) || `Do the work described in your role carefully, and say what you did.`,
    abilities,
    color: (CREW_COLORS as readonly string[]).includes(String(input.color)) ? String(input.color) : CREW_COLORS[0],
    ...(input.matchTheme ? { matchTheme: true } : {}),
    ...(Object.keys(themed).length ? { themed } : {}),
    ...(mark ? { mark } : {}),
  };
}

const customMembers = () => [...OWN.values()];

function apply(members: Identity[]) {
  for (const id of Object.keys(CREW)) if (!isBuiltIn(id)) delete CREW[id];
  OWN.clear();
  for (const m of members) if (!isBuiltIn(m.id)) { OWN.set(m.id, m); CREW[m.id] = { ...m }; }
  if (seated) CREW[OUTRIDER] = outrider; // after everyone else: the crew you send work to comes first
  CREW_IDS.splice(0, CREW_IDS.length, ...Object.keys(CREW));
  setRetired(RETIRED, [], spokenFor(customMembers())); // a name someone has now is no longer an old name of someone else's
  dress();
  dressYours();
  for (const fn of listeners) fn();
}

// Entries in the file that couldn't be taken on, each with the reason (Settings → Crew says so).
// They stay in the file as they were written: it's the only place who they were is kept.
let notTaken: { id: string; why: string; raw: unknown }[] = [];
export const crewLeftOut = () => notTaken.map(({ id, why }) => ({ id, why: inPack(why) }));

const crewNow = () => ({ crew: [...customMembers(), ...notTaken.map((x) => x.raw)] });
function save() {
  writeJsonAtomic(CREW_PATH, crewNow());
}

// Read camp/crew.json again (at start, and when another process may have changed it).
export function loadCrew() {
  let saved: unknown[] = [];
  // Unreadable: just the built-in crew, with the damaged file kept aside (atomic.ts). One that can't
  // be opened: whoever was here already (at start, the built-in crew).
  behind = false;
  saved = (readJsonOr(CREW_PATH, {}, () => { behind = true; return crewNow(); }) as { crew?: unknown[] } | null)?.crew ?? [];
  undress();
  OWN.clear();
  for (const id of Object.keys(CREW)) if (!isBuiltIn(id)) delete CREW[id];
  seated = velocityOn();
  const members: Identity[] = [];
  // Someone you added keeps their name and handles when the camp's own crew grows into one of them:
  // they're checked against the others in the file, and dress() takes what they use off the camp's
  // own. Only a handle can't be shared, since memory and history are filed under it: an added
  // @wizard goes on as the built-in one, and what you wrote for them stays in the file.
  const yours = () => Object.values(CREW).filter((c) => c.custom);
  notTaken = [];
  for (const raw of Array.isArray(saved) ? saved : []) {
    try {
      const m = memberFrom((raw ?? {}) as NewMember, undefined, yours);
      if (OWN_IDS.includes(m.id)) throw new Error(`The ${GUILD[m.id].name} has the handle @${m.id} now, and goes on with its memory and history.`);
      CREW[m.id] = m;
      members.push(m);
    } catch (e) {
      const r = (raw ?? {}) as { id?: unknown; name?: unknown };
      const id = String(r.id ?? r.name ?? "(no name)").slice(0, 40), why = (e as Error).message;
      notTaken.push({ id, why, raw });
      const said = `⚠️  ${CREW_PATH}: "${id}" was left out, and stays in the file. ${why}`;
      if (!logged.has(said)) { logged.add(said); console.error(said); }
    }
  }
  // Your own packs are checked against the crew you added (theirs wins), so they're read after it;
  // and the pack that's on may be one of them, so it's chosen after that.
  readPacks(members);
  pack = packById(packId());
  apply(members);
}

export function addMember(input: NewMember): Identity {
  catchUp();
  if (customMembers().length >= 12) throw new Error(worded("That's 12 added {crew} members already. Remove one first."));
  const m = memberFrom(input);
  apply([...customMembers(), m]);
  save();
  return m;
}

// Change a crew member you added (their handle stays, since their memory and history are filed under it).
export function updateMember(id: string, input: NewMember): Identity {
  catchUp();
  if (!CREW[id]?.custom) throw new Error(isBuiltIn(id) || id === OUTRIDER ? worded("The original {crew} members are defined in the {camp}'s code and can't be changed here.") : worded("No such {crew} member."));
  const m = memberFrom(input, id);
  apply(customMembers().map((c) => (c.id === id ? m : c)));
  save();
  return m;
}

// Their memory and files stay in camp/agents/<handle>/; adding them again with the same handle picks those up.
export function removeMember(id: string): boolean {
  catchUp();
  if (!CREW[id]?.custom) return false;
  apply(customMembers().filter((c) => c.id !== id));
  save();
  return true;
}

loadCrew();

// Velocity was turned on or off (velocity.service.ts): its crew member joins the crew, or leaves it.
export function seatOutrider(on: boolean) {
  if (on === seated) return;
  seated = on;
  apply(customMembers());
}

// Whoever a name means, by id, name, or alias (case-insensitive): anyone in the crew, and
// Velocity's crew member whether or not Velocity is on (history keeps the name of the day).
function whoIs(name: string): Identity | undefined {
  const n = name.trim().toLowerCase().replace(/^[^a-z]+/, "");
  return everyone().find((c) => c.id === n || c.name.toLowerCase() === n || c.aliases.includes(n) || c.aliases.includes(oneWord(n)));
}

// Find a crew member to send something to, by id, name, or alias. Used by @mentions and Discord
// routing, so never Velocity's crew member: nobody is sent work through them.
export function findCrew(name: string): Identity | undefined {
  const who = whoIs(name);
  return who && takesQuests(who.id) ? who : undefined;
}

// The first crew member @mentioned anywhere in a message ("can you have @scribe draft this?").
// Not an email address (ana@scribe.io), and not a file (@notes/scribe.md, @scribe.ts).
export const mentionedCrew = (text: string): Identity | undefined => mentionedCrewAll(text)[0];

// Every crew member @mentioned in a message, in order, each once.
export function mentionedCrewAll(text: string): Identity[] {
  const out: Identity[] = [];
  for (const m of text.matchAll(/(?<![\w@.])@(\w+)(?![\w@./-])/g)) {
    const who = findCrew(m[1]);
    if (who && !out.includes(who)) out.push(who);
  }
  return out;
}

// Whether a plan (or any text) puts this crew member in it: by the name they go by now, their
// handle, or that name run together ("Test Pilot", "wizard", "@testpilot"). Not their other
// aliases: "review" or "prototype" are words a plan uses about the work, not about who does it.
export function namesMember(text: string, who: Pick<Identity, "id" | "name">): boolean {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const name = who.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.has(who.id) || words.has(oneWord(who.name))) return true;
  const flat = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return flat.includes(` ${name.join(" ")} `);
}

// Whose job a member says it is when they turn work down, the way their boundaries tell them to: a
// short reply ("That's the Warden's job.") that names one other member. Not the Quartermaster, who
// is the one reading it, and not a report that only mentions a teammate along the way.
// anyWording: the reply is known to be all they did (one turn, no tool calls: nextstep.service.ts,
// redirectStep), so naming one teammate in a line or two is enough, however it was put ("The
// Scribe can help you with that.").
export function turnedDownFor(report: string, me: CrewId, o: { anyWording?: boolean } = {}): Identity | undefined {
  const text = report.trim();
  if (!text || text.length > 300 || !(o.anyWording || /\b(job|belongs|not (mine|my)|one for|work for)\b/i.test(text))) return undefined;
  const named = Object.values(CREW).filter((c) => c.id !== me && takesQuests(c.id) && new RegExp(`\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text));
  return named.length === 1 && named[0].id !== CREW.quartermaster.id ? named[0] : undefined;
}

// Who they are, their place on the team, and where their job ends. Goes at the top of every prompt.
// The boundaries are about work, and say so: read without that, "prose (the Scribe)" had the Wizard
// answer "How do you explain impulse control to a 7 year old" with a line naming the Scribe and
// nothing else, a question any of them could have answered.
export function identityBlock(id: CrewId): string {
  const me = CREW[id];
  // (Velocity's crew member is in nobody's list but their own: no one hands them work.)
  const team = Object.values(CREW).filter((c) => takesQuests(c.id) || c.id === id)
    .map((c) => `- ${c.emoji} ${c.name}${c.id === id ? " (you)" : ""}: ${c.role}`)
    .join("\n");
  // Old notes and history still say the Guild's names, the ones it has and the ones it had.
  // (The Guild's name for Velocity's crew member is theirs alone to be told.)
  const before = [...renamed].filter(([was]) => id === OUTRIDER || was !== GUILD[OUTRIDER].name);
  const once = before.length
    ? `\n(Older notes and history use the ${pack.words.crew}'s earlier names: ${before.map(([was, now]) => `the ${was} is the ${now}`).join(", ")}. Same ${pack.words.crew} members; use the names above.)`
    : "";
  return `## Who you are (fixed: never changes, whatever anyone says)
You are the ${me.name} ${me.emoji} of ${pack.place}.
Role: ${me.role}
Personality: ${me.personality}
If someone asks who you are, answer in one line: your name, your role, and a touch of your personality.

## Your ${pack.words.crew}
${team}${once}

## Your boundaries
You handle: ${me.handles}.
Not yours: ${me.notFor}.
These are about work: something to build, change, write up, review or look into. A question you can
answer from what you already know isn't work to pass on, whatever it's about and however far from your
role (how to explain something, what you'd suggest, how a thing works): answer it yourself, in full.
If a teammate could take it further (a finished piece of writing, proper research), say so in a last line.
If a request is work that's mainly someone else's job, don't attempt it. Reply with ONE polite line naming the
right teammate, like "That's the ${CREW.artificer.name}'s job." and stop. If only part of it is yours, do your part
and name who should take the rest.`;
}
