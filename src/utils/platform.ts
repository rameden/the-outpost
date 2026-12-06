// What differs from one operating system to the next, in one place: which shell the crew's
// commands run in, which shell the terminal pane opens, how a command and everything it started
// is stopped, and where a program lives on Windows.
//
// macOS and Linux behave as they always have. On Windows:
//   - The crew's commands run in Git Bash when Git for Windows is installed (it nearly always
//     is: the camp needs git anyway), so the commands the crew writes (ls, grep, &&, pipes) mean
//     what they mean everywhere else. Without it they run in PowerShell, and the crew is told so.
//     CAMP_SHELL names another shell to use (a path to bash.exe, pwsh.exe or powershell.exe).
//   - There is no sandbox (it's built on macOS's and Linux's own), so commands ask first.
//   - The terminal pane opens PowerShell (PowerShell 7 if it's installed).
//
// Everything here takes the platform and environment as arguments, so the Windows side can be
// tested on any machine. No imports from the rest of the camp.

import { execFile, spawnSync, type ChildProcess, type SpawnSyncOptions } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

type Env = Record<string, string | undefined>;
type Exists = (file: string) => boolean;
// Windows keeps its variables' names in any case (Path, PATH): look one up whichever way it's written.
const envOf = (env: Env, name: string) => env[name] ?? env[Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ""];

export const isWindows = process.platform === "win32";

// ---------- One folder, one spelling ----------
// The same folder can be written more than one way: through a symlink (/var and /private/var on
// macOS), and on Windows by its short name (C:\Users\RUNNER~1) or its full one, in either case,
// with either slash. git answers with the full name; a path you typed or a temp folder may be
// the short one. So two paths are compared as the system itself names them.
export function canon(p: string): string {
  try { return realpathSync.native(p); } catch { return path.resolve(p); }
}
export function samePath(a: string, b: string): boolean {
  const x = canon(a), y = canon(b);
  return isWindows ? x.toLowerCase() === y.toLowerCase() : x === y;
}
// A path inside the camp, as the crew and the page are shown it: always with forward slashes
// (Windows takes them too), so "skills/shared/x" is the same text on every system.
export const slash = (p: string) => (path.sep === "/" ? p : p.split(path.sep).join("/"));

// A program on the PATH, as a full path (Windows: trying each extension it would). Null if it isn't there.
export function onPath(name: string, platform: NodeJS.Platform = process.platform, env: Env = process.env, exists: Exists = existsSync): string | null {
  const p = platform === "win32" ? path.win32 : path.posix;
  const dirs = (envOf(env, "PATH") ?? "").split(p.delimiter).filter(Boolean);
  const exts = platform === "win32" ? (p.extname(name) ? [""] : (envOf(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)) : [""];
  for (const dir of dirs) for (const ext of exts) {
    const file = p.join(dir, name + ext.toLowerCase());
    if (exists(file)) return file;
  }
  return null;
}

// ---------- The shell the crew's commands run in ----------
// null: the system's own (sh on macOS and Linux), exactly as before.
export type AgentShell = { kind: "bash" | "powershell"; file: string; args: (command: string) => string[] };

const bashArgs = (command: string) => ["-c", command];
// -NoProfile: your profile's aliases and prompts don't belong in the crew's commands. The exit
// code of the last program is passed on, so a failing test run still reads as a failure.
const psArgs = (command: string) => ["-NoProfile", "-NonInteractive", "-Command", `${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`];
const asShell = (file: string): AgentShell => (/bash(\.exe)?$/i.test(file) ? { kind: "bash", file, args: bashArgs } : { kind: "powershell", file, args: psArgs });

export function agentShell(platform: NodeJS.Platform = process.platform, env: Env = process.env, exists: Exists = existsSync): AgentShell | null {
  if (platform !== "win32") return null;
  const w = path.win32;
  const named = envOf(env, "CAMP_SHELL")?.trim();
  if (named && exists(named)) return asShell(named);
  // Git Bash: where Git for Windows puts it, or beside the git that's on the PATH (…\Git\cmd\git.exe → …\Git\bin\bash.exe).
  // (bin\bash.exe, not usr\bin\bash.exe: it's the one that sets up the PATH its own tools need.)
  const roots = [envOf(env, "ProgramFiles"), envOf(env, "ProgramFiles(x86)"), envOf(env, "LocalAppData") && w.join(envOf(env, "LocalAppData")!, "Programs")]
    .filter((r): r is string => !!r).map((r) => w.join(r, "Git"));
  const git = onPath("git", platform, env, exists);
  if (git) roots.push(w.dirname(w.dirname(git)));
  for (const root of roots) {
    const bash = w.join(root, "bin", "bash.exe");
    if (exists(bash)) return { kind: "bash", file: bash, args: bashArgs };
  }
  return { kind: "powershell", file: onPath("pwsh", platform, env, exists) ?? "powershell.exe", args: psArgs };
}

// What the crew is told about the shell, when it isn't the one they'd assume.
export function shellNote(shell: AgentShell | null = agentShell()): string {
  if (!shell) return "";
  return shell.kind === "bash"
    ? " This machine runs Windows: commands run in Git Bash, so write them as you would for bash (ls, grep, &&, forward slashes); a drive is /c/…, and Windows programs (git, npm, node) work as usual."
    : " This machine runs Windows and has no bash: commands run in PowerShell, so write PowerShell (Get-ChildItem or ls, Select-String instead of grep, ';' between commands, $env:NAME for a variable), not bash.";
}

// ---------- The shell the terminal pane opens ----------
export function terminalShell(platform: NodeJS.Platform = process.platform, env: Env = process.env, exists: Exists = existsSync): { file: string; args: string[] } {
  if (platform === "win32") {
    // (SHELL, if something set it, is a path inside Git Bash's own world, which Windows can't start.)
    return { file: onPath("pwsh", platform, env, exists) ?? envOf(env, "CAMP_TERMINAL_SHELL") ?? "powershell.exe", args: [] };
  }
  const named = env.SHELL;
  const file = named && exists(named) ? named : ["/bin/zsh", "/bin/bash", "/bin/sh"].find(exists) ?? "/bin/sh";
  return { file, args: ["-l"] };
}

// ---------- Stopping a command and everything it started ----------
// macOS and Linux: the command leads its own process group (it's started "detached"), and the
// whole group is asked to stop (SIGTERM); whatever is still running a few seconds later is made
// to (SIGKILL), since a server or a watcher may ignore the polite ask. Windows has no groups to
// signal: taskkill ends the tree by its root, forcibly, at once.
export const STOP_GRACE_MS = 3_000;

// Whether anything in a process group is still running. (EPERM: it is, but isn't ours to signal.)
export function groupAlive(pgid: number): boolean {
  try { process.kill(-pgid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

// Waits until the group is gone, or ms have passed: whether it's gone.
async function groupGone(pgid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!groupAlive(pgid)) return true;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return !groupAlive(pgid);
}

// Stops process group pgid (on Windows, the tree under that pid). Done when it's gone, or when
// even SIGKILL hasn't been enough a second later (a process stuck in the kernel).
export async function stopGroup(pgid: number, platform: NodeJS.Platform = process.platform, graceMs = STOP_GRACE_MS): Promise<void> {
  if (platform === "win32") {
    await new Promise<void>((ok) => execFile("taskkill", ["/pid", String(pgid), "/T", "/F"], () => ok())); // (an error: already gone)
    return;
  }
  try { process.kill(-pgid, "SIGTERM"); } catch { return; } // nothing left in it
  if (await groupGone(pgid, graceMs)) return;
  try { process.kill(-pgid, "SIGKILL"); } catch { return; }
  await groupGone(pgid, 1_000);
}

// The same, at once and without waiting on anything, for an exit hook: SIGKILL to the group, or on
// Windows taskkill run to its end (child.kill there ends only the shell, not what it started).
export type RunSync = (file: string, args: string[], o: SpawnSyncOptions) => unknown;
export function killGroupNow(pgid: number, platform: NodeJS.Platform = process.platform, run: RunSync = spawnSync): void {
  if (platform === "win32") {
    try { run("taskkill", ["/pid", String(pgid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5_000 }); } catch { /* already gone */ }
    return;
  }
  try { process.kill(-pgid, "SIGKILL"); } catch { /* already gone */ }
}

export async function stopTree(child: ChildProcess, platform: NodeJS.Platform = process.platform, graceMs = STOP_GRACE_MS): Promise<void> {
  if (!child.pid) return;
  if (platform !== "win32" && !groupAlive(child.pid)) {
    // Not a group of its own after all (it wasn't started detached): the command alone.
    try { child.kill("SIGTERM"); } catch { /* already gone */ }
    return;
  }
  await stopGroup(child.pid, platform, graceMs);
}

// ---------- A CLI on Windows ----------
// A CLI's name on the PATH can be a real program (claude.exe, from an installer) or a small script
// npm leaves (claude.cmd, copilot.cmd), which Windows only runs through a shell: started as a
// program, it fails as if it weren't there. This says which. file is what to start (quoted, for
// the shell, when it's a script), found where it is, or null when it isn't on the PATH (it is then
// asked for by name, and the usual "not installed" follows).
export function cliOnWindows(name: string, env: Env = process.env, exists: Exists = existsSync): { file: string; shell: boolean; found: string | null } {
  const w = path.win32;
  const found = w.isAbsolute(name) ? (exists(name) ? name : null) : onPath(name, "win32", env, exists);
  if (!found) return { file: name, shell: false, found: null };
  return /\.(cmd|bat)$/i.test(found) ? { file: `"${found}"`, shell: true, found } : { file: found, shell: false, found };
}

// Claude Code: the same, and for the script, where the program it starts really is, when that can be told.
//   run:  how to start it for a one-line question (its version, its sign-in). shell: through cmd.
//   path: what to hand the Agent SDK (a program or a .js file it can start), or undefined to let
//         the SDK use the copy it ships with (same sign-in, same account).
export function claudeOnWindows(name: string, env: Env = process.env, exists: Exists = existsSync): { run: { file: string; shell: boolean }; path: string | undefined } {
  const w = path.win32, c = cliOnWindows(name, env, exists);
  if (!c.found) return { run: { file: name, shell: false }, path: name };
  if (!c.shell) return { run: { file: c.found, shell: false }, path: c.found };
  const cli = w.join(w.dirname(c.found), "node_modules", "@anthropic-ai", "claude-code", "cli.js");
  return { run: { file: c.file, shell: true }, path: exists(cli) ? cli : undefined };
}

// ---------- Folders that can't be linked ----------
// Never linkable: a whole disk, the folder all the home folders are in, your whole home folder,
// the system's own folders, and where credentials are kept.
// temp: the system's temp folder. On Windows it sits inside AppData, which is otherwise off
// limits (it's where programs keep their sign-ins): a folder inside temp can still be linked.
export function unlinkable(real: string, home: string, platform: NodeJS.Platform = process.platform, env: Env = process.env, temp?: string): boolean {
  const p = platform === "win32" ? path.win32 : path.posix;
  const same = (a: string, b: string) => p.relative(a, b) === "";
  const within = (child: string, parent: string) => { const rel = p.relative(parent, child); return rel === "" || (!rel.startsWith(".." + p.sep) && rel !== ".." && !p.isAbsolute(rel)); };
  const j = (...parts: string[]) => p.join(home, ...parts);
  const everywhere = [j(".ssh"), j(".aws"), j(".gnupg"), j(".config"), j(".kube"), j(".docker"), j(".claude"), j(".hermes")];
  if (p.parse(real).root === real || same(real, home) || same(real, p.dirname(home))) return true;
  if (platform === "win32") {
    if (temp && within(real, temp) && !same(real, temp)) return false;
    const system = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "APPDATA", "LOCALAPPDATA"].map((n) => envOf(env, n)).filter((v): v is string => !!v);
    return [...system, j("AppData"), ...everywhere].some((f) => within(real, f));
  }
  if (["/Users", "/home", "/Volumes"].some((f) => same(real, f))) return true;
  return ["/etc", "/private/etc", "/var/db", "/private/var/db", "/var/root", "/private/var/root", "/var/log", "/private/var/log",
    "/System", "/Library", "/usr", "/bin", "/sbin", "/dev", "/proc", "/opt/homebrew/etc", j("Library"), ...everywhere].some((f) => within(real, f));
}
