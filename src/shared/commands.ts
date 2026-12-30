// Every /command, in one list: the terminal (camp.ts) runs its slash commands and writes /help
// from it, and the page (ui/src/services/bus.service.ts) takes its commands, the message box's / menu and the
// command palette (⌘K) from it. A chat gateway, when there is one, reads it too.
//
// A command says where it can be typed (its surfaces), what it takes, and whether it may run while
// a run is going (its busy policy). What it does lives with each surface: camp.ts for the terminal,
// App.tsx's command() for the page. Each surface's handlers are typed Handlers<surface>, so a
// command added here for the terminal or the page doesn't typecheck until that surface does it.
//
// Descriptions are written with {tokens} for the theme pack's words ({crew}, {an expedition},
// {log}…), filled where they're shown: say() in src/services/crew/words.service.ts, fillWords() in ui/src/utils/words.ts.
//
// No imports, and nothing that needs Node: the page bundles this file as it is.
// (Like Hermes Agent's hermes_cli/commands.py COMMAND_REGISTRY.)

// Where a command can be typed: the terminal (npm run cli), the page, a chat gateway (Slack,
// gateway.service.ts: marked on the ones that need nothing but text back).
export type Surface = "cli" | "ui" | "gateway";
// While a run is going: "dispatch" runs it anyway; "reject" says to wait (it would change what the
// run is working on, or asks you something in the middle of it).
export type BusyPolicy = "dispatch" | "reject";
export type Category = "Requests" | "Getting about" | "Panes" | "Records" | "Folders & work" | "Models & spend" | "Skills" | "Connectors" | "Info";

// What's different about a command on one surface.
type Variant = { args?: string; description?: string; hidden?: boolean };
export type CommandDef = {
  name: string;                    // without the slash: "budget"
  aliases?: readonly string[];     // other names that run it: ["projects"]
  args?: string;                   // what it takes, as /help shows it: "<path> [--edit]" (<required>, [optional])
  brief?: string;                  // a few words for the page's / menu: "Open Settings" (every page command has one)
  description: string;             // with {tokens} for the pack's words
  category: Category;
  surfaces: readonly Surface[];
  busy: BusyPolicy;
  hidden?: boolean;                // runs, but isn't offered (in /help, the / menu or the palette)
  per?: Partial<Record<Surface, Variant>>;
};

export const COMMAND_REGISTRY = [
  // ---- Requests: about what was asked, and what came back
  { name: "reply", args: "<message>", description: "Follow up on the last {expedition} or chat, with that whole conversation carried over", category: "Requests", surfaces: ["cli", "gateway"], busy: "reject" },
  { name: "good", args: "[note]", brief: "Rate the last answer good", description: "Rate the last answer good. A note is kept as a standing note, so the next runs start with it", category: "Requests", surfaces: ["cli", "ui", "gateway"], busy: "dispatch" },
  { name: "bad", args: "[note]", brief: "Rate the last answer bad", description: "Rate the last answer bad. A note is kept as a standing note, so the next runs start with it", category: "Requests", surfaces: ["cli", "ui", "gateway"], busy: "dispatch" },
  { name: "diff", description: "What the last {expedition}'s file tools changed", category: "Requests", surfaces: ["cli", "gateway"], busy: "dispatch" },
  { name: "undo", description: "Put back what the last {expedition} changed (a file changed since is left alone)", category: "Requests", surfaces: ["cli"], busy: "reject" },
  { name: "new", brief: "New conversation", description: "Start a new conversation", category: "Requests", surfaces: ["ui"], busy: "dispatch" },
  { name: "next", brief: "Next decision waiting", description: "Go to the next decision waiting on you", category: "Requests", surfaces: ["ui"], busy: "dispatch" },
  { name: "review", description: "Approve or reject skills the Quartermaster proposed", category: "Requests", surfaces: ["cli"], busy: "reject" },
  { name: "goal", args: "[rounds] <goal>", brief: "Work towards a goal", description: "Work towards a goal: after each run a small model judges whether it's met, and the {crew} carries on until it is (10 rounds unless you say)", category: "Requests", surfaces: ["cli", "ui"], busy: "dispatch",
    per: { ui: { args: "[rounds] <goal> | clear | resume", description: "Set a goal for this conversation: after each run a small model checks whether it's met, and the work carries on until it is" } } },
  { name: "parallel", args: "@name[:model] @name… <what to review>", brief: "Ask several of the {crew}", description: "Give the same brief to several of the {crew} at once, or to one of them on several models (@name:model): each works alone and changes nothing, then the Quartermaster compares what they found in one answer", category: "Requests", surfaces: ["ui"], busy: "dispatch" },
  { name: "btw", args: "<question>", brief: "Ask on the side", description: "Ask about this conversation on the side: a small model reads it (and the work that's going) and answers in the Side panel, without touching the work", category: "Requests", surfaces: ["ui"], busy: "dispatch" },
  { name: "adhd", args: "[on | off]", brief: "ADHD-style replies", description: "Switch ADHD-style replies on or off (Settings → General): next step first, numbered steps, where things stand, no filler", category: "Requests", surfaces: ["cli", "ui"], busy: "dispatch" },
  { name: "pause", args: "[why]", brief: "Pause everything", description: "Pause everything: no job, trigger, queued or new request starts (what's running finishes) until /resume", category: "Requests", surfaces: ["cli", "ui"], busy: "dispatch" },
  { name: "resume", brief: "Carry on after a pause", description: "Carry on after /pause: jobs, triggers and queued work start again", category: "Requests", surfaces: ["cli", "ui"], busy: "dispatch" },
  { name: "velocity", args: "[on | off]", brief: "Turn Velocity on or off", description: "Turn Velocity on or off: hold a key, say what you want, and a {crew} member of its own works the app for you. They join the {crew} while it's on", category: "Requests", surfaces: ["ui"], busy: "dispatch" },

  // ---- Getting about: pages and full-screen views
  { name: "today", brief: "Open Today", description: "Open Today: your brief, and where things stand (the logo goes there too)", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "find", args: "[name]", brief: "Find anything", description: "Find a file, a conversation, a setting or a command", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "orbit", args: "[demo]", brief: "Watch the {crew} at work", description: "Watch the {crew} at work as a solar system, full screen (/orbit demo plays a pretend {camp})", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "trail", brief: "The plan as a trail", description: "See the plan as a trail: each step, who's on it, and what it waits for, full screen", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "constellation", brief: "Memory as a star map", description: "See everything the {crew} remembers as a map of stars, full screen", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "standup", brief: "Run the daily standup", description: "Run the team's daily standup from Jira, one person at a time, full screen", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "tickets", brief: "Open Tickets", description: "Open Tickets: the Outpost's own, Jira's and Linear's, and which of theirs show", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "slack", brief: "Open Slack", description: "Read Slack: your channels, their messages and threads", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "ticket", brief: "Start a ticket", description: "Start a ticket: pick it, check it, say where and who", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "settings", args: "[section]", brief: "Open Settings", description: "Open Settings (on a section, if you name one: /settings models)", category: "Getting about", surfaces: ["ui"], busy: "dispatch" },
  { name: "connectors", brief: "Settings → Connectors", description: "Open Settings → Connectors", category: "Getting about", surfaces: ["ui"], busy: "dispatch", hidden: true },
  { name: "folders", brief: "Settings → Folders", description: "Open Settings → Folders", category: "Getting about", surfaces: ["ui"], busy: "dispatch", hidden: true },

  // ---- Panes: the page's zones
  { name: "focus", brief: "Close the side panes", description: "Close the workspace, files, notes and terminal (again brings them back). The browser stays as it is", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "files", brief: "Show or hide files", description: "Show or hide the files", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "terminal", brief: "Show or hide the terminal", description: "Show or hide the terminal", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "history", brief: "Show or hide the workspace", description: "Show or hide the workspace", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "notes", brief: "Show or hide notes", description: "Show or hide your notes", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "browser", brief: "Open or close the browser", description: "Open the browser on the right of the page, beside the conversation, for a web page such as a local preview (again closes it). While it is in a window of its own, brings that window forward", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "note", args: "[text]", brief: "Jot down a note", description: "Jot down a new note", category: "Panes", surfaces: ["ui"], busy: "dispatch" },
  { name: "layout", brief: "Arrange the page", description: "Arrange the page's zones", category: "Panes", surfaces: ["ui"], busy: "dispatch" },

  // ---- Records: what the camp keeps
  { name: "memory", args: "[name]", brief: "Open Memory", description: "Open Memory: what the {crew} remembers, and the wiki", category: "Records", surfaces: ["cli", "ui"], busy: "dispatch",
    per: { cli: { args: "<name>", description: "What that {crew} member remembers, and how many sessions they've had" } } },
  { name: "wiki", brief: "Open the wiki", description: "The {camp} wiki's index (pages live in camp/wiki/)", category: "Records", surfaces: ["cli", "ui"], busy: "dispatch", per: { ui: { description: "Open the wiki, a tab of Memory", hidden: true } } },
  { name: "log", description: "The {log}: recent runs ({expeditions}, {quests} and jobs), with who went, how it ended, time, tokens, and cost", category: "Records", surfaces: ["cli", "gateway"], busy: "dispatch" },
  { name: "badges", description: "The {crew}'s badges: what each has earned from finished work, and how many {quests} they've finished in a row (Settings → Appearance says where they show)", category: "Records", surfaces: ["cli", "gateway"], busy: "dispatch" },
  { name: "jobs", description: "Scheduled jobs (they run while {hq} is open; npm run watch:install for always)", category: "Records", surfaces: ["cli", "gateway"], busy: "dispatch" },
  { name: "prstudy", args: "[weekly | off]", brief: "Learn from PR reviews", description: "Have the Scout read the review comments on the project's merged pull requests and propose the feedback that keeps coming back as notes, for you to approve. /prstudy weekly: again every Monday (/prstudy off stops that)", category: "Records", surfaces: ["cli", "ui"], busy: "dispatch" },
  { name: "week", args: "[last]", brief: "The weekly review", description: "The weekly review: the last seven days of runs counted up, with no model used (cost, ratings, what you stopped or corrected, errors, runs worth making into evals). /week last: last week, Monday to Sunday", category: "Records", surfaces: ["cli", "ui"], busy: "dispatch" },

  // ---- Folders & work: where the crew works
  { name: "link", args: "<path> [--edit]", description: "Let the {crew} read a folder on your disk as links/<name>/ (no upload)", category: "Folders & work", surfaces: ["cli"], busy: "dispatch" },
  { name: "links", description: "The folders linked so far", category: "Folders & work", surfaces: ["cli"], busy: "dispatch" },
  { name: "unlink", args: "<name>", description: "Stop linking a folder (the folder itself is untouched)", category: "Folders & work", surfaces: ["cli"], busy: "reject" },
  { name: "project", aliases: ["projects"], args: "[name | off]", description: "List your projects, or work in one: its folders, notes, and defaults apply to what you send", category: "Folders & work", surfaces: ["cli"], busy: "dispatch" },
  { name: "walkthrough", args: "[folder]", brief: "Walk through this branch", description: "Explain the branch this conversation's work is on before it's pushed, as stops: what the change is for, what to watch for and a line to say. Built once for a commit, then kept", category: "Folders & work", surfaces: ["cli", "ui"], busy: "dispatch" },
  { name: "worktree", args: "[<link> new [branch] | <link> <path> | <link> off]", description: "Work in a git worktree of a linked repo: a new one per request, or one you already have", category: "Folders & work", surfaces: ["cli"], busy: "dispatch" },

  // ---- Models & spend
  { name: "runtime", args: "[claude-code | api]", description: "Show or switch what runs the {crew}: your Claude subscription (default) or the API", category: "Models & spend", surfaces: ["cli"], busy: "dispatch" },
  { name: "model", args: "[name model [effort] | name reset]", description: "Show or change which model each {crew} member runs on", category: "Models & spend", surfaces: ["cli"], busy: "dispatch" },
  { name: "turns", args: "<name> <number | reset>", description: "How many turns one run of that {crew} member may take before it stops", category: "Models & spend", surfaces: ["cli"], busy: "dispatch" },
  { name: "budget", args: "[dollars | off]", description: "Stop each {expedition} once it has spent this much (all agents together)", category: "Models & spend", surfaces: ["cli"], busy: "dispatch" },

  // ---- Info
  { name: "shortcuts", brief: "Keyboard shortcuts", description: "Keyboard shortcuts", category: "Info", surfaces: ["ui"], busy: "dispatch" },
  { name: "help", brief: "Every command", description: "This list", category: "Info", surfaces: ["cli", "ui", "gateway"], busy: "dispatch", per: { ui: { description: "Every command, in the palette" } } },
  { name: "exit", aliases: ["quit"], description: "{Close}", category: "Info", surfaces: ["cli"], busy: "dispatch" },
] as const satisfies readonly CommandDef[];

type Registered = (typeof COMMAND_REGISTRY)[number];
// The names of the commands on one surface: CommandName<"cli"> is "reply" | "good" | … | "exit".
export type CommandName<S extends Surface = Surface> = Registered extends infer C
  ? C extends { name: infer N; surfaces: readonly (infer On)[] } ? (S extends On ? N : never) : never
  : never;

const ALL: readonly CommandDef[] = COMMAND_REGISTRY;
export const CATEGORIES: readonly Category[] = ["Requests", "Getting about", "Panes", "Records", "Folders & work", "Models & spend", "Skills", "Connectors", "Info"];

// A command as one surface has it: its args, description and hiddenness there.
export type SurfaceCommand = { name: string; aliases: readonly string[]; args?: string; brief?: string; description: string; category: Category; busy: BusyPolicy; hidden: boolean };
export function onSurface(def: CommandDef, surface: Surface): SurfaceCommand {
  const v = def.per?.[surface] ?? {};
  return { name: def.name, aliases: def.aliases ?? [], args: v.args ?? def.args, brief: def.brief, description: v.description ?? def.description, category: def.category, busy: def.busy, hidden: v.hidden ?? def.hidden ?? false };
}

// The commands on a surface, in the registry's order, then the ones joined since (below). Hidden ones only when asked for.
export function commandsOn(surface: Surface, opts: { hidden?: boolean } = {}): SurfaceCommand[] {
  return [...ALL.filter((d) => d.surfaces.includes(surface)).map((d) => onSurface(d, surface)), ...joinedOn(surface)].filter((c) => opts.hidden || !c.hidden);
}

// A name or an alias ("projects", "Quit") → that command on the surface; undefined if it isn't one there.
export function findCommand(name: string, surface: Surface): SurfaceCommand | undefined {
  const n = name.toLowerCase();
  const def = ALL.find((d) => d.surfaces.includes(surface) && (d.name === n || (d.aliases ?? []).includes(n)));
  return def ? onSurface(def, surface) : joinedOn(surface).find((c) => c.name === n || c.aliases.includes(n));
}

// ---------- Commands that join while the camp runs ----------
// A connector's prompts (src/services/integrations/mcpcontext.service.ts) are / entries too:
// /<server>:<prompt>, with the prompt's arguments as its args. Each surface asks for the ones of the
// crew member it's talking to and joins them here (the page in ui/src/stores/connectorContext.store.ts,
// the terminal in camp.ts), so /help, the / menu and the palette list them with the rest. So are the
// skills on disk (skillCommands, below): the page joins them from its state, the terminal from
// skills/. A set joined from a source replaces what that source joined before. Not on a chat gateway.
export type JoinedPrompt = { server: string; prompt: string; arguments: readonly { name: string; required: boolean; description?: string }[] };
export type JoinedCommand = SurfaceCommand & { prompt: JoinedPrompt };
export type JoinedSkill = { owner: string; name: string; path: string };
export type SkillCommand = SurfaceCommand & { skill: JoinedSkill };
const joined = new Map<string, (JoinedCommand | SkillCommand)[]>();
const joinedOn = (surface: Surface): (JoinedCommand | SkillCommand)[] => (surface === "gateway" ? [] : [...joined.values()].flat());
export const isJoined = (c: SurfaceCommand): c is JoinedCommand => "prompt" in c && !!(c as JoinedCommand).prompt;
export const isSkill = (c: SurfaceCommand): c is SkillCommand => "skill" in c && !!(c as SkillCommand).skill;
export function joinCommands(source: string, list: (JoinedCommand | SkillCommand)[]): void {
  if (list.length) joined.set(source, list);
  else joined.delete(source);
}

// A part of a name: letters, digits, - and _ (a server's prompt can be called anything).
const part = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "x";
// A server's prompt as a command. Its description is the server's, already made safe to show.
export function promptCommand(p: { server: string; name: string; description?: string; arguments: JoinedPrompt["arguments"] }): JoinedCommand {
  const required = p.arguments.some((a) => a.required); // then the optional ones go by name
  const args = p.arguments.map((a) => (a.required ? `<${part(a.name)}>` : required ? `[${part(a.name)}=…]` : `[${part(a.name)}]`)).join(" ");
  const description = p.description || `A prompt from ${p.server}`;
  return {
    name: `${part(p.server)}:${part(p.name)}`, aliases: [], ...(args ? { args } : {}),
    brief: description.length > 60 ? `${description.slice(0, 59)}…` : description,
    description: `${description} (a prompt from the ${p.server} connector)`, category: "Connectors", busy: "dispatch", hidden: false,
    prompt: { server: p.server, prompt: p.name, arguments: p.arguments },
  };
}

// The skills on disk as commands: /<name>, with whatever follows it as the task. A name the
// registry has, or that two owners' skills share, goes as /<owner>:<name>; every skill answers to
// that too. owner: a crew member's id, or "shared".
export function skillCommands(list: readonly { owner: string; name: string; description?: string; path: string }[]): SkillCommand[] {
  const taken = new Set(ALL.flatMap((d) => [d.name, ...(d.aliases ?? [])]));
  const count = new Map<string, number>();
  for (const s of list) count.set(part(s.name), (count.get(part(s.name)) ?? 0) + 1);
  return list.map((s) => {
    const bare = part(s.name), full = `${part(s.owner)}:${bare}`;
    const name = taken.has(bare) || (count.get(bare) ?? 0) > 1 ? full : bare;
    const said = (s.description ?? "").trim().replace(/^["']|["']$/g, "") || `Use the ${s.name} skill`;
    return {
      name, aliases: name === full ? [] : [full], args: "[what to do]",
      brief: said.length > 60 ? `${said.slice(0, 59)}…` : said,
      description: `${said} (${s.owner === "shared" ? "a shared skill" : `the ${s.owner}'s skill`}: sends a request that follows it)`,
      category: "Skills", busy: "dispatch", hidden: false,
      skill: { owner: s.owner, name: s.name, path: s.path },
    };
  });
}

// The request a skill's command sends: to its owner (a shared one, or the Quartermaster's, to
// whoever you're talking to, which is him unless you're in a conversation with someone else),
// naming its SKILL.md so the run gets it in full (src/services/run/skillindex.service.ts), then
// what you typed after it. to: an "@scout " you put before it yourself, which goes instead.
export function skillRequest(c: SkillCommand, arg: string, to = ""): string {
  const at = to || (c.skill.owner === "shared" || c.skill.owner === "quartermaster" ? "" : `@${c.skill.owner} `);
  return `${at}Use the ${c.skill.name} skill: open ${c.skill.path} and follow it.${arg.trim() ? `\n\n${arg.trim()}` : ""}`;
}

// What was typed after a prompt's command, as its arguments: in order, a "quoted value" as one, a
// name=value by name, and the last one taking whatever's left over. A required one missing → the
// usage line instead (the prompt isn't asked for).
export function promptValues(c: JoinedCommand, arg: string): { values: Record<string, string> } | { problem: string } {
  const want = c.prompt.arguments;
  const values: Record<string, string> = {};
  const loose: string[] = [];
  for (const m of arg.matchAll(/([^\s="]+)="([^"]*)"|"([^"]*)"|(\S+)/g)) {
    const named = m[1] ? [m[0], m[1], m[2]] : m[4]?.match(/^([^=\s]+)=(.*)$/);
    const to = named && want.find((a) => a.name === named[1] || part(a.name) === named[1].toLowerCase());
    if (to) values[to.name] = named[2];
    else loose.push(m[3] ?? m[4] ?? m[0]);
  }
  // (Typed in order, they fill the required ones, the optional ones going by name; a prompt with
  // nothing required takes them all in order.)
  const unnamed = want.filter((a) => !(a.name in values));
  const open = want.some((a) => a.required) ? unnamed.filter((a) => a.required) : unnamed;
  open.forEach((a, i) => {
    const v = i === open.length - 1 ? loose.slice(i).join(" ") : loose[i];
    if (v) values[a.name] = v;
  });
  const missing = want.filter((a) => a.required && !values[a.name]);
  return missing.length ? { problem: `Usage: /${c.name} ${c.args ?? ""}`.trim() + ` (it needs ${missing.map((a) => a.name).join(" and ")})` } : { values };
}

// What was typed, read as a command: "/good  nice work" → { name: "good", arg: "nice work" }.
// Not a slash command at all (a request, "/etc/hosts is…") → null. A slash and a word that isn't a
// command on this surface → { unknown }, with the nearest one to suggest when there's a close one.
export type Parsed = { command: SurfaceCommand; arg: string } | { unknown: string; suggest?: string };
export function parseSlash(text: string, surface: Surface): Parsed | null {
  const m = text.trim().match(/^\/([A-Za-z][\w-]*(?::[\w-]+)?)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const command = findCommand(m[1], surface);
  if (command) return { command, arg: (m[2] ?? "").trim() };
  return { unknown: m[1].toLowerCase(), suggest: nearest(m[1].toLowerCase(), surface) };
}

// The closest name on the surface to a mistyped one, if it's close: /mdoel → model.
function nearest(typed: string, surface: Surface): string | undefined {
  let best: { name: string; d: number } | undefined;
  for (const c of commandsOn(surface)) {
    for (const n of [c.name, ...c.aliases]) {
      const d = distance(typed, n);
      if (d <= (n.length > 4 ? 2 : 1) && (!best || d < best.d)) best = { name: c.name, d };
    }
  }
  return best?.name;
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

// A command's required args (<like this>) missing → the usage line to show instead; else null.
export function usageProblem(c: Pick<SurfaceCommand, "name" | "args">, arg: string): string | null {
  return c.args?.startsWith("<") && !arg ? `Usage: /${c.name} ${c.args}` : null;
}

// May it run now? A "reject" command waits while a run is going.
export function busyProblem(c: Pick<SurfaceCommand, "name" | "busy">, busy: boolean, fill: (text: string) => string = (t) => t): string | null {
  return busy && c.busy === "reject" ? fill(`/${c.name} waits until the {expedition} that's going has finished.`) : null;
}

// /help for a surface, grouped: "  /link <path> [--edit]  Let the crew read…". fill puts the pack's words in.
export function helpText(surface: Surface, fill: (text: string) => string = (t) => t): string {
  const shown = commandsOn(surface);
  const out: string[] = [];
  for (const cat of CATEGORIES) {
    const here = shown.filter((c) => c.category === cat);
    if (!here.length) continue;
    out.push(`${cat}:`);
    for (const c of here) {
      const head = `  ${c.name === "exit" && surface === "cli" ? "exit" : `/${c.name}`}${c.args ? ` ${c.args}` : ""}${c.aliases.length ? ` (also /${c.aliases.join(", /")})` : ""}`;
      const text = fill(c.description);
      out.push(head.length < 21 ? `${head.padEnd(21)}${text}` : `${head}\n${" ".repeat(21)}${text}`);
    }
  }
  return out.join("\n");
}

// Run what was typed on a surface with that surface's handlers. "none": it isn't a slash command
// (send it on as a request). Otherwise the command's handler ran, or what was wrong was told.
export type Handlers<S extends Surface, Ctx = void> = { [K in CommandName<S>]: (arg: string, ctx: Ctx) => unknown };
export type Dispatched = { ran: "none" } | { ran: "command"; name: string; result: unknown } | { ran: "refused"; message: string };
// A connector's prompt (a joined command) goes to opts.prompt, with its arguments read and checked;
// a skill's to opts.skill, with the request it makes (skillRequest).
export async function dispatch<S extends Surface, Ctx = void>(text: string, surface: S, handlers: Handlers<S, Ctx>,
  opts: { busy?: boolean; fill?: (t: string) => string; ctx?: Ctx; prompt?: (c: JoinedCommand, values: Record<string, string>, ctx: Ctx) => unknown;
    skill?: (c: SkillCommand, request: string, ctx: Ctx) => unknown } = {}): Promise<Dispatched> {
  const parsed = parseSlash(text, surface);
  if (!parsed) return { ran: "none" };
  if ("unknown" in parsed) return { ran: "refused", message: `There's no /${parsed.unknown}.${parsed.suggest ? ` Did you mean /${parsed.suggest}?` : ""} Type /help for the list.` };
  const { command, arg } = parsed;
  if (isJoined(command)) {
    if (!opts.prompt) return { ran: "refused", message: `/${command.name} isn't something this can do yet.` };
    const read = promptValues(command, arg);
    if ("problem" in read) return { ran: "refused", message: read.problem };
    return { ran: "command", name: command.name, result: await opts.prompt(command, read.values, opts.ctx as Ctx) };
  }
  if (isSkill(command)) {
    if (!opts.skill) return { ran: "refused", message: `/${command.name} isn't something this can do yet.` };
    return { ran: "command", name: command.name, result: await opts.skill(command, skillRequest(command, arg), opts.ctx as Ctx) };
  }
  const problem = busyProblem(command, !!opts.busy, opts.fill) ?? usageProblem(command, arg);
  if (problem) return { ran: "refused", message: problem };
  const run = (handlers as Record<string, (arg: string, ctx: Ctx) => unknown>)[command.name];
  if (!run) return { ran: "refused", message: `/${command.name} isn't something this can do yet.` };
  return { ran: "command", name: command.name, result: await run(arg, opts.ctx as Ctx) };
}
