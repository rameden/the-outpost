// The PATH your terminal has, for an app that wasn't started from one. Opened from Finder or the
// Dock, an app gets the system's bare PATH (/usr/bin:/bin:/usr/sbin:/sbin), and the star chart
// needs more than that: node (under nvm, say) to run at all, and claude (~/.local/bin) for the
// crew. So before the app starts the chart it asks your login shell what its PATH is, the way a
// new terminal window would come by it, and uses that.
//
// Bounded: the shell gets a few seconds, and if it doesn't answer, or answers with nothing, the
// app keeps the PATH it has and says why in the log. Only PATH is taken, not the rest of the
// shell's environment.
//
// Nothing here imports Electron, so `node --test` runs it (desktop/shellpath.test.ts). main.ts
// calls loginPath only when the app bundle's loader started it: `npm run app` from a terminal
// already has the terminal's PATH, and keeps it.

import { spawn } from "node:child_process";
import { userInfo } from "node:os";
import { basename, delimiter } from "node:path";

export const SHELL_WAIT = 6_000; // how long the shell gets to answer

// What the shell's start-up files print comes out with the answer, so the answer goes between marks.
const MARK = "__OUTPOST_PATH__";

type Env = Record<string, string | undefined>;

// Your shell: what the system says it is, else the account's, else the one macOS gives a new account.
export function shellFor(env: Env, account: () => string | null = () => userInfo().shell): string {
  if (env.SHELL?.startsWith("/")) return env.SHELL;
  let own: string | null = null;
  try { own = account(); } catch { /* no account entry: the default */ }
  return own?.startsWith("/") ? own : "/bin/zsh";
}

// What the shell is run with: as a login shell and an interactive one, since PATH is as often set
// in the file only interactive shells read (.zshrc) as in the login one, and nvm sets it there.
// printenv is a program, so it prints PATH as programs are handed it whatever the shell's own
// idea of a list is (fish keeps PATH as one).
export function shellArgs(): string[] {
  return ["-ilc", `echo ${MARK}; /usr/bin/printenv PATH; echo ${MARK}`];
}

// The PATH in what the shell printed: what's between the last two marks. Null when there are no
// two marks or nothing between them.
export function pathIn(out: string): string | null {
  const end = out.lastIndexOf(MARK);
  const start = end < 0 ? -1 : out.lastIndexOf(MARK, end - 1);
  if (start < 0) return null;
  const path = out.slice(start + MARK.length, end).trim();
  return path && !path.includes("\n") ? path : null;
}

// The shell's PATH with whatever the app's own had that it lacks put after it, each folder once.
export function joined(first: string, then: string | undefined, by: string = delimiter): string {
  const seen = new Set<string>();
  return [...first.split(by), ...(then ?? "").split(by)].filter((dir) => dir && !seen.has(dir) && seen.add(dir)).join(by);
}

// The PATH to start the chart with, and a line for the log on where it came from.
export type Got = { path: string; note: string; fromShell: boolean };

export function loginPath(env: Env, opts: { wait?: number; shell?: string; platform?: NodeJS.Platform } = {}): Promise<Got> {
  const had = env.PATH ?? "";
  const kept = (why: string): Got => ({ path: had, note: `PATH left as it was (${why}): ${had}`, fromShell: false });
  if ((opts.platform ?? process.platform) === "win32") return Promise.resolve(kept("no login shell to ask here"));
  const shell = opts.shell ?? shellFor(env);
  const name = basename(shell);
  const wait = opts.wait ?? SHELL_WAIT;

  return new Promise((done) => {
    let out = "";
    let over = false;
    const end = (got: Got) => { if (over) return; over = true; clearTimeout(timer); done(got); };
    // A session of its own (detached): no terminal for an interactive shell to take hold of, and
    // one signal reaches everything its start-up files started. Nothing to read on stdin, so a
    // start-up file that asks a question gets no answer instead of waiting for one.
    const child = spawn(shell, shellArgs(), { env: { ...env, DISABLE_AUTO_UPDATE: "true" }, stdio: ["ignore", "pipe", "ignore"], detached: true });
    const stop = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } };
    const timer = setTimeout(() => { stop(); end(kept(`${name} didn't answer in ${Math.round(wait / 100) / 10}s`)); }, wait);
    child.stdout?.on("data", (chunk: Buffer) => { if (out.length < 1_000_000) out += chunk.toString("utf8"); });
    child.once("error", (e) => end(kept(`couldn't run ${shell}: ${e.message}`)));
    child.once("close", () => {
      const path = pathIn(out);
      end(path ? { path: joined(path, had), note: `PATH from ${name}, as a login shell: ${joined(path, had)}`, fromShell: true } : kept(`${name} didn't say what its PATH is`));
    });
  });
}
