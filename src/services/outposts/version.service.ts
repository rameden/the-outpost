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
import { gitEnvFor, gitRepoSettingsSync, gitSafeEnv } from "../run/sandbox.service.js";
import { gitNeedsOverrides } from "../../utils/gitsafe.js";
import { runGit } from "../../utils/gitrun.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_ROOT } from "../../config/paths.js";

export type AppVersion = {
  commit?: string;   // the first 12 characters of HEAD
  dirty?: string;    // set when tracked files differ from that commit: a short hash of the difference
  version?: string;  // package.json's version, for a copy that isn't a git checkout
};

// Git is asked in two ways: while the caller waits, for the first answer only, and in the
// background after that (appVersion below). Both give what git printed, or null when it failed or
// ran out of time.
const LIMIT_MS = 4_000, MAX_BUFFER = 64_000_000;
const gitNow = (root: string, args: string[]): string | null => {
  try {
    const env = gitSafeEnv(gitNeedsOverrides(args) ? gitRepoSettingsSync(root) : []);
    return execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: LIMIT_MS, maxBuffer: MAX_BUFFER, stdio: ["ignore", "pipe", "ignore"], env });
  } catch { return null; }
};
const gitLater = async (root: string, args: string[]): Promise<string | null> => {
  try {
    const r = await runGit(args, { cwd: root, env: await gitEnvFor(root, args), limitMs: LIMIT_MS, maxBuffer: MAX_BUFFER });
    return r.ok ? r.out : null;
  } catch { return null; }
};
type Asks = { now: typeof gitNow; later: typeof gitLater };
let asks: Asks = { now: gitNow, later: gitLater };
// A test puts its own git in for either way (null: the real ones again).
export function useVersionGitForTests(g: Partial<Asks> | null) { asks = { now: gitNow, later: gitLater, ...g }; }

// Set by a build that ships without its .git folder (and by tests, so they don't depend on the checkout).
const fixed = (): AppVersion | null => { const commit = process.env.OUTPOST_COMMIT?.trim(); return commit ? { commit } : null; };
const packageVersion = (root: string): string | undefined => {
  try { return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version; } catch { return undefined; /* no package.json: no version */ }
};
const HEAD = ["rev-parse", "--short=12", "HEAD"];
// Edits to tracked files only: a new untracked file (notes, a scratch script) isn't the app changing.
const DIFF = ["diff", "HEAD", "--no-ext-diff"];
const made = (head: string, diff: string | null, version: string | undefined): AppVersion => {
  const dirty = diff ? createHash("sha1").update(diff).digest("hex").slice(0, 6) : undefined;
  return { commit: head, ...(dirty ? { dirty } : {}), ...(version ? { version } : {}) };
};

function read(): AppVersion {
  const set = fixed();
  if (set) return set;
  const root = CODE_ROOT, version = packageVersion(root);
  const head = asks.now(root, HEAD)?.trim();
  if (!head) return version ? { version } : {};
  return made(head, asks.now(root, DIFF), version);
}

// The same without anyone waiting. Null when git didn't say (it failed, or was ended at its limit):
// that's no answer, so the one already kept stays.
async function readLater(): Promise<AppVersion | null> {
  const set = fixed();
  if (set) return set;
  const root = CODE_ROOT;
  const head = (await asks.later(root, HEAD))?.trim();
  if (!head) return null;
  const diff = await asks.later(root, DIFF);
  return diff === null ? null : made(head, diff, packageVersion(root));
}

// The code can change under a running camp (the dev server reloads as you edit), so the answer is
// kept for a minute, not for the life of the process. Git takes a moment, and everything else the
// server does would wait with the caller, so only the very first answer is read while the caller
// waits (a run's records are stamped with it, so there has to be one). After that a call gets the
// kept answer at once, and one past its minute starts a read in the background: one at a time,
// which replaces the kept answer when git has said, and otherwise leaves it for another minute. So
// the first record after a quiet spell can carry the build from before it.
const FRESH_MS = 60_000;
let cached: { at: number; v: AppVersion } | null = null;
let reading: object | null = null; // the background read under way
export function appVersion(now = Date.now()): AppVersion {
  if (!cached) cached = { at: now, v: read() };
  else if (now - cached.at > FRESH_MS && !reading) {
    const mine = reading = {};
    void readLater().catch(() => null).then((v) => {
      if (reading !== mine) return; // (forgotten meanwhile: its answer is nobody's)
      reading = null;
      cached = { at: now, v: v ?? cached!.v };
    });
  }
  return cached.v;
}

// One short string for a record: "3f2a9c1d0b7e", "3f2a9c1d0b7e+a41c07" with uncommitted edits (the
// part after the + changes when the edits do), or the package version where there's no git.
export function appCommit(now = Date.now()): string | undefined {
  const v = appVersion(now);
  if (v.commit) return v.dirty ? `${v.commit}+${v.dirty}` : v.commit;
  return v.version ? `v${v.version}` : undefined;
}

export function forgetVersionForTests() { cached = null; reading = null; }
