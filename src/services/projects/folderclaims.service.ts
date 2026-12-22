// A quest takes a linked folder at its first change there, not before it starts.
//
// A writing quest could change any folder of its conversation that was linked with edit access,
// and it used to take every one of them before it started (folderlock.service.ts): an Artificer
// changing one repository of a project held the project's other repositories too, and a quest
// that only needed one of those waited for it to finish. Now a quest takes a folder when a call
// of its is about to change something there: an edit_file or write_file there, or a bash command
// that runs there (its cwd, or a links/<name> it names) and isn't one of the built-in read-only
// ones (ls, git status, git diff…). What it does about a folder someone else holds is the quest's
// own (FolderClaims, set by sendQuest in quartermaster.service.ts): it never waits for it while it
// holds another, which is what keeps two quests from waiting on each other.
//
// The calls are found by what they name, as a folder's hooks find them (hooks.service.ts, linksOf).
// A command that reaches a folder some other way (an absolute path, a script that cds there) isn't
// seen: it works on the folder without taking it, as any command did on a folder it never named.

import type { Tool, ToolOutput } from "../../tools/tools.tool.js";
import { currentClaims } from "../run/context.service.js";
import { linksOf } from "../run/hooks.service.js";
import { atWorkIn, placesNamed, stopIfMoved } from "../run/atwork.service.js";
import { autoApproval } from "../run/shell.service.js";
import { loadLinks } from "./links.service.js";

const CHANGES = new Set(["edit_file", "write_file", "bash"]);

// The linked folders a call of this tool, with this input, is about to change (by name).
export function foldersChangedBy(tool: string, input: any, self?: string): string[] {
  if (!CHANGES.has(tool)) return [];
  // A built-in read-only command changes nothing, wherever it runs. (Only those: one you allowed
  // yourself may write, and with approvals set to ask nothing is "builtin", so everything counts.)
  if (tool === "bash" && typeof input?.command === "string" && autoApproval(input.command) === "builtin") return [];
  return [...linksOf(tool, input, loadLinks(), self).keys()].map((l) => l.name);
}

// The tool, taking the folders a call changes before it runs. What the quest has to say about
// that (it moved into a worktree of its own) comes first in what the call gives back; a folder it
// can't take refuses the call, with why.
// Outside the hooks (hooks.service.ts, hooked): a quest that moves into a worktree here has the
// hooks, the paths and the checks of that worktree from this call on.
export function claiming(t: Tool, self?: string): Tool {
  const run = t.run;
  if (!run || !("name" in t.def) || !CHANGES.has(t.def.name)) return t;
  const name = t.def.name;
  if (name === "write_file" && t.outputsOnly) return t; // (kept to its own outputs folder: no linked folder)
  return {
    ...t,
    run: async (input: any, ctx) => {
      const claims = currentClaims();
      const names = claims || name !== "bash" ? foldersChangedBy(name, input, self) : [];
      const note = claims && names.length ? await claims.claim(names) : "";
      // An edit in a folder that was switched to another branch under this run is refused, once the
      // folder is this quest's (a command is looked at by the tool, after any card: tools.tool.ts).
      const places = name === "bash" ? [] : placesNamed(loadLinks().filter((l) => names.includes(l.name)));
      const moved = stopIfMoved(places, self ?? "crew");
      if (moved) throw new Error(moved);
      const out = await atWorkIn(places, false, () => Promise.resolve(run(input, ctx)));
      return note ? before(out, note) : out;
    },
  };
}

function before(out: ToolOutput, note: string): ToolOutput {
  if (typeof out === "string") return `${note}\n\n${out}`;
  return [{ type: "text", text: note }, ...out];
}
