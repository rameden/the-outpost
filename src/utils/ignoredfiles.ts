// The files a worktree holds that git ignores and that would be lost with it: a .env.local, a
// database, notes kept out of the repository. No commit takes them, and `git worktree remove`
// deletes them without a word (even without --force: it stops only for files it doesn't ignore).
// So whoever removes a worktree asks here first, and leaves it where it is, naming them, when
// there are any (questtrees, repos and housekeeping).
//
// A worktree starts with none, so every ignored file in one was made there. Left out are the ones
// nobody would miss:
// - what an install, a build, a test run or a tool's cache put there, by the names those go by. A
//   worktree isn't kept for its node_modules. Only names that mean the same everywhere are on the
//   list: under one that could be anything (out, bin, tmp, logs, data) the worktree stays, since
//   one kept too many costs disk, and one removed too many costs work;
// - a file the folder it was cut from has too, the same byte for byte (an .env.local copied in);
// - a link: what it points at isn't in it.
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const MADE_AGAIN = new Set([
  // Dependencies
  "node_modules", "bower_components", ".pnpm-store", ".yarn", ".venv", "venv", "vendor", "Pods", ".bundle", ".gradle", ".terraform", ".dart_tool", ".eggs",
  // Builds
  "dist", "build", "_build", "target", ".next", ".nuxt", ".output", ".svelte-kit", ".angular", ".expo", "storybook-static", "DerivedData",
  // Tests and caches
  "coverage", "htmlcov", ".nyc_output", "test-results", "playwright-report", ".cache", ".parcel-cache", ".turbo", ".vite", ".sass-cache",
  "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox", ".hypothesis", ".ipynb_checkpoints",
]);
const MADE_AGAIN_FILE = /^(\.DS_Store|\.eslintcache|\.stylelintcache|\.coverage|next-env\.d\.ts|(npm-debug|yarn-debug|yarn-error|lerna-debug|\.?pnpm-debug)\.log.*|.*\.(tsbuildinfo|py[co]|class|o|obj))$/;
const madeAgain = (rel: string): boolean => {
  const parts = rel.split("/");
  return parts.some((p) => MADE_AGAIN.has(p) || p.endsWith(".egg-info")) || MADE_AGAIN_FILE.test(parts[parts.length - 1]);
};

const MAX_COMPARE_BYTES = 64_000_000; // a file larger than this is taken as its own
const MAX_LOOKED_AT = 5_000;          // and so is a folder with more in it than this

// dir: the worktree. from: the folder it was cut from. git: runs git in the worktree and answers
// what it printed; it throws when git fails, and so does this (not knowing isn't "none").
// Returns paths inside the worktree, a folder that's ignored whole as one ("data/").
export async function ignoredFiles(dir: string, from: string, git: (args: string[]) => Promise<string>): Promise<string[]> {
  const out = await git(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching"]);
  const found = out.split("\0").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3));
  let looked = 0;
  const worthKeeping = async (rel: string): Promise<boolean> => {
    if (madeAgain(rel)) return false;
    if (++looked > MAX_LOOKED_AT) return true;
    const st = await lstat(join(dir, rel)).catch(() => null);
    if (!st || st.isSymbolicLink()) return false;
    if (st.isDirectory()) {
      for (const name of await readdir(join(dir, rel))) if (await worthKeeping(`${rel}/${name}`)) return true;
      return false;
    }
    if (!st.isFile()) return false; // a socket or a pipe holds nothing
    const theirs = await lstat(join(from, rel)).catch(() => null);
    if (!theirs?.isFile() || theirs.size !== st.size || st.size > MAX_COMPARE_BYTES) return true;
    return !(await readFile(join(dir, rel))).equals(await readFile(join(from, rel)));
  };
  const kept: string[] = [];
  for (const rel of found) {
    looked = 0;
    if (await worthKeeping(rel.replace(/\/$/, ""))) kept.push(rel);
  }
  return kept;
}

// The same files in a sentence: the first few by name, and how many more.
export const nameFiles = (files: string[], n = 5): string =>
  files.slice(0, n).join(", ") + (files.length > n ? ` and ${files.length - n} more` : "");
