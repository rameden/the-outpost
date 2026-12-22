// A git that hangs, in front of the real one on PATH: for tests of what happens when git waits for
// something that never comes (a lock, a prompt, a dead remote). Everything goes to the real git
// but a call whose arguments hold every word it's told to hang at. That one starts a child of its
// own (as git starts ssh, a hook or a credential helper), and both wait. A word with ! before it has
// to be missing: "apply !--check".

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_LIMITS } from "../../src/utils/gitrun.ts";

export type HangingGit = {
  at: (words: string) => void;   // hang from here on at a call with all of these among its arguments
  after: (words: string) => void; // the same, once the real git has done what it was asked
  off: () => void;               // every call goes through again
  calls: () => number;           // how many calls hung since the last at()
  alive: () => number[];         // what those calls started that is still running
  reached: () => Promise<void>;  // once a call hangs
};
export function hangingGit(): HangingGit {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "hanging-git-")));
  const words = join(dir, "words"), pids = join(dir, "pids"), first = join(dir, "first"), bin = join(dir, "git");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(bin, `#!/bin/sh
if [ -s '${words}' ]; then
  hang=1
  for w in $(cat '${words}'); do
    found=0
    for a in "$@"; do [ "$a" = "$w" ] && found=1; done
    case "$w" in
      !*) for a in "$@"; do [ "!$a" = "$w" ] && hang=0; done ;;
      *) [ $found = 1 ] || hang=0 ;;
    esac
  done
  if [ $hang = 1 ]; then
    [ -e '${first}' ] && '${real}' "$@"
    sleep 120 &
    echo "$$ $!" >> '${pids}'
    wait
    exit 1
  fi
fi
exec '${real}' "$@"
`);
  chmodSync(bin, 0o755);
  process.env.PATH = `${dir}:${process.env.PATH}`;
  const started = () => (existsSync(pids) ? readFileSync(pids, "utf8").trim().split("\n").filter(Boolean) : []);
  const running = () => started().flatMap((l) => l.split(" ").map(Number)).filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
  process.on("exit", () => { for (const p of running()) try { process.kill(p, "SIGKILL"); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); });
  return {
    at: (w) => { rmSync(pids, { force: true }); rmSync(first, { force: true }); writeFileSync(words, w); },
    after: (w) => { rmSync(pids, { force: true }); writeFileSync(first, ""); writeFileSync(words, w); },
    off: () => writeFileSync(words, ""),
    calls: () => started().length,
    alive: running,
    reached: async () => {
      for (const from = Date.now(); !started().length; await new Promise((r) => setTimeout(r, 20))) if (Date.now() - from > 15_000) throw new Error(`git was never called with ${readFileSync(words, "utf8") || "nothing to hang at"}`);
    },
  };
}

// Every git's time limit, made this short until the function given back is called. (A real git on a
// busy machine has to fit in it too: only the hanging one should run out of time.)
export function shortLimits(ms: number): () => void {
  const limits = GIT_LIMITS as Record<string, number>, was = { ...limits };
  for (const k of Object.keys(limits)) limits[k] = ms;
  return () => { Object.assign(limits, was); };
}
