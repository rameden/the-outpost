// Two numbers about a model's context, in tokens, and they aren't the same one.
//
// Its window (contextWindow) is how much it can read in one request. The message box's meter
// divides a conversation's last request by it, Auto picks only models a request fits in, and a
// request that's over it is refused. From Anthropic's model table
// (platform.claude.com/docs/en/about-claude/models/overview), read 12/22/2026: every Claude model
// from 4.6 on has a 1M window, and Haiku 4.5, Opus 4.5 and Sonnet 4.5 have 200K. A model that isn't
// here (another provider's, a runner's own, one released since) has no window known: the meter
// shows its token count alone, and a run on a Claude model takes it to be 200K.
//
// Where a run on it is made smaller (compactsAt) is well short of that: each request pays for all
// of its prompt again, so a run that grew to 1M would cost several times what it needs to. It only
// ever makes a run smaller, and never refuses one.
//
// Pure: no Node APIs and no imports.

const M = 1_000_000, K200 = 200_000;

const WINDOWS: Record<string, number> = {
  "claude-fable-5-2": M, "claude-mythos-5-2": M,
  "claude-fable-5-1": M, "claude-mythos-5-1": M,
  "claude-fable-5": M, "claude-mythos-5": M,
  "claude-opus-5-6": M, "claude-opus-5-5": M, "claude-opus-5": M,
  "claude-opus-4-8": M, "claude-opus-4-7": M, "claude-opus-4-6": M,
  "claude-sonnet-5-6": M, "claude-sonnet-5-5": M, "claude-sonnet-5": M, "claude-sonnet-4-6": M,
  "claude-haiku-5-5": M,
  "claude-haiku-4-5": K200, "claude-opus-4-5": K200, "claude-sonnet-4-5": K200,
};

// Where a run on a Claude model is made smaller (decided 12/21/2026).
const COMPACTS_AT = 220_000;
// Haiku 5.5 costs five times as much for a request with over 100,000 prompt tokens
// (costs.service.ts), so a run on it is made smaller there (the owner's number). Nothing is kept
// spare: a request's size is an estimate, and one that comes out low can still pass the step.
const COMPACTS_SOONER: Record<string, number> = { "claude-haiku-5-5": 100_000 };

const plain = (model: string) => model.trim().toLowerCase().replace(/\[1m\]$/, "").replace(/-\d{8}$/, "");

// The window of the model with this id, or undefined when it isn't known. An id may carry a
// snapshot date ("claude-haiku-4-5-20251001") or Claude Code's 1M mark ("claude-fable-5-2[1m]"),
// which says the window itself.
export function contextWindow(model: string | undefined | null): number | undefined {
  if (!model) return undefined;
  const id = model.trim().toLowerCase();
  if (/\[1m\]$/.test(id)) return M;
  return WINDOWS[plain(id)];
}

// How big a request on this model gets before the run is made smaller, or undefined for another
// provider's model, where only its window and the share of it set in Settings count.
export function compactsAt(model: string | undefined | null): number | undefined {
  if (!model) return undefined;
  const id = plain(model);
  return id.startsWith("claude-") ? COMPACTS_SOONER[id] ?? COMPACTS_AT : undefined;
}

// The least a run's messages are given, however much of the point above its system prompt and tools
// take up. With less, a run with a large system prompt would be summarised every few turns down to
// next to nothing, which costs more than the dearer price it avoids. On Haiku 5.5 this takes
// over once the system prompt and tools are past 60,000 tokens: the point then moves past the price step.
const MESSAGES_AT_LEAST = 40_000;

// The same point for one run, in the tokens its own size is estimated in.
// fixed: its system prompt and tools, which compaction can't make smaller. counted: how many tokens
// the provider counts for each one estimated, when that's known (1: as estimated).
export function compactionPoint(model: string | undefined | null, fixed = 0, counted = 1): number | undefined {
  const at = compactsAt(model);
  return at == null ? undefined : Math.max(Math.floor(at / counted), fixed + MESSAGES_AT_LEAST);
}
