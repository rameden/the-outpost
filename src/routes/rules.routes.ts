// Rules: the standing rules in each place (rules.store.ts), and the gate every change to them goes
// through (keeping.service.ts). Nothing here changes a rule's words or place: it reads them, puts a
// change in front of you, or applies the ones you approve. The one setting a rule carries, never to be
// retired for going quiet, you set directly.

import { RULE_CAPS, RULE_MAX, loadRules, setNeverAutoRetire } from "../stores/rules.store.js";
import { proposeRule, proposeRuleFromNote, settleProposals, type RuleChangeKind } from "../services/memory/keeping.service.js";
import { findIn } from "../services/memory/rules.service.js";
import { installSkill } from "../services/skills/forge.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { isTrue, optionalText, sent, strings, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

// An error you can put right, or a place in memory that isn't there, is a 400.
const ruleFault = (e: any) => (e?.fixable || /no such memory/i.test(e?.message) ? 400 : 500);
const CHANGES: RuleChangeKind[] = ["add", "reword", "merge", "move", "split", "retire", "trade"];

export const rulesRoutes: Route[] = [
  // Every rule in force, the caps, and how many are retired (in the archive, a week from going for good).
  get("/api/rules", ({ res }) => {
    const file = loadRules();
    return send(res, 200, { rules: file.rules, caps: RULE_CAPS, max: RULE_MAX, archived: file.archive.length });
  }),

  // { change, place?, rules?, text?, to?, why?, reason?, skill?, replaces? }: a change to put to you (keeping.service.ts, proposeRule).
  post("/api/rules/propose", { change: text, place: optionalText, rules: strings, text: optionalText, to: optionalText, why: optionalText, reason: optionalText, skill: sent, replaces: sent }, ({ res, body }) => {
    if (!CHANGES.includes(body.change as RuleChangeKind)) throw refuse(400, `A change is one of: ${CHANGES.join(", ")}.`);
    const skill = body.skill && typeof body.skill === "object" ? body.skill as Record<string, string> : undefined;
    const replaces = Array.isArray(body.replaces) ? body.replaces.map((n: any) => ({ where: String(n?.where ?? ""), text: String(n?.text ?? "") })) : undefined;
    const proposal = proposeRule({ change: body.change as RuleChangeKind, place: body.place, rules: body.rules, text: body.text, to: body.to, why: body.why, reason: body.reason, skill, replaces, by: "you" });
    return send(res, 200, { ok: true, proposal });
  }, { fails: ruleFault }),

  // { id, on }: Never retire it on its own (when it goes quiet), or let it go as any other.
  post("/api/rules/never-retire", { id: text, on: isTrue }, ({ res, body }) => send(res, 200, { ok: true, rule: setNeverAutoRetire(body.id, body.on) }), { fails: ruleFault }),

  // { where, line }: Make a rule from that note. The smallest model words it; it waits, to edit and approve.
  post("/api/rules/from-note", { where: text, line: text }, async ({ res, body }) => send(res, 200, { ok: true, proposal: await proposeRuleFromNote(body.where, body.line) }), { fails: ruleFault }),

  // { where }: Find duplicates in that place now: the rule engine's finder on its notes and the evidence that
  // reaches it (rules.service.ts, findIn). What it finds goes through the levels to the Inbox, as at night.
  post("/api/rules/find", { where: text }, async ({ res, body }) => send(res, 200, await findIn(body.where)), { fails: ruleFault }),

  // { ids, action, reason?, bulk? }: several answered at once, each on its own. For each: ok, or why not (a full place).
  // bulk (true only): approved at one click ("Approve all"), so none of them counts toward trust.
  post("/api/rules/settle", { ids: strings, action: sent, reason: optionalText, bulk: isTrue }, ({ res, body }) => {
    if (!body.ids?.length) throw refuse(400, "Name the proposals to answer.");
    return send(res, 200, { results: settleProposals(body.ids, body.action === "approve" ? "approve" : "dismiss", { reason: body.reason, installSkill, bulk: body.bulk }) });
  }, { fails: fixableOr(500) }),
];
