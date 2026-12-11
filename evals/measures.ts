// What every run of a case records beside pass or fail, read from its trail: how much looking
// came before the first change, how often the folder's checks sent the work back, how many crew
// members were sent, and how many shell commands the stand-in for the user said no to. The first
// ones are what the code-intelligence cases (code.ts) are for, the crew sent is what the size
// ladder (size.ts) reads, and the refusals are rounds a case paid for without the crew getting
// anywhere; all of them cost nothing to keep for every case.

import type { Moment } from "./cases.ts";

/** The tools that change a file. */
export const EDIT_TOOLS = new Set(["edit_file", "write_file", "multi_edit"]);
/** The tools that read one. */
export const READ_TOOLS = new Set(["read_file", "read_files"]);
/** The camp's notice when a failed check sends a crew member back (questchecks.service.ts). */
export const SENT_BACK = /A check failed: sending .+ back to fix it/;
/** The camp's notice when the language servers found new errors after an edit (hooks.service.ts). */
export const LSP_REPORT = /^⚠ .+: (?:a new error|\d+ new errors) after the edit$/;

export type Measures = {
  toolCalls: number;               // every tool call (the folder's own checks not counted)
  toolsBeforeEdit: number | null;  // tool calls before the first change to a file; null when nothing was changed
  readsBeforeEdit: number | null;  // files read before it
  sentBack: number;                // times a failed check sent the work back
  lspReports: number;              // edits the language servers came back from with new errors (C3, `--lsp on`)
  crewSent: number;                // crew members sent (helpers and a second visit each count)
  refused: number;                 // shell commands the stand-in for the user said no to (evals/case.ts)
};

export function measure(trail: Moment[]): Measures {
  const calls = trail.flatMap((m) => (m.type === "tool" && m.tool !== "check" ? [m.tool] : []));
  const first = calls.findIndex((t) => EDIT_TOOLS.has(t));
  const before = first < 0 ? null : calls.slice(0, first);
  return {
    toolCalls: calls.length,
    toolsBeforeEdit: before ? before.length : null,
    readsBeforeEdit: before ? before.filter((t) => READ_TOOLS.has(t)).length : null,
    sentBack: trail.filter((m) => m.type === "notice" && SENT_BACK.test(m.text)).length,
    lspReports: trail.filter((m) => m.type === "notice" && LSP_REPORT.test(m.text)).length,
    crewSent: trail.filter((m) => m.type === "dispatch").length,
    refused: trail.filter((m) => m.type === "ask" && m.kind === "shell" && m.answer === "n").length,
  };
}
