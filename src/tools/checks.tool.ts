// watch_checks: hand the wait for a pull request's checks (CI) to the outpost, so the run that
// pushed can end. It looks once, tells the crew member how they stand, and from there the outpost
// watches (checkwatch.service.ts) and tells the user in the conversation.
import { statSync } from "node:fs";
import { currentExpeditionId, currentSignal, currentThread, inSideRun, isHeadless } from "../services/run/context.service.js";
import { canWatchFor, checksWatchedHere, FIELDS, readChecks, watchChecks, type Seen } from "../services/projects/checkwatch.service.js";
import { linkedDisplayPath } from "../services/projects/links.service.js";
import { gitRemotes, prRef, remoteMatches, runGh } from "./prtool.tool.js";
import { campPath, type Tool } from "./tools.tool.js";

export function watchChecksFor(self: string): Tool {
  return {
    def: {
      name: "watch_checks",
      description:
        "Have the outpost watch a pull request's checks (CI) after you finish, and tell the user how they came out, with a button that sends you to a failure. " +
        "Call it after a push in place of waiting for CI, then finish your turn: it returns at once with how they stand. Once per pull request: it follows later pushes. " +
        "Wait for checks yourself only when your brief has work to do after they pass.",
      input_schema: {
        type: "object",
        properties: {
          pr: { type: "string", description: "Its number or github.com link. Leave out for the checked-out branch's own." },
          in: { type: "string", description: "The linked repository: links/<name>." },
        },
      },
    },
    run: async ({ pr, in: where = "." }) => {
      const thread = currentThread(), expedition = currentExpeditionId();
      if (!checksWatchedHere() || isHeadless() || inSideRun() || !thread || !expedition || !canWatchFor(thread)) {
        return "Not watched: nothing carries on here after this run ends. Look at the checks once with `gh pr checks`, and say in your report how they stood.";
      }
      const dir = campPath(String(where), "read", self);
      if (!statSync(dir).isDirectory()) return `${where} is a file. Put the repository folder in "in".`;
      const signal = currentSignal();
      const which: string[] = [];
      if (pr !== undefined && String(pr).trim()) {
        const ref = prRef(pr);
        if ("error" in ref) return ref.error;
        if (ref.repo) {
          const remotes = await gitRemotes(dir, signal);
          if (!remotes.ok || !remoteMatches(remotes.out, ref.repo)) return `That link is to ${ref.repo}, which isn't the repository in ${where}. Put that repository's folder in "in"; if it isn't linked, ask the user to link it.`;
        }
        which.push(ref.number);
      }
      const r = await runGh(["pr", "view", ...which, "--json", FIELDS], dir, signal);
      if (!r.ok) return r.out;
      let seen: Seen;
      try { seen = readChecks(JSON.parse(r.out)); } catch { return "GitHub's answer couldn't be read."; }
      if (!seen.number || !seen.url) return "GitHub's answer couldn't be read.";
      if (seen.state !== "OPEN") return `#${seen.number} is ${seen.state.toLowerCase()}, so there's nothing to watch.`;
      // (The folder it's asked from later is the linked one: this run's worktree may be gone by then.)
      const link = linkedDisplayPath(dir)?.split("/")[1];
      watchChecks({ thread, expedition, who: self, ...(link ? { link } : {}), seen });
      const done = seen.total - seen.running;
      return `Watching the checks on #${seen.number} (${seen.url}). ` +
        (seen.total ? `Now: ${done} of ${seen.total} finished${seen.failed.length ? `, ${seen.failed.length} failed` : ""}. ` : "None have started yet. ") +
        (seen.conflicts ? "It conflicts with its base, so GitHub may not start any. " : "") +
        "The user is told here when they finish. Don't wait for them: finish your turn.";
    },
  };
}
