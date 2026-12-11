// How an approval card ended, as its "answered" event says (events.service.ts), for the page's card
// and the phone's notification. "you": you answered it, on the page, in the terminal or from your
// phone. Every other end is answered "n", and none of them is your no: its run was "stopped"; the
// outpost "closed" (a graceful close, or a kill, found open at the next start); what asked it is
// "gone" (the run or the CLI's call that raised it ended, ask.service.ts); or it "lapsed": nobody
// answered it in time.
export type AskEnd = "you" | "stopped" | "closed" | "gone" | "lapsed";

// An event saved before the reason was sent (12/2026) has none. One marked lapsed was a card found
// open at the next start after a kill, so the outpost closed; any other was read as your answer,
// and still is (a card Stop withdrew then can't be told apart from your no now).
export const askEnd = (e: { why?: AskEnd; lapsed?: boolean }): AskEnd => e.why ?? (e.lapsed ? "closed" : "you");
