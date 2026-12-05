// What one press of Find duplicates came to, in a line (POST /api/rules/find: rules.service.ts, findIn).
import type { FindReport } from "../types/camp.ts";
import { plural } from "../utils/format.ts";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${plural(n, one, many)}`;
const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export function findLine(r: FindReport): string {
  const kinds = and([
    r.proposed.merge ? count(r.proposed.merge, "merge") : "",
    r.proposed.rule ? count(r.proposed.rule, "rule") : "",
    r.proposed.drop ? count(r.proposed.drop, "note a rule already says", "notes a rule already says") : "",
  ].filter(Boolean));
  const groups = r.groups ? `Found ${count(r.groups, "group")}` : "";
  const more = r.skipped.left ? ` ${count(r.skipped.left, "more group")} ${r.skipped.left === 1 ? "waits" : "wait"} for another press.` : "";
  if (r.ids.length) {
    const waiting = r.held + r.asking;
    const went = and([r.applied ? `${r.applied} made on its own (undo it within 7 days)` : "", waiting ? `${waiting} waiting in the Inbox` : ""].filter(Boolean));
    const what = r.applied && !waiting ? `${kinds}, made on its own (undo it within 7 days)` : !r.applied && waiting ? `${kinds} waiting in the Inbox` : `${kinds}; ${went}`;
    return `${groups || "Found"}${groups ? ": " : " "}${what}.${more}`;
  }
  if (!r.groups) return "Nothing to merge.";
  if (r.paused && r.skipped.left) return `${groups}, but your usage limit is used up, so none was drafted. Try again once it resets.`;
  const s = r.skipped;
  const why = and([
    s.waiting ? `${s.waiting} already waiting in the Inbox` : "",
    s.covered + s.said ? `${s.covered + s.said} a rule already says` : "",
    s.dismissed ? `${s.dismissed} you turned down before` : "",
    s.retired ? `${s.retired} a retired rule said` : "",
    s.apart + s.notOne ? `${s.apart + s.notOne} not about one thing` : "",
    s.facts ? `${s.facts} facts rather than a rule` : "",
    s.weak ? `${s.weak} not enough to go on yet` : "",
    s.failed + s.lossy + s.held ? `${s.failed + s.lossy + s.held} that couldn't be drafted without losing something` : "",
  ].filter(Boolean));
  return `${groups}, nothing new to propose${why ? `: ${why}` : ""}.${more}`;
}
