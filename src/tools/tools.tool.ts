// The camp's armory: every tool any character can carry.
// Each tool = a definition the model sees + (for client tools) a handler we run.

import Anthropic from "@anthropic-ai/sdk";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, lstatSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { ask, LIKE } from "../services/run/ask.service.js";
import { CAMP, CODE_ROOT as HARNESS_ROOT, SKILLS, agentDir, agentsDir, campDir, campFile, outpostDir, outputsDir } from "../config/paths.js";
import { currentExpeditionId, currentOutside, currentQuestId, currentSignal, currentWorkspaces, isUnattended, maybeUnattended } from "../services/run/context.service.js";
import { atWorkIn, placesOf, stopIfMoved } from "../services/run/atwork.service.js";
import { emit } from "../services/run/events.service.js";
import { approvalOf, coveredBy, approvalNow, shellRule, ruleNote, proposePattern, patternProblem, patternCovers, placeOf, gitIn } from "../services/run/shell.service.js";
import { gitHooksDirSync } from "../utils/gitsafe.js";
import { reviewCommand, reviewerOn } from "../services/run/reviewer.service.js";
import { resolveLinked, linkedDisplayPath, inside, isClaudeSettings, isSymlink, realTarget, loadLinks, linkRoot } from "../services/projects/links.service.js";
import { allowShellCommand, allowShellPattern, githubLogin, selfEditAllowed } from "../services/outposts/settings.service.js";
import { CREW } from "../services/crew/crew.service.js";
import { say, w } from "../services/crew/words.service.js";
import { SANDBOX_NEEDS, childEnv, gitLook, gitRepoSettingsSync, gitSafeEnv, githubTokenLetThrough, hiddenFolder, movedAsideNote, sandboxAvailable, sandboxKind, sandboxed, watchGitLook, type GitLook, type MovedAside, type SandboxPlan } from "../services/run/sandbox.service.js";
import { allowedHosts, ensureProxy, proxyEnv, refusedSince } from "../services/run/netproxy.service.js";
import { HELD_WHY, notesHeldFrom, OFF_LINE, spilledHere, webAccess, webOff, type WebAccess } from "../services/run/webaccess.service.js";
import { afterWrite, beforeWrite, noteRead, snapshotBeforeShell, snapshotFolderBeforeShell } from "../services/run/checkpoints.service.js";
import { canon as realOf, groupAlive, stopTree } from "../utils/platform.js";
import { otherCampOf } from "../services/outposts/camps.service.js";
import { PRIVATE_CAMP_DIRS, PRIVATE_CAMP_FILES, privateName } from "../services/outposts/privatecamp.service.js";
import { secretPath } from "../utils/secretnames.js";
import { maskStream, maskValue, type Hidden } from "../utils/redact.js";
import { TOKEN_KIND, githubCrewEnv } from "../services/integrations/github.service.js";
import { watchMemory } from "../services/run/memlimit.service.js";
import { nameShell, noteShell, shellEnded } from "../services/browser/devservers.service.js";
import { noteSkillUse, skillKeyOf } from "../services/skills/curator.service.js";
import { describeEnd, procLogOwner, procsFull, procsRunFolder, startProc, stopProc, type ProcScope } from "../services/run/procs.service.js";
import { foregroundEnded, foundAtStart, noteForeground } from "../services/run/foreground.service.js";
import type { Reconciled } from "../services/run/oplog.service.js";
import { questTreeOpen } from "../services/projects/questtrees.service.js";

// How a real path is shown to agents: relative inside the camp, links/<name>/… inside a linked folder.
export function displayPath(abs: string): string {
  const rel = relative(CAMP_ROOT, abs);
  if (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)) return rel.split(sep).join("/") || ".";
  return linkedDisplayPath(abs) ?? abs;
}
export { rl } from "../services/run/terminal.service.js";

// Scheduled jobs run with nobody at the keyboard. Anything that would ask the user
// (shell commands, new jobs) is refused instead of waiting forever for an answer.
// It's per run (see context.service.ts), so a job running alongside your own expedition doesn't change yours.
export const campMode = { get unattended() { return isUnattended(); } };

// A handler returns text, or content blocks (e.g. an image) for tools like view_file.
export type ToolOutput = string | Exclude<Anthropic.ToolResultBlockParam["content"], string | undefined>;
// ctx.opId: the operation id the call was journaled under (oplog.service.ts), for a tool that can use it as an idempotency key.
// ctx.refused: for a journaled tool that asks before it acts, to say this call was refused (you said
// no, or nobody was there to ask) and so did nothing: a run that picks the task up has nothing to look for.
// ctx.outcome: for a journaled tool that answers a failure in words rather than by throwing, to say what
// the call did: "not_done" (it took no effect: a run that picks the task up runs it again) or
// "unknown" (it can't be told: the request went out and no answer came back; held back and checked,
// as a crash leaves a call). Said through notDone and outcomeUnknown, below.
export type Handler = (input: any, ctx?: { opId?: string; refused?: () => void; outcome?: (o: "not_done" | "unknown") => void }) => Promise<ToolOutput>;
// A journaled tool's answer for a call it refused before doing anything: a card answered no (by you,
// or by Stop or the outpost closing while it waited), nobody there to ask, a rule that says no. The
// journal has it as not run, so a run that picks the task up asks again instead of holding it back.
// Never for a call that acted and then failed: that one did something.
export function refuse(ctx: Parameters<Handler>[1], text: string): string {
  ctx?.refused?.();
  return text;
}
// A journaled tool's answer for a call that failed in words: did nothing (notDone) or can't tell (outcomeUnknown).
export { notDone, outcomeUnknown } from "./outcome.js";
// outputsOnly: a write_file that is kept to the agent's own outputs folder (it can't change a linked folder).
// offered: whether a run that starts now is sent this tool at all (Figma only once it's linked, the
// browser only where there's a Chrome). Asked once as a run starts, so its list never changes mid-run
// (a list that changes between turns can't be cached). No `offered` = always.
// journalAs: for a tool not in oplog.service.ts's JOURNALED whose every call may change something
// (an MCP connector's that isn't known to be read-only), what the journal knows its calls by in place
// of its name: the server, where it's reached and the tool as it is, so no other call matches them.
// journalIn: for a journaled tool whose result holds only where it was made (the browser's actions:
// the tab they acted in), where that is now. A recorded result is handed back only while it's the same.
export type Tool = { def: Anthropic.ToolUnion; run?: Handler; outputsOnly?: boolean; offered?: () => boolean; journalAs?: string; journalIn?: () => string | undefined }; // no `run` = server-side tool
// The tools a run that starts now is sent: those it can use here.
export const offeredNow = (tools: Tool[]): Tool[] => tools.filter((t) => !t.offered || t.offered());

// ---------- Camp boundaries ----------
// File tools only reach inside the camp folder, and each agent's tools are bound to that agent:
// - skills/ changes only through propose_skill + your review
// - camp/ is read-only, except the agent's OWN outputs folder (camp/agents/<self>/outputs/)
// - nobody can read another agent's memory or sessions (camp/agents/<other>/memory.md, sessions/)
// The outpost's folder (config/paths.ts), read once as this module loads. (Each test file moves into a
// folder of its own before importing anything: tests/helpers/sandbox.ts.)
export const CAMP_ROOT = outpostDir();
const READ_ONLY = new Set([SKILLS, CAMP, ".git", "node_modules", "plugins"]);

// The camp's own code: the folder the running server's code is in (CODE_ROOT, config/paths.ts),
// whole. The crew reads it and changes none of it (unless you set "selfEdit": true in
// camp/settings.json), so nothing they read can talk them into loosening the rules in this file,
// or into writing what runs as you the next time Outpost starts: scripts/env.mjs, the page's
// source, a package in node_modules, package.json's scripts, the repository's git hooks.
//
// The rule is the folder, not a list of what's in it: a folder added to the repository tomorrow is
// read-only without anyone remembering to name it. What stays writable is named instead:
//   notes/                 your working notes beside the code (git-ignored; nothing runs from them)
//   camp/, skills/, plugins/ of the outpost that runs here (Tosche Station's): its own data, under the camp's
//                          own rules below (an agent's outputs folder, and nothing else)
// It holds wherever the code is reached from: the outpost's own folder when that is the code's
// (Tosche Station), a linked folder that is the code's folder, holds it or is inside it, a symlink that leads
// into it, and a run's own worktree of such a linked folder (what changes there lands in the
// folder itself when the work is done). A checkout of Outpost that this server does not run from
// is a project like any other: an outpost made to work on Outpost links one and edits it freely.
//
// Two more places count as the code, for what they are to it:
//   - where its node_modules really is, when that's a link to somewhere else (an outpost run on a
//     feature branch borrows the main checkout's: scripts/branches.ts)
//   - the repository's main folder, when the code runs from a git worktree of it: the star chart
//     and the outposts on main run from there, and the worktree's hooks and config are in its .git
type OwnCode = { root: string; open: string[] };
const CODE_WRITABLE = ["notes"];
let ownCodeRoots: OwnCode[] | undefined;
function ownCode(): OwnCode[] {
  if (ownCodeRoots) return ownCodeRoots;
  const roots = new Map<string, string[]>();
  const add = (root: string, open: string[]) => { for (const r of new Set([root, realOf(root)])) if (!roots.has(r)) roots.set(r, open); };
  add(HARNESS_ROOT, CODE_WRITABLE);
  const modules = resolve(HARNESS_ROOT, "node_modules");
  if (!inside(realOf(modules), realOf(HARNESS_ROOT))) add(realOf(modules), []);
  // A worktree's .git is a file, "gitdir: <main>/.git/worktrees/<name>".
  try {
    const dotGit = resolve(HARNESS_ROOT, ".git");
    if (lstatSync(dotGit).isFile()) {
      const gitDir = resolve(HARNESS_ROOT, readFileSync(dotGit, "utf8").replace(/^gitdir:\s*/, "").trim());
      const common = dirname(dirname(gitDir));
      if (basename(dirname(gitDir)) === "worktrees") { if (basename(common) === ".git") add(dirname(common), CODE_WRITABLE); else add(common, []); }
    }
  } catch { /* no .git, or one that can't be read: the code's own folder is what's known */ }
  return (ownCodeRoots = [...roots].map(([root, open]) => ({ root, open })).sort((a, b) => b.root.length - a.root.length));
}
// Whether a place is part of the camp's own code (and so not written while self-edit is off).
// The nearest of the folders above that holds it decides.
export function isOwnCode(abs: string): boolean {
  const code = ownCode().find((c) => inside(abs, c.root));
  if (!code) return false;
  const first = relative(code.root, abs).split(sep)[0];
  if (first && code.open.includes(first)) return false;
  // The data of the outpost that runs in the code's folder: the camp's own rules decide there.
  return ![CAMP_ROOT, realCamp()].some((camp) => [CAMP, SKILLS, "plugins"].some((own) => inside(abs, resolve(camp, own))));
}
// A place in a run's own worktree of a linked folder, as the place in that folder it will land in.
function landsAt(abs: string): string | undefined {
  for (const [name, ws] of Object.entries(currentWorkspaces())) {
    if (!inside(abs, ws.path) && !inside(abs, realOf(ws.path))) continue;
    const link = loadLinks().find((l) => l.name === name);
    if (link) return resolve(link.path, relative(inside(abs, ws.path) ? ws.path : realOf(ws.path), abs));
  }
  return undefined;
}
const ownCodeAt = (abs: string): boolean => { const lands = landsAt(abs); return isOwnCode(abs) || (!!lands && isOwnCode(lands)); };
// Why a write there is refused, or null where it isn't. `path` is how the agent named it.
function ownCodeRefusal(path: string, self?: string): string {
  return `${path} is in the folder the ${w("camp")}'s own code runs from, which is read-only to the ${w("crew")}. Work in a linked folder or your outputs folder` +
    (self ? ` (${outputsDir(self)}/)` : "") + `. The user can let the ${w("crew")} change the ${w("camp")}'s own code in Settings → Approvals ("selfEdit": true in ${campFile("settings.json")}).`;
}
// A background command's log (camp/procs/<run>/<id>.log) that the reader may see, as the process
// tools see its process (procs.tool.ts): one of this run's, or outside a run one of its own.
function ownProcLog(rel: string, self?: string): boolean {
  const parts = rel.split(sep);
  if (parts[0] !== CAMP || parts[1] !== "procs" || parts.length !== 4) return false;
  const exp = currentExpeditionId();
  if (exp) return parts[2] === procsRunFolder(exp);
  const owner = procLogOwner(parts.join("/"));
  return !!owner && !owner.expedition && !!self && owner.agent === self;
}

// A folder's real path, and the real camp folder: a path can reach either through a symlink (on
// macOS /var is one, to /private/var), so "is this inside that" compares real paths.
let realCampRoot: string | undefined;
const realCamp = () => (realCampRoot ??= realOf(CAMP_ROOT));

export function campPath(path: string, mode: "read" | "write", self?: string): string {
  // Linked folders (links/<name>/…) live elsewhere on disk; links.service.ts enforces their rules.
  const linked = resolveLinked(path, mode);
  if (linked) {
    const back = relative(CAMP_ROOT, linked);
    // A link that contains the camp doesn't get around the camp's own rules.
    if (back === "" || (!back.startsWith(".." + sep) && back !== ".." && !isAbsolute(back))) return campPath(back || ".", mode, self);
    // Nor does a symlink inside such a link that leads into the camp.
    const real = realTarget(linked);
    if (inside(real, realCamp())) campRules(resolve(CAMP_ROOT, relative(realCamp(), real)), path, mode, self);
    if (mode === "write" && (ownCodeAt(linked) || ownCodeAt(real)) && !selfEditAllowed()) throw new Error(ownCodeRefusal(path, self));
    return linked;
  }
  const abs = resolve(CAMP_ROOT, path);
  const given = mode === "read" ? attachedOutside(abs) : undefined;
  if (given) return given;
  campRules(abs, path, mode, self);
  // Symlinks. The rules above went by the path as written; a shell command can make a symlink
  // with an innocent name that points at camp/providers.json or ~/.ssh/id_ed25519. So when the
  // path really leads somewhere else, that place has to pass the rules too: it must be in the
  // camp or a linked folder of this conversation, and be something this agent may read (or write).
  // A symlink that stays inside (node_modules/.bin/…) reads as before.
  const real = realTarget(abs);
  if (real !== resolve(realCamp(), relative(CAMP_ROOT, abs))) {
    const shown = `${path} (which is really ${displayPath(real)})`;
    if (inside(real, realCamp())) campRules(resolve(CAMP_ROOT, relative(realCamp(), real)), shown, mode, self);
    else {
      let inLink: string | undefined;
      try { inLink = resolveLinked(real, mode); } catch (e: any) { throw new Error(`${path} is a symlink, and where it leads is off limits: ${e.message}`); }
      if (!inLink) throw new Error(`${path} is a symlink that leads outside the outpost's folder, so file tools don't follow it.`);
      if (mode === "write" && ownCodeAt(real) && !selfEditAllowed()) throw new Error(ownCodeRefusal(path, self));
    }
    if (mode === "write" && isSymlink(abs)) throw new Error(`${path} is a symlink. File tools don't write through symlinks: write to the file it points to, by its own path.`);
  }
  return abs;
}

// A file or folder outside the outpost that the user attached to this run by its own path
// (attachments.service.ts, outsideFile): the run may read exactly that, and what's in such a
// folder bar its secrets. Where the path really leads is what counts, so a symlink in an attached
// folder can't lead out of it. Never written, and nothing beside it is opened.
function attachedOutside(abs: string): string | undefined {
  const given = currentOutside();
  if (!given.length || inside(abs, CAMP_ROOT)) return undefined;
  const real = realTarget(abs);
  if (otherCampOf(real)) return undefined; // (an attached folder can have another outpost in it)
  for (const g of given) {
    if (real === g) return real;
    if (inside(real, g) && !secretPath(relative(g, real))) return real;
  }
  return undefined;
}

// The notes kept across projects, as files: the wiki, the note about you, what's waiting to be kept
// in them or was recalled from them, and an agent's own memory, each with its archive and backups.
// An agent's own sessions folder goes with them: it keeps every project's sessions side by side,
// index and transcripts (the prompt and recall hand over only this project's, memory.service.ts).
// A run on a provider they aren't sent to doesn't read them (webaccess.service.ts, notesHeldFrom):
// not with a file tool (campRules) and not from a sandboxed command (sandboxUnreadable).
// Nor the long tool output another run set aside (camp/spill), which may hold what that run read of them.
const SHARED_NOTE_FILES = ["about-you", "memory-proposals", "memory-dismissed", "recall-log"];
const sharedNote = (parts: string[], self?: string): boolean =>
  parts[0] === CAMP && (parts[1] === "wiki" || SHARED_NOTE_FILES.some((f) => parts[1]?.startsWith(`${f}.`))
    || (parts[1] === "agents" && !!self && parts[2] === self && (!!parts[3]?.startsWith("memory.") || parts[3] === "sessions")));

// The camp's own rules for one place inside the camp folder. Throws when `abs` isn't allowed.
// `path` is how the agent named it (for the message).
function campRules(abs: string, path: string, mode: "read" | "write", self?: string): void {
  const rel = relative(CAMP_ROOT, abs);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error(`${path} is outside the outpost's folder (${CAMP_ROOT}). Use a path inside it, or ask the user to link that folder.`);
  }
  const parts = rel.split(sep);
  const top = parts[0];
  if (top.startsWith(".env")) throw new Error(`${path} holds secrets and is off limits.`);
  // The same secret names that are off limits in linked folders, at any depth (sub/.env, id_rsa, *.pem…).
  if (secretPath(rel)) throw new Error(`${path} looks like a secret (keys, .env, credentials) and is off limits.`);
  // A copy of a camp/ in here (camp.bak/, notes/camp/) holds the same keys and conversations.
  if (otherCampOf(abs)) throw new Error(`${path} is in a copy of an outpost's ${CAMP}/ folder (its keys, settings and conversations) and is off limits.`);
  if (top === CAMP && parts.length === 2 && privateName(parts[1])) {
    throw new Error(`${path} holds the user's private ${w("camp")} configuration and is off limits.`);
  }
  if (top === CAMP && PRIVATE_CAMP_DIRS.has(parts[1]) && !(mode === "read" && ownProcLog(rel, self))) throw new Error(`${path} is part of the ${w("camp")}'s own record keeping and is off limits.`);
  // camp/spill/<agent>__<id>.txt: a tool's long output, set aside for the agent that ran it (spill.store.ts).
  // It can hold what that agent read from its own private memory, so it's that agent's alone.
  if (top === CAMP && parts[1] === "spill" && parts[2]) {
    const owner = parts[2].match(/^(.+?)__[\w-]+\.txt$/)?.[1];
    if (owner && self && owner !== self) throw new Error(`${path} is another ${w("crew")} member's tool output, set aside for them alone.`);
    // One folder holds what every run set aside, in every project. A run the notes kept across
    // projects are held from reads only what it set aside itself (webaccess.service.ts, spilledHere).
    const name = mode === "read" ? notesHeldFrom() : null;
    if (name && !spilledHere(parts[2])) throw new Error(`${path} is tool output set aside by another run, which may hold notes kept across projects, and those aren't sent to ${name}: ${HELD_WHY(name)}. If you need that output, run the step again.`);
  }
  // Git's own data at any depth (a nested repository's config and hooks can run programs).
  if (mode === "write" && parts.includes(".git")) throw new Error(`${path} is git's own data, which file tools don't change.`);
  // Nor a repository's own Outpost settings (.outpost/hooks.json runs commands once it's trusted).
  if (mode === "write" && parts.includes(".outpost")) throw new Error(`${path} is a repository's own Outpost settings (.outpost/), which file tools don't change. If it needs changing, say what to change and the user will do it.`);
  if (mode === "write" && isClaudeSettings(parts)) throw new Error(`${path} is a repository's Claude Code settings, whose hooks the ${w("camp")} runs once they're trusted, so file tools don't change it. If it needs changing, say what to change and the user will do it.`);
  if (mode === "write" && isOwnCode(abs) && !selfEditAllowed()) throw new Error(ownCodeRefusal(path, self));
  // The outpost's own tsconfig.json, by any casing (a Mac's disk ignores it): one of the files a
  // start would read (startFilesFor), kept from the file tools as from a sandboxed command.
  if (mode === "write" && parts.length === 1 && top.toLowerCase() === "tsconfig.json" && !(realCamp() === realOf(HARNESS_ROOT) && selfEditAllowed())) {
    throw new Error(`${path} is read when the ${w("camp")} starts, so file tools don't change it. If it needs changing, say what to change and the user will do it.`);
  }

  if (mode === "read" && sharedNote(parts, self)) {
    const name = notesHeldFrom();
    if (name) throw new Error(`${path} holds ${parts[3] === "sessions" ? "your sessions from every project" : "notes kept across projects"}, which aren't sent to ${name}: ${HELD_WHY(name)}. Work from this project's notes and files, and say what you needed.`);
  }

  // camp/agents/<owner>/<area>/...
  if (top === CAMP && parts[1] === "agents" && parts[2]) {
    const owner = parts[2];
    const area = parts[3] ?? "";
    const mine = owner === self;
    const theirs = CREW[owner]?.name ?? owner; // the folder keeps their id; the sentence says their name
    if (!mine && (area === "memory.md" || area === "sessions")) {
      throw new Error(`That's the ${theirs}'s private ${area === "sessions" ? "session history" : "memory"}. You can read their outputs/ instead.`);
    }
    if (mode === "write") {
      if (mine && area === "outputs") return;
      throw new Error(mine ? "Write your files under your outputs/ folder; use remember for your memory." : `${agentDir(owner)}/ is the ${theirs}'s workspace, not yours.`);
    }
    return;
  }

  if (mode === "write" && READ_ONLY.has(top)) {
    throw new Error(
      top === "skills"
        ? say("skills/ is read-only. New skills are proposed by the Quartermaster and approved by the user.")
        : `${top}/ is read-only for file tools.` + (self ? ` Save your work to ${outputsDir(self)}/.` : "")
    );
  }
}

// File tools bound to one agent, so the boundaries above know whose workspace is whose.
export function readFileFor(self: string): Tool {
  return {
    def: {
      name: "read_file",
      description:
        "Read a text file inside the outpost's folder or a linked folder (links/<name>/…): SKILL.md files, code, notes, wiki pages, " +
        "teammates' outputs. Long files come back in pieces: the reply says which lines you got and the offset to continue from.",
      input_schema: {
        type: "object",
        properties: {
          path: { type: "string" },
          offset: { type: "number", description: "First line to return (1 = the top). Default 1." },
          limit: { type: "number", description: `How many lines to return. Default ${READ_MAX_LINES}.` },
        },
        required: ["path"],
      },
    },
    run: async ({ path, offset, limit }) => {
      const abs = campPath(path, "read", self);
      const text = readFileSync(abs, "utf8");
      noteRead(abs);
      const skill = skillKeyOf(relative(CAMP_ROOT, abs)); // opening a skill's SKILL.md is using it (curator.service.ts)
      if (skill) noteSkillUse(skill, "read");
      return pageOf(text, offset, limit);
    },
  };
}

// One piece of a file: up to `limit` lines from line `offset`, and never more than READ_MAX_CHARS,
// so even a huge file (or one enormous line) can be read to the end a piece at a time.
const READ_MAX_LINES = 2000;
const READ_MAX_CHARS = 40_000;
export function pageOf(text: string, offset?: number, limit?: number): string {
  const lines = text.split("\n");
  const first = Math.max(1, Math.floor(Number(offset) || 1));
  const max = Math.max(1, Math.floor(Number(limit) || READ_MAX_LINES));
  if (first > lines.length) return `That file has ${lines.length} lines; offset ${first} is past the end.`;
  const out: string[] = [];
  let chars = 0;
  let i = first - 1;
  for (; i < lines.length && out.length < max; i++) {
    if (chars + lines[i].length > READ_MAX_CHARS) {
      if (out.length) break;
      out.push(lines[i].slice(0, READ_MAX_CHARS) + "…[line cut: it is longer than one read can return]");
      i++;
      break;
    }
    out.push(lines[i]);
    chars += lines[i].length + 1;
  }
  if (first === 1 && i >= lines.length) return out.join("\n");
  const more = i < lines.length ? ` Continue with offset=${i + 1}.` : " That's the end of the file.";
  return `${out.join("\n")}\n\n[Lines ${first}–${i} of ${lines.length}.${more}]`;
}

// outputsOnly: for roles that read untrusted content (the Scout reads the web), so nothing they
// read can get them to plant files in a project, and for the roles that only read (the Surveyor),
// so a report they save changes no project. They save to their own outputs folder only: by the
// path as written and by where it really leads, since a folder in there that is a symlink into a
// linked folder is a path under outputs/ that campPath lets a writer follow.
export function writeFileFor(self: string, opts: { outputsOnly?: boolean } = {}): Tool {
  const outputs = resolve(CAMP_ROOT, outputsDir(self)) + sep;
  const keptToOutputs = (abs: string) => abs.startsWith(outputs) && inside(realTarget(abs), realTarget(resolve(CAMP_ROOT, outputsDir(self))));
  return {
    def: {
      name: "write_file",
      get description() { return say(opts.outputsOnly
        ? `Create or overwrite a text file in your own folder, ${outputsDir(self)}/ (parent folders are created). ` +
          `You can't write anywhere else: hand project changes to the Artificer or the Scribe.`
        : `Create or overwrite a text file (parent folders are created). Your own files go in ` +
        `${outputsDir(self)}/; project files elsewhere are fine when a brief asks for them. ` +
        `skills/, plugins/, the {camp}'s own code, and the rest of camp/ are read-only, and so are linked folders unless the user gave edit access.`); },
      input_schema: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    },
    run: async ({ path, content }) => {
      const abs = campPath(path, "write", self);
      if (opts.outputsOnly && !keptToOutputs(abs)) {
        return `You can only write inside ${outputsDir(self)}/. Save it there and say where it is in your report.`;
      }
      beforeWrite(abs, displayPath(abs));
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
      afterWrite(abs);
      return `Wrote ${content.length} chars to ${path}`;
    },
    ...(opts.outputsOnly ? { outputsOnly: true } : {}),
  };
}

// Run a shell command without blocking the camp: other quests, the live feed, and Stop keep
// working while it runs. Stop (or the time limit) ends the command and everything it started.
// (A bench run sets its own with CAMP_CMD_TIMEOUT, in seconds, before this loads: builds there take longer. See bench.service.ts.)
const SHELL_TIMEOUT_MS = Number(process.env.CAMP_CMD_TIMEOUT) > 0 ? Number(process.env.CAMP_CMD_TIMEOUT) * 1000 : 120_000;
const SHELL_LIMIT = SHELL_TIMEOUT_MS % 60_000 ? `${SHELL_TIMEOUT_MS / 1000} seconds` : SHELL_TIMEOUT_MS === 60_000 ? "1 minute" : `${SHELL_TIMEOUT_MS / 60_000} minutes`;
const SHELL_MAX_BYTES = 2_000_000;
const SHELL_KEEP_EACH = SHELL_MAX_BYTES / 2; // of output over that: this much of its start, and of its end
// env: extra variables for this one command, on top of the camp's environment without its secrets.
// onExit: told how the command ended, with what it printed to stdout alone, for a caller that has
// to tell output from complaint and one exit code from another (a job's script: see scheduler.service.ts).
// input: what the command reads on stdin (a hook's JSON: hooks.service.ts); without it, stdin is closed.
// (A name given as undefined is taken out of it: gitSafeExtra.)
// op: the journal's operation id a bash call runs under (oplog.service.ts), kept with the record of
// the command while it runs (foreground.service.ts), so a run picked up after a kill is told what became of it.
// hide: a secret in env that it was given on purpose (the token of the outpost's GitHub account): masked
// in what it prints, and in the command as it's kept on record.
export type ShellEnv = Record<string, string | undefined>;
export type ShellExit = { code: number | null; stdout: string; stderr?: string; ended: string | null };
// web: the Web access it goes by in the sandbox, where that isn't the run's (webaccess.service.ts). Left
// out, it's the run's, and with that Off not even the hosts you allow are reached; so is a command
// started outside any run. Two callers say it: a job's script, which runs before its run does (its
// project's), and a new worktree's set-up, which has your hosts with Off too (setup.service.ts).
export type ShellOpts = { web?: WebAccess; signal?: AbortSignal; timeoutMs?: number; cwd?: string; sandbox?: SandboxPlan; env?: ShellEnv; input?: string; onExit?: (exit: ShellExit) => void; op?: string; hide?: Hidden };
// Starts a command the way every crew command starts: in a process group of its own, with the
// camp's environment without its secrets, in the sandbox if it's given one. stdin: "pipe" for a
// command that's written to (a hook's input, a background process), else closed.
async function spawnShell(command: string, o: { cwd: string; sandbox?: SandboxPlan; env?: ShellEnv; stdin: "pipe" | "ignore"; proxyTag?: string; web?: WebAccess }): Promise<ChildProcess> {
  // Every command gets the camp's environment without its secrets (API keys, tokens: see childEnv
  // in sandbox.service.ts), sandboxed or not. The owner can let a name through with CAMP_SHELL_ENV_ALLOW.
  let env = childEnv(o.env);
  // Sandboxed, with hosts you allow: through the camp's proxy (macOS; see netproxy.service.ts).
  if (o.sandbox && (o.web ?? webAccess()) !== "off" && sandboxKind() === "seatbelt" && allowedHosts().length) {
    try { env = { ...env, ...proxyEnv(await ensureProxy(), o.proxyTag) }; } catch { /* no proxy: no network, as before */ }
  }
  const io = { cwd: o.cwd, detached: true, stdio: [o.stdin, "pipe", "pipe"] as ["pipe", "pipe", "pipe"], env };
  const box = o.sandbox ? sandboxed(command, o.sandbox) : null;
  return box ? spawn(box.file, box.args, io) : spawn(command, { ...io, shell: true });
}

// After the command's shell has exited, how long its output pipes may stay open before it's taken
// as done: "npm run dev &" hands them to a server that keeps running, and waiting for them to close
// would hold the call until the time limit. What it left running is stopped when its quest or run ends.
// The same wait after the time limit or Stop has stopped the command's process group.
const PIPES_GRACE_MS = 500;

// Why a call came back before its pipes closed: something still holds its output.
type LeftRunning = "group" | "detached" | "stopped";
const leftNote = (why: LeftRunning): string => why === "group"
  ? `\n[It left something running in the background that still holds its output. That is stopped when this ${w("quest")} ends. To start a server or a watcher and keep reading it, use bash with background: true instead of &.]`
  : why === "detached"
    ? `\n[It started something that detached itself from the command (as a daemon does) and still holds its output. The output so far is what you get. That process is not stopped when this ${w("quest")} ends: stop it yourself when it's done with. To start a server or a watcher and keep reading it, use bash with background: true instead.]`
    : "\n[Something it started may still be running: it detached itself from the command, so stopping the command couldn't reach it, and it still holds the command's output.]";

// Linux: once a sandboxed command has ended, what it made where git looks is moved aside
// (gitLook in sandbox.service.ts), and the feed says so. The line, for what the crew is told; "" if nothing was.
function lookedAfter(look: GitLook | null): string {
  if (!look) return "";
  let moved: MovedAside[];
  try { moved = look.end(); } catch { return ""; }
  return movedAsideSaid(moved);
}
function movedAsideSaid(moved: MovedAside[]): string {
  if (!moved.length) return "";
  const line = movedAsideNote(moved, displayPath);
  emit({ type: "notice", who: "Sandbox", emoji: "🛡️", depth: 1, questId: currentQuestId(), text: line.replace(/^\[|\]$/g, "") });
  return line;
}

export async function runShell(command: string, signalOrOpts?: AbortSignal | ShellOpts, timeout?: number): Promise<string> {
  const o: ShellOpts = signalOrOpts instanceof AbortSignal || signalOrOpts === undefined ? { signal: signalOrOpts, timeoutMs: timeout } : signalOrOpts;
  const { signal, cwd = CAMP_ROOT } = o;
  const timeoutMs = o.timeoutMs ?? SHELL_TIMEOUT_MS;
  if (signal?.aborted) return `Not run: the ${w("expedition")} was stopped.`;
  const look = o.sandbox ? gitLook(o.sandbox) : null;
  let child: ChildProcess;
  try { child = await spawnShell(command, { cwd, sandbox: o.sandbox, env: o.env, stdin: o.input === undefined ? "ignore" : "pipe", web: o.web }); }
  catch (e) { look?.end(); throw e; }
  return new Promise((done) => {
    const stdin = (child as ChildProcess).stdin;
    if (o.input !== undefined && stdin) { stdin.on("error", () => { /* it stopped reading: what it read is enough */ }); stdin.end(o.input); }
    let out = "";
    let ended: string | null = null;
    let stdout = "";
    const recorded = maskValue(command, o.hide?.value, o.hide?.kind);
    // (a dev server it starts is one the browser can suggest, and is stopped when its run ends)
    noteShell(child.pid, recorded, cwd, { expedition: currentExpeditionId(), quest: currentQuestId() });
    // (and kept on disk while it runs: an outpost killed outright has the next start stop it)
    noteForeground(child.pid, { command: recorded, cwd, op: o.op });
    let settled = false;
    // More than a call keeps: the start and the end of it come back (a test run's summary or a
    // verdict is at the end), with a line between them saying how much was left out.
    let tail = "";
    let cut = 0;
    const take = (text: string) => {
      if (settled) return;
      if (!tail && out.length + text.length <= SHELL_MAX_BYTES) { out += text; return; }
      if (!tail) { tail = (out + text).slice(SHELL_KEEP_EACH); out = (out + text).slice(0, SHELL_KEEP_EACH); }
      else tail += text;
      if (tail.length > SHELL_KEEP_EACH * 2) { cut += tail.length - SHELL_KEEP_EACH; tail = tail.slice(-SHELL_KEEP_EACH); }
    };
    const kept = () => {
      if (!tail) return out.trim();
      const left = cut + Math.max(0, tail.length - SHELL_KEEP_EACH);
      const end = tail.slice(-SHELL_KEEP_EACH);
      if (!left) return (out + end).trim();
      return `${out.trimStart()}\n[… ${left.toLocaleString("en-US")} characters of output left out here: it printed more than one call keeps, so this is its first ${out.length.toLocaleString("en-US")} and its last ${end.length.toLocaleString("en-US")}. Send it to a file and read the part you need for the rest. …]\n${end.trimEnd()}`;
    };
    let stderr = "";
    // (Each stream masked by itself: a value cut in two is in two pieces of one stream.)
    const outMask = maskStream(o.hide?.value, o.hide?.kind), errMask = maskStream(o.hide?.value, o.hide?.kind);
    const fromOut = (text: string) => { take(text); if (o.onExit && !settled && stdout.length < SHELL_MAX_BYTES) stdout += text; };
    const fromErr = (text: string) => { take(text); if (o.onExit && !settled && stderr.length < SHELL_MAX_BYTES) stderr += text; };
    child.stdout!.on("data", (chunk: Buffer) => fromOut(outMask.push(chunk.toString("utf8"))));
    child.stderr!.on("data", (chunk: Buffer) => fromErr(errMask.push(chunk.toString("utf8"))));
    let pipesTimer: NodeJS.Timeout | undefined;
    let stopTimer: NodeJS.Timeout | undefined;
    // The time limit and Stop: the command's process group is stopped, and if its pipes still
    // haven't closed a moment later, something outside the group holds them and the call comes back.
    const kill = (why: string) => {
      ended ??= why;
      void stopTree(child).then(() => {
        if (settled) return;
        clearTimeout(stopTimer);
        stopTimer = setTimeout(() => settle(child.exitCode, "stopped"), PIPES_GRACE_MS);
      }); // the command and everything it started
    };
    const timer = setTimeout(() => kill(`Stopped after ${Math.round(timeoutMs / 1000)}s (the time limit for one command).`), timeoutMs);
    const onAbort = () => kill("Stopped by the user.");
    // More memory than one command may hold (memlimit.service.ts): stopped, and told why.
    watchMemory(child, (note) => kill(note));
    signal?.addEventListener("abort", onAbort, { once: true });
    // A Stop (or the outpost closing) that came while the command was being started, after the
    // check above, has already fired: it would never reach the listener, and the command would run
    // on to its end or the time limit. It's stopped now instead.
    if (signal?.aborted) onAbort();
    const finish = (text: string) => {
      clearTimeout(timer);
      clearTimeout(pipesTimer);
      clearTimeout(stopTimer);
      signal?.removeEventListener("abort", onAbort);
      done(text);
    };
    child.on("error", (err) => { if (settled) return; settled = true; foregroundEnded(child.pid); lookedAfter(look); o.onExit?.({ code: null, stdout, stderr, ended: `Couldn't run it: ${err.message}` }); finish(`Couldn't run it: ${err.message}`); });
    const settle = (code: number | null, left: LeftRunning | null) => {
      if (settled) return;
      fromOut(outMask.end());
      fromErr(errMask.end());
      settled = true;
      shellEnded(child.pid);
      foregroundEnded(child.pid);
      o.onExit?.({ code, stdout, stderr, ended });
      // Stopped: what still holds the pipes is let go of. Otherwise what it printed from here on is
      // read and dropped, so the pipe never fills and stalls what it left running (or kills it, as
      // a closed pipe would on its next write).
      if (left === "stopped") { child.stdout?.destroy(); child.stderr?.destroy(); }
      const body = kept();
      const moved = lookedAfter(look);
      const note = (left ? leftNote(left) : "") + (moved ? `\n${moved}` : "");
      if (ended) return finish(`${ended}\n${body}`.trim() + note);
      // A failing test run is useful output, not a crash.
      finish((code === 0 ? body || "(no output)" : `Exit code ${code ?? "?"}\n${body}`.trim()) + note);
    };
    child.on("close", (code) => settle(code, null));
    // Its shell has exited, but its pipes may be held by something it started: with & (still in its
    // process group), or something that detached itself (setsid, a daemon's double fork) and that
    // the group can't account for. Either way the call comes back after the grace period; with
    // nothing holding them, the output is just still draining and close comes first.
    child.on("exit", (code) => {
      if (!child.pid || settled) return;
      const pid = child.pid;
      pipesTimer = setTimeout(() => settle(code, ended ? "stopped" : groupAlive(pid) ? "group" : "detached"), PIPES_GRACE_MS);
    });
  });
}

// Where a command runs: the camp folder, or a folder you name the way the file tools do
// (links/<name> runs inside that linked folder, or this expedition's worktree of it).
export function shellDir(cwd: unknown, self?: string): string {
  if (cwd == null || cwd === "" || cwd === ".") return CAMP_ROOT;
  const abs = campPath(String(cwd), "read", self);
  if (!statSync(abs).isDirectory()) throw new Error(`${cwd} is a file, not a folder.`);
  return abs;
}

// "cd <folder> && …": the folder a command goes to first is the one it works in. The crew often
// writes that instead of giving cwd, and the sandbox would then let it write only where it started
// (so tests and type checks in a linked project failed there and came back asking to run outside
// it). Counts only for a folder cwd could have named: inside the camp or a folder linked to this
// conversation, by the same rules. Anything else, and the sandbox is planned for `dir` as before.
export function shellStartDir(command: string, dir: string, self?: string): string {
  const m = command.match(/^\s*cd\s+(?:"([^"$`\\]+)"|'([^']+)'|([^\s;&|"'$`\\*?()<>]+))\s*(?:&&|;|\n)/);
  if (!m) return dir;
  const to = (m[1] ?? m[2] ?? m[3]).replace(/^~(?=\/|$)/, homedir());
  // From the camp folder a relative path is a camp path (links/<name> is a linked folder).
  try { return shellDir(isAbsolute(to) || dir !== CAMP_ROOT ? resolve(dir, to) : to, self); } catch { return dir; }
}

// A command that runs somewhere other than the outpost's folder (cwd links/<name>, or a leading
// "cd" into one) and names a crew workspace by its relative path: camp/agents/… there means a
// camp/ folder inside that project, which is how stray camp/agents/<id>/outputs/ folders got made
// beside linked repositories. Every crew command gets $OUTPUTS (its own outputs folder) and
// $OUTPOST (the outpost's folder) as absolute paths instead; see shellFor.
const RELATIVE_WORKSPACE = /(?:^|[\s"'=:(<>|;&`])(?:\.\/)?camp\/agents\//;
// A "cd" or "pushd" before it counts too, wherever it goes (even a folder shellStartDir can't name).
const MOVES = /(?:^|[;&|(\n])\s*(?:cd|pushd)\s/;
export function strayWorkspacePath(command: string, startDir: string): boolean {
  const at = command.search(RELATIVE_WORKSPACE);
  return at >= 0 && (startDir !== CAMP_ROOT || MOVES.test(command.slice(0, at)));
}

// What a sandboxed command may write: the project it runs in (the git repository around `dir`,
// else `dir`), minus the parts the file tools protect too.
//
// The repository is what git says it is, and git goes by files a sandboxed command can write: a
// nested repository whose config says core.worktree=/Users/you would make your home folder "the
// project". So git's answer counts only when it stays inside a folder the camp was given (the camp
// itself, a linked folder, this expedition's worktree of one) and `dir` is inside it. Otherwise
// `dir` is the project, and a `dir` outside every such folder gets no writable folder at all.
//
// self: the agent whose command it is. Its own outputs folder stays writable though the rest of
// camp/ is read-only, as it is for its file tools.
const givenFolders = () => [...new Set([realCamp(), ...loadLinks().flatMap((l) => [l.path, linkRoot(l)]).map(realOf)])];
// What git said of a folder is kept for a few seconds: a plan is made before every sandboxed
// command, `ls` included, and its two git calls hold the server up while they run, so a crew member
// running one command after another had it wait on git each time. Only git's own words are kept.
// Whether they count (inside a folder the camp was given, a worktree its repository lists), and
// everything else in the plan, is worked out afresh each time from the links and settings as they are.
const KEEP_GIT_MS = 3_000;
const gitSaid = new Map<string, { at: number; said: string }>();
export const planGit = { calls: 0 }; // how many times git was run for a plan (for tests)
export function sandboxPlanFor(dir: string, self?: string): SandboxPlan {
  const gitAt = (args: string[]) => {
    const key = [dir, ...args].join("\0"), now = Date.now(), kept = gitSaid.get(key);
    if (kept && now >= kept.at && now - kept.at < KEEP_GIT_MS) return kept.said;
    planGit.calls++;
    let said = "";
    try { said = execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitSafeEnv(), timeout: 5_000 }).trim(); } catch { /* not a repository, or git didn't say */ }
    if (gitSaid.size > 200) gitSaid.clear(); // (a run's folders are few; this only stops it growing for good)
    gitSaid.set(key, { at: now, said });
    return said;
  };
  const camp = realCamp();
  const given = givenFolders();
  const allowed = (p: string) => given.some((g) => inside(p, g));
  const here = realOf(dir);
  const said = gitAt(["rev-parse", "--show-toplevel"]);
  const top = said && inside(here, realOf(said)) && allowed(realOf(said)) ? realOf(said) : "";
  const root = top || (allowed(here) ? here : "");
  // A worktree keeps its git data in the main repository's .git folder: commits need to write
  // there. That folder has to be the .git of a folder the camp was given, and has to list this
  // worktree as one of its own (which a command inside the worktree can't arrange).
  let common = top ? realOf(resolve(dir, gitAt(["rev-parse", "--git-common-dir"]) || ".git")) : "";
  if (common && !inside(common, root) && !(basename(common) === ".git" && allowed(dirname(common)) && listsWorktree(common, top))) common = "";
  // Nor the .git of the camp's own code, for a worktree of it that is linked as a project of its
  // own: named apart from the code's folder it would be the nearer name, and so writable inside a
  // folder that is read-only whole. (Such a worktree's files are a project's; its commits are
  // made outside the sandbox, as they are where the code's folder isn't one the camp was given.)
  if (common && !inside(common, root) && isOwnCode(common) && !selfEditAllowed()) common = "";
  // A folder linked read-only is read-only to a command too, as it is to the file tools. Of the
  // folders the camp was given, the nearest one around a path says which it is. So a command run in
  // a read-only link writes nothing of the project; one run in a link with edit access that is
  // inside a read-only link's repository writes from `dir` down and no further up; and a read-only
  // link inside a writable project stays read-only. (What a command reads is the same either way.)
  const access = [{ at: camp, write: true }, ...loadLinks().flatMap((l) => [l.path, linkRoot(l)].map((p) => ({ at: realOf(p), write: l.access === "write" })))];
  const linkedToRead = (p: string) => access.filter((g) => inside(p, g.at)).sort((a, b) => b.at.length - a.at.length)[0]?.write === false;
  const mine = !root || linkedToRead(here) ? "" : linkedToRead(root) ? here : root;
  const writable = mine !== root ? (mine ? [mine] : []) : [...(root ? [root] : []), ...(common && !inside(common, root) ? [common] : [])];
  // Hooks and git config run later, outside the sandbox, so a command can't plant them.
  const readOnly = common ? [resolve(common, "hooks"), resolve(common, "config"), resolve(common, "modules")] : [];
  readOnly.push(...access.filter((g) => !g.write && writable.some((w) => inside(g.at, w))).map((g) => g.at));
  const startFiles: string[] = [];
  // The outpost's own rules wherever the project holds the outpost's folder or is inside it: an
  // outpost's folder isn't a repository (~/Outposts/<name>), so a command run in camp/, skills/ or
  // plugins/ would otherwise have that folder as its project, writable whole.
  if (root && (inside(root, camp) || inside(camp, root))) {
    readOnly.push(resolve(camp, CAMP), resolve(camp, SKILLS), resolve(camp, "plugins"));
    startFiles.push(...startFilesFor(camp));
  }
  // (A real folder only: a link put there would name somewhere else.)
  const realDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; /* not made yet */ } };
  const outputs = self ? resolve(camp, outputsDir(self)) : "";
  const writableAgain = outputs && realDir(outputs) ? [outputs] : [];
  // The camp's own code (isOwnCode above), whole, wherever a writable folder is inside it or
  // holds it: the same rule as the file tools, so a folder new to the repository is covered here
  // too. That takes in its .git (what a worktree of it shares for commits), its node_modules, and
  // this run's own worktree of a linked folder that is the code's (its changes land there).
  if (!selfEditAllowed()) {
    for (const code of ownCode()) {
      if (!writable.some((w) => inside(w, code.root) || inside(code.root, w))) continue;
      readOnly.push(code.root);
      writableAgain.push(...code.open.map((name) => resolve(code.root, name)).filter(realDir));
    }
    for (const w of writable) { const lands = landsAt(w); if (lands && lands !== w && isOwnCode(lands)) readOnly.push(w); }
  }
  // The linked folders in reach, whose .outpost/ and .claude/settings*.json say which hooks run:
  // not written from a shell, as not by the file tools (the folders themselves, not a worktree).
  // And the outpost's own folder, which the file tools hold to the same: with "selfEdit" on in an
  // outpost that runs in the code's folder, that folder is writable, these two aside.
  const hookRoots = [...new Set([camp, ...loadLinks().map((l) => realOf(l.path))])].filter((p) => writable.some((w) => inside(p, w)));
  return { writable, readOnly: readOnly.filter((p) => existsSync(dirname(p))), ...(writableAgain.length ? { writableAgain } : {}), unreadable: sandboxUnreadable(self), readable: given, ...(root && mine === root ? {} : { envRoots: [root || here] }), ...(hookRoots.length ? { hookRoots } : {}), ...(startFiles.length ? { startFiles } : {}) };
}

// What the outpost in `camp` reads as settings when it next starts, before any sandbox: its .env
// (scripts/env.mjs: CAMP_GH, CAMP_LAN, CAMP_SHELL_ENV_ALLOW, NODE_OPTIONS and the like decide what
// runs outside the sandbox), which the hub reads too; and its tsconfig.json, which tsx reads from the
// folder it starts in (scripts/outpost.ts, ui-dev.ts), whose "paths" can send an import of the camp's
// code anywhere. In the code's own folder tsconfig.json is the camp's code (isOwnCode), yours to
// open to the crew with "selfEdit"; .env never is.
function startFilesFor(camp: string): string[] {
  const own = camp === realOf(HARNESS_ROOT);
  return [resolve(camp, ".env"), ...(own && selfEditAllowed() ? [] : [resolve(camp, "tsconfig.json")])];
}

// For the simple read-only commands that run without asking (ls, git status…): nothing is
// writable but temp folders, and the same private files can't be read. So if a repository's
// config makes "git diff" run a program, that program runs in here and can't change anything.
export function readOnlyPlanFor(dir: string, self?: string): SandboxPlan {
  return { writable: [], unreadable: sandboxUnreadable(self), readable: givenFolders(), envRoots: [realOf(dir)] };
}

// The camp files no sandboxed command reads: the same ones the file tools refuse (PRIVATE_CAMP_FILES
// and PRIVATE_CAMP_DIRS in privatecamp.service.ts), and the agents' workspaces. A command an agent runs (`self`) reads
// what that agent's file tools read there: all of its own workspace, and the others' outputs.
// Their memory, sessions and anything else of theirs stay hidden. With no agent, all of it is.
function sandboxUnreadable(self?: string): string[] {
  const camp = realCamp();
  // (Their set-aside and half-written forms too: the ones there now. A sandbox names paths, not patterns.)
  let others: string[] = [];
  try { others = readdirSync(resolve(camp, CAMP)).filter((name) => !PRIVATE_CAMP_FILES.has(name) && privateName(name)); } catch { /* no camp folder yet */ }
  const list = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
  // camp/procs/ but this run's own folder, which its commands may read as its file tools do (a
  // folder another run makes while this command runs isn't covered: a sandbox names paths).
  const procs = resolve(camp, campDir("procs"));
  const run = currentExpeditionId();
  const hidden = [...PRIVATE_CAMP_FILES, ...PRIVATE_CAMP_DIRS, ...others].filter((name) => !run || name !== "procs").map((name) => resolve(camp, campDir(name)));
  if (run) hidden.push(...list(procs).filter((name) => name !== procsRunFolder(run)).map((name) => resolve(procs, name)));
  // (The notes kept across projects, when they're held from this run's provider: the ones there now.)
  if (notesHeldFrom()) hidden.push(resolve(camp, campDir("wiki")), ...list(resolve(camp, CAMP)).filter((name) => sharedNote([CAMP, name])).map((name) => resolve(camp, CAMP, name)));
  // (And the tool output other runs set aside, which may hold them: the folder, until this run has
  // set some aside itself, and from then on all that's there but its own.)
  if (notesHeldFrom()) {
    const spill = resolve(camp, campDir("spill")), there = list(spill);
    hidden.push(...(there.some(spilledHere) ? there.filter((name) => !spilledHere(name)).map((name) => resolve(spill, name)) : [spill]));
  }
  const agents = resolve(camp, agentsDir());
  if (!self || !list(agents).includes(self)) return [...hidden, agents];
  if (notesHeldFrom()) hidden.push(...list(resolve(agents, self)).filter((area) => sharedNote([CAMP, "agents", self, area], self)).map((area) => resolve(agents, self, area)));
  for (const owner of list(agents)) {
    if (owner === self) continue;
    const theirs = resolve(agents, owner);
    let isDir = false;
    try { isDir = lstatSync(theirs).isDirectory(); } catch { /* gone */ }
    if (!isDir) hidden.push(theirs);
    else hidden.push(...list(theirs).filter((area) => area !== "outputs").map((area) => resolve(theirs, area)));
  }
  return hidden;
}
// Whether a repository's .git folder has `top` on its list of worktrees (.git/worktrees/<name>/gitdir).
function listsWorktree(common: string, top: string): boolean {
  try {
    return readdirSync(resolve(common, "worktrees")).some((name) => {
      try { return realOf(dirname(readFileSync(resolve(common, "worktrees", name, "gitdir"), "utf8").trim())) === top; } catch { return false; }
    });
  } catch { return false; }
}

// Where a command runs, by the one reading approvals go by (placeOf in shell.service.ts): the
// folder it starts in, or the folder its leading "cd <folder> &&" goes to. null where that can't be
// told, and then no approval kept for a folder applies to it and none is kept from its card.
// The folder a "cd" goes to is found the way the shell will find it: from the folder the command
// starts in, and a folder that is really there. (links/<name> from the outpost's folder isn't:
// that is a camp path, which cwd reads and a shell doesn't, so the "cd" fails and whatever a ";"
// joins to it runs where it started.) And one cwd could have named, by the same rules.
// This is not shellStartDir, which reads more shapes of "cd" and is only ever used to plan a
// sandbox for a command nobody approved: a wrong guess there costs a command its writes, where a
// wrong guess here would run a command under another folder's approval.
export function runsIn(command: string, dir: string, self?: string): string | null {
  const place = placeOf(command);
  if (!place) return null;
  return "cd" in place ? cdTarget(place.cd, dir, self) : dir;
}
function cdTarget(to: string, dir: string, self?: string): string | null {
  // (With CDPATH set, a bare name is looked for in its folders first.)
  if (process.env.CDPATH && !isAbsolute(to) && !/^\.\.?(\/|$)/.test(to)) return null;
  const abs = resolve(dir, to);
  try { return statSync(abs).isDirectory() ? shellDir(abs, self) : null; } catch { return null; }
}

// Why a git command run in `dir` outside the sandbox would run files the crew can write, or null
// where it wouldn't. Git runs a repository's hooks on commit, merge, checkout, switch, cherry-pick
// and more (post-index-change and reference-transaction run on nearly anything that writes). Kept
// in the repository's own .git/hooks they are out of the crew's reach: the file tools don't write
// under .git and the sandbox holds that folder read-only. Where core.hooksPath names a folder of
// the project instead (husky's .husky), or .git/hooks is a link into one, a hook is a project
// file like any other, and a git command you allowed would run it as you.
// `where`: "here" for the repository of `dir`, "elsewhere" for one the command names itself
// (gitIn), which isn't looked for: it asks.
export function crewWritableHooks(dir: string, where: "here" | "elsewhere"): string | null {
  if (where === "elsewhere") return "it names the repository to work in itself, so which hooks git would run for it can't be checked";
  let at: ReturnType<typeof gitHooksDirSync>;
  try { at = gitHooksDirSync(dir, gitSafeEnv([], { hooks: true })); } catch (e) { at = { unread: e instanceof Error ? e.message : String(e) }; }
  if ("none" in at) return null;
  if ("unread" in at) return `git's settings in ${displayPath(dir)} couldn't be read (${at.unread}), so which hooks git would run there isn't known`;
  const hooks = realOf(at.hooks), common = realOf(at.common);
  if (inside(hooks, common)) return null;
  // (The temp folders too: a command in the sandbox writes there.)
  const given = [realCamp(), ...loadLinks().flatMap((l) => [l.path, linkRoot(l)]).map(realOf), ...Object.values(currentWorkspaces()).map((ws) => realOf(ws.path)), ...[tmpdir(), "/tmp", "/var/tmp"].map(realOf)];
  if (!given.some((g) => inside(hooks, g) || inside(g, hooks))) return null;
  return `git runs this repository's hooks from ${displayPath(hooks)}, which the ${w("crew")} can write`;
}

// The folder an "Always allow" is kept for and holds in (settings.service.ts, approvalOf): the
// project the command runs in, not the exact folder, so one kept in links/web/packages/app holds
// in the rest of links/web and in every run's own worktree of it, and nowhere else.
//   - in a run's own worktree of a linked folder: that linked folder
//   - in the outpost's own folder: the outpost's folder
//   - in a linked folder: the linked folder (the nearest, where one holds another)
// By real path, so the same folder reached another way is the same folder.
export function approvalFolder(dir: string): string {
  const here = realOf(dir), links = loadLinks();
  for (const l of links) { const ws = currentWorkspaces()[l.name]; if (ws && inside(here, realOf(ws.path))) return realOf(l.path); }
  if (inside(here, realCamp())) return realCamp();
  const link = links.map((l) => realOf(l.path)).filter((p) => inside(here, p)).sort((a, b) => b.length - a.length)[0];
  return link ?? here;
}

// What keeps git from running a program the repository in `dir` names (gitSafeEnv, with what its
// own config names for particular files undone), as the changes to make to a shell command's
// environment: for a built-in read-only command (git status, git diff…) on a machine with no
// sandbox to run it in. Throws GitRefused when that config can't be read: git isn't run there.
function gitSafeExtra(dir: string): ShellEnv {
  const plain = childEnv(), safe = gitSafeEnv(gitRepoSettingsSync(dir));
  const extra: ShellEnv = {};
  for (const [name, value] of Object.entries(safe)) if (plain[name] !== value) extra[name] = value;
  for (const name of Object.keys(plain)) if (!(name in safe)) extra[name] = undefined;
  return extra;
}

// God mode is for when you're here. A scheduled job has nobody watching and can be working from
// what it read somewhere (a ticket, a page), so there it gets the sandbox instead.
// Linux's sandbox (bubblewrap) gives each command a network of its own: a server started in it
// listens where neither the browser nor another command can reach it. So a background process that
// will serve (the default; listens: false says it won't) runs outside it, if the user agrees. Not
// --share-net: that would hand every sandboxed command the whole network. macOS's sandbox lets a
// command listen on localhost.
export const mustLeaveSandbox = (o: { background?: unknown; listens?: unknown }, kind = sandboxKind()) =>
  o.background === true && o.listens !== false && kind === "bwrap";
const LISTEN_WHY = "It would run outside the sandbox: it needs to listen on a port, which the Linux sandbox doesn't allow.";
export const sandboxOn = () => { const level = approvalNow(); return (level === "sandbox" || (level === "god" && campMode.unattended)) && sandboxAvailable(); };
export const godOn = () => approvalNow() === "god" && !campMode.unattended;
const READ_ONLY_HINT = "\n\n[Ran in a read-only sandbox, as simple read-only commands do: no network (beyond any hosts the user allowed) and nothing writable. " +
  "If that is why it failed, call bash again with unsandboxed: true and the user will be asked.]";
// How a command says the sandbox stopped it (a write, a private file, the network). A read-only
// command that just exits non-zero (git diff --quiet, which nothing) doesn't get the hint.
const SANDBOX_STOPPED = /Operation not permitted|Read-only file system|Permission denied|EPERM|EACCES|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|Could not resolve|network/i;
const SANDBOX_HINT = "\n\n[Ran in the sandbox: no network (beyond any hosts the user allowed), and writes only inside this project. If that is why it failed " +
  "(an install, a download, a push), call bash again with unsandboxed: true and the user will be asked. Only that command: " +
  "a test or check that simply fails doesn't need it, and your next commands go through the sandbox as usual.]";
// What a command prints when it couldn't reach a host.
const NO_NETWORK = /could(?:n't| not) (?:resolve|connect)|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPERM.*(?:connect|:\d+)|name resolution|nodename nor servname|network is unreachable|getaddrinfo|failed to (?:connect|lookup)|Operation not permitted.*(?:socket|connect)/i;
const offHint = () => `\n\n[${OFF_LINE}, so in the sandbox a command reaches nothing but this machine, whatever hosts the user allowed.]`;
const UNATTENDED_SANDBOX_HINT = "\n\n[Ran in the sandbox, as every command does in a run nobody is watching: no network (beyond any hosts the user allowed), and writes only inside this project. " +
  "If that is why it failed, it can't be run from here: report what you would have run and why it needs more.]";
// macOS's `open` (an app, a file, a link) is refused in the sandbox, and says so only as "error -54".
const OPEN_REFUSED = /LSOpen\w*\(\) failed.*error -54/;
const OPEN_HINT = "\n\n[The sandbox doesn't let a command open an app, a file or a link (macOS's `open`): what it opened would run outside the sandbox. " +
  "If opening it is the point, call bash again with unsandboxed: true and the user will be asked.]";
// A .env file refused by its name (sandbox.service.ts) says only "Operation not permitted" (macOS)
// or "busy" (Linux), and a folder still holding one only that it isn't empty.
const ENV_REFUSED = /(^|[\s/'"`])\.env.*(Operation not permitted|resource busy)|(EPERM|EBUSY)\b.*[\s/'"`]\.env/im;
const NOT_EMPTY = /ENOTEMPTY|Directory not empty/i;
export function envHint(out: string, kind = sandboxKind()): string {
  const named = ENV_REFUSED.test(out);
  if (!named && !NOT_EMPTY.test(out)) return "";
  return "\n\n[" + (named ? "The" : "If the folder that isn't empty holds a .env file, this is why: the") +
    " sandbox keeps files whose name starts with .env (.env.example too) from being read, so " +
    (kind === "seatbelt"
      ? "they can't be renamed or replaced in it either, and one is removed only with the folder it's in, by /bin/rm -rf: a program's own clean-up can't. " +
        "If an install stops on a package that ships one, /bin/rm -rf node_modules and install again. A .env can be written in place. "
      : "they can't be renamed, replaced or removed in it either, and what's written to one is lost. ") +
    "If the step is needed as it was, call bash again with unsandboxed: true and the user will be asked.]";
}

// Commands don't see the camp's secrets: API keys, tokens and passwords in its environment are
// left out (childEnv in sandbox.service.ts). The owner can let a name through on purpose with
// CAMP_SHELL_ENV_ALLOW=GH_TOKEN,NPM_TOKEN in the camp's environment. The one thing given besides is
// the GitHub account this outpost chose, to a command outside the sandbox that you approved (accountFor in shellFor below).
// A command that begins by sleeping is waiting on something an earlier command started, and time
// has already passed since then (the model's own turn). The wait is left out and the rest runs:
// only a leading sleep of 2 seconds or more, never one inside the command ("server & sleep 1; curl").
const LEADING_SLEEP = /^\s*sleep\s+(\d+(?:\.\d+)?)([smh]?)\s*(?:;|&&|$)\s*/;
export function withoutLeadingSleep(command: string): { command: string; skipped: number } {
  let rest = command, skipped = 0;
  for (let m = LEADING_SLEEP.exec(rest); m; m = LEADING_SLEEP.exec(rest)) {
    const secs = Number(m[1]) * (m[2] === "m" ? 60 : m[2] === "h" ? 3600 : 1);
    if (secs < 2) break;
    skipped += secs;
    rest = rest.slice(m[0].length);
  }
  return { command: rest, skipped };
}
// bash with background: true, once it's cleared to run: started through the registry
// (procs.service.ts), with the same sandbox and environment as any command, and stdin left open.
// Its id goes to the sandbox's proxy, so a host refused for it shows in its output.
async function startInBackground(command: string, dir: string, o: { sandbox?: SandboxPlan; env: ShellEnv; hide?: Hidden }, self: string, scope?: ProcScope): Promise<string> {
  const owner = { expedition: currentExpeditionId(), quest: currentQuestId(), agent: self };
  const r = await startProc({
    command, cwd: dir, owner, scope, signal: currentSignal(), hide: o.hide,
    // In bubblewrap's sandbox it has a network of its own, where nothing outside can reach a port: none is handed out.
    ...(o.sandbox && sandboxKind() === "bwrap" ? { port: false as const } : {}),
    spawn: async (port, id) => {
      // (Linux: what it makes where git looks is moved aside while it runs, every half minute or
      // so, and when it ends, and the feed says so.)
      const look = o.sandbox ? gitLook(o.sandbox) : null;
      let child: ChildProcess;
      try { child = await spawnShell(command, { cwd: dir, sandbox: o.sandbox, env: { ...o.env, FORCE_COLOR: "0", ...(port !== undefined ? { PORT: String(port) } : {}) }, stdin: "pipe", proxyTag: id }); }
      catch (e) { look?.end(); throw e; }
      // (the address bar can suggest a server it starts)
      noteShell(child.pid, maskValue(command, o.hide?.value, o.hide?.kind), dir, { expedition: owner.expedition, quest: owner.quest });
      // (and stopped if it holds more memory than one command may: memlimit.service.ts)
      watchMemory(child, (note) => { if (id) void stopProc(id, note); else void stopTree(child); });
      if (look) {
        const stopWatching = watchGitLook(look, movedAsideSaid);
        const ended = () => { stopWatching(); lookedAfter(look); };
        child.once("exit", ended);
        child.once("error", ended); // (never started: no exit to wait for)
      }
      return child;
    },
  });
  if ("refused" in r) return r.refused;
  const p = r.proc;
  nameShell(p.pid, { by: CREW[self]?.name ?? self, proc: p.id }); // (the address bar says whose it is)
  const where = dir === CAMP_ROOT ? "" : ` in ${displayPath(dir)}`;
  const first = r.first.trim() ? clipFirst(r.first) : "(nothing yet)";
  // (One stopped in its first moments says why: over the memory limit, say, or with the run. Its
  // exit code alone, 143, would leave whoever started it to run it again the same way.)
  if (p.state !== "running") {
    return `${p.id} ended at once${where}: ${describeEnd(p).replace(/\.$/, "")}. What it printed:\n${first}`;
  }
  const lasts = p.scope === "quest" ? `It's stopped when your ${w("quest")} ends` : `It keeps running until this ${w("expedition")} ends`;
  // (Its PORT is a suggestion: a project that picks its own port keeps it, and process_wait says which it is.)
  const port = p.port === undefined ? "" : ` Its PORT is ${p.port}: a server that reads $PORT listens there; one that picks its own port (vite's 5173, say) keeps it. ` +
    `To know when it's up, and where, call process_wait with port: "any".`;
  return `Started ${p.id} in the background${where} (pid ${p.pid}). ${lasts}, or after 4 hours.${port} ` +
    `Read what it prints with process_output, wait for a line or a port with process_wait, write to it with process_input, and stop it with process_stop once you're done with it. ` +
    `All of its output is also kept in ${displayPath(p.log)}.\n\nIts first 2 seconds:\n${first}`;
}
const clipFirst = (text: string) => (text.length > 4_000 ? `…${text.slice(-4_000)}` : text).trimEnd();

// What the tool says of GitHub once this outpost has chosen the account it works as. Without it the
// crew fetches a token by hand in front of every push.
const accountSaid = (login: string) => ` This outpost works on GitHub as ${login}: in a command outside the sandbox, gh, and git fetch, pull and push, ` +
  "already go as that account, so don't fetch a token, set GH_TOKEN or switch accounts first." +
  (githubTokenLetThrough() ? "" : " In the sandbox they have no sign-in: use unsandboxed: true for them.");

// o.sandbox: whether this machine has a sandbox (named only by tests; the machine's own answer otherwise).
export function bashFor(self: string, was = "Artificer", o: { sandbox?: () => boolean } = {}): Tool {
  const tool = shellFor(self, was, o.sandbox ?? sandboxAvailable);
  return {
    ...tool,
    // (Read each time it's handed to a model: the account can be chosen while the outpost is up.)
    get def() {
      const login = githubLogin();
      return login ? { ...tool.def, description: (tool.def as Anthropic.Tool).description + accountSaid(login) } as Anthropic.Tool : tool.def;
    },
    run: async (input, ctx) => {
      const { command, skipped } = withoutLeadingSleep(String(input?.command ?? ""));
      if (!skipped) return tool.run!(input, ctx);
      if (!command.trim()) return `Not run: a command that only sleeps (${skipped}s) waits for nothing. Check on what you're waiting for with a quick command instead; time has passed since your last one.`;
      const out = await tool.run!({ ...input, command }, ctx);
      const note = `\n[Ran without the ${skipped}s sleep it began with: time had already passed since your last command. If what you were waiting for isn't ready, check again.]`;
      return typeof out === "string" ? out + note : out;
    },
  };
}
// What became of a command that started before the outpost went down and has no outcome on record,
// asked by the journal when the run is picked up (oplog.service.ts): if the outpost was killed
// outright, the start's sweep (foreground.service.ts) found it still running and stopped it, or
// found it already ended. Answered once that stop is done, so whoever looks finds it settled. How
// it went is never known: why says what is.
export async function reconcileShell(op: string): Promise<Reconciled & { why?: string }> {
  const found = foundAtStart(op);
  if (!found) return { state: "unknown" };
  await found.done;
  const back = `when the ${w("camp")} came back after going down`;
  const why = {
    stopped: `It was still running ${back}, and was stopped then, part-way through.`,
    ended: `It had ended by the time the ${w("camp")} came back after going down, but how it ended wasn't recorded.`,
    unstopped: `It was still running ${back} and wouldn't stop, so it may be running still (process group ${found.pid}). Don't run it again before you've looked.`,
    unknown: `It may still be running: what has its process group's number now (${found.pid}) couldn't be told from something else ${back}, so it was left alone. Don't run it again before you've looked.`,
  }[found.how];
  return { state: "unknown", why };
}

function shellFor(self: string, was: string, hasSandbox: () => boolean): Tool & { reconcile: (input: unknown, op: string) => Promise<Reconciled & { why?: string }> } {
  const called = () => CREW[self]?.name ?? was; // what they're called now (the theme pack can change it)
  return {
    reconcile: (_input, op) => reconcileShell(op),
    def: {
      name: "bash",
      description:
        "Run a shell command and get its output. It runs in the outpost's folder unless you give cwd: use cwd \"links/<name>\" " +
        "(or a folder inside it) to run in a linked project, e.g. its tests or git commands. Simple read-only commands " +
        "(ls, git status, git diff, git log…) run right away. Other commands either run in a sandbox without asking " +
        "(no network; writes only inside that project and your own outputs folder) when the user has turned the sandbox on, " +
        "or wait for the user's approval. Read and search files with read_file, grep and glob (several at once is fine), not cat, find or a loop here: " +
        "they don't wait for approval. Commands stop after " + SHELL_LIMIT + ". Write logs and results you'll want later into your " +
        "outputs folder (or the project), not /tmp: what's there is part of the record of your work, and /tmp isn't. " +
        "In a command, name your outputs folder \"$OUTPUTS\" (e.g. npm test > \"$OUTPUTS/test.log\") and the outpost's folder \"$OUTPOST\": " +
        "both are absolute, so they mean the same folder wherever the command runs, while camp/… would mean a folder inside the project. " +
        "Don't sleep to wait for something running in the background; check on it with a quick command, and say what you're waiting for. " +
        "Never wait here for CI (gh pr checks --watch): watch_checks does that. " +
        (process.platform === "linux" ? "In the sandbox /tmp is each command's own and empty when it starts; write to $TMPDIR what a later command needs. " : "") +
        "To start a dev server or a watcher, use background: true rather than & or nohup: it returns at once with an id, and process_output, " +
        "process_wait, process_input and process_stop work with it from there.",
      input_schema: {
        type: "object",
        properties: {
          command: { type: "string" },
          cwd: { type: "string", description: "Folder to run in: a path such as links/<name> or links/<name>/packages/app. Default: the outpost's folder." },
          unsandboxed: { type: "boolean", description: "Ask the user to run this outside the sandbox (it needs the network or writes elsewhere). Only after a sandboxed try failed for that reason, or when it obviously will (npm install, git push)." },
          background: { type: "boolean", description: `Start it in the background and return at once, with its id and what it printed in its first 2 seconds: for a dev server, a watcher, anything that keeps running. It's handed a free port in $PORT. No ${SHELL_LIMIT} limit (at most 4 hours). It goes through the same sandbox and approval as any command.` },
          listens: { type: "boolean", description: "With background: false when it won't serve on a port (a watcher, a build in watch mode), so it can stay in the sandbox where a server can't. Default true." },
          scope: { type: "string", enum: ["quest", "expedition"], description: "With background: how long it may run. \"quest\" (the default) stops it when your own work here ends; \"expedition\" keeps it until the whole run ends, so a teammate can use it (a server for someone else to check in the browser). Not for a process in your own worktree, which is removed when you finish." },
        },
        required: ["command"],
      },
    },
    run: async ({ command, cwd, unsandboxed, background, scope, listens }, ctx) => {
      const dir = shellDir(cwd, self);
      const where = dir === CAMP_ROOT ? "" : `\n(in ${displayPath(dir)})`;
      const outputs = resolve(CAMP_ROOT, outputsDir(self));
      const env = { OUTPUTS: outputs, OUTPOST: CAMP_ROOT };
      const startDir = shellStartDir(String(command), dir, self);
      if (strayWorkspacePath(String(command), startDir)) {
        return refuse(ctx, `Not run: this command runs in ${displayPath(startDir)}, where camp/agents/… is a folder inside that project, not your workspace. ` +
          `Name your outputs folder "$OUTPUTS" instead (e.g. > "$OUTPUTS/test.log"), or a teammate's as "$OUTPOST/camp/agents/<name>/outputs".`);
      }
      const signal = currentSignal();
      // In the background: refused now if it couldn't start anyway, before anyone is asked.
      const bg = background === true;
      const lasting: ProcScope | undefined = bg && scope === "expedition" ? "expedition" : bg && scope === "quest" ? "quest" : undefined;
      if (bg) {
        if (lasting === "expedition" && currentQuestId() && Object.values(currentWorkspaces()).some((ws) => questTreeOpen(ws.path) && inside(realOf(dir), realOf(ws.path)))) {
          return `Not started: ${displayPath(dir)} is your own ${w("quest")} worktree, which is removed when your work here ends, so what runs there can't outlast it. Start it with scope "quest" instead.`;
        }
        const full = procsFull(currentExpeditionId());
        if (full) return full;
      }
      // Linux: a server can't run in the sandbox, where it would have a network of its own that
      // nothing else reaches, so it asks to run outside it (decision 25), saying why.
      const leaves = sandboxOn() && !unsandboxed && mustLeaveSandbox({ background, listens });
      const noHosts = webOff(); // (the project's Web access, which spawnShell goes by; here for what's said of it)
      const start = (o: { sandbox?: SandboxPlan; env: ShellEnv; hide?: Hidden }): Promise<string> =>
        bg ? startInBackground(String(command), dir, o, self, lasting) : runShell(String(command), { signal, cwd: dir, op: ctx?.opId, ...o });
      // The GitHub account this outpost chose, for gh and git to go as with nothing to type (null when it
      // never chose). Outside the sandbox a command could have asked gh for that token by itself; in it,
      // it couldn't, so there only an owner who let GH_TOKEN through has it given (github.service.ts).
      // Nor is one that only the reviewer cleared: nobody said yes to that command.
      const accountFor = (o: { sandbox?: SandboxPlan; env: ShellEnv; cleared?: boolean }) =>
        o.sandbox && !githubTokenLetThrough() ? null : githubCrewEnv(childEnv(o.env), signal, { cleared: o.cleared && !githubTokenLetThrough() });
      // Looked at right before it starts, however long a card waited: a linked folder that was switched
      // to another branch since this run came to it isn't worked in any more (atwork.service.ts).
      const go = async (o: { sandbox?: SandboxPlan; env: ShellEnv; cleared?: boolean }): Promise<string> => {
        const account = await accountFor(o);
        const places = placesOf(String(command), dir);
        const moved = stopIfMoved(places, called());
        if (moved) return refuse(ctx, moved);
        const as = account ? { ...o, env: { ...o.env, ...account.env }, ...(account.token ? { hide: { value: account.token, kind: TOKEN_KIND } } : {}) } : o;
        const out = await atWorkIn(places, { command: String(command), who: called() }, () => start(as));
        // (No sign-in: said only where it can be why, to a gh or git command that failed, or a cleared script that did over GitHub.)
        return account?.problem && (/\b(gh|git)\b/.test(String(command)) || (o.cleared && /\bgh\b|github/i.test(out))) && /^(Exit code|Couldn't run|\S+ ended at once)/.test(out)
          ? `${out}\n\n[${account.problem} Tell the user if that's why this failed. Don't use another account's sign-in instead.]` : out;
      };
      // Record a linked repository's working tree before the expedition's first command there, so
      // View changes and Undo cover what commands change too (see checkpoints.service.ts).
      await snapshotBeforeShell(dir, linkedDisplayPath, called());
      // And this crew member's outputs folder, wherever the command runs: a spike or a script
      // made there is work the run did too (a gitignored folder no repository's snapshot covers).
      await snapshotFolderBeforeShell(outputs, outputsDir(self), called());
      // Your rules first: a denied command never runs; an "ask" one always waits for you. So does one
      // a rule could be about that can't be read in full (rule.unsure): it is never run as if no rule stood.
      // (They are tried on the scripts the line names as well, read where the line runs: scripts.)
      const ranIn = runsIn(String(command), dir, self);
      const scripts = { folders: [...new Set([ranIn ?? dir, dir, startDir])], vars: { OUTPUTS: outputs, OUTPOST: CAMP_ROOT } };
      const rule = shellRule(String(command), [], scripts);
      if (rule?.verdict === "deny") return refuse(ctx, `Not run: the user's rules don't allow commands like this ("${rule.rule}"). Don't try to get around it with another command; find another way or say what you needed.`);
      // Simple, read-only commands (ls, git status…) run without asking; see shell.service.ts.
      // Commands the user allowed themselves ("Always allow", their allow list) run as approved.
      // ranIn: where the command runs, by the one reading approvals go by (runsIn above). An
      // approval is looked up for that folder, a card's answer is kept for it, git's settings are
      // read there and a run nobody watches gets its sandbox planned for it. null: it can't be
      // told, so only what you allowed for every folder can cover it, and nothing is kept from its card.
      // A leading "cd <folder>" counts as harmless only as that reading's own "cd".
      const kept = ranIn === null ? undefined : approvalFolder(ranIn);
      const cdOk = (to: string) => ranIn !== null && cdTarget(to, dir, self) === ranIn;
      // Nobody may be here: an unattended run, and a call from outside any run, where nothing
      // says (maybeUnattended). What you allowed then runs in the sandbox or not at all.
      const unwatched = maybeUnattended();
      // The sandbox hides the folders sign-ins are kept in, so a command can't work inside one.
      const outOfReach = (at: string): string | null => {
        const hidden = [dir, startDir, at].find((d) => hiddenFolder(d));
        return hidden === undefined ? null : refuse(ctx, `Not run: for safety, commands in the sandbox can't work in ${displayPath(hidden)} (it's in a credential folder, which is hidden from them). Work in a specific project folder instead, or say what you needed there.`);
      };
      // What the sandbox answers with when a command it ran failed: which hosts it was kept from, and how to ask to leave it.
      const inSandbox = async (at = startDir): Promise<string> => {
        const no = outOfReach(at);
        if (no) return no;
        const from = Date.now();
        const out = await go({ sandbox: sandboxPlanFor(at, self), env });
        if (!/^(Exit code|Couldn't run)/.test(out)) return out;
        // (With Web access off nothing went through the proxy, so what it refused meanwhile was another command's.)
        const hosts = noHosts ? [] : refusedSince(from);
        if (OPEN_REFUSED.test(out)) return out + OPEN_HINT;
        return out + (hosts.length ? `\n\n[Ran in the sandbox, where only the user's allowed hosts can be reached. It tried: ${hosts.join(", ")}.]` : "") + (noHosts && NO_NETWORK.test(out) ? offHint() : "") + (envHint(out) || (campMode.unattended ? UNATTENDED_SANDBOX_HINT : SANDBOX_HINT));
      };
      const shortCommand = String(command).split("\n")[0].slice(0, 120);
      const allowed = approvalOf(String(command), { cdOk, folder: kept, sandbox: hasSandbox(), scripts });
      const auto = allowed?.by ?? null;
      // A git command you allowed, in a repository whose hooks the crew can write: it isn't run on
      // that say-so with you here (it would run those files as you, outside the sandbox), and
      // goes on as a command nobody allowed: in the sandbox where that's the level, else a card
      // that says why. With nobody here it runs in the sandbox like the rest, hooks and all.
      const git = allowed?.by === "yours" && !unwatched ? gitIn(String(command)) : "none";
      const hooksWhy = git === "none" ? null : crewWritableHooks(ranIn ?? dir, ranIn === null ? "elsewhere" : git);
      if (allowed?.by === "yours" && !hooksWhy) {
        // With you here it runs as you approved it. With nobody here (a job, a trigger, the
        // watcher) it runs in the sandbox, whatever the approval level and whatever `unsandboxed`
        // says: what you allowed was a command, not whatever a run nobody watches has made of
        // the files it reads. That goes for one you approved for an imported skill too. (On a
        // machine with no sandbox nothing you allowed gets this far in such a run: approvalOf.)
        // (Held to the same: the folder's checks and the camp's own hooks, a new worktree's
        // setup commands and a job's script.)
        // The sandbox is planned for the folder the approval was read for (ranIn, or where it
        // starts when only an every-folder line covers a command whose folder can't be told).
        if (!unwatched) return go({ env });
        if (!mustLeaveSandbox({ background, listens })) {
          const out = await inSandbox(ranIn ?? dir);
          if (/^(Exit code|Couldn't run)/.test(out) && SANDBOX_STOPPED.test(out)) emit({ type: "notice", who: called(), emoji: "🛡️", depth: 1, questId: currentQuestId(), text: `⊘ ${shortCommand} (the sandbox stopped it: nobody is watching this run, so a command you allowed runs in the sandbox)` });
          return out;
        }
        if (campMode.unattended) return refuse(ctx, `Not run: nobody is watching this run, so a command you allowed runs only inside the sandbox, and this one can't. ${LISTEN_WHY} If it doesn't need to serve on a port (a watcher, a build), start it with listens: false.`);
        // (Outside any run, and it can't be in the sandbox: it asks, like one nobody allowed.)
      }
      // The built-in ones are read-only by definition, so where there is a sandbox they run in it
      // with nothing writable: "git diff" in a folder whose git config names a program to run
      // (diff.external, a filter, fsmonitor) can't be used to get out of the sandbox. Git is told
      // not to take its optional locks, since it can't write the index here. With unsandboxed: true
      // the command is treated like any other and waits for the user.
      // Where there is no sandbox (Linux without bubblewrap) they run as they are, and git is given
      // the settings the camp's own git runs under, which switch those programs off. If the
      // repository's config can't be read to do that, the command isn't run.
      if (auto === "builtin" && !hasSandbox()) {
        let safe: ShellEnv = {};
        if (/\bgit\b/.test(String(command))) {
          // (Read where git will run: a folder the line goes to first can be a repository of its own.)
          const gitAt = ranIn ?? dir;
          try { safe = gitSafeExtra(gitAt); }
          catch (e) { return refuse(ctx, `Not run: git's settings in ${displayPath(gitAt)} couldn't be read (${e instanceof Error ? e.message : String(e)}), and there's no sandbox on this machine to run git in without knowing what they'd have it start. Read the files with read_file, grep and glob instead, and say what you needed.`); }
        }
        return start({ env: { ...env, ...safe } });
      }
      if (auto === "builtin" && !unsandboxed) {
        const no = outOfReach(ranIn ?? dir);
        if (no) return no;
        const out = await start({ sandbox: readOnlyPlanFor(dir, self), env: { ...env, GIT_OPTIONAL_LOCKS: "0" } });
        return /^(Exit code|Couldn't run)/.test(out) && SANDBOX_STOPPED.test(out) ? out + READ_ONLY_HINT : out;
      }
      // God mode: everything else runs as it is, without asking. (Your "always ask" rules still ask.)
      if (godOn() && !rule) return go({ env });
      if (sandboxOn() && !unsandboxed && !rule && !leaves) return inSandbox();
      if (campMode.unattended) {
        // One you allowed, on a machine with no sandbox to run it in.
        if (!hasSandbox() && coveredBy(String(command), { cdOk, folder: kept, scripts })?.by === "yours") {
          emit({ type: "notice", who: called(), emoji: "🛡️", depth: 1, questId: currentQuestId(), text: `⊘ ${shortCommand} (not run: nobody is watching this run, so a command you allowed runs only inside the sandbox, and this machine has none)` });
          return refuse(ctx, `Not run: nobody is watching this run, so a command you allowed runs only inside the sandbox, and this machine has none. ${SANDBOX_NEEDS} Report what you would have run, so the user can run it.`);
        }
        return refuse(ctx, "Not run: this run was started by a scheduled job or a trigger, with nobody here to approve that command. " + (leaves ? LISTEN_WHY + " " : "") +
          "Only simple read-only commands (ls, git status, git diff…) run unattended. Report what you would have run.");
      }
      // The reviewer (if you turned it on) may clear a routine command; otherwise it says why you're being asked.
      let note = "";
      if (reviewerOn() && !rule && !hooksWhy) {
        const review = await reviewCommand(String(command), where.replace(/^\n\(in |\)$/g, ""), called());
        if (review.cleared) {
          emit({ type: "notice", who: called(), emoji: "🛡️", depth: 1, questId: currentQuestId(), text: `Reviewer cleared: ${String(command).split("\n")[0].slice(0, 120)} (${review.reason})` });
          return go({ env, cleared: true });
        }
        note = `\n\nReviewer: ${review.reason}`;
      }
      if (rule) note = `\n\n${ruleNote(rule)}`;
      if (leaves) note += `\n\n${LISTEN_WHY}`;
      if (hooksWhy) note += `\n\nYou allowed this command, and it asks all the same: ${hooksWhy}. A git command here asks each time.`;
      // Why an "Always allow" answer to this card can't be kept, when it can't: an approval is kept
      // for the folder a command runs in, and one that would never be honoured isn't kept either.
      const unkept = hooksWhy ? `${hooksWhy}, so a git command here asks each time`
        : ranIn === null ? "an approval is kept for the folder a command runs in, and where this one runs can't be told from its words (a \"cd\" that isn't a plain \"cd <folder> &&\" at its start, or a folder that isn't there). Give the folder as cwd instead" : null;
      // A pattern to offer with "Always allow commands like this" (none for a command one of your rules asks about, one too risky to generalise, or one nothing can be kept for).
      const like = rule || unkept ? null : proposePattern(String(command));
      // "like:<pattern>": the pattern as the user left it. Kept only if it's one a card may keep and
      // it covers this command; otherwise the answer counts as a plain yes, and a notice says why.
      const settle = (answer: string) => {
        if (!answer.toLowerCase().startsWith(LIKE)) return answer;
        const pattern = answer.slice(LIKE.length).trim().replace(/\s+/g, " ");
        const why = rule ? (rule.script ? "a script this command runs names what one of your rules is about, or is too large to check" : rule.said ? "this command names what one of your rules is about inside another program's arguments or code" : rule.unsure ? "part of this command isn't known until it runs, so one of your rules may be about it" : "one of your rules says to always ask about this command") : patternProblem(pattern) ?? (patternCovers(pattern, String(command)) ? null : "it doesn't cover the command it was offered for");
        if (!why) return LIKE + pattern;
        emit({ type: "notice", who: called(), emoji: "🛡️", depth: 1, questId: currentQuestId(), text: `Ran it this once. The pattern "${pattern.slice(0, 120)}" wasn't kept: ${why}.` });
        return "y";
      };
      const said = await ask({ kind: "shell", title: `⚔️  The ${called()} wants to run a shell command${bg ? " in the background" : ""}:`, body: command + where + note, ...(like ? { like } : {}) }, undefined, settle);
      const ok = said.toLowerCase();
      // "always": run it, and stop asking about this exact command. "like:": stop asking about commands the pattern covers.
      // Kept for the folder this command ran in (approvalFolder), and looked up by it: it isn't asked about there again, and is everywhere else.
      const always = ok === "a" || ok === "always" || ok.startsWith(LIKE);
      if (always && (unkept || kept === undefined)) emit({ type: "notice", who: called(), emoji: "🛡️", depth: 1, questId: currentQuestId(), text: `Ran it this once. It wasn't kept: ${unkept}.` });
      else if (kept !== undefined && (ok === "a" || ok === "always")) allowShellCommand(String(command), kept);
      else if (kept !== undefined && ok.startsWith(LIKE)) allowShellPattern(said.slice(LIKE.length), kept);
      else if (ok !== "y") {
        // Nothing ran: the journal has this call as not run, not as one that may have got half-way.
        // (Stop, and the outpost closing, answer a waiting card with a no as well: the run that
        // carries on then asks for the command afresh instead of being told to look for what it did.)
        return refuse(ctx, "The user declined to run this command." + (leaves ? " If it doesn't need to serve on a port (a watcher, a build), start it again with listens: false and it runs in the sandbox." : ""));
      }
      return go({ env });
    },
  };
}
export const bash: Tool = bashFor("artificer");

// Server tools: Anthropic runs them, so there are no handlers here.
// (Web search must be enabled for your org in the Claude Console.)
// The 20260209 versions filter results with code before they reach the model, so they use fewer tokens.
// max_uses counts per model call, and the 20260209 search can fire several queries at once from code,
// so a cap of 5 could be spent in one burst (a shopping question needs more than that).
export const webSearch: Tool = {
  def: { type: "web_search_20260209", name: "web_search", max_uses: 20 },
};

// Fetches pages whose URLs are already in the conversation, e.g. a link the user attached.
export const webFetch: Tool = {
  def: { type: "web_fetch_20260209", name: "web_fetch", max_uses: 15 },
};

// The old shared ledger became the Quartermaster's own memory: see memory.service.ts.
