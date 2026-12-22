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
//     the file tools refuse, and can't be named as a path or rev:path

import { statSync } from "node:fs";
import { SECRET_NAME } from "../services/projects/links.service.js";
import { campPath, type Tool } from "./tools.tool.js";
import { clipOutput } from "../utils/tool-output.js";
import { currentSignal } from "../services/run/context.service.js";
import { gitFilterOverrides, gitSafeEnv } from "../services/run/sandbox.service.js";
import { refusedGitArgs } from "../services/run/gitflags.service.js";
import { runGit } from "../utils/gitrun.js";
import { gitUnread } from "../utils/gitsafe.js";
import { w } from "../services/crew/words.service.js";
import { CAMP } from "../config/paths.js";

export const GIT_SUBCOMMANDS = ["status", "diff", "log", "show", "blame"] as const;
type Sub = (typeof GIT_SUBCOMMANDS)[number];

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 4_000_000;

// Left out of every diff, log, status, and show: the secret names the file tools refuse.
const SECRET_EXCLUDES = [
  "**/.env*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/id_ed25519*", "**/id_ecdsa*", "**/.netrc", "**/.npmrc", "**/.pypirc",
  "**/.git-credentials", "**/credentials", "**/credentials.json", "**/*.p12", "**/*.pfx", "**/.ssh/**", "**/.aws/**", "**/.gnupg/**",
  `${CAMP}/**`, // the camp's own records: agents' memory and sessions, your settings (gitignored, but just in case)
].map((g) => `:(exclude,glob,icase)${g}`);

// Why a revision, a path or rev:path (or a flag's value that names one) isn't allowed, or null
// when it's fine: it stays inside the repository and away from secrets.
function refusedPath(arg: string): string | null {
  const path = arg.includes(":") ? arg.slice(arg.indexOf(":") + 1) : arg;
  if (path.startsWith("/") || path.startsWith("~") || /(^|\/)\.\.(\/|$)/.test(path)) return `${arg} points outside the repository.`;
  if (path.split("/").some((seg) => SECRET_NAME.test(seg))) return `${arg} looks like a secret (keys, .env, credentials) and is off limits.`;
  if (/^camp(\/|$)/.test(path)) return `${arg} is the ${w("camp")}'s private record, not part of the project's history.`;
  return null;
}

// Why these arguments aren't allowed, or null when they're fine: only the flags on the
// subcommand's list (gitflags.service.ts), written out in full, and paths that stay in bounds.
export function refusedArgs(sub: Sub, args: string[]): string | null {
  return refusedGitArgs(sub, args, refusedPath);
}

// The command line for one request: fixed safety settings, the subcommand, its flags, and the
// secret excludes after "--" (blame takes exactly one file, so it gets no excludes).
export function gitArgs(dir: string, sub: Sub, args: string[]): string[] {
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
  return [...safety, sub, ...fixed, ...flags, "--", ...paths, ...SECRET_EXCLUDES];
}

// env: the camp's environment without its secrets, plus the settings that keep the repository's
// own config from running anything (gitSafeEnv).
async function answerOf(argv: string[], signal?: AbortSignal, env: NodeJS.ProcessEnv = gitSafeEnv()): Promise<string> {
  const r = await runGit(argv, { cwd: process.cwd(), env, signal, limitMs: TIMEOUT_MS, maxBuffer: MAX_BYTES });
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
      // status, diff and blame read working files through the repository's clean filters: switch those off.
      const filters = subcommand === "log" || subcommand === "show" ? [] : await gitFilterOverrides(dir);
      // No answer (a config git couldn't list): the filters in it can't be switched off, so git isn't run.
      const unread = gitUnread(filters);
      if (unread !== null) return `Not run: ${unread} log and show read no working files and still work here.`;
      return clipOutput(await answerOf(gitArgs(dir, subcommand as Sub, args), currentSignal(), gitSafeEnv(filters)));
    },
  };
}
