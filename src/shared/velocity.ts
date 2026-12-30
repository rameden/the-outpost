// Velocity's known commands: the words someone said, as speech-to-text gave them, to one of the
// page's commands in the registry (src/shared/commands.ts), with any words it filled in, or to
// null, which means the ask goes to the Velocity agent. The page runs this on every key-up, with
// no round trip and no model, and then runs what it gives as command(name, arg) (useCommands.ts).
//
// It's a short grammar, not a guess: each command has the few ways of saying it that are written
// out below, and the whole of what was said has to be one of them. "Open Orbit and approve the
// plan" matches nothing, so the agent gets it. Speech is cleaned first: case, punctuation,
// "please", "can you", "the", and Outpost's own words as speech-to-text spells them ("or bit",
// "quarter master"). A command's own noun may be one letter out ("terminel"), but only one word
// in a phrase, and only when no other noun is as near. A wrong match costs more than no match,
// which only costs one short model turn.
//
// What may come out of here is VOICE_COMMANDS: going places, panes, the pause, a note, a rating,
// and the weekly review. Nothing that sends, steers, stops, approves or answers a card. The page
// commands kept out on purpose are KEPT_FROM_VOICE, with why; a connector's prompt or a skill (the
// commands that join while the camp runs) is never matched, since each sends a request.
//
// The crew's names change with the theme pack, so they're given (VelocityContext.crew; velocityCrew
// makes them from a pack's crew), as are Settings' sections, which live in the page.
// No imports but types, and nothing that needs Node: the page bundles this file as it is.

import type { CommandName } from "./commands.ts";

// ---------- What may be matched, and what's kept out ----------

export const VOICE_COMMANDS = [
  "new", "next", "good", "bad", "pause", "resume",
  "today", "find", "orbit", "trail", "constellation", "standup", "tickets", "ticket", "settings", "connectors", "folders",
  "focus", "files", "terminal", "history", "notes", "browser", "note", "layout",
  "memory", "wiki", "week", "shortcuts", "help",
] as const satisfies readonly CommandName<"ui">[];
export type VoiceCommand = (typeof VOICE_COMMANDS)[number];

// The page's commands that a spoken phrase never runs, and why. Every page command is in one list
// or the other (velocity.test.ts holds the registry to it), so a new one has to be placed.
export const KEPT_FROM_VOICE: Readonly<Record<string, string>> = {
  btw: "asks a model about the conversation; a question on the side is the agent's to put",
  goal: "sets work going towards a goal, which is a send",
  parallel: "gives one brief to several members at once, which is a send",
  adhd: "changes a setting (Settings → General)",
  prstudy: "sends the Scout to read the project's pull requests, a run of its own",
  velocity: "turns Velocity itself on or off, a setting: a click or a typed /velocity",
  walkthrough: "asks a model to explain a branch, a build of its own: a click on Walk through or a typed /walkthrough",
  slack: "opens the Slack view, which has no phrase in the plan and nothing in the page to ring yet: a typed /slack, or the + menu's Slack panel",
};

// Words that never appear in a known command ("answer" and "reply" only as nouns, after good or bad): a phrase with one of them goes to the agent, whatever
// else it says. Belt and braces under the grammar, which has none of them either. (Not checked in a
// note's own text, which is only kept.)
const NEVER = new Set([
  "approve", "approved", "approves", "deny", "denied", "reject", "rejected", "decline", "accept", "allow", "allowed",
  "send", "sent", "submit", "post", "steer", "stop", "stopped", "halt", "kill", "abort", "cancel", "quit", "exit",
  "respond", "confirm", "yes", "yeah", "yep", "merge", "push", "commit", "deploy", "delete", "remove",
  "erase", "undo", "restart", "shutdown", "tell", "ask", "not", "dont", "never", "no",
]);

// ---------- What the page gives it, and what it gives back ----------

export type VelocityCrewMember = { id: string; name: string; aliases?: readonly string[] };
export type VelocitySection = { id: string; label?: string };
export type VelocityContext = {
  crew: readonly VelocityCrewMember[];        // everyone in the crew under the pack that's on (ids never change)
  sections: readonly VelocitySection[];       // Settings' sections: SETTINGS_SECTIONS, with the labels settingsGroups() gives
};

// A pack's crew (Pack["crew"] in packs.ts, or what /api/state carries of it) as VelocityContext.crew.
export function velocityCrew(crew: Readonly<Record<string, { name: string; short?: readonly string[]; was?: readonly string[] }>>): VelocityCrewMember[] {
  return Object.entries(crew).map(([id, c]) => ({ id, name: c.name, aliases: [...(c.short ?? []), ...(c.was ?? [])] }));
}

export type VelocityFill = {
  kind: "section" | "member" | "text" | "query" | "week" | "demo";
  value: string;   // what the handler gets: "models", "scout", "call the plumber on Monday", "parser", "last", "demo"
  heard: string;   // the words it came from: "models", "the scout", "parser"
};
export type VelocityMatch = {
  command: VoiceCommand;   // the registry's name: run it as command(name, arg)
  arg: string;             // what goes after it, as if typed after /name ("" for nothing)
  fill?: VelocityFill;     // the words it filled in, when it took any
  want?: "show" | "hide";  // for a pane that toggles: what was asked for, so the page can leave one that's already so
  heard: string;           // what was said, cleaned, as it was matched
};

// ---------- Cleaning what was heard ----------

const words = (s: string): string[] =>
  s.normalize("NFKC").toLowerCase().replace(/[‘’`´]/g, "'").replace(/'/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

// Said before or after the ask, and meaning nothing to it.
const LEAD = [
  "please", "can you", "could you", "would you", "will you", "can u", "kindly", "ok", "okay", "hey", "hi", "um", "umm", "uh", "er", "erm", "so",
  "just", "velocity", "i want to", "i wanna", "id like to", "i would like to", "i need to", "lets", "go ahead and", "now", "and",
].map((p) => p.split(" "));
const TAIL = ["please", "thanks", "thank you", "now", "right now", "for me", "quickly", "then"].map((p) => p.split(" "));
function trim(t: string[]): string[] {
  let out = t, again = true;
  const at = (i: number, p: string[]) => p.every((w, k) => out[i + k] === w);
  while (again && out.length) {
    again = false;
    for (const p of LEAD) if (out.length > p.length && at(0, p)) { out = out.slice(p.length); again = true; }
    for (const p of TAIL) if (out.length > p.length && at(out.length - p.length, p)) { out = out.slice(0, -p.length); again = true; }
  }
  return out;
}
const ARTICLES = new Set(["the", "a", "an", "my", "our", "your"]);

// Outpost's own words, as speech-to-text writes them. Gemini gave "stand up" for "standup" in every
// voice (notes/velocity-spike.md, the 30 phrases through Gemini in three voices and live); it got the
// rest word for word. The others here are what any engine might write and mean nothing else.
const NEAR: [RegExp, string][] = [
  [/\bor bits?\b/g, "orbit"], [/\borbits\b/g, "orbit"],
  [/\bquarter masters\b/g, "quartermasters"], [/\bquarter master\b/g, "quartermaster"],
  [/\bstand ups?\b/g, "standup"], [/\bstandups\b/g, "standup"],
  [/\bstarmaps?\b/g, "star map"], [/\bstar maps\b/g, "star map"],
  [/\bshort cuts?\b/g, "shortcuts"], [/\bshortcut\b(?! (?:sheet|list|keys))/g, "shortcuts"],
  [/\bkey board\b/g, "keyboard"], [/\bwork space\b/g, "workspace"], [/\bto day\b/g, "today"], [/\bun pause\b/g, "unpause"],
  [/\bset tings\b/g, "settings"], [/\bsetting\b/g, "settings"],
  [/\b(?:wikki|wicki|wicky|wikis|wikkie)\b/g, "wiki"],
  [/\bside ?(?:pains?|panes?|panels?)\b/g, "side panes"],
  [/\bconstellations\b/g, "constellation"],
];

// Crew names Gemini heard as other words when said with nothing around them. Taken only as that
// name, where a crew member is named, and only when someone in the crew is called it: "hair" on its
// own, or with no Hare in the crew, is nothing.
const SOUNDS_LIKE: Readonly<Record<string, readonly string[]>> = {
  hare: ["hair"],
  helmsman: ["huntsman"],
};

// The nouns a near spelling may be taken for (one letter out, two in a long word).
const NOUNS = [
  "orbit", "terminal", "browser", "constellation", "standup", "tickets", "shortcuts", "settings", "memory", "files",
  "notes", "workspace", "history", "today", "conversation", "decision", "connectors", "folders", "layout", "weekly",
  "palette", "commands", "keyboard", "review",
];

// ---------- The grammar ----------

const OPEN = "(?:open|show|show me|go to|take me to|switch to|bring up|pull up|view|display|see|jump to|head to|navigate to)";
const SHOW = "(open|show|show me|bring up|pull up|display|bring back|restore|toggle)";
const HIDE = "(hide|close|dismiss|collapse|put away)";
const PANE = "(?: pane| panel| window)?";
const want = (verb: string | undefined): "show" | "hide" | undefined =>
  !verb || verb === "toggle" ? undefined : /^(?:hide|close|dismiss|collapse|put away)$/.test(verb) ? "hide" : "show";

type Ready = { ctx: VelocityContext; known: Set<string>; crew: Form[]; ids: Form[]; sections: Form[] };
type Built = Omit<VelocityMatch, "command" | "heard">;
type Rule = { command: VoiceCommand; re: RegExp; build?: (m: RegExpMatchArray, r: Ready) => Built | null };
const rx = (s: string) => new RegExp(`^(?:${s})$`);
const toggle = (command: VoiceCommand, nouns: string): Rule[] => [
  { command, re: rx(`${SHOW} (?:${nouns})${PANE}`), build: (m) => ({ arg: "", want: want(m[1]) }) },
  { command, re: rx(`${HIDE} (?:${nouns})${PANE}`), build: (m) => ({ arg: "", want: want(m[1]) }) },
];

const RULES: Rule[] = [
  { command: "new", re: rx("(?:(?:start|open|begin|make|create) )?(?:new|fresh) (?:conversation|chat|thread)") },
  { command: "next", re: rx("(?:(?:go to|show|show me|open|bring up|take me to|jump to) )?next (?:decision|card|question|ask|approval|thing)(?: waiting)?(?: on me| for me)?") },
  { command: "good", re: rx("(?:(?:thats|that was|that is|it was|this was|this is|its|it is) )?(?:(?:really|very|such) )?(?:good|great|excellent|perfect|nice|brilliant) (?:answer|reply|response|one|job|work)|(?:rate|mark) (?:that|it|this|last answer|answer|last reply) (?:as )?(?:good|up|thumbs up)|thumbs up") },
  { command: "bad", re: rx("(?:(?:thats|that was|that is|it was|this was|this is|its|it is) )?(?:(?:really|very|such) )?(?:bad|poor|wrong|terrible|awful|unhelpful|useless) (?:answer|reply|response|one)|(?:rate|mark) (?:that|it|this|last answer|answer|last reply) (?:as )?(?:bad|down|thumbs down)|thumbs down") },
  { command: "pause", re: rx("(pause|hold|freeze)(?: (everything|all|all work|it all|all jobs|work|outpost|camp))?"), build: (m) => (m[1] !== "pause" && !m[2] ? null : { arg: "" }) },
  { command: "resume", re: rx("(?:carry on|resume|unpause)(?: (?:everything|all|all work|work|jobs|after pause|outpost|camp))?|(?:lift|end) pause") },

  { command: "today", re: rx(`(?:${OPEN} )?(?:today|today page|today view|home|home page)|go home`) },
  { command: "orbit", re: rx(`(?:${OPEN} |watch )?orbit(?: view)?(?: (demo))?`), build: (m) => (m[1] ? { arg: "demo", fill: { kind: "demo", value: "demo", heard: "demo" } } : { arg: "" }) },
  { command: "trail", re: rx(`(?:${OPEN} )?(?:plan as trail|plan on trail|plan trail|trail|trail view)`) },
  { command: "constellation", re: rx(`(?:${OPEN} )?(?:star map|constellation|constellation view|memory as star map|map of stars)`) },
  { command: "standup", re: rx(`(?:${OPEN} |run |start |begin |do |lets do )?(?:(?:daily|team) )?standup(?: meeting)?`) },
  { command: "tickets", re: rx(`(?:${OPEN} )?tickets(?: page| view| list)?`) },
  { command: "ticket", re: rx("(?:start|pick|begin)(?: on)? (?:new )?ticket|(?:open |start )?ticket wizard") },
  { command: "settings", re: rx(`(?:${OPEN} )?(?:settings|preferences)(?: page)?`) },
  { command: "settings", re: rx(`(?:${OPEN} )?settings (?:(?:on|to|at|for|page|and go to|then) )?(.+)`), build: (m, r) => section(m[1], r) },
  { command: "settings", re: rx(`(?:${OPEN} )?(.+) (?:settings|preferences)(?: page)?`), build: (m, r) => section(m[1], r) },
  { command: "connectors", re: rx(`(?:${OPEN} )?connectors(?: page)?`) },
  { command: "folders", re: rx(`(?:${OPEN} )?folders(?: page)?`) },

  { command: "focus", re: rx(`${HIDE} (?:all )?side panes`), build: (m) => ({ arg: "", want: want(m[1]) }) },
  { command: "focus", re: rx(`${SHOW} (?:all )?side panes(?: back)?|(bring) (?:all )?side panes back`), build: (m) => ({ arg: "", want: want(m[1] ?? m[2]) }) },
  { command: "focus", re: rx("(?:toggle )?focus(?: mode)?") },
  { command: "focus", re: rx("(?:turn on|enter|go into) focus(?: mode)?"), build: () => ({ arg: "", want: "hide" }) },
  { command: "focus", re: rx("(?:turn off|leave|come out of) focus(?: mode)?"), build: () => ({ arg: "", want: "show" }) },
  ...toggle("files", "files?|file browser|file tree"),
  ...toggle("terminal", "terminal"),
  ...toggle("history", "workspace|history"),
  ...toggle("notes", "notes"),
  ...toggle("browser", "browser|in app browser|web browser"),
  { command: "layout", re: rx("(?:arrange|rearrange|edit|change|open|show) (?:page|layout|page layout|zones|pages zones|layout editor)|layout(?: editor)?") },

  { command: "memory", re: rx(`(?:${OPEN} )?(?:memory|memories)(?: page)?`) },
  { command: "memory", re: rx(`(?:${OPEN} )?(?:memory|memories) (?:for|of|on|about) (.+)`), build: (m, r) => member(m[1], r) },
  { command: "memory", re: rx(`(?:${OPEN} )?(.+) (?:memory|memories)`), build: (m, r) => member(m[1], r) },
  { command: "memory", re: rx(`(?:${OPEN} )?what (.+) remembers`), build: (m, r) => member(m[1], r) },
  { command: "wiki", re: rx(`(?:${OPEN} )?wiki(?: page| index)?`) },
  { command: "week", re: rx(`(?:${OPEN} |run |do |start )?(?:(last|this) weeks (?:weekly )?review|weekly review(?: (?:for|of) (last|this) week)?|review (?:of|for) (last|this) week|week in review)`),
    build: (m) => (m.slice(1).includes("last") ? { arg: "last", fill: { kind: "week", value: "last", heard: "last week" } } : { arg: "" }) },
  { command: "shortcuts", re: rx(`(?:${OPEN} )?(?:keyboard )?(?:shortcuts|shortcut sheet|shortcut list|shortcut keys)`) },
  { command: "help", re: rx(`help|(?:${OPEN}|list) (?:all |every )?commands|(?:${OPEN} )?command list|${OPEN} help|what can i say`) },
  { command: "find", re: rx("(?:open|show|bring up) (?:command )?palette|(?:open|show) search"), build: () => ({ arg: "" }) },
];

// ---------- Names and sections ----------

type Form = { id: string; said: string; joined: string };
const formsOf = (id: string, names: readonly string[]): Form[] =>
  names.map((n) => words(n).filter((w) => w !== "and")).filter((t) => t.length).map((t) => ({ id, said: t.join(" "), joined: t.join("") }));
const singular = (s: string) => (s.length > 3 && s.endsWith("s") ? s.slice(0, -1) : s);

// The one form these words name, as said or run together, then one letter out of a long one.
function named(said: string, forms: Form[], loose: (s: string) => string = (s) => s): string | undefined {
  const tries = [...new Set([said, loose(said)])];
  const hit = new Set<string>();
  for (const t of tries) for (const f of forms) if (loose(f.said) === t || loose(f.joined) === t.replace(/ /g, "")) hit.add(f.id);
  if (hit.size) return hit.size === 1 ? [...hit][0] : undefined;
  const run = said.replace(/ /g, "");
  if (run.length < 6) return undefined;
  for (const f of forms) if (f.joined.length >= 6 && distance(run, f.joined) <= (run.length >= 10 ? 2 : 1)) hit.add(f.id);
  return hit.size === 1 ? [...hit][0] : undefined;
}
// A crew member's possessive comes as "scouts" once the apostrophe has gone.
const possessive = (s: string) => s.replace(/s$/, "");
function member(heard: string, r: Ready): Built | null {
  const id = named(heard, r.crew) ?? named(possessive(heard), r.crew) ?? named(heard, r.ids) ?? named(possessive(heard), r.ids);
  return id ? { arg: id, fill: { kind: "member", value: id, heard } } : null;
}
function section(heard: string, r: Ready): Built | null {
  const said = heard.replace(/ (?:page|section|tab|pane)$/, "");
  const id = named(said, r.sections, (s) => s.split(" ").filter((w) => w !== "and").map(singular).join(" "));
  return id ? { arg: id, fill: { kind: "section", value: id, heard } } : null;
}

const ready = new WeakMap<VelocityContext, Ready>();
// (And "folder", which is nearer the files than Settings → Folders, so it isn't taken for "folders".)
const RULE_WORDS = new Set([...RULES.flatMap((r) => r.re.source.match(/[a-z]+/g) ?? []), "folder"]);
function prepare(ctx: VelocityContext): Ready {
  let r = ready.get(ctx);
  if (r) return r;
  const crew = ctx.crew.flatMap((c) => {
    const names = [c.name, ...(c.aliases ?? [])];
    return formsOf(c.id, [...names, ...names.flatMap((n) => SOUNDS_LIKE[n.toLowerCase()] ?? [])]);
  });
  const ids = ctx.crew.flatMap((c) => formsOf(c.id, [c.id]));
  const sections = ctx.sections.flatMap((s) => formsOf(s.id, [s.id, ...(s.label ? [s.label] : [])]));
  const known = new Set(RULE_WORDS);
  for (const f of [...crew, ...ids, ...sections]) for (const w of f.said.split(" ")) { known.add(w); known.add(`${w}s`); }
  r = { ctx, known, crew, ids, sections };
  ready.set(ctx, r);
  return r;
}

// One word that isn't one the grammar or the names know, taken for the command noun it's nearest,
// when it's that one's alone and close. Two such words in a phrase: neither is taken.
function nearNouns(t: string[], r: Ready): string[] {
  const odd = t.map((w, i) => [w, i] as const).filter(([w]) => !r.known.has(w) && w.length >= 5);
  if (odd.length !== 1) return t;
  const [w, i] = odd[0];
  const close = NOUNS.filter((n) => distance(w, n) <= (n.length >= 9 ? 2 : 1));
  return close.length === 1 ? t.map((x, k) => (k === i ? close[0] : x)) : t;
}

// ---------- The two that take free words: a note, and a find ----------

// A note keeps the words as they were said (case and all), so it's read from the raw text.
const RAW_LEAD = /^(?:\s*(?:please|can you|could you|would you|will you|kindly|ok(?:ay)?|hey|um+|uh+|so|just|velocity)\b[\s,.]*)*/i;
const NOTE = /^(?:(?:make|take|add|write|create|start|jot)(?: me)?(?: down)?(?: a)?(?: new| quick)? note|new note|quick note|note to self|note down|note|jot down|jot|write down)\b\s*(?:(?:that|saying|to say|reading)\b)?\s*[:,\-–—]?\s*([\s\S]*)$/i;
function note(said: string): VelocityMatch | null {
  const m = said.trim().replace(RAW_LEAD, "").match(NOTE);
  if (!m) return null;
  const text = m[1].replace(/[\s,]+please[.!]*$/i, "").replace(/[\s.!?…]+$/, "").trim();
  return { command: "note", arg: text, ...(text ? { fill: { kind: "text" as const, value: text, heard: text } } : {}), heard: words(said).join(" ") };
}

const FIND = /^(?:find|search for|search|look for|look up|go find|hunt for)(?: me)? (.+)$/;
const QUESTION = new Set(["out", "what", "where", "who", "why", "how", "when", "which", "whether", "if", "whats", "wheres"]);
const KINDS = "conversations?|chats?|threads?|files?";
function find(t: string[]): VelocityMatch | null {
  const m = t.join(" ").match(FIND);
  if (!m) return null;
  const q = m[1].split(" ");
  if (QUESTION.has(q[0]) || q.some((w) => NEVER.has(w) || w === "and" || w === "web" || w === "internet" || w === "online" || w === "google")) return null;
  const query = m[1]
    .replace(/^(?:(?:the|a|an|my|that|this) )+/, "")
    .replace(new RegExp(`^(?:${KINDS}) (?:about|called|named|on|for|with|titled) (?:(?:the|a|an) )?`), "")
    .replace(new RegExp(` (?:${KINDS})$`), "").trim();
  if (!query || new RegExp(`^(?:${KINDS})$`).test(query) || query.split(" ").length > 5) return null;
  return { command: "find", arg: query, fill: { kind: "query", value: query, heard: m[1] }, heard: t.join(" ") };
}

// ---------- The matcher ----------

// What was said → the command it is, with what it filled in; null when it isn't one (the agent's).
export function matchVelocity(said: string, ctx: VelocityContext): VelocityMatch | null {
  if (!said || said.length > 400) return null;
  const noted = note(said);
  if (noted) return noted;
  const t = trim(words(said));
  if (!t.length || t.length > 12) return null;
  const found = find(t);
  if (found) return found;
  if (t.some((w) => NEVER.has(w))) return null;
  const r = prepare(ctx);
  let s = t.filter((w) => !ARTICLES.has(w)).join(" ");
  for (const [re, to] of NEAR) s = s.replace(re, to);
  s = nearNouns(s.split(" "), r).join(" ");
  // A rating asked as a question ("was that a good answer?") isn't one.
  const asked = /\?\s*$/.test(said);
  for (const rule of RULES) {
    const m = s.match(rule.re);
    if (!m) continue;
    if (asked && (rule.command === "good" || rule.command === "bad")) return null;
    const built = rule.build ? rule.build(m, r) : { arg: "" };
    if (built) return { command: rule.command, ...built, heard: s };
  }
  return null;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]++;
    for (let j = 1; j <= b.length; j++) {
      const was = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = was;
    }
  }
  return row[b.length];
}
