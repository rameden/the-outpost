// A child process that goes when this one does, however this one ends: kill -9, the OOM killer
// and a crash that runs no exit hook included. A small sh started beside it reads a pipe only this
// process holds the other end of. When this process is gone the pipe closes, the read returns, and
// the child is sent the signal. When the child ends first, the watcher is stopped with it.
//
// The watcher has a process group of its own, so a Ctrl+C in the terminal doesn't take it before
// this process has gone. It sends one signal to one pid: a child that has already ended stopped
// its watcher as it went, so the pid is never one handed out again. (macOS and Linux: /bin/sh,
// read and kill are POSIX.)
//
// group: the child leads a process group of its own (spawned detached), and the whole group is sent
// the signal, so what the child started goes with it. The group's number is the child's pid, which
// isn't handed out again while the child is there, and the watcher goes when the child does.

import { spawn, type ChildProcess } from "node:child_process";

export function leash(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM", opts: { group?: boolean } = {}): ChildProcess | undefined {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return undefined;
  let watcher: ChildProcess;
  try {
    watcher = spawn("/bin/sh", ["-c", 'read _ ; kill -s "$2" -- "$1" 2>/dev/null', "leash", String(opts.group ? -pid : pid), signal.replace(/^SIG/, "")],
      { stdio: ["pipe", "ignore", "ignore"], detached: true });
  } catch { return undefined; }
  watcher.on("error", () => { /* no sh: the child is only as safe as before */ });
  watcher.stdin?.on("error", () => { /* the watcher went first */ });
  // Neither the watcher nor its pipe keeps this process up.
  watcher.unref();
  (watcher.stdin as unknown as { unref?: () => void } | null)?.unref?.();
  child.once("exit", () => { try { watcher.kill("SIGKILL"); } catch { /* gone already */ } });
  return watcher;
}
