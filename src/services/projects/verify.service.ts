// Automatic checks: commands you list for a linked folder ("verify" in camp/links.json, or the
// folder's card under Connectors) run by themselves after a quest changes files there, and their
// results are attached to the quest's report. The Quartermaster sees a failing check right away
// and can send the adventurer back, instead of having to remember to ask for a test run.
//
// They're your commands, so they run without asking: inside the sandbox when it's on, plainly
// otherwise. They run in the folder the quest worked in (this expedition's worktree, if it has one).
//
// A folder with no checks set up: the camp doesn't stay silent about it. It looks for likely ones
// there (package.json scripts, a Makefile, Cargo, Go) and the report says that nothing was checked
// and what could be turned on. It runs what it found only with "run found checks" on in Settings,
// or in a project the camp started itself (start_project) when each of those commands would run
// without asking under your own approval choices: so a new build's "tests pass" is checked, not
// just said, without the camp running anything you haven't already let run.
//
// A check that fails is held against the quest only if the quest broke it. When the quest worked
// in a worktree of its own, a failing command is run once more there with the worktree as it was
// before the quest changed anything: if it failed then in the same way, the result is marked ⚠
// (not ✗), nobody is sent back to fix what they didn't break, and the merge isn't held. (A quest
// that works in the folder itself has no "before" to go back to, so a failure there counts as its own.)
//
// A folder's Stop hooks (hooks.service.ts) run here too, after its commands, as more of its checks:
// a hook that blocks is a ✗ like a failing command. A folder with Stop hooks and no commands is
// checked by its hooks alone: nothing is looked for there.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { filesWrittenBy, snapshotBeforeShell } from "../run/checkpoints.service.js";
import { currentSignal, currentWorkspaces } from "../run/context.service.js";
import { emit } from "../run/events.service.js";
import { linkRoot, linkedDisplayPath, loadLinks } from "./links.service.js";
import { asItWas, Adrift } from "./questtrees.service.js";
import { runFoundChecksOn } from "../outposts/settings.service.js";
import { autoApproval, shellRule } from "../run/shell.service.js";
import { godOn, runShell, sandboxOn, sandboxPlanFor } from "../../tools/tools.tool.js";
import { w } from "../crew/words.service.js";
import { hooksOf, stopHooks, workedBefore } from "../run/hooks.service.js";

const CHECK_TIMEOUT_MS = 10 * 60_000; // (a Stop hook's too: TIMEOUT_MS in hooks.service.ts)
const TAIL = 3000;

// Writing, not code: a change that is only these needs no checks and no review.
export const isDoc = (path: string) => /\.(md|mdx|markdown|txt|rst|adoc)$/i.test(path);

// The checks a folder most likely has, read from its own files: the typecheck, lint and test
// scripts of its package.json (run with the package manager its lockfile names), the check, lint
// and test targets of its Makefile, and the standard ones for Cargo and Go. Only fixed command
// forms come out of this, never text taken from the files.
export function likelyChecks(dir: string): string[] {
  const has = (file: string) => existsSync(join(dir, file));
  const found: string[] = [];
  try {
    const scripts = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))?.scripts ?? {};
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
    for (const name of ["typecheck", "lint", "test"]) {
      const script = scripts[name];
      if (typeof script !== "string" || !script.trim()) continue;
      if (name === "test" && /no test specified/i.test(script)) continue; // what `npm init` leaves there
      found.push(name === "test" && pm === "npm" ? "npm test" : `${pm} run ${name}`);
    }
  } catch { /* no package.json, or not one that can be read */ }
  try {
    const makefile = readFileSync(join(dir, "Makefile"), "utf8");
    for (const target of ["check", "lint", "test"]) if (new RegExp(`^${target}\\s*:(?!=)`, "m").test(makefile)) found.push(`make ${target}`);
  } catch { /* no Makefile */ }
  if (has("Cargo.toml")) found.push("cargo check", "cargo test");
  if (has("go.mod")) found.push("go vet ./...", "go test ./...");
  return found.slice(0, 6);
}

// What is said when a quest changed files in a folder that has no checks: nothing ran, and what could.
// (No line of it starts with ✗: nothing failed, so nobody is sent back.)
// campMade: a project the camp started, where found checks run once they'd run without asking.
export function noChecksNote(link: string, found: string[], campMade = false): string {
  return `No automatic checks ran in links/${link}: none are set up for that folder.` + (found.length
    ? ` Likely ones found there: ${found.map((c) => "`" + c + "`").join(", ")}. Added as the folder's checks (on its project page), they run after every change.` +
      (campMade ? ` It's a project the ${w("camp")} started, so these also run by themselves with the sandbox on, or once they're on your allow list.` : "")
    : ` The ${w("camp")} found none there it could suggest.`);
}

// Whether a command would run without asking under your own choices: never past your deny or ask
// rules; otherwise in the sandbox, in god mode with you here, or when your allow list covers it.
export const runsUnasked = (command: string) => !shellRule(command) && (sandboxOn() || godOn() || autoApproval(command) === "yours");

// unchecked: the folders a quest changed that had no checks to run, each with the likely ones found there.
export type ChecksReport = { text: string; unchecked: { link: string; found: string[]; campMade?: boolean }[] };

// What a failing run says failed: its lines that name a failure, without what differs from run to
// run (colours, how long it took) or grows with work that passes (how many passed, the total).
// Two runs that failed the same way give the same lines; a new failure adds one or changes a count.
export function failureLines(out: string): Set<string> {
  const lines = new Set<string>();
  for (const raw of out.split("\n")) {
    const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
      .replace(/\(?\b\d+(\.\d+)?\s?(ms|s|sec|secs|seconds|m|min)\b\)?/g, "")
      .replace(/\b\d+\s+(passed|passing|pass|skipped|todo|pending|cancelled|total)\b/gi, "")
      .replace(/\(\d+\)/g, "").replace(/\s+/g, " ").trim();
    if (/\b(fail(ed|ing|ure|ures|s)?|errors?|not ok|panic(ked)?|exception)\b|[✖✗✕×]|^exit code/i.test(line)) lines.add(line);
  }
  return lines;
}
// Whether a failure is one the folder already had: the same command failed before the changes,
// and everything this run says failed, that one said too.
export function sameFailure(before: string, after: string): boolean {
  const was = failureLines(before), now = failureLines(after);
  return now.size > 0 && [...now].every((l) => was.has(l));
}
const failedRun = (out: string) => /^(Exit code|Couldn't run|Stopped)/.test(out);

// again: the crew member was sent back by a failing check already (a Stop hook reads it as stop_hook_active).
export async function checkChanges(runKey: string, who: { who: string; emoji: string; questId?: string }, opts: { crew?: string; again?: boolean } = {}): Promise<ChecksReport> {
  const written = filesWrittenBy(runKey);
  const touched = written.map((abs) => linkedDisplayPath(abs) ?? "");
  const blocks: string[] = [];
  const unchecked: ChecksReport["unchecked"] = [];
  for (const link of loadLinks()) {
    const here = touched.filter((p) => p.startsWith(`links/${link.name}/`));
    if (!here.length) {
      // The file tools wrote nothing here, but a command may have changed files (sed -i, codegen):
      // the folder's Stop hooks look at what changed in it since the run first worked there.
      if (workedBefore(runKey, link) && !currentSignal()?.aborted) {
        const lines = await stopHooks(runKey, link, [], { who, depth: 1, crew: opts.crew, again: opts.again });
        if (lines.length) blocks.push(`Automatic checks in links/${link.name} (run by the ${w("camp")} after the changes):\n${lines.join("\n")}`);
      }
      continue;
    }
    const dir = linkRoot(link);
    let commands = link.verify ?? [];
    let header = `Automatic checks in links/${link.name} (run by the ${w("camp")} after the changes):`;
    // (Its own Stop hooks, and its repository's if trusted as it is now; the feed hears if those are off.)
    const stops = hooksOf(link, (text) => emit({ type: "notice", ...who, depth: 1, text })).some((h) => h.event === "Stop");
    if (!commands.length && !stops) {
      if (here.every(isDoc)) continue; // only writing changed: nothing to check
      const found = likelyChecks(dir);
      const own = !!link.campMade && found.length > 0 && found.every(runsUnasked);
      if ((!runFoundChecksOn() && !own) || !found.length) {
        unchecked.push({ link: link.name, found, ...(link.campMade ? { campMade: true } : {}) });
        blocks.push(noChecksNote(link.name, found, link.campMade));
        continue;
      }
      commands = found;
      header = link.campMade
        ? `Automatic checks in links/${link.name} (none are set up for it: these were found in the project the ${w("camp")} started, and run by it after the changes):`
        : `Automatic checks in links/${link.name} (none are set up for it: these were found there and run by the ${w("camp")} after the changes):`;
    }
    await snapshotBeforeShell(dir, linkedDisplayPath, who.who); // a check can change files too (a formatter, codegen)
    const lines: string[] = [];
    const run = (command: string) => runShell(command, { signal: currentSignal(), cwd: dir, timeoutMs: CHECK_TIMEOUT_MS, sandbox: sandboxOn() ? sandboxPlanFor(dir) : undefined });
    // The quest's own worktree, if that's where it worked: what it was cut from is its "before".
    const ws = currentWorkspaces()[link.name];
    const cut = ws?.base && ws.path === dir ? { path: ws.path, branch: ws.branch, base: ws.base } : null;
    for (const command of commands) {
      if (currentSignal()?.aborted) break;
      emit({ type: "tool", ...who, depth: 1, tool: "check", input: `${command}  (links/${link.name})` });
      const out = await run(command);
      const failed = failedRun(out);
      if (!failed) {
        lines.push(`✓ ${command}`);
        emit({ type: "notice", ...who, depth: 1, text: `✓ check: ${command}` });
        continue;
      }
      // Was it already failing? Only a stopped run isn't asked: there's no time for it.
      let before: string | null = null;
      if (cut && !out.startsWith("Stopped") && !currentSignal()?.aborted) {
        emit({ type: "tool", ...who, depth: 1, tool: "check", input: `${command}  (links/${link.name}, as it was before these changes)` });
        before = await asItWas(cut, () => run(command)).catch((e) => { if (e instanceof Adrift) throw e; return null; }); // (its work isn't in its worktree: nothing may go on there)
      }
      const wasFailing = before !== null && failedRun(before) && !before.startsWith("Stopped");
      if (wasFailing && sameFailure(before!, out)) {
        const said = [...failureLines(out)].slice(0, 12).map((l) => `  ${l}`).join("\n");
        lines.push(`⚠ ${command}\n  (It fails, and it failed in the same way before these changes were made: run again by the ${w("camp")} on the folder as it was. It isn't held against this work, and nobody is sent back for it. Tell the user it's failing.)\n${said}`);
        emit({ type: "notice", ...who, depth: 1, text: `⚠ check: ${command} (already failing before these changes)` });
        continue;
      }
      const note = wasFailing ? `(This command was already failing before these changes, but not in the same way: what's below includes something new.)\n` : "";
      lines.push(`✗ ${command}\n${note}${out.length > TAIL ? "…" + out.slice(-TAIL) : out}`);
      emit({ type: "notice", ...who, depth: 1, text: `✗ check: ${command}` });
    }
    if (stops && !currentSignal()?.aborted) {
      const files = written.filter((_, i) => touched[i].startsWith(`links/${link.name}/`));
      lines.push(...await stopHooks(runKey, link, files, { who, depth: 1, crew: opts.crew, again: opts.again }));
    }
    if (lines.length) blocks.push(`${header}\n${lines.join("\n")}`);
  }
  return { text: blocks.join("\n\n"), unchecked };
}

// The same, as the text that goes on the end of the quest's report.
export const runChecks = async (runKey: string, who: { who: string; emoji: string; questId?: string }): Promise<string> => (await checkChanges(runKey, who)).text;
