// Linked folders: let the crew read (or, if you allow it, edit) a folder where it lives on your
// disk, without uploading it. Agents see each link as links/<name>/… and use the usual file tools.
// Links are stored in camp/links.json (local to you).
//
// Safety:
//  - System and credential folders can't be linked (/, your home folder itself, ~/.ssh, ~/Library…).
//  - Read-only unless linked with "write" access.
//  - Inside a link, secret files (.env*, private keys, .netrc…) stay off limits, and symlinks
//    can't lead outside the linked folder, or to a secret or git's own data inside it.
//  - If a link contains this camp, paths into the camp still follow the camp's own rules
//    (so a link can't be used to read .env or another agent's memory).

import { existsSync, readFileSync, realpathSync, statSync, readdirSync, lstatSync, readlinkSync } from "node:fs";
import { changingFile, readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { canon, unlinkable } from "../../utils/platform.js";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { currentWorkspaces, inScope, leftOutHere } from "../run/context.service.js";
import { guidanceBlock, repoGuidance } from "./guidance.service.js";
import { a, w as word } from "../crew/words.service.js";
import { inside } from "../../utils/paths.js";
import { secretPath } from "../../utils/secretnames.js";
import { otherCampOf } from "../outposts/camps.service.js";
import { campFile } from "../../config/paths.js";
import type { LinkHook, RepoHooks } from "../run/hooks.service.js";
import type { ClaudeHooks } from "../run/claudehooks.service.js";

export const LINKS_PATH = campFile("links.json");
export type LinkAccess = "read" | "write";
// verify: commands you want run automatically after a quest changes files here (typecheck, tests…).
// setup: commands run once in each new worktree the camp creates for this repository (npm ci…).
// campMade: the camp started this project itself (start_project, see newproject.service.ts). With no checks
// set, the likely ones found there run after a change when they'd run without asking (verify.service.ts).
// hooks: commands run on the crew's tool calls here: before a tool runs, after an edit (hooks.service.ts).
// trustedClaudeHooks / claudeHooks: the same, for the Claude Code hooks in its .claude/settings.json
// and settings.local.json (claudehooks.service.ts).
// trustedHooks: the sha256 of the repository's own .outpost/hooks.json when you trusted it. Its hooks
// run only while the file still has that hash (hooks.service.ts).
// repoHooks: what that file says and whether it's trusted, worked out for the page's state
// (campstate.service.ts); never saved.
export type Link = { name: string; path: string; access: LinkAccess; added: string; files?: number; verify?: string[]; setup?: string[]; hooks?: LinkHook[]; trustedHooks?: string; repoHooks?: RepoHooks | null; trustedClaudeHooks?: string; claudeHooks?: ClaudeHooks | null; lsp?: LinkLsp; lspFound?: LspFound; caughtUp?: LinkLastCaughtUp; campMade?: boolean };
// lsp: whether edits here are checked by the folder's language servers (code/lsp.service.ts), and
// whether those may run where there's no sandbox; without it the default holds (lspDecide).
// lspFound: the servers found, and whether they're on here by default (state only).
// caughtUp: the folder's last catch-up with its remote (jobs/nightcatchup.service.ts), absent when it has
// had none as it's linked now (state only). uncompared: why the branch it was on was compared with nothing
// (linkcatchup.service.ts), absent when it was compared, and in a record kept before this was.
export type LinkLastCaughtUp = { at: string; by: "night" | "you"; ok: boolean; branch: string; moved: number; left: boolean; said: string[]; uncompared?: "remote" | "detached" | "upstream" | "own" };
export type LinkLsp = { on: boolean; withoutSandbox?: boolean };
export type LspFound = { onByDefault: boolean; typescript: string | null; python: string | null; go: string | null; rust: string | null; sandbox: boolean };

// Where links/<name>/ points for the expedition that's running: its own worktree if it has one,
// else the folder that was linked.
export function linkRoot(link: Link): string {
  return currentWorkspaces()[link.name]?.path ?? link.path;
}

const HOME = homedir();
// (What can never be linked, on each system: a whole disk, your whole home folder, system folders
// and credential stores. See unlinkable in platform.ts.)

export { inside }; // (newproject and tools take it from here)

// A links file that can't be opened: the links as they were last read here, else none (the crew then
// reaches no linked folder). JSON, since whoever loads them may change what they get.
let lastRead: { camp: string; links: string } | null = null;
export function loadLinks(): Link[] {
  let opened = true;
  const links = readJsonOr(LINKS_PATH, [], () => { opened = false; return lastRead?.camp === process.cwd() ? JSON.parse(lastRead.links) : []; }) as Link[];
  if (opened) lastRead = { camp: process.cwd(), links: JSON.stringify(links) };
  return links;
}

function saveLinks(links: Link[]) {
  writeJsonAtomic(LINKS_PATH, links);
}

export const findLink = (name: string) => loadLinks().find((l) => l.name === name);

export function setLinkCommands(name: string, field: "verify" | "setup", commands: string[]): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const link = links.find((l) => l.name === name);
    if (!link) return false;
    const clean = cleanCommands(commands);
    if (clean.length) link[field] = clean; else delete link[field];
    saveLinks(links);
    return true;
  });
}
// What is kept of a list of commands: one line each, at most eight.
export const cleanCommands = (commands: unknown[]): string[] => commands.map((c) => String(c).trim()).filter((c) => c && !c.includes("\n")).slice(0, 8);
export function markCampMade(name: string): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const link = links.find((l) => l.name === name);
    if (!link) return false;
    if (!link.campMade) { link.campMade = true; saveLinks(links); }
    return true;
  });
}
export const setLinkVerify = (name: string, commands: string[]) => setLinkCommands(name, "verify", commands);
export const setLinkSetup = (name: string, commands: string[]) => setLinkCommands(name, "setup", commands);
// (Hooks as cleanHooks in hooks.service.ts leaves them.)
export function setLinkHooks(name: string, hooks: LinkHook[]): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const link = links.find((l) => l.name === name);
    if (!link) return false;
    if (hooks.length) link.hooks = hooks; else delete link.hooks;
    saveLinks(links);
    return true;
  });
}
// Turns the language servers' errors after an edit on or off, kept either way so it wins over the
// default, and whether they may run without the sandbox.
export function setLinkLsp(name: string, lsp: LinkLsp): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const link = links.find((l) => l.name === name);
    if (!link) return false;
    link.lsp = lsp.on ? { on: true, ...(lsp.withoutSandbox ? { withoutSandbox: true } : {}) } : { on: false };
    saveLinks(links);
    return true;
  });
}
// Trusts the repository's .outpost/hooks.json as it is now (its sha256), or stops trusting it (null).
// from "claude": the hooks in its .claude/settings.json and settings.local.json instead (claudehooks.service.ts).
export function setTrustedHooks(name: string, sha256: string | null, from: "outpost" | "claude" = "outpost"): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const link = links.find((l) => l.name === name);
    if (!link) return false;
    const key = from === "claude" ? "trustedClaudeHooks" : "trustedHooks";
    if (sha256) link[key] = sha256; else delete link[key];
    saveLinks(links);
    return true;
  });
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "folder";
}

// Count files (skipping the usual heavy folders), stopping early on huge trees.
export function countFiles(root: string, cap = 50_000): number {
  let n = 0;
  const stack = [root];
  while (stack.length && n < cap) {
    const d = stack.pop()!;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      if (e.isDirectory()) stack.push(join(d, e.name));
      else if (e.isFile()) n++;
    }
  }
  return n;
}

// Link a folder. Returns the link (an existing one for the same folder is reused and updated).
// A bench run (bench.service.ts) is in a throwaway container, where the task's folder is often the
// home folder (/root). There, and only there, these may be linked too; credential folders still can't.
const benchLinkable = (real: string) => [canon(HOME), "/root"].includes(real);
export function addLink(rawPath: string, access: LinkAccess = "read", campRoot = process.cwd(), opts: { bench?: boolean } = {}): Link {
  const expanded = rawPath.trim().replace(/^['"]|['"]$/g, "").replace(/^~(?=$|[\\/])/, HOME);
  if (!isAbsolute(expanded)) throw new Error("Use the folder's full path, e.g. /Users/you/Projects/site (in Finder: right-click, hold Option, Copy as Pathname).");
  if (!existsSync(expanded)) throw new Error(`There's no folder at ${expanded}.`);
  const real = canon(expanded); // (the real path, so it matches what git says)
  if (!statSync(real).isDirectory()) throw new Error(`${expanded} is a file, not a folder. Attach files with Files… instead.`);
  if (!(opts.bench && benchLinkable(real)) && unlinkable(real, canon(HOME))) {
    throw new Error(`For safety, ${real} can't be linked (system, home, or credential folder). Link a specific project folder instead.`);
  }
  if (inside(real, canon(campRoot))) throw new Error("That folder is already inside the outpost's folder; reference it with @path instead.");

  const files = countFiles(real); // (a walk of up to 50,000 files: before the lock, not under it)
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    const existing = links.find((l) => l.path === real);
    if (existing) {
      existing.access = access;
      existing.files = files;
      saveLinks(links);
      return existing;
    }
    let name = slug(basename(real));
    for (let i = 2; links.some((l) => l.name === name); i++) name = `${slug(basename(real))}-${i}`;
    const link: Link = { name, path: real, access, added: new Date().toISOString(), files };
    saveLinks([...links, link]);
    return link;
  });
}

export function removeLink(name: string): boolean {
  return changingFile(LINKS_PATH, () => {
    const links = loadLinks();
    if (!links.some((l) => l.name === name)) return false;
    saveLinks(links.filter((l) => l.name !== name));
    return true;
  });
}

// Map links/<name>/… (or an absolute path inside a linked folder) to a real path, enforcing the
// rules above. Returns undefined when the path isn't about a link at all.
export function resolveLinked(path: string, mode: "read" | "write"): string | undefined {
  const parts = path.replace(/^\.\//, "").split(/[\\/]+/);
  let link: Link | undefined;
  let abs: string;
  if (parts[0] === "links" && parts.length >= 1 && !isAbsolute(path)) {
    if (!parts[1]) throw new Error(`Linked folders: ${loadLinks().map((l) => `links/${l.name}`).join(", ") || "none yet"}.`);
    link = findLink(parts[1]);
    if (!link) throw new Error(`No linked folder named "${parts[1]}". Linked: ${loadLinks().filter((l) => inScope(l.name)).map((l) => l.name).join(", ") || "none"}.`);
    // A conversation only reaches the folders of its own project (plus any the user attached).
    if (!inScope(link.name) && leftOutHere().includes(link.name)) throw new Error(`links/${link.name}/ isn't part of this conversation: the user left it out. Work without it; if the request can't be done otherwise, tell the user, who can bring it back.`);
    if (!inScope(link.name)) throw new Error(`links/${link.name}/ isn't part of this conversation: it belongs to another project. If you need it, tell the user; they can attach it or move this conversation to that project.`);
    abs = resolve(linkRoot(link), ...parts.slice(2));
  } else if (isAbsolute(path)) {
    link = loadLinks().find((l) => inScope(l.name) && inside(resolve(path), linkRoot(l)));
    if (!link) return undefined;
    abs = resolve(path);
  } else {
    return undefined;
  }
  const root = linkRoot(link);
  if (!inside(abs, root)) throw new Error(`That path leaves links/${link.name}.`);
  const within = relative(root, abs).split(sep).filter(Boolean);
  // (What is there says whether the last name is a folder's: pkg/kubeconfig/ is code, a file called kubeconfig isn't.)
  const secret = (parts: string[], at: string) => secretPath(parts.join("/")) && (!isFolder(at) || secretPath(`${parts.join("/")}/`));
  if (secret(within, abs)) throw new Error(`${path} looks like a secret (keys, .env, credentials) and is off limits.`);
  const theirs = (p: string) => { if (otherCampOf(p)) throw new Error(`${path} is another outpost's own records (its keys, settings and conversations) and is off limits, for reading and for writing.`); };
  theirs(abs);
  // Symlinks can't lead out of the linked folder, and where one leads inside it, the place it
  // really points to has to pass the same rules as the name it was reached by (so a link called
  // "notes" can't stand in for .env or .git/config).
  const realRoot = realpathSync.native(root);
  const real = realTarget(abs);
  if (!inside(real, realRoot)) throw new Error(`${path} points outside links/${link.name}.`);
  const realWithin = relative(realRoot, real).split(sep).filter(Boolean);
  if (secret(realWithin, real)) throw new Error(`${path} is a symlink to a secret (keys, .env, credentials) and is off limits.`);
  theirs(real);
  if (mode === "write" && link.access !== "write") throw new Error(`links/${link.name} is linked read-only. Re-link it with edit access to change files there.`);
  // A repository's own git data (its config and hooks can run programs) is never written by file
  // tools, even in a folder linked with edit access. This includes a worktree's .git file.
  if (mode === "write" && (within.includes(".git") || realWithin.includes(".git"))) throw new Error(`${path} is git's own data, which file tools don't change. Git changes go through your Commit button.`);
  // Nor the repository's own Outpost settings (.outpost/hooks.json: commands the camp runs once you
  // trust them), so the crew can't write what runs next. Changing them is the user's to do, by hand.
  if (mode === "write" && (within.includes(".outpost") || realWithin.includes(".outpost"))) throw new Error(`${path} is the repository's own Outpost settings (.outpost/), which file tools don't change. If it needs changing, say what to change and the user will do it.`);
  if (mode === "write" && (isClaudeSettings(within) || isClaudeSettings(realWithin))) throw new Error(`${path} is the repository's Claude Code settings, whose hooks the ${word("camp")} runs once you trust them, so file tools don't change it. If it needs changing, say what to change and the user will do it.`);
  if (mode === "write" && isSymlink(abs)) throw new Error(`${path} is a symlink. File tools don't write through symlinks: write to the file it points to, by its own path.`);
  return abs;
}

// Whether a path, as its segments, is a repository's Claude Code settings (.claude/settings.json or
// settings.local.json, at any depth, in any case): their hooks run once you trust them
// (claudehooks.service.ts), so the crew's file tools don't write them.
export const isClaudeSettings = (parts: string[]) => {
  const n = parts.length;
  return n >= 2 && parts[n - 2].toLowerCase() === ".claude" && /^settings(\.local)?\.json$/i.test(parts[n - 1]);
};

const isFolder = (abs: string) => { try { return statSync(abs).isDirectory(); } catch { return false; } };
export const isSymlink = (abs: string) => { try { return lstatSync(abs).isSymbolicLink(); } catch { return false; } };

// Where a path really leads once every symlink on the way is followed, including a path whose
// last parts don't exist yet (a file about to be written). It looks with lstat, so a symlink
// whose target is missing still counts as being there: writing "through" it would create the
// target, wherever that is, so it's followed by hand rather than taken for a new plain file.
// (The system's own realpath is used because, on a disk that ignores case, it also gives a name
// the way it's really spelled: "CAMP/Settings.json" comes back as camp/settings.json.)
export function realTarget(abs: string, hops = 0): string {
  if (hops > 40) throw new Error(`${abs} goes through too many symlinks.`);
  const rest: string[] = [];
  let probe = abs;
  for (;;) {
    try { lstatSync(probe); break; } catch { /* not there: look at its parent */ }
    const up = dirname(probe);
    if (up === probe) break;
    rest.unshift(basename(probe));
    probe = up;
  }
  let real: string;
  try { real = realpathSync.native(probe); } catch {
    // A symlink that points at nothing (or at another one that does).
    let target: string;
    try { target = readlinkSync(probe); } catch { throw new Error(`${abs} can't be followed to a real place on disk.`); }
    real = realTarget(resolve(realTarget(dirname(probe), hops + 1), target), hops + 1);
  }
  return rest.length ? join(real, ...rest) : real;
}

// How agents and the dashboard should see a real path: links/<name>/… for linked folders.
// An expedition's own worktree comes first (it can sit inside the folder that was linked).
export function linkedDisplayPath(abs: string): string | undefined {
  const links = loadLinks();
  const link = links.find((l) => currentWorkspaces()[l.name] && inside(abs, linkRoot(l))) ?? links.find((l) => inside(abs, linkRoot(l)));
  if (!link) return undefined;
  const rest = relative(linkRoot(link), abs).split(sep).join("/");
  return rest ? `links/${link.name}/${rest}` : `links/${link.name}`;
}

// For prompts: what's linked, so agents know where to look. The same from one task to the next
// (the steady part of the prompt, which is cached across tasks): which worktree and branch this
// expedition works on is in worktreeBlock, with what moves.
export function linksBlock(): string {
  const links = loadLinks().filter((l) => inScope(l.name));
  if (!links.length) return "";
  return (
    "## Linked folders (on the user's disk; browse with list_dir, glob, grep, read_file; run commands there with bash's cwd)\n" +
    links.map((l) =>
      `- links/${l.name}/ (${l.access === "write" ? "you may edit files here" : "read-only"}${l.files != null ? `, ~${l.files} files` : ""})` +
        (l.verify?.length ? `. After ${a("quest")} changes files here, the ${word("camp")} runs: ${l.verify.join(" ; ")}.` : "")
    ).join("\n")
  );
}

// For prompts: the linked folders this expedition works on in a worktree of its own, on which branch.
// Each run or quest has its own branch, so this goes with the part of the prompt that moves.
export function worktreeBlock(): string {
  const ws = currentWorkspaces();
  const links = loadLinks().filter((l) => inScope(l.name) && ws[l.name]);
  if (!links.length) return "";
  return (
    `## Worktrees for this ${word("expedition")}\n` +
    links.map((l) => {
      const w = ws[l.name];
      return `- links/${l.name}/ is ${w.created ? "a new" : "an existing"} git worktree on branch ${w.branch}: your changes stay on that branch, apart from the user's own checkout.` +
        (w.created ? (l.setup?.length ? ` The ${word("camp")} ran this folder's setup in it before you started (${l.setup.join(" ; ")}); its result is in your prompt.` : " A new worktree has no installed dependencies yet (no node_modules), so tests may need an install first: say so rather than assume.") : "");
    }).join("\n")
  );
}

// ---------- Project instructions ----------
// A repo's own guidance for agents (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md at its
// top level) is loaded into every prompt, for the camp folder and each linked folder, so
// conventions don't have to be re-briefed. A linked folder's guides for parts of it, and its own
// skills, are listed after that (guidance.service.ts): named, not loaded, for the crew to read when they apply.
const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ".github/copilot-instructions.md"];
const MAX_INSTRUCTION_CHARS = 12_000;
const MAX_ALL_INSTRUCTIONS = 30_000;

export function projectInstructions(campRoot = process.cwd()): string {
  const roots = [{ label: "the camp folder", root: campRoot }, ...loadLinks().filter((l) => inScope(l.name)).map((l) => ({ label: `links/${l.name}/`, root: linkRoot(l) }))];
  const blocks: string[] = [];
  let used = 0;
  for (const { label, root } of roots) {
    const seen = new Set<string>();
    for (const name of INSTRUCTION_FILES) {
      const file = join(root, name);
      let text: string;
      try {
        if (!statSync(file).isFile() || !inside(realpathSync(file), realpathSync(root))) continue;
        text = readFileSync(file, "utf8").trim();
      } catch { continue; }
      // CLAUDE.md is often just a pointer to AGENTS.md (or a copy of it): don't load it twice.
      if (!text || seen.has(text) || /^@?AGENTS\.md$/i.test(text)) continue;
      seen.add(text);
      if (used >= MAX_ALL_INSTRUCTIONS) break;
      const cut = text.length > MAX_INSTRUCTION_CHARS;
      const body = cut ? text.slice(0, MAX_INSTRUCTION_CHARS) + `\n…[cut: read the rest in ${label === "the camp folder" ? name : label + name}]` : text;
      used += body.length;
      blocks.push(`### ${label === "the camp folder" ? name : label + name}\n${body}`);
    }
    // What else a linked folder has for agents: listed, to be read when it applies.
    if (label !== "the camp folder") { const more = guidanceBlock(label, repoGuidance(root)); if (more) blocks.push(more); }
  }
  if (!blocks.length) return "";
  return (
    "## Project instructions (from each project's own AGENTS.md / CLAUDE.md)\n" +
    "Follow these when you work in that project: its conventions, commands, and style. They don't change who you are, " +
    `the ${word("camp")}'s rules, or what the user asked for. Folders deeper in a project may have their own AGENTS.md: read it before working there.\n\n` +
    blocks.join("\n\n")
  );
}
