// One run of a crew member through a CLI that holds the conversation itself: Claude Code on your
// subscription (claude-code.provider.ts), or a runner, another company's coding CLI over the Agent
// Client Protocol (acp.provider.ts). Each takes a run of this shape (with what only it needs added
// in its own file) and answers with this result or fails with this failure, so the one place that
// runs a crew member (agent.service.ts) handles them alike. Types only, so neither provider
// imports the other.
import type Anthropic from "@anthropic-ai/sdk";
import type { Tool } from "../tools/tools.tool.js";
import type { Listener, Steering } from "../services/run/context.service.js";
import type { RequestContent } from "../services/run/attachments.service.js";

export type CliUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type CliRun = {
  model: string;                   // the model's id as that CLI knows it
  system: string;
  task: RequestContent;
  tools: Tool[];
  maxTurns: number;
  signal?: AbortSignal;
  messages: Anthropic.MessageParam[]; // the transcript, filled in as the run goes
  onMessage?: () => void;          // called after each message is added to it (the run is saved as it goes: runstore.store.ts)
  spillAs?: string;                // whose long tool output this is: it goes to camp/spill/ for them (spill.store.ts) instead of being cut
  onDelta: (text: string) => void;
  onText: (text: string) => void;
  onTool: (name: string, input: unknown) => void;
  onNotice?: (text: string) => void; // something worth a line in the feed (a model declined, another carried on)
  // Called after each model reply with what it cost (an estimate at API prices), so the
  // expedition's shared budget is current while the run is still going.
  onSpend?: (usd: number) => void;
  overBudget?: () => boolean;      // checked after each reply; true ends the run
  steering?: Steering;             // what the user says to the expedition while it runs
  said?: Listener;                 // how this run takes what's said (context.service.ts, listener): left out, it hears from its start on, as any quest does
  who?: string;                    // whose run this is (crew id): a steer said to someone else isn't passed in
};

export type CliResult = {
  // cut_off: the CLI ended the turn because the model reached its token limit (or filled its context window), not because it was done.
  // refused: the model declined the request (Claude Code's only: a runner fails the run on one).
  status: "done" | "refused" | "cut_off" | "out_of_turns" | "over_budget" | "stopped";
  text: string;
  // The model's own words alone, on a run that ended any way but done: text has the camp's line
  // about the ending after them ("[Stopped: the model declined this request.]").
  said?: string;
  turns: number;
  usage: CliUsage;
  costUsd: number;
  guessedUsd?: number;             // how much of costUsd was counted at the stand-in price (costs.service.ts)
  spentLive: number;               // how much of costUsd was already reported through onSpend
  // What only a runner says of its run. usageEstimated: its CLI reported no token counts, so
  // these are worked out from the text. metered: on an API key (costUsd is what it cost); false:
  // your subscription with the runner.
  usageEstimated?: boolean;
  metered?: boolean;
};

// A run that failed part-way still used tokens: the error carries what it had spent.
// ownTool: a runner was ended for using a tool of its own, and this is what the tool said it was.
export type CliFailure = Error & { partial?: Pick<CliResult, "text" | "turns" | "usage" | "costUsd" | "guessedUsd" | "spentLive" | "metered">; ownTool?: string };
