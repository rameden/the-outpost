// The outpost as a chat gateway sees it (gateway.ts): mission control hands this over once it's
// listening. A request from a chat thread goes to mission control's own /api/send, from this
// machine with its key, so it's queued, filed and shown in the page exactly as if it had been typed
// in the message box there.

import { CREW, findCrew } from "./crew.js";
import { onEvent } from "./events.js";
import { checkpointDiff } from "./checkpoints.js";
import { getProject, markConversationVia, projectOf } from "./conversations.js";
import { giveFeedback } from "./feedback.js";
import { describeJobs } from "./jobs.js";
import { readMemory, recentSessions } from "./memory.js";
import { formatQuests, recentQuests } from "./questlog.js";
import { allTurns } from "./threads.js";
import { wikiIndex } from "./wiki.js";
import { say, w } from "./words.js";
import { helpText } from "./commands.js";
import { confidentialNote, type CommandCtx, type GatewayHandlers, type Host } from "./gateway.js";

// A confidential project (web: careful, or off): nothing from it is posted to a chat app.
export const isConfidential = (web: string | undefined) => web === "careful" || web === "off";
const confidentialProject = (id: string | undefined) => isConfidential(getProject(id)?.settings?.web);

const block = (text: string) => "```\n" + text.replace(/```/g, "ʼʼʼ").trim() + "\n```";

export function gatewayHandlers(label: string): GatewayHandlers {
  const rate = (rating: "up" | "down", note: string, ctx: CommandCtx) => {
    if (!ctx.lastRun) return "There's nothing in this thread to rate yet.";
    try {
      const f = giveFeedback(ctx.lastRun, { rating, note: note || undefined, keep: true });
      return `${f.rating === "up" ? "👍" : "👎"} Noted.${f.kept ? ` Your note was added to ${f.kept}.` : " Add a note (!bad be briefer) and it's kept for next time."}`;
    } catch (e: any) {
      return `That wasn't noted: ${e?.message ?? e}`;
    }
  };
  return {
    help: () => block(helpText("gateway", say).replace(/^(\s+)\//gm, "$1!")),
    good: (arg, ctx) => rate("up", arg, ctx),
    bad: (arg, ctx) => rate("down", arg, ctx),
    diff: (_arg, ctx) => {
      if (!ctx.lastRun) return "Nothing has run in this thread yet.";
      if (ctx.confidential) return confidentialNote(label);
      const d = checkpointDiff(ctx.lastRun);
      if (!d.files.length) return `The last ${w("expedition")}'s file tools didn't change any files.`;
      return `${block(d.files.map((f) => `${f.change.padEnd(9)} ${f.path}`).join("\n"))}\n${block(d.diff)}`;
    },
    // What a crew member remembers is everyone's, not one project's: it may carry what they learned in a
    // confidential one. It's said here as it is; turn this command off if that matters (see the report).
    memory: (arg) => {
      const name = arg.split(/\s+/)[0];
      const who = findCrew(name);
      if (!who) return `No ${w("crew")} member named "${name}".`;
      const n = recentSessions(who.id, 100_000).length;
      return `${CREW[who.id].emoji} ${who.name}: ${n} session${n === 1 ? "" : "s"}\n\n${readMemory(who.id)}`;
    },
    wiki: () => wikiIndex(),
    // The log, leaving out runs filed under a confidential project.
    log: () => block(formatQuests(recentQuests(40).filter((q) => !confidentialProject(q.project)).slice(-15))),
    jobs: () => describeJobs(),
    reply: async (arg, ctx) => {
      const to = ctx.conversation ?? lastConversation();
      if (!to) return "There's nothing to reply to yet.";
      await ctx.request(arg, to);
    },
  };
}

function lastConversation(): string | undefined {
  const turns = allTurns();
  return turns[turns.length - 1]?.thread;
}
function latestRun(conversation: string): string | undefined {
  const turns = allTurns();
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].thread === conversation) return turns[i].expedition;
  // Not recorded yet (it's still waiting its turn): the conversation's id is its first run's id.
  return conversation;
}

export function gatewayHost(o: { base: string; token: string; busy: (conversation: string) => boolean; label?: string }): Host {
  const label = o.label ?? "Slack";
  return {
    async send(req) {
      const res = await fetch(`${o.base}/api/send`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-camp-token": o.token },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(120_000),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.id !== "string") throw new Error(String(data?.error ?? `the outpost answered ${res.status}.`));
      return { id: data.id, thread: typeof data.thread === "string" ? data.thread : data.id };
    },
    onEvent,
    latestRun,
    lastConversation,
    busy: o.busy,
    confidential: (conversation) => isConfidential(projectOf(conversation).settings?.web),
    mark: (conversation, via) => markConversationVia(conversation, via),
    handlers: gatewayHandlers(label),
    fill: say,
  };
}
