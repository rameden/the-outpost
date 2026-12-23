// What the camp asks of the system it runs on, in one place: one spelling for a folder, a
// program on the PATH, which shell the terminal pane opens, and how a command and everything it
// started is stopped. Outpost runs on macOS and Linux only.
//
// Everything here takes the environment as arguments, so it can be tested with made-up ones.
// No imports from the rest of the camp.

import type { ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

type Env = Record<string, string | undefined>;
type Exists = (file: string) => boolean;

// ---------- One folder, one spelling ----------
// The same folder can be written more than one way, through a symlink (/var and /private/var on
// macOS). git answers with the real one; a path you typed or a temp folder may not be. So two
// paths are compared as the system itself names them.
export function canon(p: string): string {
  try { return realpathSync.native(p); } catch { return path.resolve(p); }
}
export function samePath(a: string, b: string): boolean {
  return canon(a) === canon(b);
}

// A program on the PATH, as a full path. Null if it isn't there.
export function onPath(name: string, env: Env = process.env, exists: Exists = existsSync): string | null {
  for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const file = path.join(dir, name);
    if (exists(file)) return file;
  }
  return null;
}

// ---------- The shell the terminal pane opens ----------
export function terminalShell(env: Env = process.env, exists: Exists = existsSync): { file: string; args: string[] } {
  const named = env.SHELL;
  const file = named && exists(named) ? named : ["/bin/zsh", "/bin/bash", "/bin/sh"].find(exists) ?? "/bin/sh";
  return { file, args: ["-l"] };
}

// ---------- Stopping a command and everything it started ----------
// macOS and Linux: the command leads its own process group (it's started "detached"), and the
// whole group is asked to stop (SIGTERM); whatever is still running a few seconds later is made
// to (SIGKILL), since a server or a watcher may ignore the polite ask.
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

// Stops process group pgid, and says whether it's gone: false when even SIGKILL hasn't been enough
// a second later (a process stuck in the kernel), or it may not be signalled.
export async function stopGroup(pgid: number, graceMs = STOP_GRACE_MS): Promise<boolean> {
  try { process.kill(-pgid, "SIGTERM"); } catch { return !groupAlive(pgid); } // nothing left in it, or not ours to signal
  if (await groupGone(pgid, graceMs)) return true;
  try { process.kill(-pgid, "SIGKILL"); } catch { return !groupAlive(pgid); }
  return groupGone(pgid, 1_000);
}

// The same, at once and without waiting on anything, for an exit hook: SIGKILL to the group.
export function killGroupNow(pgid: number): void {
  try { process.kill(-pgid, "SIGKILL"); } catch { /* already gone */ }
}

export async function stopTree(child: ChildProcess, graceMs = STOP_GRACE_MS): Promise<void> {
  if (!child.pid) return;
  if (!groupAlive(child.pid)) {
    // Not a group of its own after all (it wasn't started detached): the command alone.
    try { child.kill("SIGTERM"); } catch { /* already gone */ }
    return;
  }
  await stopGroup(child.pid, graceMs);
}

// ---------- Folders that can't be linked ----------
// Never linkable: a whole disk, the folder all the home folders are in, your whole home folder,
// the system's own folders, and where credentials are kept.
export function unlinkable(real: string, home: string): boolean {
  const p = path.posix;
  const same = (a: string, b: string) => p.relative(a, b) === "";
  const within = (child: string, parent: string) => { const rel = p.relative(parent, child); return rel === "" || (!rel.startsWith(".." + p.sep) && rel !== ".." && !p.isAbsolute(rel)); };
  const j = (...parts: string[]) => p.join(home, ...parts);
  const everywhere = [j(".ssh"), j(".aws"), j(".gnupg"), j(".config"), j(".kube"), j(".docker"), j(".claude"), j(".hermes"),
    // The other coding CLIs' and clouds' folders: hidden whole from sandboxed commands (PRIVATE_HOME in sandbox.service.ts).
    j(".codex"), j(".copilot"), j(".gemini"), j(".grok"), j(".cursor"), j(".azure"), j(".oci"), j(".terraform.d")];
  if (p.parse(real).root === real || same(real, home) || same(real, p.dirname(home))) return true;
  if (["/Users", "/home", "/Volumes"].some((f) => same(real, f))) return true;
  return ["/etc", "/private/etc", "/var/db", "/private/var/db", "/var/root", "/private/var/root", "/var/log", "/private/var/log",
    "/System", "/Library", "/usr", "/bin", "/sbin", "/dev", "/proc", "/opt/homebrew/etc", j("Library"), ...everywhere].some((f) => within(real, f));
}
