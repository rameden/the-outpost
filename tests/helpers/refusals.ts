// A journaled tool that asks before it acts, refused and then picked up again: the check each such
// tool's own test makes (oplog.service.ts's journaled(), ctx.refused, tools.tool.ts's refuse()).
//   declined    you answer its card no
//   cut off     its card is waiting when the outpost closes (Stop answers it the same way)
//   unattended  nobody is there to ask
// Each leaves the call on record as not run: the run that picks the task up asks for it afresh,
// isn't told to look for what it might have done, and isn't handed the old refusal as its result.
// Import it after enterSandbox(), as anything from src/ is.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Tool } from "../../src/tools/tools.tool.ts";

const { OpJournal, journaled, markCampClosing, OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");

export type Refusal = "declined" | "cut off" | "unattended";
export const REFUSALS: Refusal[] = ["declined", "cut off", "unattended"];

let n = 0;
// card: whether a question is this tool's card (others, such as a site's on the way, are answered yes).
// didNothing: checked after each call, that what the tool would have done wasn't.
export async function refusedThenPickedUp(o: { tool: Tool; input: unknown; how: Refusal; card?: (q: { kind?: string; title?: string }) => boolean; didNothing?: () => void | Promise<void> }) {
  const task = `t-refused-${(o.tool.def as { name: string }).name}-${++n}:artificer`;
  const kinds = () => readFileSync(`${OPS_DIR}/${task.replace(/[^\w.-]+/g, "_")}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
  const isCard = o.card ?? (() => true);
  let cards = 0;
  const stop = new AbortController();
  setAsker(async (q) => {
    if (!isCard(q)) return "y";
    cards++;
    if (o.how !== "cut off") return "n";
    // The outpost closes with the card up: the closing marks itself, then aborts the run, which takes the card down.
    markCampClosing();
    stop.abort();
    return new Promise<string>(() => {});
  });
  const notices: string[] = [];
  const one = new OpJournal(task, "e1:q1:artificer:1", undefined, "e1");
  try {
    await withExpedition({ id: "e1", signal: stop.signal, unattended: o.how === "unattended" }, async () => {
      one.begin();
      const said = String(await journaled(o.tool, one, (t) => notices.push(t)).run!(o.input));
      assert.doesNotMatch(said, /Recorded result reused|outcome was never recorded/, `${o.how}: ${said}`);
    });
  } finally { markCampClosing(false); }
  assert.equal(cards, o.how === "unattended" ? 0 : 1, `${o.how}: the card went up ${cards} times`);
  assert.deepEqual(kinds(), ["run_start", "started", "not_run"], `${o.how}: on record as not run`);
  await o.didNothing?.();
  const counts = one.callCounts();
  one.abandon();

  // Picked up from a transcript that hasn't the answer, so the call comes again under the same
  // operation id: it isn't held back or handed the old answer, it's asked again (and declined again here).
  setAsker(async (q) => { if (!isCard(q)) return "y"; cards++; return "n"; });
  const two = new OpJournal(task, "e2:q1:artificer:2", "e1", "e2");
  await withExpedition({ id: "e2" }, async () => {
    two.begin();
    two.seedCounts(counts.map(([k]) => [k, 0]));
    const said = String(await journaled(o.tool, two, (t) => notices.push(t)).run!(o.input));
    assert.doesNotMatch(said, /Recorded result reused|outcome was never recorded|Confirmed already done/, `${o.how}, picked up: ${said}`);
  });
  assert.equal(cards, o.how === "unattended" ? 1 : 2, `${o.how}: asked again on the pick-up`);
  assert.deepEqual(notices, [], `${o.how}: nothing said about an earlier call`);
  await o.didNothing?.();
  two.end();
}
