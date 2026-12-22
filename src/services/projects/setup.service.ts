// Setup for new worktrees: commands you list for a linked repository ("setup" in camp/links.json,
// or the folder's card under Connectors), run once in each worktree the camp creates for it,
// before the crew starts work there. A new worktree has none of the checkout's installed
// dependencies or untracked config, so without this the first check (or the first test run)
// fails for a reason that has nothing to do with the change.
//
// They're your commands, so they run without asking. With you here they run outside the shell
// sandbox, because installs need the network; that's the same trust as a command you approve. They
// run only in a worktree the camp just made (never in your linked checkout or a worktree you
// picked), and only once: the workspace is marked ready, and a follow-up in the same worktree
// doesn't run them again.
//
// With nobody here (a job, a trigger, the watcher, or anything outside a run, where nothing says:
// maybeUnattended) they run in the sandbox planned for the worktree, like a command you allowed
// (bashFor in tools.tool.ts), and not at all on a machine that has none. The commands are yours,
// but what they run isn't: "npm ci" runs the install scripts of whatever the worktree's branch
// names, and a trigger's branch can be one somebody else pushed. In the sandbox only the hosts
// you allowed are reached (none on Linux), so an install that needs the network fails there and
// says so; what the crew is told names the sandbox as the likely reason.

import { currentSignal, maybeUnattended } from "../run/context.service.js";
import type { Workspace } from "../run/context.service.js";
import { emit } from "../run/events.service.js";
import { findLink } from "./links.service.js";
import { runShell, sandboxPlanFor } from "../../tools/tools.tool.js";
import { sandboxAvailable, SANDBOX_NEEDS } from "../run/sandbox.service.js";
import { w as word } from "../crew/words.service.js";

const SETUP_TIMEOUT_MS = 15 * 60_000;
const TAIL = 2000;
const failedOut = (out: string) => /^(Exit code|Couldn't run|Stopped|Not run)/.test(out);

// Runs the setup for every workspace that the camp created and hasn't set up yet. Returns a short
// note for the crew's prompt ("" when there was nothing to do), so they know what's installed and
// what failed. A failing command stops that worktree's setup; the rest still run.
const BOXED = "This run is unattended, so the setup ran in the sandbox: no network beyond the hosts you allowed, and nothing written outside the worktree and the temp folders. If that's why it failed, say so and carry on without it.";
const NO_BOX = `Nobody is watching this run, so the setup of a new worktree runs only inside the sandbox, and this machine has none. ${SANDBOX_NEEDS}`;
// `o` is for the tests: whether nobody is watching, and whether this machine has a sandbox.
export async function setUpWorkspaces(workspaces: Record<string, Workspace> | undefined, who: { who: string; emoji: string }, o: { unattended?: boolean; sandbox?: boolean } = {}): Promise<string> {
  const notes: string[] = [];
  const boxed = o.unattended ?? maybeUnattended();
  const available = o.sandbox ?? sandboxAvailable();
  for (const w of Object.values(workspaces ?? {})) {
    if (!w.created || w.ready) continue;
    const commands = findLink(w.link)?.setup ?? [];
    w.ready = true; // once, whatever happens: a failed setup is reported, not retried on every reply
    if (!commands.length) continue;
    const lines: string[] = [];
    if (boxed && !available) {
      for (const command of commands) emit({ type: "notice", ...who, depth: 0, text: `⊘ setup: ${command} (not run: nobody is watching this run, so a new worktree's setup runs only inside the sandbox, and this machine has none)` });
      notes.push(`Setup of the new worktree for links/${w.link} wasn't run. ${NO_BOX}\nNot run:\n${commands.map((c) => `⊘ ${c}`).join("\n")}`);
      continue;
    }
    // (web "on": with the project's Web access Off it still has the hosts you allowed. It installs
    // packages, which is no use without them; the commands are yours, and the crew hasn't started.)
    for (const command of commands) {
      if (currentSignal()?.aborted) break;
      emit({ type: "tool", ...who, depth: 0, tool: "setup", input: `${command}  (new worktree of links/${w.link})` });
      const out = await runShell(command, { signal: currentSignal(), cwd: w.path, timeoutMs: SETUP_TIMEOUT_MS, ...(boxed ? { sandbox: sandboxPlanFor(w.path), web: "on" as const } : {}) });
      const failed = failedOut(out);
      emit({ type: "notice", ...who, depth: 0, text: `${failed ? "✗" : "✓"} setup: ${command}${failed && boxed ? " (it ran in the sandbox: nobody is watching this run)" : ""}` });
      lines.push(failed ? `✗ ${command}\n${boxed ? `(${BOXED})\n` : ""}${out.length > TAIL ? "…" + out.slice(-TAIL) : out}` : `✓ ${command}`);
      if (failed) break;
    }
    if (lines.length) notes.push(`Setup of the new worktree for links/${w.link} (run by the ${word("camp")} before you started):\n${lines.join("\n")}`);
  }
  return notes.join("\n\n");
}
