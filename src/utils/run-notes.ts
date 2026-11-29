// Notes the camp slips into a run while it is under way. Used by both runtimes.

import { w } from "../services/crew/words.service.js";

// Near the turn limit, a note rides along with a tool result so the agent lands the work instead
// of being cut off mid-step. Used by both runtimes.
export function wrapUpNote(left: number): string | null {
  if (left === 3) return `[${w("Camp")} note: you have 3 turns left in this run. Finish the step you're on, then use your last turn for the report: what is done, what is left, and exactly where to pick up (files, commands, findings). Don't start anything new.]`;
  if (left === 1) return `[${w("Camp")} note: this is your last turn. Don't call another tool. Write the report now: done, left to do, and where to pick up.]`;
  return null;
}

// What the user says to an expedition while it's running, as the agent sees it.
export const steerNote = (texts: string[]) =>
  `[The user sent this while you were working. It's addressed to the whole ${w("expedition")}: act on it if it concerns your part, and carry on otherwise.]\n${texts.join("\n\n")}`;
