// The conversations every perf pass opens, written into the throwaway outpost's camp/ before it
// starts: the same text, the same ids and the same shape every time, so two runs read the same page.
//
// A row is one run of a conversation: your request and the answer, one card in the feed. The
// conversations have 50, 500 and 5,000 of them. Their answers are markdown of a few kinds (a
// paragraph, a list, a code block, a table) in a fixed rotation, and the last answer of each
// carries `perf-last-row`, which the page script looks for to know the last row is on screen.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SIZES = [50, 500, 5000] as const;
export type Size = (typeof SIZES)[number];
export const LAST_ROW = "perf-last-row";

const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");
// UUID-shaped ids, as the camp makes them, but fixed.
export const runId = (size: number, i: number) => `0000${hex(size, 4)}-0000-4000-8000-${hex(i, 12)}`;
export const threadOf = (size: number) => runId(size, 0);
export const titleOf = (size: number) => `Perf conversation, ${size.toLocaleString("en-US")} rows`;

const WORDS = "the page reads each run back from the camp and draws its card with the request above and the answer below while the stream keeps the feed in step with what the crew is doing now".split(" ");
const words = (seed: number, n: number) => Array.from({ length: n }, (_, k) => WORDS[(seed * 31 + k * 7) % WORDS.length]).join(" ");

// The answer for run i: one of five shapes, by i.
export function replyFor(size: number, i: number): string {
  const head = `Run ${i + 1} of ${size}: ${words(i, 18)}.`;
  const last = i === size - 1 ? `\n\nThe end of this conversation: \`${LAST_ROW}\`.` : "";
  switch (i % 5) {
    case 0: return `${head}\n\n${words(i + 1, 40)}.${last}`;
    case 1: return `${head}\n\n- ${words(i + 2, 8)}\n- ${words(i + 3, 10)}\n- \`src/services/run/agent.service.ts\` ${words(i + 4, 6)}${last}`;
    case 2: return `${head}\n\n\`\`\`ts\nexport function step${i}(xs: number[]): number {\n  return xs.filter((x) => x > ${i % 17}).reduce((a, b) => a + b, 0);\n}\n\`\`\`\n\n${words(i + 5, 12)}.${last}`;
    case 3: return `${head}\n\n| file | lines | status |\n|---|---|---|\n| a.ts | ${i % 300} | done |\n| b.ts | ${(i * 3) % 300} | open |\n\n${words(i + 6, 10)}.${last}`;
    default: return `## ${words(i + 7, 4)}\n\n${head} **${words(i + 8, 5)}**, then _${words(i + 9, 5)}_.${last}`;
  }
}

export type Turn = { thread: string; expedition: string; agent: string; direct: boolean; time: string; task: string; reply: string; status: string };

// The turns of one conversation, its newest ending `endsAt` (ms) and one minute between runs.
export function turnsOf(size: number, endsAt: number): Turn[] {
  const thread = threadOf(size);
  return Array.from({ length: size }, (_, i) => ({
    thread, expedition: runId(size, i), agent: "quartermaster", direct: false,
    time: new Date(endsAt - (size - 1 - i) * 60_000).toISOString(),
    task: i === 0 ? titleOf(size) : `Follow-up ${i}: ${words(i + 11, 9)}?`,
    reply: replyFor(size, i), status: "done",
  }));
}

// Write the conversations into an outpost's folder (it isn't running). What the outpost wrote on
// its own last time (the feed, the conversations' titles and marks) goes, so every pass starts the
// same: the 5,000 is the newest, then the 500, then the 50, all ending in the hour before `now`.
export function seed(outpostDir: string, now = Date.now()): { threads: Record<Size, string>; lines: number } {
  const camp = join(outpostDir, "camp");
  mkdirSync(camp, { recursive: true });
  for (const f of ["feed.jsonl", "conversations.json", "sides.jsonl", "queue.json"]) rmSync(join(camp, f), { force: true });
  const turns = SIZES.flatMap((size, k) => turnsOf(size, now - 3_600_000 + k * 60_000));
  writeFileSync(join(camp, "threads.jsonl"), turns.map((t) => JSON.stringify(t)).join("\n") + "\n");
  return { threads: Object.fromEntries(SIZES.map((s) => [s, threadOf(s)])) as Record<Size, string>, lines: turns.length };
}
