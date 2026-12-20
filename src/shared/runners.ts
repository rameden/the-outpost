// Runners: other companies' coding CLIs the camp can run (src/providers/acp.provider.ts). Kept
// here because the page needs their names too: a run on a runner's own sign-in is recorded with
// the runner's id as its runtime, and is shown as subscription use, never as a $0 API call.
export const RUNNER_NAMES = { copilot: "GitHub Copilot", antigravity: "Antigravity" } as const;
export type RunnerId = keyof typeof RUNNER_NAMES;
// The runner whose subscription a run was on, by its name; undefined for any other run.
export const subscriptionOf = (runtime: string | undefined): string | undefined => (runtime ? (RUNNER_NAMES as Record<string, string>)[runtime] : undefined);
// What a run cost, in words: an amount, or whose subscription it was on.
export const costWords = (runtime: string | undefined, amount: string): string => {
  const sub = subscriptionOf(runtime);
  return sub ? `subscription (${sub})` : `${amount}${runtime === "claude-code" ? " est." : ""}`;
};
