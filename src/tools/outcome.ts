// What a journaled tool says of a call that failed, in its own terms (oplog.service.ts reads it through
// ctx.outcome). Kept apart from tools.tool.ts, and importing nothing, so a service that answers in these
// words doesn't load the tools (and the terminal's prompt with them) into whatever reads it.

type Ctx = { outcome?: (o: "not_done" | "unknown") => void } | undefined;

// A call that failed and took no effect (the other end said no, or it stopped before it sent
// anything). The journal has it as failed, so a run that picks the task up runs it again rather than
// handing back this text.
export function notDone(ctx: Ctx, text: string): string {
  ctx?.outcome?.("not_done");
  return text;
}
// A call whose effect can't be told: the request went out and no answer came back (a timeout, a
// connection dropped). The journal leaves it as started with no outcome, so no run makes it again
// under its id without the crew checking first. The text should say so: look before asking again.
export function outcomeUnknown(ctx: Ctx, text: string): string {
  ctx?.outcome?.("unknown");
  return text;
}

const UNSURE_CODES = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNABORTED", "EPIPE", "ESOCKETTIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const UNSURE_WORDS = /\b(timed? ?out|timeout|ETIMEDOUT|ECONNRESET|ECONNABORTED|EPIPE|socket hang up|connection (was )?(reset|closed|lost))\b/i;
// Whether a request that failed with this error may still have reached the other end and been acted
// on: a timeout, a dropped connection, a program killed on its timer. (oplog.service.ts's
// failedCleanly is this, for a thrown error.)
export function mayHaveActed(err: any): boolean {
  for (let e = err, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (UNSURE_CODES.has(e.code) || e.name === "AbortError" || e.name === "TimeoutError") return true;
    if (e.killed === true) return true; // a program stopped when its time ran out (execFile's timeout): it may have sent it
    if (UNSURE_WORDS.test(String(e.message ?? e.stderr ?? ""))) return true;
  }
  return UNSURE_WORDS.test(String(err?.stderr ?? ""));
}
