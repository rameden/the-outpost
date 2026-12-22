// A quest, then the project's checks: when one fails, the same crew member is sent back to fix it.
import type { AgentResult } from "./agent.service.js";
import { checkChanges, type ChecksReport } from "../projects/verify.service.js";
import { fixAttempts } from "../outposts/settings.service.js";
import { recordSignal } from "../../stores/signals.store.js";
import { w } from "../crew/words.service.js";
import { currentSignal } from "./context.service.js";
import { emit } from "./events.service.js";

// A quest, then your checks for any linked folder it changed. If a check fails, the same
// adventurer is sent back with the failing output to fix what it broke, and the checks run again:
// up to fixAttempts() times, so a red check doesn't cost you a round trip. The folder's Stop hooks
// are among its checks (verify.service.ts), so a Stop hook that blocks sends it back the same way,
// and one that never passes stops at the same cap. Every run is logged
// (each one used tokens). What comes back: the last run, the checks as they ended, and the
// reports of every run joined in order.
export const checksFailed = (checks: string) => /^✗ /m.test(checks);
export async function questWithChecks(
  spec: { name: string; emoji: string; id?: string }, questId: string,
  run: (fixTask?: string) => Promise<AgentResult>,
  log: (result: AgentResult, fixTask: string | undefined, started: Date) => void,
): Promise<{ result: AgentResult; checks: string; text: string; unchecked: ChecksReport["unchecked"]; ran: ChecksReport["ran"] }> {
  const who = { who: spec.name, emoji: spec.emoji, questId };
  const check = async (r: AgentResult, again = false): Promise<ChecksReport> => (r.status === "stopped" ? { text: "", unchecked: [], ran: {} } : checkChanges(questId, who, { crew: spec.id, again }));
  let started = new Date();
  let result = await run();
  log(result, undefined, started);
  let { text: checks, unchecked, ran } = await check(result);
  let text = result.text;
  for (let n = 1; n <= fixAttempts() && checksFailed(checks) && result.status === "done" && !currentSignal()?.aborted; n++) {
    emit({ type: "notice", ...who, depth: 1, text: `A check failed: sending ${spec.name} back to fix it (${n} of ${fixAttempts()}).` });
    recordSignal("sent_back", { why: "checks", attempt: n }, { agent: spec.id }); // on record (signals.store.ts)
    const fixTask = fixBrief(checks);
    started = new Date();
    result = await run(fixTask);
    log(result, fixTask, started);
    text += `\n\n(The ${w("camp")}'s checks failed after that, so ${spec.name} was sent back to fix them, and reported:)\n${result.text}`;
    ({ text: checks, unchecked, ran } = await check(result, true));
  }
  return { result, checks, text, unchecked, ran };
}
export function fixBrief(checks: string): string {
  return `The ${w("camp")} ran the project's own checks after your changes, and at least one failed. Fix what your changes broke, and nothing else.\n` +
    "- Read the failing output below, find the cause in the files you changed, and correct it.\n" +
    "- If a failure has nothing to do with your changes (it failed before you started, or it's the environment), don't paper over it: say so plainly.\n" +
    "- Don't weaken, skip, or delete a check or a test to make it pass.\n" +
    "The checks run again when you finish.\n\n" + checks;
}
