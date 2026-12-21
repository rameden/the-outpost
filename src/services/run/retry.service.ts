// Asking again: which failures pass (an overloaded API, a reply that broke off), how long to wait
// before each new try, and a wait that Stop cuts short.
import Anthropic from "@anthropic-ai/sdk";

// A reply that fails for a passing reason (the API is overloaded, the connection dropped part-way
// through the stream) is asked for again, after a pause, instead of ending the whole run: by then
// an expedition can be many turns and several quests in. The SDK already retries a request that
// fails before it starts answering; this covers one that breaks once the reply is streaming.
// Nothing was added to the transcript for the failed reply, so asking again is safe.
const RETRY_WAITS_MS = [2_000, 8_000, 20_000];
const PASSING_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const PASSING_TYPE = new Set(["overloaded_error", "api_error", "rate_limit_error", "timeout_error"]);
export function isPassingFailure(err: unknown): boolean {
  if (err instanceof Anthropic.APIUserAbortError) return false;
  if (err instanceof Anthropic.APIConnectionError) return true;
  if (err instanceof Anthropic.APIError) return (err.status != null && PASSING_STATUS.has(err.status)) || PASSING_TYPE.has(String(err.type));
  // A connection that drops once the reply is streaming isn't one of the SDK's typed errors: it
  // comes up from the network layer ("terminated", ECONNRESET…), sometimes wrapped a level or two.
  for (let e: any = err, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|UND_ERR_)/.test(String(e.code ?? ""))) return true;
    if (e instanceof TypeError && /^(terminated|fetch failed)$/.test(e.message)) return true;
  }
  return false;
}
// Tests shorten the waits.
export let retryWaits = RETRY_WAITS_MS;
export const setRetryWaitsForTests = (ms: number[] | null) => { retryWaits = ms ?? RETRY_WAITS_MS; };
// Wait, unless Stop comes first (true: waited it out; false: stopped).
export const pause = (ms: number, signal?: AbortSignal) => new Promise<boolean>((ok) => {
  if (signal?.aborted) return ok(false);
  const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); ok(!signal?.aborted); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
});

// Another failure that asking again gets past, but only asked differently: a thinking block in the
// conversation counts only with what stood before it when it was written, and that has changed since
// (preserved thinking). The API names the way on itself: leave such blocks out of what the model reads.
// It is told apart by its words, as Anthropic's docs say to: the error has no code of its own.
export const BINDING_BETA = "thinking-binding-controls-2026-08-01";
export const DROP_BOUND_THINKING = { type: "adaptive" as const, block_binding: { prefix_mismatch_behavior: "drop_block" as const } }; // adaptive is what these models do anyway
export const thinkingBoundElsewhere = (err: unknown): boolean =>
  err instanceof Anthropic.APIError && err.status === 400 && /block is bound to a different conversation/i.test(err.message);
