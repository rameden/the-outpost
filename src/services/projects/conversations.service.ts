// History: every conversation you've had with the camp, filed under projects.
//
// A conversation is a thread (threads.store.ts): a first request and every follow-up to it. Starting a
// new conversation keeps unrelated work out of each other's context; replying in one carries the
// whole of it. The list is read from camp/threads.jsonl, so it needs no upkeep of its own.
//
// Projects are your own grouping: "General" for anything unfiled, one made for each linked
// folder the first time it's seen, and any you add. A project decides what the crew sees:
//   - its description, in your own words (what it is, what matters, how you like it done)
//   - its folders: the linked folders it is about. A conversation in the project can use those
//     folders and no others (unless you attach one), so projects stay apart from each other
//   - its pinned references: files or links always put in front of the crew
//   - its defaults: where to work, web access, budget, approvals, and models (see ProjectSettings)
// The crew's own notes about a project, and its survey brief, live in camp/projects/<id>/ (projects.service.ts). What you change by hand (a conversation's
// title, its project, whether it's been removed from the list) is in camp/conversations.json.
// Removing a conversation only hides it: its record stays in the camp's files.

import { statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { CREW, type CrewId } from "../crew/crew.service.js";
import type { CampEvent } from "../run/events.service.js";
import { emit } from "../run/events.service.js";
import { feedEventsOf, feedSizes } from "../../stores/feed.store.js";
import { ranInRepo } from "../../shared/inrepo.js";
import type { Walked } from "../../shared/walkthrough.js";
import { loadLinks, LINKS_PATH } from "./links.service.js";
import { allTurns, copyTurns, foldersOf, THREADS_PATH, type Turn, turnOf, turnsByThread, turnsOf } from "../../stores/threads.store.js";
import { allQuests, type QuestEntry } from "../../stores/questlog.store.js";
import { contextWindow } from "../../providers/windows.provider.js";
import { undoCheckpoint } from "../run/checkpoints.service.js";
import { changingFile, readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { fileStamp } from "../../utils/helpers.js";
import { oneLine } from "../../utils/text.js";
import { indexAvailable, searchTurns } from "../memory/searchindex.service.js";
import { campFile } from "../../config/paths.js";

export const CONVERSATIONS_PATH = campFile("conversations.json");
export const GENERAL = "general";

// Defaults that apply to every conversation in the project. Anything not set follows the camp's own settings.
export type ProjectSettings = {
  workIn?: "worktree";                 // start each new conversation in its own worktree and branch of the project's repos
  web?: "careful" | "off";             // careful: keep the project's names and code out of searches. off: no web tools at all
  // careful only: the remote MCP servers used here all the same, each by its name in camp/mcp.json with
  // the host it was reached at when you switched it on (mcp.service.ts allowedIn, switchedOn)
  connectors?: Record<string, string>;
  budgetUsd?: number;                  // per-expedition budget, instead of the camp's
  approval?: "ask" | "safe" | "sandbox" | "god"; // how shell commands are approved here (see settings.service.ts)
  review?: "on" | "off";               // have changes reviewed before the Quartermaster reports, here, whatever the camp's setting
  codeMap?: "off";                     // no code map in the crew's prompts here (repomap.service.ts)
  codeMeaning?: "on";                  // the code map also finds definitions by meaning (codemeaning.service.ts; experimental)
  agents?: Record<string, { model?: string; effort?: string }>; // per crew member
};
export type Project = {
  id: string; name: string;
  links?: string[];        // the linked folders this project is about (by name)
  description?: string;    // your own words about it, for the crew
  pins?: string[];         // files (camp paths) or web addresses always given to the crew
  pinned?: boolean;        // kept at the top of the list
  settings?: ProjectSettings;
  // Folders of its own that you file its conversations into (Copy, Dev, R&D…), in the order you made them.
  // "categories" here, so they're never mixed up with the linked folders above; the page calls them folders.
  categories?: Category[];
};
export type Category = { id: string; name: string };
export type ProjectDetails = { name?: unknown; description?: unknown; links?: unknown; link?: unknown; pins?: unknown; pinned?: unknown; settings?: unknown };
const MAX_DESCRIPTION = 4000;
const MAX_PINS = 12;
const MAX_CONNECTORS = 50, MAX_CONNECTOR_NAME = 100, MAX_CONNECTOR_HOST = 260;
type Meta = { title?: string; project?: string; category?: string; removed?: boolean; titled?: boolean; movedTo?: string; via?: string; done?: string | false; doneBy?: DoneBy; slack?: SlackLinked[]; walks?: Walked[] }; // walks: the walkthroughs asked for in it, each a folder's branch and the run its card sits under; titled: you (or the camp) named it; movedTo: the outpost it was moved to (handover.service.ts); via: the chat app it came from; done: when it was marked done (false: you took the mark off, so its ticket closing doesn't put it back); doneBy: who marked it; slack: its linked Slack threads (an empty list: looked for once, or all unlinked)
type Saved = { projects: Project[]; seenLinks: string[]; meta: Record<string, Meta>; defaultProject?: string }; // defaultProject: where a chat from Today starts, unless you pick another
// (heldFor: the confidential projects you've deleted, by id. What was learned in one stays in the notes kept
// across projects, so they're held as if it were still here: webaccess.service.ts, strictestWith.)
type Kept = Saved & { heldFor?: string[] };

// A Slack thread linked to a conversation (slackthreads.service.ts), by the channel's id and the ts
// of the message it hangs from. name: the channel's. title: that message's first line, in plain
// words. readTo: the ts of the newest message of it that has gone to the crew (none: linked only,
// nothing of it read to them). linked: when. gateway: it's the thread the conversation began in,
// through the gateway (gateway.service.ts), found there and not linked by you.
export type SlackLinked = { channel: string; ts: string; name?: string; permalink?: string; title?: string; readTo?: string; linked: string; gateway?: true };
export const MAX_SLACK_LINKS = 20;

// Who marked a conversation done: you, or its ticket closing (donechats.service.ts).
export type DoneBy = "you" | "ticket";
export type Conversation = {
  id: string;            // the thread: its first run's id
  title: string;
  project: string;
  created: string;
  updated: string;
  agent: string;         // who it's with: "quartermaster", or the crew member in a direct chat
  direct: boolean;
  expeditions: string[]; // its runs, oldest first
  status: string;        // how the latest run ended ("running" while it's going)
  category?: string;     // the folder it's filed in, within its project (one of the project's categories)
  suggest?: string;      // filed under General, but it used a folder that belongs to this project
  jira?: string;         // the Jira ticket it's working on (its key), if it was started from one
  linear?: string;       // the Linear issue it's working on (its identifier), the same way
  ticket?: string;       // the Outpost ticket it's working on (tickets.service.ts), if it was started from one
  // Marked done: its work is finished, so it sits at the bottom of its project, faded, until it's
  // archived. A run in it after the mark (you replied) takes the mark off again.
  done?: { at: string; by: DoneBy };
  model?: string;        // the model you picked for it, as of its latest run (none: whoever it's with uses their own)
  // How full its context was at the end of its latest run: what that run's last model request read
  // in, the model it ran on, and that model's window (none: not a model whose window is known).
  context?: { tokens: number; model: string; window?: number };
  via?: string;          // the chat app it was started from ("slack": a Slack thread, gateway.service.ts), if not the page or terminal
  slack?: SlackLinked[]; // the Slack threads linked to it (slackthreads.service.ts), in the order they were linked
  walks?: Walked[];      // the walkthroughs asked for in it (walkthrough.service.ts): each folder's branch, and the run its card sits under
  links?: string[];      // linked folders attached to it along the way, beyond its project's own
  without?: string[];    // folders it's without: left out when it started, or taken out since (the crew sees nothing of them here)
  // The worktrees its latest run worked in, by linked folder. base: the commit the work started from. created: the camp made it.
  workspaces?: Record<string, { path: string; branch: string; base?: string; created?: boolean }>;
};
// removed: the conversations you took off the list, so views drawn from the feed (the trail map) leave them out too.
export type History = { projects: Project[]; conversations: Conversation[]; removed?: string[]; defaultProject?: string };

let conversationsCache: { stamp: string; s: Saved } | null = null;
// A project's web access as it's written. The file can be edited by hand, so a value that isn't one
// of the setting's ("Off", "none", false) is somebody's wish to limit it that can't be read: Off.
export function webSetting(raw: unknown): ProjectSettings["web"] {
  if (raw === undefined || raw === null || raw === "" || raw === "on") return undefined;
  return raw === "careful" ? "careful" : "off";
}

function load(): Saved {
  const stamp = fileStamp(CONVERSATIONS_PATH);
  if (conversationsCache?.stamp === stamp) return conversationsCache.s;
  // An unreadable file is kept aside before this starts over (atomic.ts): it holds your projects.
  // One that can't be opened: what was last read here, and it's read again next time. With nothing
  // read yet it throws: a project's approval level is in it, and without it a run would go on at the
  // outpost's own, which may be looser.
  let read: unknown;
  try { read = readJsonFile(CONVERSATIONS_PATH, {}); }
  catch (err) { if (conversationsCache?.stamp.startsWith(`${process.cwd()}|`)) return conversationsCache.s; throw err; }
  const s: Partial<Saved> = read && typeof read === "object" ? (read as Partial<Saved>) : {};
  const projects = (Array.isArray(s.projects) ? s.projects.filter((p) => p && typeof p.id === "string" && typeof p.name === "string") : []).map((p) => {
    // Older files had one folder per project, as "link".
    const { link, ...rest } = p as Project & { link?: string };
    return link && !rest.links?.length ? { ...rest, links: [link] } : rest;
  }).map((p) => {
    const web = webSetting(p.settings?.web);
    return web === p.settings?.web ? p : { ...p, settings: { ...p.settings, web } };
  }).map((p) => {
    // (The connectors a project switches on were a list of names until 12/30/2026: see cleanSettings.)
    if (!Array.isArray(p.settings?.connectors)) return p;
    const { connectors: _, ...settings } = p.settings!;
    return { ...p, settings };
  });
  if (!projects.some((p) => p.id === GENERAL)) projects.unshift({ id: GENERAL, name: "General" });
  const saved: Saved = { projects, seenLinks: Array.isArray(s.seenLinks) ? s.seenLinks : [], meta: s.meta && typeof s.meta === "object" ? s.meta : {},
    ...(typeof s.defaultProject === "string" && s.defaultProject ? { defaultProject: s.defaultProject } : {}) };
  const heldFor = Array.isArray((s as Kept).heldFor) ? (s as Kept).heldFor!.filter((id) => typeof id === "string" && id && !projects.some((p) => p.id === id)) : [];
  if (heldFor.length) (saved as Kept).heldFor = heldFor;
  conversationsCache = { stamp, s: saved };
  return saved;
}

// Everything below that loads, changes and saves does it under the file's lock (changingFile): a
// job's run in the watcher files and titles its conversation in the same file the server is changing.
function save(s: Saved) {
  writeJsonAtomic(CONVERSATIONS_PATH, s);
  conversationsCache = { stamp: fileStamp(CONVERSATIONS_PATH), s };
  emit({ type: "changed", what: "history" });
}

const newId = () => randomBytes(4).toString("hex");
const cleanName = (s: unknown) => oneLine(s, 60);

// A linked folder gets a project of its own the first time it's seen (once: delete it and it stays gone).
function withLinkProjects(s: Saved): Saved {
  const unseen = (in_: Saved) => loadLinks().filter((l) => !in_.seenLinks.includes(l.name));
  if (!unseen(s).length) return s; // the usual case, on every read of the history: no lock taken
  // Read again and saved under the file's lock: this is reached from runs in any process, and each
  // would otherwise give the same new folder a project of its own.
  return changingFile(CONVERSATIONS_PATH, () => {
    const now = load();
    const fresh = unseen(now);
    if (!fresh.length) return now;
    for (const l of fresh) {
      if (!now.projects.some((p) => p.links?.includes(l.name))) now.projects.push({ id: newId(), name: l.name, links: [l.name] });
      now.seenLinks.push(l.name);
    }
    save(now);
    return now;
  });
}

export function titleOf(task: string): string {
  // Its first line: a long request (a brief with a checklist, say) is named by how it opens.
  const flat = (task.replace(/^@\w+\s+/, "").split("\n").find((l) => l.trim()) ?? "").replace(/\s+/g, " ").trim();
  return flat.length > 64 ? flat.slice(0, 63).trimEnd() + "…" : flat || "Untitled";
}

// The folders a conversation has in play beyond its project's: what was attached, and where its
// latest run that used a worktree worked (for the Files flyout).
function folders(turns: readonly Turn[]): Pick<Conversation, "links" | "workspaces" | "without"> {
  // Left out (when it started, or part-way), and not brought back since by attaching or mentioning it.
  const { links, without } = foldersOf(turns);
  const ws = [...turns].reverse().find((t) => t.workspaces && Object.keys(t.workspaces).length)?.workspaces;
  return {
    ...(links.length ? { links } : {}),
    ...(without.length ? { without } : {}),
    ...(ws ? { workspaces: Object.fromEntries(Object.entries(ws).map(([l, w]) => [l, { path: w.path, branch: w.branch, ...(w.base ? { base: w.base } : {}), ...(w.created ? { created: true } : {}) }])) } : {}),
  };
}

// How full a conversation's context was when its latest run ended, from the quest log: the line of
// whoever the conversation is with (the lead's own, or in a direct chat the crew member's, which
// is the last one its run logged). Runs from before the log kept this have none, so the newest
// that has it is the one used.
// The quest log's lines that say how full a run's context was, by run: made once for each version
// of the log (allQuests() hands back the same list until the log changes).
const NO_LINES = { leads: new Map<string, QuestEntry>(), sent: new Map<string, QuestEntry>() };
const contextLines = new WeakMap<readonly QuestEntry[], { leads: Map<string, QuestEntry>; sent: Map<string, QuestEntry> }>();
function contextReader(): (turns: readonly Turn[]) => Conversation["context"] {
  const quests = allQuests();
  let lines = quests.length ? contextLines.get(quests) : NO_LINES;
  if (!lines) {
    lines = { leads: new Map(), sent: new Map() };
    for (const q of quests) if (q.expedition && q.contextTokens) (q.kind === "quest" ? lines.sent : lines.leads).set(q.expedition, q);
    contextLines.set(quests, lines);
  }
  const { leads, sent } = lines;
  const read = (turns: readonly Turn[]): Conversation["context"] => {
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.aside) continue;
      const q = leads.get(t.expedition) ?? (t.direct ? sent.get(t.expedition) : undefined);
      if (!q?.contextTokens) continue;
      const window = contextWindow(q.model);
      return { tokens: q.contextTokens, model: q.model, ...(window ? { window } : {}) };
    }
    return undefined;
  };
  // Kept with each conversation's runs, for as long as both they and the log are the same.
  return (turns) => {
    const known = contextOf.get(turns);
    if (known?.lines === lines) return known.context && { ...known.context };
    const context = read(turns);
    contextOf.set(turns, { lines: lines!, context });
    return context && { ...context };
  };
}
const contextOf = new WeakMap<readonly Turn[], { lines: object; context: Conversation["context"] }>();

// What a conversation's own runs say about it, whatever it's filed under: worked out once for
// each version of its runs (the store hands back the same list until one of them changes), so
// listing every conversation doesn't go through every run again. Handed out as copies.
type Gist = { first: Turn; last: Turn; own: Turn; title: string; jira?: string; linear?: string; ticket?: string; used: Set<string>;
  folders: Pick<Conversation, "links" | "workspaces" | "without">; expeditions: string[] };
const gists = new WeakMap<readonly Turn[], Gist>();
function gistOf(turns: readonly Turn[]): Gist {
  let g = gists.get(turns);
  if (g) return g;
  const last = turns[turns.length - 1];
  g = {
    first: turns[0], last, title: titleOf(turns[0].task),
    // Who it's with: an aside (a second opinion, a review) doesn't take the conversation over.
    own: [...turns].reverse().find((t) => !t.aside) ?? last,
    jira: turns.find((t) => t.jira)?.jira,
    linear: turns.find((t) => t.linear)?.linear,
    ticket: turns.find((t) => t.ticket)?.ticket,
    used: new Set(turns.flatMap((t) => [...(t.links ?? []), ...Object.keys(t.workspaces ?? {})])),
    folders: folders(turns),
    expeditions: turns.map((t) => t.expedition),
  };
  gists.set(turns, g);
  return g;
}
const copyFolders = ({ links, without, workspaces }: Gist["folders"]): Gist["folders"] => ({
  ...(links ? { links: [...links] } : {}),
  ...(without ? { without: [...without] } : {}),
  ...(workspaces ? { workspaces: Object.fromEntries(Object.entries(workspaces).map(([l, w]) => [l, { ...w }])) } : {}),
});

export function history(): History {
  const s = withLinkProjects(load());
  const known = new Set(s.projects.map((p) => p.id));
  const contextAt = contextReader();
  const conversations: Conversation[] = [];
  for (const [id, turns] of turnsByThread()) {
    const meta = s.meta[id] ?? {};
    if (meta.removed) continue;
    const { first, last, own, title, jira, linear, ticket, used, expeditions, folders: inPlay } = gistOf(turns);
    const project = meta.project && known.has(meta.project) ? meta.project : GENERAL;
    // A folder that's gone (or belongs to another project) leaves it loose in its project.
    const category = meta.category && s.projects.find((p) => p.id === project)?.categories?.some((c) => c.id === meta.category) ? meta.category : undefined;
    // Unfiled, but it used exactly one project's folder: offer to move it there.
    const owners = project === GENERAL ? s.projects.filter((p) => p.links?.some((l) => used.has(l))) : [];
    const context = contextAt(turns);
    const done = doneOf(meta, last.time);
    conversations.push({
      id, title: meta.title || title, project, ...(category ? { category } : {}), ...(owners.length === 1 ? { suggest: owners[0].id } : {}),
      created: first.time, updated: last.time, agent: own.agent, direct: own.direct, ...(jira ? { jira } : {}), ...(linear ? { linear } : {}), ...(ticket ? { ticket } : {}), ...(own.model ? { model: own.model } : {}),
      expeditions: [...expeditions], status: last.status,
      ...copyFolders(inPlay), ...(meta.via ? { via: meta.via } : {}), ...(context ? { context } : {}), ...(done ? { done } : {}),
      ...(slackOf(meta).length ? { slack: slackOf(meta) } : {}),
      ...(walksOf(meta).length ? { walks: walksOf(meta) } : {}),
    });
  }
  conversations.sort((a, b) => b.updated.localeCompare(a.updated));
  // General and the ones you pinned on top, then the rest; each in the order you dragged them into
  // (or made them, until you have).
  const removed = Object.keys(s.meta).filter((id) => s.meta[id]?.removed);
  const fallback = s.defaultProject && s.defaultProject !== GENERAL && known.has(s.defaultProject) ? s.defaultProject : undefined;
  return { projects: [...s.projects].sort((a, b) => projectTier(a) - projectTier(b)), conversations, ...(removed.length ? { removed } : {}), ...(fallback ? { defaultProject: fallback } : {}) };
}

// ---------- Your changes ----------
function setMeta(thread: string, patch: Meta) {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    s.meta[thread] = { ...(s.meta[thread] ?? {}), ...patch };
    save(s);
  });
}
// It came from a chat app (gateway.service.ts): the page marks it so.
export function markConversationVia(thread: string, via: string) {
  return changingFile(CONVERSATIONS_PATH, () => {
    if (load().meta[thread]?.via !== via) setMeta(thread, { via });
  });
}


// ---------- Its linked Slack threads ----------
// Kept here with the rest of what you change about a conversation; what links one, and when, is
// slackthreads.service.ts. The file can be edited by hand, so only what reads as a link counts.
const isLinked = (l: any): l is SlackLinked => !!l && typeof l === "object" && typeof l.channel === "string" && typeof l.ts === "string" && typeof l.linked === "string";
const slackOf = (meta: Meta | undefined): SlackLinked[] => (Array.isArray(meta?.slack) ? meta!.slack!.filter(isLinked) : []);
const newer = (a: string | undefined, b: string | undefined) => (a === undefined ? b : b === undefined ? a : Number(b) > Number(a) ? b : a);
// looked: whether its links have ever been set (a conversation that began in Slack has its own
// thread looked up once). via: the chat app it came from.
export function slackLinks(thread: string): { threads: SlackLinked[]; looked: boolean; via?: string } {
  const meta = load().meta[thread];
  return { threads: meta?.removed ? [] : slackOf(meta), looked: Array.isArray(meta?.slack), ...(meta?.via ? { via: meta.via } : {}) };
}
// Link a thread, once: linking it again fills in what wasn't known (its channel's name, its
// address, its title) and moves readTo on, never back. Undefined when the conversation has as
// many as it may (MAX_SLACK_LINKS) and this would be one more.
export function linkSlack(thread: string, link: Omit<SlackLinked, "linked">, now = new Date()): SlackLinked | undefined {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load(), meta = s.meta[thread] ?? {};
    if (meta.removed) return undefined;
    const had = slackOf(meta), at = had.findIndex((l) => l.channel === link.channel && l.ts === link.ts);
    if (at < 0 && had.length >= MAX_SLACK_LINKS) return undefined;
    const was = at < 0 ? undefined : had[at];
    const readTo = newer(was?.readTo, link.readTo);
    const one: SlackLinked = {
      channel: link.channel, ts: link.ts,
      ...(link.name || was?.name ? { name: link.name || was!.name } : {}), ...(was?.permalink || link.permalink ? { permalink: was?.permalink || link.permalink } : {}),
      ...(was?.title || link.title ? { title: was?.title || link.title } : {}), ...(readTo ? { readTo } : {}),
      linked: was?.linked ?? now.toISOString(), ...((was ? was.gateway : link.gateway) ? { gateway: true as const } : {}),
    };
    if (was && JSON.stringify(was) === JSON.stringify(one)) return was;
    s.meta[thread] = { ...meta, slack: at < 0 ? [...had, one] : had.map((l, i) => (i === at ? one : l)) };
    save(s);
    return one;
  });
}
// Take a link off. The list stays, empty if need be: its own thread isn't looked up again.
export function unlinkSlack(thread: string, channel: string, ts: string): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load(), meta = s.meta[thread], had = slackOf(meta);
    if (!meta || !had.some((l) => l.channel === channel && l.ts === ts)) return false;
    s.meta[thread] = { ...meta, slack: had.filter((l) => !(l.channel === channel && l.ts === ts)) };
    save(s);
    return true;
  });
}
// Looked for, and it has none (a conversation that began in a direct message with the app).
export function slackLooked(thread: string) {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    if (Array.isArray(s.meta[thread]?.slack) || s.meta[thread]?.removed) return;
    s.meta[thread] = { ...(s.meta[thread] ?? {}), slack: [] };
    save(s);
  });
}

// ---------- Its walkthroughs ----------
// A walkthrough asked for in a conversation leaves a card under one of its runs. The walkthrough
// itself is kept for its branch's commit (stores/walkthroughs.store.ts); what's kept here is only
// that this conversation asked, and where its card sits. One for a folder: asked for again under a
// later run, the card moves there.
const MAX_WALKS = 8;
const isWalked = (w: any): w is Walked => !!w && typeof w === "object" && [w.link, w.path, w.branch, w.after].every((v) => typeof v === "string" && v);
const walksOf = (meta: Meta | undefined): Walked[] => (Array.isArray(meta?.walks) ? meta!.walks!.filter(isWalked) : []);
export function noteWalk(thread: string, walk: Walked): Walked | undefined {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load(), meta = s.meta[thread] ?? {};
    if (meta.removed) return undefined;
    const had = walksOf(meta), one: Walked = { link: walk.link, path: walk.path, branch: walk.branch, after: walk.after };
    if (had.some((w) => JSON.stringify(w) === JSON.stringify(one))) return one;
    s.meta[thread] = { ...meta, walks: [...had.filter((w) => !(w.link === one.link && w.path === one.path)), one].slice(-MAX_WALKS) };
    save(s);
    return one;
  });
}

const cleanDescription = (d: unknown) => String(d ?? "").replace(/\r\n/g, "\n").trim().slice(0, MAX_DESCRIPTION);
// Only folders that are really linked, each once. Accepts a list, or one name (the older form).
function cleanLinks(links: unknown, link?: unknown): string[] {
  const names = new Set(loadLinks().map((l) => l.name));
  const asked = Array.isArray(links) ? links : typeof link === "string" && link ? [link] : [];
  return [...new Set(asked.filter((l): l is string => typeof l === "string" && names.has(l)))];
}
const cleanPins = (pins: unknown) =>
  [...new Set((Array.isArray(pins) ? pins : String(pins ?? "").split("\n")).map((p) => String(p).trim()).filter(Boolean))].slice(0, MAX_PINS);

// The remote connectors a project's settings switch on, as [name, host]: only what has that shape. (The
// file can be edited by hand.)
export const connectorHosts = (raw: unknown): [string, string][] =>
  !raw || typeof raw !== "object" || Array.isArray(raw) ? [] : Object.entries(raw).filter((e): e is [string, string] =>
    !!e[0] && e[0].length <= MAX_CONNECTOR_NAME && typeof e[1] === "string" && !!e[1] && e[1].length <= MAX_CONNECTOR_HOST);

export function cleanSettings(raw: unknown): ProjectSettings | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, any>;
  const out: ProjectSettings = {};
  if (r.workIn === "worktree") out.workIn = "worktree";
  const web = webSetting(r.web);
  if (web) out.web = web;
  // Kept only while the project is careful: with the web on it has every connector, with it off none.
  // (A list of names alone, as this was kept until 12/30/2026, doesn't say where each was reached, so it
  // switches none on.)
  if (web === "careful") {
    const connectors = connectorHosts(r.connectors).slice(0, MAX_CONNECTORS);
    if (connectors.length) out.connectors = Object.fromEntries(connectors);
  }
  const budget = Number(r.budgetUsd);
  if (r.budgetUsd !== "" && r.budgetUsd != null && Number.isFinite(budget) && budget > 0) out.budgetUsd = Math.round(budget * 100) / 100;
  if (r.approval === "ask" || r.approval === "safe" || r.approval === "sandbox" || r.approval === "god") out.approval = r.approval;
  if (r.review === "on" || r.review === "off") out.review = r.review;
  if (r.codeMap === "off") out.codeMap = "off";
  if (r.codeMeaning === "on") out.codeMeaning = "on";
  if (r.agents && typeof r.agents === "object") {
    const agents: NonNullable<ProjectSettings["agents"]> = {};
    for (const [id, a] of Object.entries(r.agents as Record<string, any>)) {
      if (!(id in CREW) || !a || typeof a.model !== "string" || !a.model) continue;
      agents[id] = { model: a.model, ...(typeof a.effort === "string" && a.effort ? { effort: a.effort } : {}) };
    }
    if (Object.keys(agents).length) out.agents = agents;
  }
  return Object.keys(out).length ? out : undefined;
}

export function addProject(details: ProjectDetails | string): Project {
  return changingFile(CONVERSATIONS_PATH, () => {
    const d = typeof details === "string" ? { name: details } : details;
    const s = load();
    const links = cleanLinks(d.links, d.link);
    const description = cleanDescription(d.description);
    const pins = cleanPins(d.pins);
    const settings = cleanSettings(d.settings);
    const project: Project = {
      id: newId(), name: cleanName(d.name) || links[0] || "New project",
      ...(links.length ? { links } : {}), ...(description ? { description } : {}), ...(pins.length ? { pins } : {}),
      ...(d.pinned ? { pinned: true } : {}), ...(settings ? { settings } : {}),
    };
    s.projects.push(project);
    // Its folders now have a project: don't make a second one for them automatically.
    for (const l of links) if (!s.seenLinks.includes(l)) s.seenLinks.push(l);
    save(s);
    return project;
  });
}

// Change what's given: its name, description, folders, pinned references, pin, and defaults.
export function updateProject(id: string, d: ProjectDetails): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const p = s.projects.find((x) => x.id === id);
    if (!p) return false;
    if (d.name !== undefined && cleanName(d.name)) p.name = cleanName(d.name);
    if (d.description !== undefined) { const text = cleanDescription(d.description); if (text) p.description = text; else delete p.description; }
    if ((d.links !== undefined || d.link !== undefined) && p.id !== GENERAL) { const links = cleanLinks(d.links, d.link); if (links.length) p.links = links; else delete p.links; }
    if (d.pins !== undefined) { const pins = cleanPins(d.pins); if (pins.length) p.pins = pins; else delete p.pins; }
    if (d.pinned !== undefined) { if (d.pinned) p.pinned = true; else delete p.pinned; }
    if (d.settings !== undefined) { const st = cleanSettings(d.settings); if (st) p.settings = st; else delete p.settings; }
    for (const l of p.links ?? []) if (!s.seenLinks.includes(l)) s.seenLinks.push(l);
    save(s);
    return true;
  });
}

export const renameProject = (id: string, name: unknown) => !!cleanName(name) && updateProject(id, { name });
export const getProject = (id: string | undefined): Project | undefined => (id ? load().projects.find((p) => p.id === id) : undefined);
// The project a conversation is filed under (General if none), or the one a new conversation asks for.
export function projectOf(thread: string | undefined, asked?: unknown): Project {
  const s = load();
  const id = (thread && s.meta[thread]?.project) || (typeof asked === "string" ? asked : "");
  return s.projects.find((p) => p.id === id) ?? s.projects.find((p) => p.id === GENERAL)!;
}

// Its conversations go back to General.
// Which part of the list a project sits in: General and pinned ones on top, the rest below.
// Dragging moves a project within its part; pinning moves it between them.
export const projectTier = (p: Project) => (p.id === GENERAL || p.pinned ? 0 : 1);

// The order you dragged your projects into. Ids it doesn't name keep their place after the ones it does.
export function orderProjects(ids: unknown): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    if (!Array.isArray(ids)) return false;
    const s = load();
    const at = new Map(ids.map((id, i) => [String(id), i] as const));
    const rank = (p: Project) => at.get(p.id) ?? ids.length + s.projects.indexOf(p);
    s.projects = [...s.projects].sort((a, b) => rank(a) - rank(b));
    save(s);
    return true;
  });
}

export function removeProject(id: string): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const gone = s.projects.find((p) => p.id === id);
    if (id === GENERAL || !gone) return false;
    s.projects = s.projects.filter((p) => p.id !== id);
    if (s.defaultProject === id) delete s.defaultProject;
    // A confidential one is remembered: the notes kept across projects still hold what was learned in it.
    if (webSetting(gone.settings?.web)) (s as Kept).heldFor = [...new Set([...((s as Kept).heldFor ?? []), id])].slice(-MAX_HELD_FOR);
    save(s);
    return true;
  });
}
const MAX_HELD_FOR = 200;
// The confidential projects you've deleted, by id, oldest first. None of them names a project any more.
export const deletedConfidential = (): string[] => (load() as Kept).heldFor ?? [];

// The project a chat from Today starts in until you pick another (none: outside any project).
// General isn't one: a chat outside every project is what no default already means.
export function setDefaultProject(id: string | undefined): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    if (id && (id === GENERAL || !s.projects.some((p) => p.id === id))) return false;
    if (id) s.defaultProject = id; else delete s.defaultProject;
    save(s);
    return true;
  });
}

export const renameConversation = (thread: string, title: unknown) => setMeta(thread, { title: cleanName(title) || undefined, titled: !!cleanName(title) });
// A title the camp wrote for it (never over one you gave it yourself).
export function autoTitle(thread: string, title: string): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    if (s.meta[thread]?.titled || !cleanName(title)) return false;
    s.meta[thread] = { ...(s.meta[thread] ?? {}), title: cleanName(title), titled: true };
    save(s);
    return true;
  });
}
// ---------- Done ----------
// A conversation is done while its mark is newer than its latest run: replying in it starts a run
// after the mark, which takes it off. The mark itself is kept, so its ticket closing (which only
// marks one that's never been marked) doesn't put it back.
function doneOf(meta: Meta, lastRun: string): Conversation["done"] {
  return typeof meta.done === "string" && meta.done >= lastRun ? { at: meta.done, by: meta.doneBy ?? "you" } : undefined;
}
// Mark it done, or take the mark off (and keep it off: its ticket closing won't put it back).
export function markDone(thread: string, on: boolean, now = new Date()): boolean {
  if (!turnsOf(thread).length) return false;
  setMeta(thread, on ? { done: now.toISOString(), doneBy: "you" } : { done: false, doneBy: undefined });
  return true;
}
// Its ticket has closed: marked done, unless it's been marked (or unmarked) before.
export function markDoneByTicket(thread: string, now = new Date()): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    if (s.meta[thread]?.done !== undefined || s.meta[thread]?.removed || !turnsOf(thread).length) return false;
    s.meta[thread] = { ...(s.meta[thread] ?? {}), done: now.toISOString(), doneBy: "ticket" };
    save(s);
    return true;
  });
}
// The conversations whose ticket closing would mark them done: never marked either way, and
// working on a ticket.
export function awaitingTicket(): Pick<Conversation, "id" | "jira" | "linear" | "ticket">[] {
  const meta = load().meta;
  return history().conversations.filter((c) => meta[c.id]?.done === undefined && (c.jira || c.linear || c.ticket))
    .map(({ id, jira, linear, ticket }) => ({ id, ...(jira ? { jira } : {}), ...(linear ? { linear } : {}), ...(ticket ? { ticket } : {}) }));
}
export const hasTitle = (thread: string) => !!load().meta[thread]?.titled;
// (Its linked Slack threads go with it: nothing is checked or brought in for one that's off the list.)
export const removeConversation = (thread: string) => setMeta(thread, { removed: true, slack: undefined, walks: undefined });
// Moved to another outpost (handover.service.ts): gone from this one's history, with where it went.
export function markMoved(thread: string, to: string) {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    s.meta[thread] = { removed: true, movedTo: to };
    save(s);
  });
}
// The conversations moved away from here.
export const movedAway = (): string[] => Object.entries(load().meta).flatMap(([id, m]) => (m?.movedTo ? [id] : []));
// One that has come here from another outpost: in General, with the title it had there.
export function markArrived(thread: string, title?: string) {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    s.meta[thread] = cleanName(title) ? { title: cleanName(title), titled: true } : {};
    save(s);
  });
}
export function moveConversation(thread: string, project: string): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    if (!load().projects.some((p) => p.id === project)) return false;
    // Its folder belongs to the project it's leaving.
    setMeta(thread, { project, category: undefined });
    return true;
  });
}

// ---------- Folders within a project ----------
// A project's folders sort its conversations (Copy, Dev, R&D, whatever you like). A conversation
// is in one folder or none; taking a folder away leaves its conversations loose in the project.
const MAX_CATEGORIES = 50;
export function addCategory(project: string, name: unknown): Category | undefined {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const p = s.projects.find((x) => x.id === project);
    const clean = cleanName(name);
    if (!p || !clean || (p.categories?.length ?? 0) >= MAX_CATEGORIES) return undefined;
    const category = { id: newId(), name: clean };
    p.categories = [...(p.categories ?? []), category];
    save(s);
    return category;
  });
}
export function renameCategory(project: string, id: string, name: unknown): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const c = s.projects.find((x) => x.id === project)?.categories?.find((x) => x.id === id);
    const clean = cleanName(name);
    if (!c || !clean) return false;
    c.name = clean;
    save(s);
    return true;
  });
}
export function removeCategory(project: string, id: string): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const p = s.projects.find((x) => x.id === project);
    if (!p?.categories?.some((c) => c.id === id)) return false;
    p.categories = p.categories.filter((c) => c.id !== id);
    if (!p.categories.length) delete p.categories;
    for (const m of Object.values(s.meta)) if (m?.category === id) delete m.category;
    save(s);
    return true;
  });
}
// File a conversation in one of its project's folders, or take it out of its folder ("" or none).
export function fileInCategory(thread: string, category: unknown): boolean {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const id = typeof category === "string" ? category : "";
    if (!turnsOf(thread).length) return false;
    const project = s.meta[thread]?.project && s.projects.some((p) => p.id === s.meta[thread]?.project) ? s.meta[thread]!.project! : GENERAL;
    if (id && !s.projects.find((p) => p.id === project)?.categories?.some((c) => c.id === id)) return false;
    s.meta[thread] = { ...(s.meta[thread] ?? {}), category: id || undefined };
    save(s);
    return true;
  });
}

// A new conversation started inside a project is filed there.
export function fileConversation(thread: string, project: unknown) {
  return changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    if (typeof project !== "string" || project === GENERAL || !s.projects.some((p) => p.id === project) || s.meta[thread]?.project) return;
    s.meta[thread] = { ...(s.meta[thread] ?? {}), project };
    save(s);
  });
}

// ---------- Searching ----------
// Conversations whose title, requests, or answers mention what was typed, each with the line
// that matched. It goes through the search index (searchindex.service.ts): first the conversations that
// hold it exactly as typed, newest first as they're listed; then the ones that hold all of its
// words in any order, the best first. Without the index, or while it's still being built
// (indexBuilding()), the runs are read and searched directly, for what was typed exactly.
export function searchConversations(query: string, limit = 30): { id: string; snippet: string }[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const listed = history().conversations;
  if (indexAvailable()) {
    try { return searchIndexed(q, listed, limit); } catch { /* the index can't be used right now: read the runs instead */ }
  }
  const byId = new Map(listed.map((c) => [c.id, c]));
  const hits = new Map<string, string>();
  const turns = allTurns();
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const c = byId.get(t.thread);
    if (!c || hits.has(t.thread)) continue;
    const found = [c.title, t.task, t.reply].find((text) => text.toLowerCase().includes(q));
    if (found) hits.set(t.thread, snippetOf(found, found.toLowerCase().indexOf(q), q.length));
  }
  return listed.filter((c) => hits.has(c.id)).slice(0, limit).map((c) => ({ id: c.id, snippet: hits.get(c.id)! }));
}
const snippetOf = (found: string, at: number, length: number) => {
  const from = Math.max(0, at - 40);
  return (from > 0 ? "…" : "") + found.slice(from, at + length + 80).replace(/\s+/g, " ").trim() + (found.length > at + length + 80 ? "…" : "");
};
function searchIndexed(q: string, listed: Conversation[], limit: number): { id: string; snippet: string }[] {
  const exact = new Map<string, string>(), loose = new Map<string, string>();
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const c of listed) {
    const title = c.title.toLowerCase();
    if (title.includes(q)) exact.set(c.id, snippetOf(c.title, title.indexOf(q), q.length));
  }
  const byId = new Map(listed.map((c) => [c.id, c]));
  for (const r of searchTurns(q, Math.max(200, limit * 4))) {
    if (!byId.has(r.thread) || exact.has(r.thread) || loose.has(r.thread)) continue;
    const found = [r.task, r.reply].find((text) => text.toLowerCase().includes(q));
    if (found) { exact.set(r.thread, snippetOf(found, found.toLowerCase().indexOf(q), q.length)); continue; }
    if (r.exact) continue; // it matched across the join of the request and the answer: not a match
    // All of the words, somewhere: the line is taken from around the first one that can be seen.
    const text = `${r.task}\n${r.reply}`, lower = text.toLowerCase();
    const at = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), 0x7fffffff);
    loose.set(r.thread, at === 0x7fffffff ? snippetOf(text, 0, 0) : snippetOf(text, at, words.find((w) => lower.startsWith(w, at))!.length));
  }
  return [...listed.filter((c) => exact.has(c.id)).map((c) => ({ id: c.id, snippet: exact.get(c.id)! })), ...[...loose].map(([id, snippet]) => ({ id, snippet }))].slice(0, limit);
}

// ---------- Reading a conversation back ----------
// Everything the feed recorded for a conversation's runs, oldest first. A run the feed no longer
// has (the feed file is trimmed when it grows large) is shown from its record instead: what was
// asked and the final answer.
// feedbackOf: looks up a run's rating (passed in by the server: feedback.service.ts builds on this file).
type FeedbackOf = (expedition: string) => { rating: "up" | "down"; note?: string; kept?: string } | undefined;
export function conversationEvents(thread: string, feedbackOf?: FeedbackOf): CampEvent[] {
  return eventsOfTurns(thread, turnsOf(thread), feedbackOf);
}
function eventsOfTurns(thread: string, turns: readonly Turn[], feedbackOf?: FeedbackOf): CampEvent[] {
  if (!turns.length) return [];
  const byRun = new Map<string, CampEvent[]>();
  for (const e of feedEventsOf(turns.map((t) => t.expedition))) {
    const list = byRun.get(e.expeditionId!);
    if (list) list.push(e); else byRun.set(e.expeditionId!, [e]);
  }
  const out: CampEvent[] = [];
  for (const t of turns) {
    const recorded = byRun.get(t.expedition);
    const base = { time: t.time, seq: 0, expeditionId: t.expedition };
    if (recorded?.some((e) => e.type === "expedition_start")) {
      out.push(...recorded);
      // The feed has no end for it (the camp went down mid-run) but the record says it's over: close it from the record.
      if (t.status !== "running" && !recorded.some((e) => e.type === "expedition_end")) out.push({ ...base, type: "expedition_end", id: t.expedition, status: t.status, text: "" });
      if (t.carriedOnBy && !recorded.some((e) => e.type === "carried_on")) out.push({ ...base, type: "carried_on", id: t.expedition, by: t.carriedOnBy });
      continue;
    }
    const who = CREW[t.agent as CrewId] ?? CREW.quartermaster;
    out.push({ ...base, type: "expedition_start", id: t.expedition, task: t.direct ? `@${t.agent} ${t.task}` : t.task, source: t.direct ? "direct" : "user", thread });
    if (t.status === "running") continue;
    if (t.reply) out.push({ ...base, type: "text", who: who.name, emoji: who.emoji, depth: 0, text: t.reply });
    out.push({ ...base, type: "expedition_end", id: t.expedition, status: t.status, text: "", ...(t.choices ? { choices: t.choices } : {}) });
    if (t.carriedOnBy) out.push({ ...base, type: "carried_on", id: t.expedition, by: t.carriedOnBy });
    const rated = feedbackOf?.(t.expedition); // the rating you gave it, which the feed would otherwise have carried
    if (rated) out.push({ ...base, type: "feedback", id: t.expedition, rating: rated.rating, note: rated.note, kept: rated.kept });
  }
  return out;
}

// ---------- Reading part of a conversation ----------
// A long conversation isn't sent whole when it's opened: the page asks for its newest runs, and for
// the runs before those a page at a time as you go back ("Load older"). A part is always whole
// runs, never half of one.
//
// The newest part is the last PART_RUNS runs, or fewer when they're large: going back from the
// newest, it stops once what the feed holds of them passes PART_BYTES (the newest run goes whole
// whatever its size). With it go any earlier runs that are waiting on you or still going, however
// old: one that's running, and one whose plan you approved for later and haven't started (its
// Start button is on that run's card). A page before a run has none of those: it's the runs just
// before it and nothing else.
export const PART_RUNS = 30;
export const PART_RUNS_MOST = 100;      // the most a page may ask for at once
export const PART_BYTES = 1_000_000;
// at: where the run sits in the conversation (0: its first). prev: the run before it, when that one
// isn't in this part (the page needs it to fork from, for a changed message sent again).
export type PartRun = { id: string; at: number; prev?: string };
// inRepo: one of the conversation's runs, in this part or not, had a repository to work in (the
// page asks whether there could be a pull request to post on, and can't tell from the runs it
// holds alone). The rule is the page's own: shared/inrepo.ts.
export type ConversationPart = { events: CampEvent[]; runs: PartRun[]; total: number; inRepo: boolean };

// Is this run waiting on you, or still going?
function waitsOnYou(t: Turn, started: ReadonlySet<string>): boolean {
  return t.status === "running" || (!!t.parked && !t.parked.aside && !started.has(t.parked.ask));
}

// Which runs a part holds, as places in the conversation, oldest first. Undefined: `before` names a
// run this conversation doesn't have.
export function partOf(turns: readonly Turn[], opts: { last?: number; before?: string }, bytesOf: (expedition: string) => number = () => 0, maxBytes = PART_BYTES): number[] | undefined {
  const end = opts.before === undefined ? turns.length : turns.findIndex((t) => t.expedition === opts.before);
  if (end < 0) return undefined;
  const asked = Math.floor(opts.last ?? PART_RUNS);
  const most = asked >= 1 ? Math.min(PART_RUNS_MOST, asked) : PART_RUNS; // (a size that's no size is the usual one)
  let from = end, bytes = 0;
  while (from > 0 && end - from < most && (from === end || bytes < maxBytes)) bytes += bytesOf(turns[--from].expedition);
  const at: number[] = [];
  if (opts.before === undefined && from > 0) {
    const started = new Set(turns.flatMap((t) => (t.started ? [t.started] : [])));
    for (let i = 0; i < from; i++) if (waitsOnYou(turns[i], started)) at.push(i);
  }
  for (let i = from; i < end; i++) at.push(i);
  return at;
}

// Whether one of these runs had a repository to work in, going by what the feed recorded of each as
// the page would be sent it (a run the feed has no start for is sent from the record alone, which
// says nothing of this). A run's answer is kept by how much the feed holds of it, which changes
// only when more is recorded of it: a long conversation's feed is read for this once, a stretch at
// a time from its newest run and no further than the first run that says yes, not every time the
// conversation is opened.
const IN_REPO_KEPT = 20_000;   // runs whose answer is kept (the oldest kept go first)
const IN_REPO_STRETCH = 200;   // runs read at a time
const inRepoKept = new Map<string, { bytes: number; yes: boolean }>();
function anyRanInRepo(turns: readonly Turn[], bytesOf: (expedition: string) => number): boolean {
  const unread: { id: string; bytes: number }[] = [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const id = turns[i].expedition, bytes = bytesOf(id);
    if (!bytes) continue;
    const kept = inRepoKept.get(id);
    if (kept?.bytes !== bytes) unread.push({ id, bytes });
    else if (kept.yes) return true;
  }
  for (let from = 0; from < unread.length; from += IN_REPO_STRETCH) {
    const stretch = unread.slice(from, from + IN_REPO_STRETCH);
    const byRun = new Map<string, CampEvent[]>(stretch.map((r) => [r.id, []]));
    for (const e of feedEventsOf(byRun.keys())) byRun.get(e.expeditionId!)?.push(e);
    let yes = false;
    for (const r of stretch) {
      const recorded = byRun.get(r.id)!;
      const said = recorded.some((e) => e.type === "expedition_start") && ranInRepo(recorded);
      inRepoKept.delete(r.id);
      inRepoKept.set(r.id, { bytes: r.bytes, yes: said });
      yes ||= said;
    }
    while (inRepoKept.size > IN_REPO_KEPT) inRepoKept.delete(inRepoKept.keys().next().value!);
    if (yes) return true;
  }
  return false;
}

// A part of a conversation ({ last } runs from its end, or the { last } before the run `before`).
// Undefined: `before` names a run it doesn't have.
export function conversationPart(thread: string, opts: { last?: number; before?: string }, feedbackOf?: FeedbackOf): ConversationPart | undefined {
  const turns = turnsOf(thread);
  const bytesOf = feedSizes();
  const at = partOf(turns, opts, bytesOf);
  if (!at) return undefined;
  const here = new Set(at);
  return {
    events: eventsOfTurns(thread, at.map((i) => turns[i]), feedbackOf),
    runs: at.map((i) => ({ id: turns[i].expedition, at: i, ...(i > 0 && !here.has(i - 1) ? { prev: turns[i - 1].expedition } : {}) })),
    total: turns.length,
    inRepo: anyRanInRepo(turns, bytesOf),
  };
}

// ---------- Forking and going back ----------
// Fork: a new conversation that starts as a copy of this one up to and including the run you
// picked, so you can try something else from there and keep the original as it was. It keeps the
// same project, folders and worktree (so the two share files until one of them moves on).
// Going back is a fork that first puts back what every later run in the conversation changed,
// newest first, so the files are as they were right after the run you picked.
export type Fork = { thread: string; expedition: string; restored: string[]; skipped: string[] };
export function forkConversation(expedition: string, opts: { rewind?: boolean; running?: (expedition: string) => boolean } = {}): Fork | { error: string } {
  const run = turnOf(expedition);
  if (!run) return { error: "There's no record of that run." };
  const mine = turnsOf(run.thread);
  const hit = mine.find((t) => t.expedition === expedition) ?? run;
  if (hit.status === "running") return { error: "That run hasn't finished yet." };
  const upTo = mine.slice(0, mine.indexOf(hit) + 1);
  const later = mine.slice(mine.indexOf(hit) + 1);
  if (opts.rewind && later.some((t) => t.status === "running" || opts.running?.(t.expedition))) return { error: "A later run in this conversation is still going. Stop it first." };
  const restored: string[] = [], skipped: string[] = [];
  if (opts.rewind) for (const t of [...later].reverse()) {
    const r = undoCheckpoint(t.expedition);
    restored.push(...r.restored.filter((p) => !restored.includes(p)));
    skipped.push(...r.skipped.filter((p) => !skipped.includes(p)));
  }
  const thread = randomBytes(8).toString("hex");
  const tag = randomBytes(4).toString("hex");
  const copyId = (id: string) => `${id.slice(0, 60)}-f${tag}`;
  // (A run taken up by one that isn't copied is there to resume in the copy.)
  const copies = upTo.map(({ carriedOnBy: by, ...t }) => ({ ...t, thread, expedition: copyId(t.expedition), ...(by && upTo.some((u) => u.expedition === by) ? { carriedOnBy: copyId(by) } : {}) }));
  copyTurns(copies);
  // Only this is under the file's lock: the checkpoints rewound and the runs copied above are
  // other files, and can take a while.
  changingFile(CONVERSATIONS_PATH, () => {
    const s = load();
    const meta = s.meta[hit.thread] ?? {};
    const title = `${meta.title || titleOf(mine[0].task)}`.replace(/ \(fork\)$/, "") + " (fork)";
    s.meta[thread] = { ...(meta.project ? { project: meta.project } : {}), title, titled: true };
    save(s);
  });
  return { thread, expedition: copies[copies.length - 1].expedition, restored, skipped };
}

// A short stamp that changes whenever history() could answer differently: the record of runs,
// your filing and titles, and the linked folders (each can add a project). The page sends back the
// one it has, and a light refresh leaves history out when it's the same.
export function historyVersion(): string {
  const stamp = (p: string) => { try { const st = statSync(p); return `${st.size}.${st.mtimeMs}.${st.ctimeMs}`; } catch { return "-"; } };
  return [THREADS_PATH, CONVERSATIONS_PATH, LINKS_PATH].map(stamp).join("|");
}
