// Long tool output is cut so one call can't flood the context. Used by both runtimes.
export const MAX_TOOL_OUTPUT = 50_000;
export function clipOutput<T>(out: T): T {
  if (typeof out === "string" && out.length > MAX_TOOL_OUTPUT) {
    return (out.slice(0, MAX_TOOL_OUTPUT) + `\n…[cut at ${MAX_TOOL_OUTPUT.toLocaleString()} characters; narrow the request to see the rest]`) as T;
  }
  return out;
}
