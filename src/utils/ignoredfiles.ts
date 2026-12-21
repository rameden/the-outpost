// The files a worktree holds that git ignores and that would be lost with it: a .env.local, a
// database, notes kept out of the repository. No commit takes them, and `git worktree remove`
// deletes them without a word (even without --force: it stops only for files it doesn't ignore).
// So whoever removes a worktree asks here first, and leaves it where it is, naming them, when
// there are any (questtrees, repos and housekeeping).
//
// A worktree starts with none, so every ignored file in one was made there. When in doubt a file is
// yours: a worktree kept too long costs disk, and one removed too soon costs work. So only these are
// left out:
// - what an install, a build, a test run or a tool's cache put there, by the names those go by. A
//   worktree isn't kept for its node_modules. A name only a tool gives a folder counts wherever it
//   is; one that is also a plain word (build, vendor, coverage) counts only for a folder git ignores
//   as such, not for a file, nor for a folder of source that holds an ignored file
//   (src/build/.env.local), nor inside an ignored folder of another name (notes/build/). And one
//   that could be anything (out, bin, tmp, logs, data) never does;
// - a file the folder it was cut from has too, the same byte for byte (an .env.local copied in), as
//   long as git ignores it there as well. One that git tracks there, or would, is among what the
//   worktree was cut from, and if the work stopped tracking it, landing takes the folder's copy away;
// - a link: what it points at isn't in it.
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const A_TOOLS_OWN = new Set([
  "node_modules", "bower_components", ".pnpm-store", ".venv", ".gradle", ".dart_tool", ".eggs",
  ".next", ".nuxt", ".svelte-kit", ".angular", ".expo", ".nyc_output", "htmlcov", ".parcel-cache", ".turbo", ".vite", ".sass-cache",
  "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox", ".hypothesis",
]);
const WHEN_IGNORED_AS_SUCH = new Set([
  "venv", "vendor", "Pods", ".bundle", ".terraform",
  "dist", "build", "_build", "target", ".output", "storybook-static", "DerivedData",
  "coverage", "test-results", "playwright-report", ".cache",
]);
const YARNS = /(^|\/)\.yarn\/(cache|unplugged|install-state\.gz|build-state\.yml)(\/|$)/; // (the rest of .yarn/ may be yours: patches, plugins)
const A_TOOLS_FILE = /^(\.DS_Store|\.eslintcache|\.stylelintcache|\.coverage|next-env\.d\.ts|(npm-debug|yarn-debug|yarn-error|lerna-debug|\.?pnpm-debug)\.log(\.\d+)?|.*\.tsbuildinfo)$/;
const toolsFolder = (name: string): boolean => A_TOOLS_OWN.has(name) || name.endsWith(".egg-info");
const last = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);

const MAX_COMPARE_BYTES = 64_000_000; // a file larger than this is taken as its own
const MAX_LOOKED_AT = 5_000;          // and so is a folder with more in it than this

// dir: the worktree. from: the folder it was cut from. git: runs git in a folder and answers what
// it printed; it throws when git fails, and so does this (not knowing isn't "none").
// Returns paths inside the worktree, a folder that's ignored whole as one ("data/").
export async function ignoredFiles(dir: string, from: string, git: (cwd: string, args: string[]) => Promise<string>): Promise<string[]> {
  const out = await git(dir, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching"]);
  const found = out.split("\0").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3));
  const kept: string[] = [];
  for (const entry of found) {
    const top = entry.replace(/\/$/, "");
    if (entry.endsWith("/") && WHEN_IGNORED_AS_SUCH.has(last(top))) continue;
    if (top.split("/").slice(0, -1).some(toolsFolder)) continue; // (a folder can ignore what's in it itself, as .venv does)
    let looked = 0;
    // The files under it that git ignores in the folder too: asked once, when one turns out to be there.
    let ignoredThere: Promise<Set<string>> | undefined;
    const alsoIgnoredThere = async (rel: string) => (await (ignoredThere ??= git(from, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", `:(literal)${top}`])
      .then((l) => new Set(l.split("\0")), () => new Set<string>()))).has(rel);
    const worthKeeping = async (rel: string): Promise<boolean> => {
      if (++looked > MAX_LOOKED_AT) return true;
      const st = await lstat(join(dir, rel)).catch(() => null);
      if (!st || st.isSymbolicLink() || YARNS.test(rel)) return false;
      if (st.isDirectory()) {
        if (toolsFolder(last(rel))) return false;
        for (const name of await readdir(join(dir, rel))) if (await worthKeeping(`${rel}/${name}`)) return true;
        return false;
      }
      if (!st.isFile() || A_TOOLS_FILE.test(last(rel))) return false; // (a socket or a pipe holds nothing)
      const theirs = await lstat(join(from, rel)).catch(() => null);
      if (!theirs?.isFile() || theirs.size !== st.size || st.size > MAX_COMPARE_BYTES) return true;
      if (!(await readFile(join(dir, rel))).equals(await readFile(join(from, rel)))) return true;
      return !(await alsoIgnoredThere(rel));
    };
    if (await worthKeeping(top)) kept.push(entry);
  }
  return kept;
}

// The same files in a sentence: the first few by name, and how many more.
export const nameFiles = (files: string[], n = 5): string =>
  files.slice(0, n).join(", ") + (files.length > n ? ` and ${files.length - n} more` : "");
