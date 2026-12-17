// Running git and reading what it said, which newproject.service.ts and questtrees.service.ts had each written out
// for themselves. Each says how much output it takes and which environment git runs in (the camp's
// own, from checkpoints.service.ts), so this file needs nothing of the camp's.
import { execFile } from "node:child_process";
import { GitRefused } from "./gitsafe.js";

// What a git command did: whether it worked, its exit code (1 when it failed with no code, as when
// git couldn't be started), and what it printed to each stream, trimmed. err falls back to the
// error's own message.
export type GitRan = { ok: boolean; code: number; out: string; err: string };
export type GitRunner = {
  git: (cwd: string, args: string[]) => Promise<GitRan>;
  // The output of a git command that has to work; one that doesn't throws "git <command> failed:"
  // and the first line of what it said.
  must: (cwd: string, args: string[]) => Promise<string>;
};

// env is called for each run, so a change to it shows at once. It's told the folder and the
// command, and may take a moment to answer (looking at the repository's config, utils/gitsafe.ts).
export function gitRunner(opts: { maxBuffer: number; env: (cwd: string, args: string[]) => NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv> }): GitRunner {
  const git = async (cwd: string, args: string[]) => {
    // (No environment to run it under, when the repository's settings couldn't be read: it failed, saying why.)
    let env: NodeJS.ProcessEnv;
    try { env = await opts.env(cwd, args); } catch (e) { if (e instanceof GitRefused) return { ok: false, code: 1, out: "", err: e.message }; throw e; }
    return new Promise<GitRan>((done) => {
    execFile("git", args, { cwd, encoding: "utf8", maxBuffer: opts.maxBuffer, env }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : 1) : 0;
      done({ ok: !error, code, out: String(stdout ?? "").trim(), err: String(stderr ?? "").trim() || (error?.message ?? "") });
    });
  }); };
  const must = async (cwd: string, args: string[]): Promise<string> => {
    const r = await git(cwd, args);
    if (!r.ok) throw new Error(`git ${args[0]} failed: ${r.err.split("\n")[0]}`);
    return r.out;
  };
  return { git, must };
}
