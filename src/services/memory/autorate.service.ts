// Auto-rate: a first pass over the Rate page, so the runs that are plainly good, plainly a miss or
// plainly neither don't each wait for a thumb. It reads only what was asked and what came back,
// with plain rules and no model, so the same run always gets the same call and the reason says why.
//
// The rules follow how the first 73 runs of an outpost were rated by hand (12/07/2026):
//   - skip: the run was stopped before it answered; or the lead of the answer says it couldn't do
//     the work because something outside it failed (a provider error, a blocked fetch, a search
//     limit) and says nothing was done. That's neither good nor bad work, so no thumb either way.
//   - down: the answer only says the work is someone else's job ("That's the Engineer's job…")
//     instead of doing it or sending it on. The note given with the thumb says so, so the crew
//     member sees it in its next prompts (feedback.service.ts).
//   - up: anything else with a real answer: it did what was asked, or reported honestly how far it got.
//   - none: an answer too short to judge, or none at all. Those stay on the list for you.
// The applying (thumbs, skips) is autoRateUnrated in feedback.service.ts; this file only decides.

export type AutoCall = { rating: "up" | "down" | "skip"; why: string };

const STOPPED = /^\s*\[Stopped by the user\.?\]/i;
// Lines a chat run writes before it starts ("I'll search for current deals.", "Returns a JSON string;
// parsing it.") say nothing about how it went, so the lead starts after them.
const PREAMBLE = /^(i'?ll|i will|let me|i'm going to)\b[^\n]*$|^(results come back|returns) as? ?a json string[^\n]*$/i;
// "That's the Navigator's job — send this to them…": a hand-off and nothing else.
const HANDOFF = /^(that['’]?s|that is|this is)\s+(the\s+|a\s+job\s+for\s+the\s+)?[\w'’ ,&-]{1,60}?\bjobs?\b/i;
// ...but one that says it did send it on ("so I sent it to them") isn't a hand-off left with you.
const PASSED_ON = /\b(i|we)\s+(sent|dispatched|handed|passed|forwarded)\b/i;
// The lead says the work didn't happen, because something it relies on failed.
const COULD_NOT = new RegExp([
  String.raw`\b(couldn'?t|can'?t|could not|cannot|unable to)\s+(\w+\s+){0,3}(run|open|get|reach|load|fetch|finish)\b`,
  String.raw`\bfailed\s+(twice|again|with|both)\b`,
  String.raw`\b(search|usage|rate)\s+limit\s+(ran out|was hit|was reached)\b`,
  String.raw`\bhit\s+(its|the|a|my)\s+(search\s+|usage\s+|rate\s+)?limit\b`,
  String.raw`\bnothing was (reviewed|done|run|changed)\b`,
  String.raw`\bno \w+ exists? yet\b`,
].join("|"), "i");
// ...unless the lead also says something got done ("Item 1 is done. Item 2 is blocked.").
const GOT_DONE = /\b(done|is open|are open|built|fixed|applied|committed|merged|added|saved)\b/i;

const SHORT = 150;    // below this an answer is too thin to call good
const LEAD = 320;     // how much of the answer's start counts as its lead

// The answer's opening: its first paragraph past any preamble, with markdown emphasis dropped.
export function leadOf(reply: string): string {
  const lines = reply.trim().split("\n").map((l) => l.trim());
  while (lines.length > 1 && (!lines[0] || PREAMBLE.test(lines[0])) && lines.slice(1).some(Boolean)) lines.shift();
  const end = lines.indexOf("");
  return (end < 0 ? lines : lines.slice(0, end)).join(" ").replace(/[*_`]/g, "").slice(0, LEAD);
}

// The call for one finished run, or null when it should stay for you to rate.
export function autoRate(run: { task: string; reply: string }): AutoCall | null {
  const reply = run.reply.trim();
  if (STOPPED.test(reply)) return { rating: "skip", why: "It was stopped before it answered." };
  if (!reply) return null;
  const lead = leadOf(reply);
  if (reply.length < 600 && HANDOFF.test(lead) && !GOT_DONE.test(lead) && !PASSED_ON.test(lead)) return { rating: "down", why: "Said the work was someone else's job instead of doing it or sending it on." };
  if (COULD_NOT.test(lead) && !GOT_DONE.test(lead)) return { rating: "skip", why: "Something it relies on failed (a provider, a fetch or a search limit), so the work didn't happen." };
  if (reply.length < SHORT) return null;
  return { rating: "up", why: "Answered what was asked." };
}
