// Which build of the app is running: the git commit of its code, and whether that code has edits
// that aren't committed yet. Every run's record carries it (quest log, session, trace, errors), so
// a change in how runs go can be put beside the change in the code that came with it.
//
// It's read from where the code lives, not from the outpost's folder: an outpost in ~/Outposts
// runs this checkout's code from a folder of its own.
//
// No imports from the rest of the camp (config/paths.ts imports nothing), so anything can use it
// without import cycles.

import { execFileSync } from "node:child_process";
import { gitRepoSettingsSync, gitSafeEnv } from "../run/sandbox.service.js";
import { gitNeedsOverrides } from "../../utils/gitsafe.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_ROOT } from "../../config/paths.js";

export type AppVersion = {
  commit?: string;   // the first 12 characters of HEAD
  dirty?: string;    // set when tracked files differ from that commit: a short hash of the difference
  version?: string;  // package.json's version, for a copy that isn't a git checkout
};

const git = (root: string, args: string[]): string | null => {
  try {
    const env = gitSafeEnv(gitNeedsOverrides(args) ? gitRepoSettingsSync(root) : []);
    return execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 4_000, maxBuffer: 64_000_000, stdio: ["ignore", "pipe", "ignore"], env });
  } catch { return null; }
};

function read(): AppVersion {
  // Set by a build that ships without its .git folder (and by tests, so they don't depend on the checkout).
  const fixed = process.env.OUTPOST_COMMIT?.trim();
  if (fixed) return { commit: fixed };
  const root = CODE_ROOT;
  let version: string | undefined;
  try { version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version; } catch { /* no package.json: no version */ }
  const head = git(root, ["rev-parse", "--short=12", "HEAD"])?.trim();
  if (!head) return version ? { version } : {};
  // Edits to tracked files only: a new untracked file (notes, a scratch script) isn't the app changing.
  const diff = git(root, ["diff", "HEAD", "--no-ext-diff"]);
  const dirty = diff ? createHash("sha1").update(diff).digest("hex").slice(0, 6) : undefined;
  return { commit: head, ...(dirty ? { dirty } : {}), ...(version ? { version } : {}) };
}

// The code can change under a running camp (the dev server reloads as you edit), so the answer is
// kept for a minute, not for the life of the process.
const FRESH_MS = 60_000;
let cached: { at: number; v: AppVersion } | null = null;
export function appVersion(now = Date.now()): AppVersion {
  if (!cached || now - cached.at > FRESH_MS) cached = { at: now, v: read() };
  return cached.v;
}

// One short string for a record: "3f2a9c1d0b7e", "3f2a9c1d0b7e+a41c07" with uncommitted edits (the
// part after the + changes when the edits do), or the package version where there's no git.
export function appCommit(now = Date.now()): string | undefined {
  const v = appVersion(now);
  if (v.commit) return v.dirty ? `${v.commit}+${v.dirty}` : v.commit;
  return v.version ? `v${v.version}` : undefined;
}

export function forgetVersionForTests() { cached = null; }
