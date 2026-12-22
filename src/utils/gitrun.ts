// Running git and reading what it said: the one place a git is started that's allowed to take a
// while. Every call has a time limit, by the kind of command, and can be ended by the run's Stop;
// either way everything git started goes with it (ssh, a credential helper, a hook), and git itself
// is asked first, so it takes its lock files away. A git is started in a session of its own, with
// nothing to read from, so neither it nor anything it starts has a terminal to wait on. The
// environment is the caller's (the camp's own is in checkpoints.service.ts, and what no repository
// may switch on is in gitsafe.ts), so this file needs nothing of the camp's.
//
// A git that was ended says nothing about the repository. It's told apart from one that answered:
// its code is CUT, which no git gives, and `cut` says what ended it. (1 is an answer: "there are
// differences" to diff --quiet, "there are conflicts" to merge-tree, "not set" to config --get.)
import { spawn, spawnSync } from "node:child_process";
import { GitRefused } from "./gitsafe.js";
import { killGroupNow, stopGroup, STOP_GRACE_MS } from "./platform.js";
import { endOnSignals } from "./signals.js";

// ---------- How long each kind of command may take ----------
const S = 1_000;
export const GIT_LIMITS = {
  ask: 30 * S,       // a question about names and settings: rev-parse, config, for-each-ref…
  look: 60 * S,      // one that reads files or history: status, diff, log, ls-files…
  change: 180 * S,   // one that writes: add, write-tree, merge, apply, checkout, worktree…
  long: 300 * S,     // one that waits on the network, or on your own hooks and signing: fetch, clone, push, commit
} as const;
export type GitKind = keyof typeof GIT_LIMITS;
const KINDS: Record<GitKind, string[]> = {
  ask: ["rev-parse", "symbolic-ref", "config", "check-ref-format", "for-each-ref", "show-ref", "remote", "var", "--version", "version", "init", "update-ref", "branch", "check-ignore"],
  look: ["status", "diff", "diff-tree", "diff-index", "log", "show", "ls-files", "ls-tree", "rev-list", "merge-base", "cat-file", "grep", "blame", "shortlog", "count-objects", "commit-tree"],
  change: ["add", "write-tree", "read-tree", "merge", "merge-tree", "apply", "checkout", "switch", "restore", "reset", "worktree", "clean", "rm", "mv", "update-index", "checkout-index", "hash-object"],
  long: ["fetch", "clone", "pull", "push", "ls-remote", "commit", "submodule", "rebase", "cherry-pick", "revert", "am"],
};
// The command itself, past git's own options (-C <folder>, -c <setting>, --no-pager).
export function gitCommand(args: string[]): string {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-C" || args[i] === "-c" || args[i] === "--git-dir" || args[i] === "--work-tree") { i++; continue; }
    if (args[i].startsWith("-") && args[i] !== "--version") continue;
    return args[i];
  }
  return "";
}
export function gitKind(args: string[]): GitKind {
  const command = gitCommand(args);
  // (worktree list and config only read, so they needn't wait as long as the ones that write.)
  if (command === "worktree" && args[args.indexOf("worktree") + 1] === "list") return "ask";
  // (A command this doesn't know is given the time of one that writes.)
  return (Object.keys(KINDS) as GitKind[]).find((k) => KINDS[k].includes(command)) ?? "change";
}
// CAMP_GIT_LIMIT, in seconds, gives every kind at least that long: for a repository so big, or hooks
// so slow, that these are too short. It never makes one shorter.
export const gitLimit = (args: string[], least = process.env.CAMP_GIT_LIMIT): number =>
  Math.max(GIT_LIMITS[gitKind(args)], Math.min(Number(least) * S || 0, 2 ** 31 - 1));

// After Stop, how long a git that's putting work somewhere safe is still given (see `saving`).
export const SAVE_AFTER_STOP_MS = 10_000;

// ---------- What a run of git came to ----------
// What kept git from answering: its time ran out, Stop, it couldn't be started, it wasn't started
// because the repository's settings couldn't be read, it said more than there was room for, or
// something outside ended it.
export type GitCutBy = "time" | "stop" | "start" | "refused" | "size" | "killed";
export const CUT = -1;
// Whether it worked, its exit code (CUT when it never gave one), and what it printed to each
// stream, trimmed. err falls back to what went wrong, in plain words.
export type GitRan = { ok: boolean; code: number; out: string; err: string; cut?: GitCutBy };

// A git that didn't answer, thrown: never to be read as an answer.
export class GitCut extends Error {
  readonly cut: GitCutBy;
  constructor(command: string, cut: GitCutBy, why: string) { super(`git ${command} failed: ${why}`); this.name = "GitCut"; this.cut = cut; }
}
// Whether git answered at all. Ask it wherever a failure is read as "no" (no such branch, not a
// repository, nothing changed): a git that was ended said neither yes nor no.
export const gitAnswered = (r: GitRan): boolean => r.cut === undefined;
// The run, when git answered; thrown when it didn't.
export function answered(args: string[], r: GitRan): GitRan {
  if (r.cut) throw new GitCut(gitCommand(args), r.cut, r.err.split("\n")[0]);
  return r;
}
// Whether an error is a git that never answered.
export const isGitCut = (e: unknown): boolean => e instanceof GitCut || e instanceof GitRefused;

const span = (ms: number) => ms < S ? `${ms} ms` : ms < 120 * S ? `${Math.round(ms / S)} seconds` : `${Math.round(ms / (60 * S))} minutes`;
const WHY: Record<Exclude<GitCutBy, "refused" | "start">, (limitMs: number, max: number) => string> = {
  time: (ms) => `it took longer than ${span(ms)}, so it was ended`,
  stop: () => "it was stopped",
  size: (_ms, max) => `it said more than the ${Math.round(max / 1_000_000)} MB there is room for`,
  killed: () => "something else ended it before it finished",
};

export type GitAsk = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  maxBuffer?: number;
  limitMs?: number;               // the kind's own limit, unless given
  signal?: AbortSignal | null;    // the run's Stop
  // It's putting work somewhere safe (a commit on a crew member's branch, a folder put back as it
  // was), so Stop doesn't cut it off at once, and it's still started after Stop: it's given
  // SAVE_AFTER_STOP_MS from Stop, or from its start, to finish. That's for each one: work put away
  // in several steps, with git stuck at every one of them, takes that long for each.
  saving?: boolean;
  input?: string;                 // what git reads; nothing, unless given
  graceMs?: number;               // between asking it to go and making it
  saveMs?: number;                // for tests
};

// ---------- Gits still going when this process ends ----------
// They'd outlive it, being in sessions of their own. They're asked to go (so locks are taken
// away), given a moment, and then made to. One that's putting work somewhere safe is let finish
// instead: cut off, it could leave half a crew member's changes in your folder. A small shell of
// its own ends it if it hasn't by SAVE_AFTER_STOP_MS.
const going = new Map<number, boolean>(); // its process, and whether it's saving
let hooked = false;
const LET_FINISH = 'n=0; while kill -s 0 -- "-$1" 2>/dev/null; do n=$((n+1)); if [ $n = "$2" ]; then kill -s TERM -- "-$1"; elif [ $n -gt $(($2+4)) ]; then kill -s KILL -- "-$1"; exit; fi; sleep 0.5; done';
function onExit(): void {
  const others = [...going].filter(([pid, saving]) => {
    if (!saving) return true;
    try { spawn("/bin/sh", ["-c", LET_FINISH, "sh", String(pid), String(SAVE_AFTER_STOP_MS / 500)], { cwd: "/", detached: true, stdio: "ignore" }).unref(); return false; }
    catch { return true; }
  }).map(([pid]) => pid);
  if (!others.length) return;
  for (const pid of others) try { process.kill(-pid, "SIGTERM"); } catch { /* gone */ }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  for (const pid of others) killGroupNow(pid);
}
export const gitsGoing = (): number => going.size;

// Runs git, and answers what it did with its output as it was printed. Never throws.
export function runGit(args: string[], ask: GitAsk): Promise<GitRan> {
  const max = ask.maxBuffer ?? 50_000_000;
  const limitMs = ask.limitMs ?? gitLimit(args);
  const cutShort = (cut: Exclude<GitCutBy, "refused" | "start">): GitRan => ({ ok: false, code: CUT, out: "", err: WHY[cut](limitMs, max), cut });
  if (ask.signal?.aborted && !ask.saving) return Promise.resolve(cutShort("stop"));
  return new Promise<GitRan>((done) => {
    // (A signal would end the process without running "exit" hooks. Whatever ends it in a way of its
    // own on one says so with takesSignal, and is left to it.)
    if (!hooked) { hooked = true; process.on("exit", onExit); endOnSignals(); }
    const child = spawn("git", args, { cwd: ask.cwd, env: ask.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    const pid = child.pid;
    if (pid) going.set(pid, !!ask.saving);
    child.stdin.on("error", () => { /* it went without reading it all */ });
    child.stdin.end(ask.input ?? "");
    const out: Buffer[] = [], err: Buffer[] = [];
    let size = 0, heard = 0, over = false, cutting = false;
    let timer: NodeJS.Timeout | undefined, saveTimer: NodeJS.Timeout | undefined, drain: NodeJS.Timeout | undefined;
    const finish = (r: GitRan) => {
      if (over) return;
      over = true;
      clearTimeout(timer); clearTimeout(saveTimer); clearInterval(drain);
      ask.signal?.removeEventListener("abort", onStop);
      if (pid) going.delete(pid);
      // (Something it left running may still hold these: nothing is read from them again.)
      child.stdout.destroy(); child.stderr.destroy();
      done(r);
    };
    const end = (cut: "time" | "stop" | "size") => {
      if (cutting || over) return;
      cutting = true;
      void (pid ? stopGroup(pid, ask.graceMs ?? STOP_GRACE_MS) : Promise.resolve()).then(() => finish(cutShort(cut)));
    };
    const onStop = () => {
      if (!ask.saving) return end("stop");
      saveTimer ??= setTimeout(() => end("stop"), ask.saveMs ?? SAVE_AFTER_STOP_MS);
    };
    const take = (to: Buffer[]) => (b: Buffer) => { heard = Date.now(); size += b.length; if (size > max) end("size"); else to.push(b); };
    child.stdout.on("data", take(out));
    child.stderr.on("data", take(err));
    const answer = (code: number | null, by: NodeJS.Signals | null) => {
      if (cutting) return; // (its own ending answers)
      if (code === null) return finish({ ...cutShort("killed"), err: Buffer.concat(err).toString("utf8") || `${WHY.killed(limitMs, max)} (${by})` });
      finish({ ok: code === 0, code, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") || (code ? `git ${gitCommand(args)} ended with code ${code}` : "") });
    };
    child.on("error", (e) => finish({ ok: false, code: CUT, out: "", err: e.message, cut: "start" }));
    child.on("close", answer);
    // git has gone, and something it started still holds its output (a hook's background job, ssh
    // kept open for the next call): its answer is in, so nothing waits on that.
    child.on("exit", (code, by) => { if (over) return; heard = Date.now(); drain = setInterval(() => { if (Date.now() - heard > S) answer(code, by); }, 250); });
    timer = setTimeout(() => end("time"), limitMs);
    if (ask.signal?.aborted) onStop(); else ask.signal?.addEventListener("abort", onStop, { once: true });
  });
}

// The same while the caller waits, for the few places that can't do otherwise. Nothing else in the
// process goes on meanwhile, Stop included, so it's for questions: its limit is QUICK_MS unless
// it's given one. spawnSync waits for git to go once it's been told to, however long that takes, so
// one that has nothing to put away is ended outright. One that may hold a lock in your repository is
// asked, so the lock goes with it.
const LOCKS = ["config", "remote", "init", "update-ref", "branch", "symbolic-ref"]; // quick, and they may write
const holdsNothing = (args: string[], env: NodeJS.ProcessEnv): boolean =>
  !LOCKS.includes(gitCommand(args)) && (!!env.GIT_INDEX_FILE || ["ask", "look"].includes(gitKind(args)));
export const QUICK_MS = 10_000;
export function runGitSync(args: string[], ask: Omit<GitAsk, "signal" | "saving" | "saveMs" | "graceMs">): GitRan {
  const max = ask.maxBuffer ?? 50_000_000;
  const limitMs = ask.limitMs ?? QUICK_MS;
  const r = spawnSync("git", args, { cwd: ask.cwd, env: ask.env, input: ask.input ?? "", maxBuffer: max, timeout: limitMs, killSignal: holdsNothing(args, ask.env) ? "SIGKILL" : "SIGTERM", encoding: "utf8", detached: true } as Parameters<typeof spawnSync>[2] & { encoding: "utf8" });
  const said = (cut: GitCutBy, err: string): GitRan => ({ ok: false, code: CUT, out: "", err, cut });
  const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
  if (r.error || r.status === null) {
    if (r.pid) killGroupNow(r.pid);
    if (code === "ETIMEDOUT") return said("time", WHY.time(limitMs, max));
    if (code === "ENOBUFS") return said("size", WHY.size(limitMs, max));
    return r.error ? said("start", r.error.message) : said("killed", `${WHY.killed(limitMs, max)} (${r.signal})`);
  }
  return { ok: r.status === 0, code: r.status, out: r.stdout, err: r.stderr || (r.status ? `git ${gitCommand(args)} ended with code ${r.status}` : "") };
}

// ---------- The camp's runners ----------
export type GitHow = Pick<GitAsk, "limitMs" | "signal" | "saving" | "input" | "saveMs" | "graceMs">;
export type GitRunner = {
  git: (cwd: string, args: string[], how?: GitHow) => Promise<GitRan>;
  // The output of a git command that has to work; one that doesn't throws "git <command> failed:"
  // and the first line of what it said (a GitCut, when git never answered).
  must: (cwd: string, args: string[], how?: GitHow) => Promise<string>;
  // The same for a question whose "no" is an answer: null for no, thrown when git never answered.
  ask: (cwd: string, args: string[], how?: GitHow) => Promise<string | null>;
};

// env is called for each run, so a change to it shows at once. It's told the folder and the
// command, and may take a moment to answer (looking at the repository's config, gitsafe.ts).
// signal is the Stop of whoever is asking, unless a call brings its own (null for none).
export function gitRunner(opts: { maxBuffer: number; env: (cwd: string, args: string[]) => NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv>; signal?: () => AbortSignal | undefined }): GitRunner {
  const git = async (cwd: string, args: string[], how: GitHow = {}): Promise<GitRan> => {
    // (No environment to run it under, when the repository's settings couldn't be read: it failed, saying why.)
    let env: NodeJS.ProcessEnv;
    try { env = await opts.env(cwd, args); } catch (e) { if (e instanceof GitRefused) return { ok: false, code: CUT, out: "", err: e.message, cut: "refused" }; throw e; }
    const r = await runGit(args, { cwd, env, maxBuffer: opts.maxBuffer, ...how, signal: how.signal === undefined ? opts.signal?.() : how.signal });
    return { ...r, out: r.out.trim(), err: r.err.trim() };
  };
  const must = async (cwd: string, args: string[], how?: GitHow): Promise<string> => {
    const r = answered(args, await git(cwd, args, how));
    if (!r.ok) throw new Error(`git ${gitCommand(args)} failed: ${r.err.split("\n")[0]}`);
    return r.out;
  };
  const ask = async (cwd: string, args: string[], how?: GitHow): Promise<string | null> => {
    const r = answered(args, await git(cwd, args, how));
    return r.ok ? r.out : null;
  };
  return { git, must, ask };
}
