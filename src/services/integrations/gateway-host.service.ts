// The outpost as a chat gateway sees it (gateway.service.ts): mission control hands this over once it's
// listening. A request from a chat thread goes to mission control's own /api/send, from this
// machine with its key, so it's queued, filed and shown in the page exactly as if it had been typed
// in the message box there.

import { onEvent } from "../run/events.service.js";
import { checkpointDiff } from "../run/checkpoints.service.js";
import { markConversationVia, projectOf } from "../projects/conversations.service.js";
import { isConfidential, webAccessOf } from "../run/webaccess.service.js";
import { giveFeedback } from "../memory/feedback.service.js";
import { describeJobs } from "../jobs/jobs.service.js";
import { formatQuests, isWork, recentQuests } from "../../stores/questlog.store.js";
import { badgesText } from "../crew/crewbadges.service.js";
import { allTurns, carriedOnBy, cutOffStatus, turnOf } from "../../stores/threads.store.js";
import { stoppedByYou } from "../../stores/runchain.store.js";
import { say, w } from "../crew/words.service.js";
import { helpText } from "../../shared/commands.js";
import { confidentialNote, type CommandCtx, type GatewayHandlers, type Host, type Outcome } from "./gateway.service.js";

// A confidential project (web: careful, or off): nothing from it is posted to a chat app.
const confidentialProject = (id: string | undefined) => isConfidential(webAccessOf(id));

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
    // No memory or wiki here: what the crew remembers isn't filed by project, so it could carry what
    // was learned in a confidential one. No weekly review either: it quotes the week's requests, your
    // notes and its errors from every project. Those stay on the page and in the terminal.
    // The log, leaving out runs filed under a confidential project.
    log: () => block(formatQuests(recentQuests(40).filter((q) => isWork(q) && !confidentialProject(q.project)).slice(-15))),
    jobs: () => describeJobs(),
    // The crew's badges: names, counts and streaks, nothing of what any run was about.
    badges: () => block(badgesText()),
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

// How a run ended, as its turn has it. The outpost closing ends a run as "stopped" too, or leaves it
// "interrupted": those have no last word until they're picked up, where one you stopped has had it.
// left: whether a run that was cut off waits for someone to resume it. Only asked of one that was.
export function runOutcome(run: string, left: (run: string) => boolean = () => false): Outcome | undefined {
  const by = carriedOnBy(run);
  if (by) return { by };
  const t = turnOf(run);
  if (!t) return undefined;
  if (cutOffStatus(t.status) || (t.status === "stopped" && !stoppedByYou(t.thread, run))) return t.status !== "running" && left(run) ? { left: true } : undefined;
  // (A failure is kept with what it had said by then, which isn't posted when it fails either.)
  const why = t.status === "error" ? t.reply.match(/^\[Failed: ([\s\S]*?)\](?:\n|$)/)?.[1] : undefined;
  return { status: t.status, text: why ?? t.reply };
}

// left: whether a run a restart cut off is waiting to be resumed by hand (queue.service.ts, leftForYou).
export function gatewayHost(o: { base: string; token: string; busy: (conversation: string) => boolean; left?: (run: string) => boolean; label?: string }): Host {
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
    confidential: (conversation) => confidentialProject(projectOf(conversation).id),
    mark: (conversation, via) => markConversationVia(conversation, via),
    outcome: (run) => runOutcome(run, o.left),
    handlers: gatewayHandlers(label),
    fill: say,
  };
}
