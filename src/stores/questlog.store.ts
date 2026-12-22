// The quest log: one line of JSON per quest in camp/quest-log.jsonl.
// Who went, what they were asked, how it ended, which model, how long, and what it cost in tokens.
// Mission control reads it for run history, usage, and XP.

import { subscriptionOf, type RunnerId } from "../shared/runners.js";
import { existsSync, statSync } from "node:fs";
import type { AgentResult, RunSkills } from "../services/run/agent.service.js";
import { emit } from "../services/run/events.service.js";
import { costKept, guessed, oldCostOf, usd } from "../services/run/costs.service.js";
import { currentExpeditionId, currentProjectId } from "../services/run/context.service.js";
import { appendLine, readJsonl } from "../utils/atomic.js";
import { flat as clip } from "../utils/helpers.js";
import { currentName } from "../services/crew/crew.service.js";
import { w } from "../services/crew/words.service.js";
import { dateTime } from "../shared/dates.js";
import { guessNote } from "../shared/guess.js";
import { redact } from "../utils/redact.js";
import { campFile } from "../config/paths.js";

export const QUEST_LOG_PATH = campFile("quest-log.jsonl");

export type QuestEntry = {
  time: string;                          // ISO time the quest started
  // Quartermaster run, adventurer dispatch, scheduled run; or one turn of Velocity's crew member
  // (velocity.service.ts), or one of the camp's own small jobs (small.provider.ts: a name for a
  // conversation, a summary), which are on the log for what they cost and are no run of the crew's work.
  kind: "expedition" | "quest" | "job" | "velocity" | "small";
  character: string;
  job?: string;
  expedition?: string;                   // the expedition a dispatched quest belonged to
  project?: string;                      // the project its conversation is filed under
  task: string;                          // first 200 chars of the request or brief
  result: string;                        // first 300 chars of the report or summary
  status: AgentResult["status"] | "error";
  model: string;
  effort?: string;
  turns: number;
  seconds: number;
  usage: AgentResult["usage"];
  contextTokens?: number;                // what its last model request read in (input + cache read + cache write): how full its context was at the end
  session?: string;                      // that run's full transcript (camp/agents/<id>/sessions/…)
  runtime?: "api" | "claude-code" | RunnerId; // API key, your Claude subscription through Claude Code, or a runner on its own sign-in (no dollar cost)
  costUsd?: number;                      // what it cost, worked out as it was logged (on a subscription, Claude Code's own figure at API prices). Older lines may have none.
  guessedUsd?: number;                   // how much of that was counted at the stand-in price, for a model whose price wasn't known (costs.service.ts)
  // Auto: what you picked, and each model it ran on with the reason (model is the last of them).
  route?: { choice: string; steps: { model: string; effort?: string; trigger: string; reason: string }[] };
  // What it ran on (trace.store.ts's RunStamp), so a change in how runs go can be put beside what changed:
  quest?: string;    // the dispatch it was, within its expedition (the feed's questId)
  run?: string;      // its own id: <expedition>:<quest>:<agent>:<n>, as in the routing and ops logs
  commit?: string;   // the build of the app: the git commit, "+<hash>" when there were uncommitted edits
  prompt?: string;   // hash of its system prompt (the text is in camp/blobs/)
  tools?: string;    // hash of its tool definitions
  skills?: string;   // hash of the skills it could read
  skillUse?: RunSkills; // which skills it had in full, was pointed to, and opened
  trace?: string;    // everything it was sent and sent back, turn by turn (camp/traces/…)
};

// A line that is the crew's work: every one but a Velocity turn, which works the app, and a small job
// of the camp's own. Those two are counted only for what they cost. What counts runs (the weekly review, the reports, the log read out) asks this.
export const isWork = (q: Pick<QuestEntry, "kind">): boolean => q.kind !== "velocity" && !isSmall(q);
export const isSmall = (q: Pick<QuestEntry, "kind">): boolean => q.kind === "small";

// What a quest cost: Claude Code's own figure when it ran on the subscription (an estimate at API
// prices, not a bill) and the run's own when it kept one. A line with none on it was logged before every
// line kept one: it's worth what it was shown at then (oldCostOf), and no price known since changes it.
export function questCost(q: Pick<QuestEntry, "model" | "usage" | "costUsd">): number {
  return q.costUsd ?? oldCostOf(q.model, q.usage);
}
// What some lines cost together, and how much of it is a guess. Every total made from the log is made
// here, and says so when part of it is one: withGuess puts it in words beside the sum.
export type Spend = { usd: number; guessed: number };
export function spendOf(entries: readonly Pick<QuestEntry, "model" | "usage" | "costUsd" | "guessedUsd">[]): Spend {
  return entries.reduce((s, q) => ({ usd: s.usd + questCost(q), guessed: s.guessed + (q.guessedUsd ?? 0) }), { usd: 0, guessed: 0 });
}
export const withGuess = (amount: string, part: number): string => (part > 0 ? `${amount} (${guessNote(usd(part))})` : amount);

export function logQuest(
  kind: QuestEntry["kind"],
  character: string,
  task: string,
  started: Date,
  result: AgentResult,
  job?: string,
  project: string | undefined = currentProjectId(),
  run: string | undefined = currentExpeditionId() // a lead's own run is logged after it ends, so it says which
) {
  const entry: QuestEntry = {
    time: started.toISOString(),
    kind,
    character,
    ...(job ? { job } : {}),
    ...(run ? { expedition: run } : {}),
    ...(project && project !== "general" ? { project } : {}),
    task: redact(clip(task, 200)),
    result: redact(clip(result.text, 300)),
    status: result.status,
    model: result.model,
    ...(result.effort ? { effort: result.effort } : {}),
    turns: result.turns,
    seconds: Math.round((Date.now() - started.getTime()) / 1000),
    usage: result.usage,
    ...(result.lastInput ? { contextTokens: result.lastInput } : {}),
    ...(result.session ? { session: result.session } : {}),
    ...(result.runtime ? { runtime: result.runtime } : {}),
    ...costKept(result),
    ...(result.route ? { route: { choice: result.route.choice, steps: result.route.steps.map(({ model, effort, trigger, reason }) => ({ model, ...(effort ? { effort } : {}), trigger, reason })) } } : {}),
    ...(result.stamp ?? {}),
    ...(result.skills ? { skillUse: result.skills } : {}),
  };
  put(entry);
}

// One of the camp's own small jobs: what it was for, how it ended and what it cost. Its answer isn't kept here.
export const SMALL_JOBS = "Small jobs"; // whose line it is: nobody's in the crew
export function logSmall(what: string, started: Date, r: { model: string; usage: AgentResult["usage"]; costUsd: number; guessedUsd?: number; ended: string; turns?: number; runtime?: QuestEntry["runtime"] }, project: string | undefined = currentProjectId(), run: string | undefined = currentExpeditionId()) {
  put({
    time: started.toISOString(), kind: "small", character: SMALL_JOBS,
    ...(run ? { expedition: run } : {}), ...(project && project !== "general" ? { project } : {}),
    task: redact(clip(what, 200)), result: "", status: r.ended === "done" ? "done" : r.ended === "cut_off" ? "cut_off" : r.ended === "refused" ? "refused" : r.ended === "you_stopped" ? "stopped" : "error",
    model: r.model, turns: r.turns ?? 1, seconds: Math.round((Date.now() - started.getTime()) / 1000), usage: r.usage, costUsd: r.costUsd, ...guessed(r.guessedUsd),
    ...(r.runtime ? { runtime: r.runtime } : {}),
  });
}

function put(entry: QuestEntry) {
  // Add to the cache so the next read doesn't re-parse the whole file, but only when the cache
  // matched the file just before this write and the file grew by this line alone (another process may
  // have added one of its own meanwhile); otherwise drop it and let the next read rebuild.
  const stamp = () => { try { const st = statSync(QUEST_LOG_PATH); return { key: `${st.mtimeMs}:${st.size}`, size: st.size }; } catch { return null; } };
  const was = stamp();
  const before = was && cache && cache.path === process.cwd() + "/" + QUEST_LOG_PATH && cache.key === was.key ? cache : null;
  const line = JSON.stringify(entry);
  appendLine(QUEST_LOG_PATH, line);
  const now = stamp();
  const key = was && now?.size === was.size + Buffer.byteLength(line) + 1 ? now.key : null;
  cache = before && key ? { path: before.path, key, entries: [...before.entries, entry] } : null;
  emit({ type: "changed", what: "log" });
}

// The whole log, parsed once and reused until the file changes (mission control asks for it on
// every refresh, and the log only ever grows).
let cache: { path: string; key: string; entries: QuestEntry[] } | null = null;
export function allQuests(): QuestEntry[] {
  if (!existsSync(QUEST_LOG_PATH)) return [];
  const st = statSync(QUEST_LOG_PATH);
  const key = `${st.mtimeMs}:${st.size}`;
  const path = process.cwd() + "/" + QUEST_LOG_PATH;
  if (cache?.key === key && cache.path === path) return cache.entries;
  const entries = readJsonl<QuestEntry>(QUEST_LOG_PATH);
  cache = { path, key, entries };
  return entries;
}

export function recentQuests(n = 15): QuestEntry[] {
  return allQuests().slice(-n);
}

// For /log: a compact view, newest last.
export function formatQuests(entries = recentQuests()): string {
  if (entries.length === 0) return `The ${w("log")} is empty.`;
  return entries
    .map((e) => {
      const when = dateTime(e.time);
      const u = e.usage;
      const cached = u.input + u.cacheRead > 0 ? Math.round((100 * u.cacheRead) / (u.input + u.cacheRead + u.cacheWrite)) : 0;
      const tokens = `${((u.input + u.cacheRead + u.cacheWrite) / 1000).toFixed(1)}k in (${cached}% cached), ${(u.output / 1000).toFixed(1)}k out`;
      const name = currentName(e.character); // the log keeps the name of the day: show who that is now
      const who = e.job ? `${name} [job: ${e.job}]` : name;
      const cost = `${subscriptionOf(e.runtime) ? `subscription (${subscriptionOf(e.runtime)}), no dollar cost,` : `${withGuess(usd(questCost(e)), e.guessedUsd ?? 0)}${e.runtime === "claude-code" ? " est. (subscription)" : ""}`} on ${e.model.replace(/^claude-/, "")}`;
      // (The camp's own small jobs are nobody's work: one line, said as what they are, with no reply to show.)
      if (isSmall(e)) return `${when}  small job      ${e.status.padEnd(12)} ${e.seconds}s, ${tokens}, ${cost}\n      ${w("camp")}'s own: ${e.task}`;
      return `${when}  ${who.padEnd(14)} ${e.status.padEnd(12)} ${e.seconds}s, ${e.turns} turns, ${tokens}, ${cost}\n` +
        `      asked: ${e.task}\n      result: ${e.result}`;
    })
    .join("\n");
}

// The quests an expedition sent out, in the order they set out (one sent back to fix a failed check is a line of its own).
export const questsOf = (expedition: string) => allQuests().filter((q) => q.expedition === expedition && q.kind === "quest");
// What an expedition's quests cost, and the camp's small jobs done for it, from their log lines (the
// Quartermaster's own run is logged outside the expedition, so whoever has its result adds that).
export const questsSpendOf = (expedition: string): Spend => spendOf(allQuests().filter((q) => q.expedition === expedition && (q.kind === "quest" || isSmall(q))));

// When each expedition that went well finished (its start plus how long it took), oldest first,
// for those that finished at or after `since` (ms). The page carves Halloween's pumpkins from these.
export function expeditionsFinished(entries: readonly QuestEntry[], since: number): string[] {
  const ends: number[] = [];
  for (const q of entries) {
    if (q.kind !== "expedition" || q.status !== "done") continue;
    const end = Date.parse(q.time) + (q.seconds || 0) * 1000;
    if (end >= since) ends.push(end);
  }
  return ends.sort((a, b) => a - b).map((t) => new Date(t).toISOString());
}
