// The checks a conversation is watching, as the page shows them, and the button under ones that
// failed. Apart from checkwatch.service.ts, which the crew's own tools import: whether a step can
// still be sent is nextstep.service.ts's to say, and that knows the crew and so their tools.
import { allTurns } from "../../stores/threads.store.js";
import { stepSent, stepToSend } from "../run/nextstep.service.js";
import { checkLine, checkWatches, type CheckWatch } from "./checkwatch.service.js";

// line: how it stands. after: the run it's shown under. step: the button, only while it can be sent.
export type CheckRow = Pick<CheckWatch, "id" | "number" | "url" | "title" | "state" | "trouble" | "step"> & { after: string; line: string };

// The conversation's turns as they'd be with a watch's button on the run it's shown under, which is
// what stepToSend goes by: once, and only while that run is still the conversation's latest.
export function turnsWithChecks(id: unknown) {
  const turns = allTurns();
  const watch = typeof id === "string" ? checkWatches().find((x) => x.step?.id === id) : undefined;
  return watch ? turns.map((t) => (t.expedition === watch.after ? { ...t, next: watch.step } : t)) : turns;
}

export function checksFor(thread: string): CheckRow[] {
  return checkWatches().filter((x) => x.thread === thread).map((x) => ({
    id: x.id, number: x.number, url: x.url, title: x.title, state: x.state, ...(x.trouble ? { trouble: x.trouble } : {}),
    after: x.after ?? x.expedition, line: checkLine(x),
    ...(x.step && stepToSend(turnsWithChecks(x.step.id), x.step.id, stepSent).ok ? { step: x.step } : {}),
  }));
}
