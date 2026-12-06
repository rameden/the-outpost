// What the app does when a window's page crashes or stops answering. Electron does nothing of its
// own: a crashed page leaves its window blank until ⌘R, and a hung one just sits there.
//
// The rules only, free of Electron so `node --test` reads them (desktop/recover.test.ts); main.ts
// listens for each page's "render-process-gone" and "unresponsive" and does what these say.

// Electron's reasons a page's process went (RenderProcessGoneDetails.reason). Only a clean exit is
// the page's own doing (its window closing); anything else, even the system ending it to free
// memory, leaves a window with nothing in it.
export type GoneReason = "clean-exit" | "abnormal-exit" | "killed" | "crashed" | "oom" | "launch-failed" | "integrity-failure" | "memory-eviction";

// A page that goes this many times within this long isn't reloaded again on its own: it would
// only go again. The window says so and waits to be asked.
export const MOST_GONE = 3;
export const GONE_WITHIN = 60_000;

export type AfterGone = { act: "none" } | { act: "reload" } | { act: "ask" };

// `before`: when this page went before (milliseconds, any order). Returns what to do, and the times
// to remember for next time.
export function afterGone(reason: string, before: number[], now: number): { does: AfterGone; remember: number[] } {
  if (reason === "clean-exit") return { does: { act: "none" }, remember: before };
  const recent = [...before.filter((t) => now - t < GONE_WITHIN), now];
  return { does: recent.length >= MOST_GONE ? { act: "ask" } : { act: "reload" }, remember: recent };
}

// The box for a page that keeps going. Its first button reloads it, the second closes the window.
export const KEEPS_GOING = {
  message: "This window's page keeps crashing",
  detail: (reason: string) => `It stopped ${MOST_GONE} times in a minute (the last time: ${reason}), so it hasn't been reloaded again. The log has each time (View → Show Log).`,
  buttons: ["Reload", "Close Window"],
};

// The box for a page that has stopped answering. It goes away by itself if the page answers again.
// Its first button waits, the second reloads the page (stopping what it was stuck on).
export const NOT_ANSWERING = {
  message: "This window's page isn't responding",
  detail: "You can wait for it, or reload it. Reloading loses anything typed and not yet sent.",
  buttons: ["Wait", "Reload"],
};

// A line for the log.
export const goneLine = (title: string, reason: string, exitCode: number, does: AfterGone) =>
  `The page in "${title}" went (${reason}, exit code ${exitCode}): ${does.act === "reload" ? "reloaded it" : does.act === "ask" ? "asked before reloading it again" : "nothing to do"}.`;
