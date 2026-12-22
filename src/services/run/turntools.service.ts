// One turn's tool calls on the API loop: run, in order, each answered. Moved out of `runAgent`
// (agent.service.ts) so Stop between two calls, and what a call that never ran is answered with,
// can be tested with plain handlers and an AbortController. Steering, the wrap-up note and what
// the loop does with the calls afterwards stay in the loop.

import type Anthropic from "@anthropic-ai/sdk";
import type { Tool, ToolOutput } from "../../tools/tools.tool.js";
import { NOT_RUN_STOPPED, SIDE_BY_SIDE } from "../../providers/camptools.provider.js";
import { spillOutput } from "../../stores/spill.store.js";
import { resultText } from "./filecards.service.js";
import { noSuchTool } from "./webaccess.service.js";

export type TurnCall = { name: string; input: any; output: string; failed: boolean };

export type TurnTools = {
  handlers: Map<string, NonNullable<Tool["run"]>>;
  signal?: AbortSignal;
  /** Whose output a long result is spilled under (the crew member's id). */
  who: string;
  /** As each call starts: the `tool` event in the feed. */
  onTool: (block: Anthropic.ToolUseBlock) => void;
  notice: (text: string) => void;
};

// Claude can call one of the API's own tools (web search, web fetch) beside the crew's in one reply.
// The API then leaves its own call waiting, with no result in the reply, until it has the crew's
// results, and refuses a message that holds anything besides those (Opus 5.6 does this more often).
export function apiToolWaiting(content: any[]): boolean {
  const answered = new Set(content.flatMap((b) => (typeof b?.type === "string" && b.type.endsWith("_tool_result") ? [b.tool_use_id] : [])));
  return content.some((b) => b?.type === "server_tool_use" && !answered.has(b.id));
}

// This turn's tool calls, with all the results returned together, in order, in one message.
// Calls that only read, and dispatches (two dispatches = two quests side by side), run at the
// same time. Anything that writes, runs a command, or asks you goes one at a time, in the
// order it was called: two commands at once could trip over each other, and two approvals
// at once would have you answering out of order. The Claude Code runtime works the same way.
export async function runTurnTools(uses: Anthropic.ToolUseBlock[], { handlers, signal, who, onTool, notice }: TurnTools) {
  const runOne = async (block: any): Promise<Anthropic.ToolResultBlockParam> => {
    onTool(block);
    const handler = handlers.get(block.name);
    try {
      const out: ToolOutput = handler ? await handler(block.input) : noSuchTool(block.name);
      return { type: "tool_result" as const, tool_use_id: block.id, content: spillOutput(out, who), ...(handler ? {} : { is_error: true }) };
    } catch (err: any) {
      // Let the model adapt instead of crashing, and tell it plainly that the call failed.
      return { type: "tool_result" as const, tool_use_id: block.id, content: spillOutput(`Error: ${err.stderr || err.message}`, who), is_error: true };
    }
  };
  // Once you press Stop, no call of the turn starts: each one that hadn't gets a result saying
  // so (every call needs one, or the transcript can't be sent again when it's picked up), and
  // it never reaches its tool, so the journal has nothing of it. The ones already under way
  // (a command, the calls that run side by side) finish or stop as each one does.
  const together = uses.map((b) => (SIDE_BY_SIDE.has(b.name) ? runOne(b) : null));
  const results: Anthropic.ToolResultBlockParam[] = [];
  const notRun = new Set<number>();
  for (const [i, block] of uses.entries()) {
    if (!together[i] && signal?.aborted) {
      notRun.add(i);
      results[i] = { type: "tool_result", tool_use_id: block.id, content: NOT_RUN_STOPPED, is_error: true };
    } else results[i] = await (together[i] ?? runOne(block));
  }
  if (notRun.size) notice(`Stopped: ${notRun.size} more tool call${notRun.size === 1 ? "" : "s"} in this turn ${notRun.size === 1 ? "wasn't" : "weren't"} run (${[...notRun].map((i) => uses[i]!.name).join(", ")}).`);
  // What the tools turned up, for Auto's router or the pinned model's checks: the calls that ran.
  const calls: TurnCall[] = uses.flatMap((b, i) => (notRun.has(i) ? [] : [{ name: b.name, input: b.input, output: resultText(results[i]?.content), failed: !!results[i]?.is_error }]));
  return { results, notRun, calls };
}
