// Read-only git for the whole crew: status, diff, log, show, and blame, in the camp or a linked
// repository (and the worktree an expedition works in, which links/<name> follows).
//
// Only the Artificer has a shell, so without this the others can read a file as it is now but
// can't tell what a change added: a Scribe writing up a change would have to guess.
//
// It never asks for approval, so it's narrow on purpose:
//   - git runs directly (no shell), only these five subcommands, never a pager or an editor
//   - only the flags on each subcommand's list are taken, written out in full
//     (gitflags.service.ts): git would read "blame --conte=<file>" as --contents and print any file,
//     so abbreviations aren't, and neither is anything that runs programs or reads files outside
//     the repository (--ext-diff, --textconv, --no-index, --output, -O<file>…). The repository's
//     own config can't switch those back on. That config may have been written by a
//     sandboxed command, and this git runs outside the sandbox, so everything in it that names a
//     program is overridden: external diff, textconv, fsmonitor, hooks, clean/smudge filters
//     (see gitSafeEnv in sandbox.service.ts). A config that can't be read to find the filters it
//     names (too large to list, say) gets no status, diff or blame at all, with a line saying why.
//     A submodule's working tree isn't examined, because git
//     would do that by running itself inside the submodule, under the submodule's config.
//   - secret files (.env, keys, credentials…) are left out of every result, by the same names
//     the file tools refuse (utils/secretnames.ts), and can't be named as a path or rev:path,
//     wherever in the argument the path stands (:0:.env, HEAD:./.env)
//   - so is every outpost's camp/, this one's and any other's in the repository
//   - a revision has to be a commit: git prints a file's content given only the content's own id
//     (or a tag on it), and shows a folder given its id with the names from there down, so neither
//     would say it was .env or .ssh/config

import { existsSync, realpathSync, statSync } from "node:fs";
import { join, normalize, relative, resolve } from "node:path";
import { secretPath, SECRETS_UNREAD } from "../utils/secretnames.js";
import { PRIVATE_CAMP_DIRS, PRIVATE_CAMP_FILES } from "../services/outposts/privatecamp.service.js";
import { campPath, type Tool } from "./tools.tool.js";
import { clipOutput } from "../utils/tool-output.js";
import { currentSignal } from "../services/run/context.service.js";
import { gitFilterOverrides, gitSafeEnv } from "../services/run/sandbox.service.js";
import { refusedGitArgs } from "../services/run/gitflags.service.js";
import { runGit } from "../utils/gitrun.js";
import { gitUnread } from "../utils/gitsafe.js";
import { w } from "../services/crew/words.service.js";
import { CAMP, outpostDir } from "../config/paths.js";
import { inside } from "../utils/paths.js";
import { campsIn, MARKS, otherCampOf, otherCamps, otherOutposts } from "../services/outposts/camps.service.js";

export const GIT_SUBCOMMANDS = ["status", "diff", "log", "show", "blame"] as const;
type Sub = (typeof GIT_SUBCOMMANDS)[number];

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 4_000_000;

// Left out of every diff, log, status, and show: the secret names the file tools refuse, and camp/:
// the outpost's own records (agents' memory and sessions, your settings; gitignored, but just in
// case), at the top of the repository and in the folder git runs in.
const EXCLUDES = [...SECRETS_UNREAD, `:(exclude,top,glob,icase)${CAMP}/**`, `:(exclude,top,icase)${CAMP}`, `:(exclude,glob,icase)${CAMP}/**`];

// An outpost's camp/ that was committed and has since gone (or moved) is in the history and nowhere on
// disk, where what's in it would say what it is. So an outpost's private files are left out by name in
// any folder called camp, and refusedPath asks no more of one that isn't there.
// (Functions, not lists: tools.tool.ts loads this file while it is still loading itself.)
const campFiles = () => [...new Set([...PRIVATE_CAMP_FILES, ...MARKS])].map((f) => f.toLowerCase()); // and each one's other forms: .damaged-…, -wal
const campDirs = () => [...PRIVATE_CAMP_DIRS, "agents"]; // agents/: their memory and sessions
const privateInCamps = () => [
  ...campFiles().map((f) => `:(exclude,top,glob,icase)**/${CAMP}/${f}*`),
  ...campDirs().map((d) => `:(exclude,top,glob,icase)**/${CAMP}/${d}/**`),
];
const namesPrivate = (path: string) => {
  const parts = normalize(path).toLowerCase().split("/");
  return parts.some((p, i) => p === CAMP && !!parts[i + 1] && (campDirs().includes(parts[i + 1]) || campFiles().some((f) => parts[i + 1].startsWith(f))));
};
// The folder called camp this path is, or is in, as `from` has it.
const campPart = (from: string, path: string) => {
  const parts = resolve(from, path).split("/"), i = parts.findIndex((p, n) => n >= from.split("/").length && p.toLowerCase() === CAMP);
  return i < 0 ? "" : parts.slice(0, i + 1).join("/");
};

// Where git runs: the folder it's given and the top of the repository, which a path can be told from,
// and the outposts' camps in that repository (campsUnder), refused however the case of one is written.
export type GitPlace = { dir: string; top: string; camps: string[] };

// Pathspec magic that only leaves things out (:!x, :^x, :(exclude,…)x) can name anything. The rest
// (:/x, :(top)x, :(glob)x…) are other ways to write a path, which would have to be read as git does.
const LEAVES_OUT = /^:([!^]|\((?=[^)]*\bexclude\b)[a-z,]*\))/;

// Why a revision, a path or rev:path (or a flag's value that names one) isn't allowed, or null
// when it's fine: it stays inside the repository and away from secrets and every outpost's camp/.
// Which colon the path follows depends on what is before it (:0:path, HEAD^{/a:b}:path), so what
// follows each of them is checked, as well as the whole.
function refusedPath(arg: string, at?: GitPlace): string | null {
  if (arg.includes("\0")) return "An argument can't have a NUL character in it.";
  if (LEAVES_OUT.test(arg)) return null;
  if (/^:[(/]/.test(arg)) return `${arg}: write the path plainly, from the folder in "in" (this form of path isn't available here; :!<path> to leave one out is).`;
  const paths = [arg];
  for (let i = arg.indexOf(":"); i >= 0; i = arg.indexOf(":", i + 1)) paths.push(arg.slice(i + 1));
  for (const path of paths) {
    if (path.startsWith("/") || path.startsWith("~") || /(^|\/)\.\.(\/|$)/.test(path)) return `${arg} points outside the repository.`;
    if (secretPath(path)) return `${arg} looks like a secret (keys, .env, credentials) and is off limits.`;
    if (path && normalize(path).split("/")[0].toLowerCase() === CAMP) return `${arg} is the ${w("camp")}'s private record, not part of the project's history.`;
    for (const from of at ? [at.dir, at.top] : []) {
      const abs = resolve(from, path);
      if (inOwnCamp(abs)) return `${arg} is the ${w("camp")}'s private record, not part of the project's history.`;
      if (otherCampOf(abs) || at!.camps.some((c) => inside(abs.toLowerCase(), c.toLowerCase()))) return `${arg} is another outpost's own records (its keys, settings and conversations) and is off limits.`;
    }
    if (namesPrivate(path)) return `${arg} has the name of an outpost's own records (its keys, settings and conversations) and is off limits.`;
    if (at) {
      const camps = [at.dir, at.top].map((from) => campPart(from, path)).filter(Boolean);
      if (camps.length && !camps.some((c) => existsSync(c))) return `${arg} is in a folder called ${CAMP} that isn't on disk, so whether it was an outpost's own records can't be told, and it's off limits.`;
    }
  }
  return null;
}
const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
const ownCamp = () => real(resolve(outpostDir(), CAMP));
const inOwnCamp = (abs: string) => inside(abs.toLowerCase(), ownCamp().toLowerCase());

// The camps in the repository that aren't at its top, as excludes: every outpost's there is now, and
// whatever else in it is one (campsIn).
function campsUnder(top: string): string[] {
  const camps = otherCamps();
  const all = [ownCamp(), ...otherOutposts(camps).map((d) => real(join(d, CAMP))), ...campsIn(top, camps).map(real)];
  return [...new Set(all)].filter((c) => c !== top && inside(c, top));
}
const campExcludes = (top: string, camps: string[]) => camps.map((c) => `:(exclude,top,icase,literal)${relative(top, c)}`);
// A diff of two folders by rev:path names files from there down, which those excludes don't match,
// so a folder with an outpost's camp somewhere in it can't be compared that way.
function holdsCamp(args: string[], at: GitPlace): string | null {
  for (const arg of args) for (let i = arg.indexOf(":"); i >= 0; i = arg.indexOf(":", i + 1)) {
    const path = arg.slice(i + 1);
    if (!path || path === "." || path === "./") continue;
    if ([at.dir, at.top].some((from) => { const dir = resolve(from, path).toLowerCase(); return dir !== at.top.toLowerCase() && at.camps.some((c) => inside(c.toLowerCase(), dir)); }))
      return `${arg} has an outpost's own records in it. Compare the two commits instead (diff <commit> <commit> -- <path>), which leaves them out.`;
  }
  return null;
}

// Show takes these as "everything they point at", which can be a file's content (a tag on one).
const EVERY_REF = /^--(all|branches|tags|remotes|glob)(=|$)/;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// Why a revision among these arguments isn't allowed: one that names something and isn't a commit
// (a file's content or a folder, by its id or by a tag). What names nothing is left for git to say.
// ask: git's rev-parse, there. When it can't answer, the careful answer: not run.
async function refusedRevision(sub: Sub, args: string[], ask: (rev: string) => Promise<"yes" | "no" | "unknown">): Promise<string | null> {
  if (sub === "status" || sub === "blame") return null; // (blame starts from a commit or not at all; status takes no revision)
  const split = args.indexOf("--");
  const before = split >= 0 ? args.slice(0, split) : args;
  if (sub === "show") { const all = before.find((a) => EVERY_REF.test(a)); if (all) return `show ${all} isn't available here: name the commit to show (log takes ${all}).`; }
  for (const arg of before) {
    if (arg.startsWith("-")) continue;
    for (const piece of arg.split(/\.{2,3}/)) {
      // The revision is what's before the first colon outside braces; HEAD^{tree} is a commit's whole tree.
      const rev = (/^\^?((?:\{[^}]*\}|[^:{])*)/.exec(piece)?.[1] ?? "").replace(/\^\{tree\}$/, "");
      if (!rev || rev === EMPTY_TREE) continue;
      const commit = await ask(`${rev}^{commit}`);
      const something = commit === "no" ? await ask(`${rev}^{object}`) : commit;
      if (something === "unknown") return `Not run: git didn't say what ${arg} is. Try again, or name the commit another way.`;
      if (commit === "no" && something === "yes") return `${arg} isn't a commit but a file's content or a folder, by its id or a tag, so which file it is can't be checked. Name it as <commit>:<path>.`;
    }
  }
  return null;
}

// Why these arguments aren't allowed, or null when they're fine: only the flags on the
// subcommand's list (gitflags.service.ts), written out in full, and paths that stay in bounds.
// at: where git would run, so a path is judged by where it leads too.
export function refusedArgs(sub: Sub, args: string[], at?: GitPlace): string | null {
  return refusedGitArgs(sub, args, (value) => refusedPath(value, at));
}

// The command line for one request: fixed safety settings, the subcommand, its flags, and the
// secret excludes after "--" (blame takes exactly one file, so it gets no excludes).
// camps: the excludes for the camps elsewhere in this repository (campsUnder).
export function gitArgs(dir: string, sub: Sub, args: string[], camps: string[] = []): string[] {
  const safety = [
    "-C", dir, "--no-pager",
    "-c", "core.pager=cat", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-c", "color.ui=false",
    "-c", "core.quotePath=false", // names with accents as they are, so the crew can open them
  ];
  if (sub === "blame") return [...safety, sub, "--no-textconv", ...args];
  // status and diff look at the working tree; "dirty" keeps git from running itself inside each
  // submodule to see whether it has uncommitted changes (a moved submodule commit still shows).
  const fixed = sub === "status" ? ["--ignore-submodules=dirty"] : ["--no-ext-diff", "--no-textconv", ...(sub === "diff" ? ["--ignore-submodules=dirty"] : [])];
  const split = args.indexOf("--");
  const flags = split >= 0 ? args.slice(0, split) : args;
  const paths = split >= 0 ? args.slice(split + 1) : [];
  return [...safety, sub, ...fixed, ...flags, "--", ...paths, ...EXCLUDES, ...privateInCamps(), ...camps];
}

// env: the camp's environment without its secrets, plus the settings that keep the repository's
// own config from running anything (gitSafeEnv).
async function answerOf(argv: string[], signal?: AbortSignal, env: NodeJS.ProcessEnv = gitSafeEnv()): Promise<string> {
  return answerFor(await runGit(argv, { cwd: process.cwd(), env, signal, limitMs: TIMEOUT_MS, maxBuffer: MAX_BYTES }));
}
function answerFor(r: Awaited<ReturnType<typeof runGit>>): string {
  if (r.cut === "start" && /ENOENT/.test(r.err)) return "git isn't installed on this machine.";
  if (r.cut === "stop") return `Not run: the ${w("expedition")} was stopped.`;
  if (r.cut === "time") return `git took longer than ${TIMEOUT_MS / 1000}s and was stopped. Narrow it (a path, -n 20, a revision range).`;
  if (!r.ok) return `git failed: ${r.err.trim()}${r.cut === "size" ? " Narrow it (a path, -n 20, a revision range)." : ""}`;
  return r.out.trim() ? r.out : "(no output)";
}

export function gitFor(self: string): Tool {
  return {
    def: {
      name: "git",
      get description() { return "Read-only git, for seeing what changed: status, diff, log, show, blame. Runs in the outpost's folder, or in a linked repository " +
        `with in: "links/<name>" (the worktree your ${w("expedition")} works in, if it has one). Examples: ` +
        "{subcommand: \"diff\", args: [\"HEAD\"]} (everything uncommitted), {subcommand: \"log\", args: [\"--oneline\", \"-n\", \"10\"]}, " +
        "{subcommand: \"show\", args: [\"--stat\", \"HEAD\"]}, {subcommand: \"diff\", args: [\"main...HEAD\", \"--\", \"src/app.tsx\"]}, " +
        "{subcommand: \"blame\", args: [\"-L\", \"10,40\", \"src/app.tsx\"]}. Paths are relative to the repository. " +
        "It can't change anything, and secret files (.env, keys) are left out."; },
      input_schema: {
        type: "object",
        properties: {
          subcommand: { type: "string", enum: [...GIT_SUBCOMMANDS] },
          args: { type: "array", items: { type: "string" }, description: "Flags, revisions, and paths, one per item." },
          in: { type: "string", description: "The repository: \".\" (the outpost's folder, default) or links/<name>, or a folder inside one." },
        },
        required: ["subcommand"],
      },
    },
    run: async ({ subcommand, args = [], in: where = "." }) => {
      if (!GIT_SUBCOMMANDS.includes(subcommand)) return `Only ${GIT_SUBCOMMANDS.join(", ")} are available (git is read-only here).`;
      if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) return "args must be a list of strings, one flag, revision, or path each.";
      if (args.length > 40) return "That's too many arguments; narrow it down.";
      const why = refusedArgs(subcommand, args);
      if (why) return why;
      const dir = campPath(String(where), "read", self);
      if (!statSync(dir).isDirectory()) return `${where} is a file. Put the repository folder in "in" and the file in args.`;
      if (inOwnCamp(real(dir))) return `${where} is the ${w("camp")}'s private record, not part of the project's history.`;
      // Where the repository's top is: excludes and rev:path are told from there, whichever folder this is.
      const said = await runGit(["-C", dir, "rev-parse", "--show-toplevel"], { cwd: process.cwd(), env: gitSafeEnv(), signal: currentSignal(), limitMs: TIMEOUT_MS, maxBuffer: MAX_BYTES });
      if (said.cut) return answerFor(said);
      const top = said.ok ? real(said.out.replace(/\n$/, "")) : real(dir); // (no repository: git says so itself)
      const camps = campsUnder(top);
      const at = { dir: real(dir), top, camps };
      const badPath = refusedArgs(subcommand, args, at);
      if (badPath) return badPath;
      const heldCamp = subcommand === "diff" ? holdsCamp(args, at) : null;
      if (heldCamp) return heldCamp;
      const badRev = await refusedRevision(subcommand, args, async (rev) => {
        const r = await runGit(["-C", dir, "rev-parse", "--verify", "--quiet", "--end-of-options", rev], { cwd: process.cwd(), env: gitSafeEnv(), signal: currentSignal(), limitMs: TIMEOUT_MS, maxBuffer: MAX_BYTES });
        return r.ok ? "yes" : r.cut ? "unknown" : "no";
      });
      if (badRev) return badRev;
      // status, diff and blame read working files through the repository's clean filters: switch those off.
      const filters = subcommand === "log" || subcommand === "show" ? [] : await gitFilterOverrides(dir);
      // No answer (a config git couldn't list): the filters in it can't be switched off, so git isn't run.
      const unread = gitUnread(filters);
      if (unread !== null) return `Not run: ${unread} log and show read no working files and still work here.`;
      return clipOutput(await answerOf(gitArgs(dir, subcommand as Sub, args, campExcludes(top, camps)), currentSignal(), gitSafeEnv(filters)));
    },
  };
}
