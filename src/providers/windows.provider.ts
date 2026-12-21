// How much each model can read in one request: its context window, in tokens. The message box's
// meter divides a conversation's last request by it to say how full the next one will be.
//
// From Anthropic's model table (platform.claude.com/docs/en/about-claude/models/overview), read
// 12/21/2026: every current Claude model has a 1M window but Haiku 4.5, at 200K. A model that
// isn't here (another provider's, a runner's own, one released since) has no window known, and
// the meter shows its token count alone.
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
  "claude-haiku-4-5": K200,
};

// The window of the model with this id, or undefined when it isn't known. An id may carry a
// snapshot date ("claude-haiku-4-5-20251001") or Claude Code's 1M mark ("claude-fable-5-2[1m]"),
// which says the window itself.
export function contextWindow(model: string | undefined | null): number | undefined {
  if (!model) return undefined;
  const id = model.trim().toLowerCase();
  if (/\[1m\]$/.test(id)) return M;
  return WINDOWS[id] ?? WINDOWS[id.replace(/-\d{8}$/, "")];
}
