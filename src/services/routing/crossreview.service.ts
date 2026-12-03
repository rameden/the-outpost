// Who reviews a change: a model from a different provider than the one that wrote it, when there
// is one to be had. A second model from the same family tends to miss what the first one missed.
//
// Like routing.service.ts this is pure: the same authors, reviewer, candidate snapshot and policy
// always give the same answer, so a test can reproduce any choice. The Quartermaster asks as it
// sends the Warden to review (quartermaster.service.ts), and what was chosen, or why nothing was,
// goes in the routing log beside Auto's picks (autoroute.service.ts).
//
// The reviewer stays as it is (today's behaviour) when the setting is off, when nobody's model is
// on record as having written the change, when the reviewer is already from another provider, and
// when no other provider can take the review right now: not connected, cooling down or
// rate-limited, not approved for a confidential project, excluded by your model policy, unable to
// call tools, or only offering models weaker than a review should get.
import type { Effort } from "../outposts/settings.service.js";
import { POLICY, exclusionOf, isAutoChoice, priorSuccess, type CandidateSnapshot, type Exclusion, type Policy, type Route, type TaskProfile, type Tier } from "./routing.service.js";

export type ReviewerChoice =
  | { kind: "other"; model: string; effort?: Effort; provider: string; route: string; reason: string; exclusions: Exclusion[] }
  | { kind: "kept"; reason: string; exclusions: Exclusion[] };

// "anthropic" for a Claude model, else the provider named before the colon ("openai:gpt-…").
export const providerOfModel = (model: string): string => { const i = model.indexOf(":"); return i < 0 ? "anthropic" : model.slice(0, i); };

// What a review asks of a route: it reads the diff with the camp's tools, and it isn't a small job.
// The size is a round figure for a brief, the system prompt and a diff read back; the route's own
// context limit is checked again, against the real request, when the run starts.
export const REVIEW_PROFILE: TaskProfile = {
  family: "review", scope: "package", consequence: "normal", difficulty: 0.5,
  needs: { images: false, tools: true, serverTools: false, structured: false, requestTokens: 24_000 },
  followUp: false, signals: ["review of a change"],
};
// The least a stand-in reviewer may be: one of a provider's larger models, or whatever the
// reviewer already is when that's smaller. A small fast model isn't sent to review an Opus's work
// for the sake of being from somewhere else.
const FLOOR_TIER: Tier = "open-strong";

export type ReviewerInput = {
  on: boolean;                 // the setting: review with a different provider when possible
  own: string;                 // what the reviewer would run on: a model, or an Auto choice
  ownEffort?: Effort;
  ownTier: Tier | null;        // the tier of `own` (null: Auto, or a model Auto can't place)
  authors: string[];           // the models that wrote the change
  snapshot: CandidateSnapshot; // every route this camp could run, with credentials and health
  policy?: Policy;
};

export function chooseReviewer(i: ReviewerInput): ReviewerChoice {
  const policy = i.policy ?? POLICY;
  if (!i.on) return { kind: "kept", reason: "reviewing with a different provider is off", exclusions: [] };
  const wrote = [...new Set(i.authors.filter((m) => m && !isAutoChoice(m)).map(providerOfModel))];
  if (!wrote.length) return { kind: "kept", reason: "no model is on record as having written this change", exclusions: [] };
  const auto = isAutoChoice(i.own);
  if (!auto && !wrote.includes(providerOfModel(i.own))) return { kind: "kept", reason: `${i.own} is already from a different provider than the change's author (${wrote.join(", ")})`, exclusions: [] };

  const others = i.snapshot.routes.filter((r) => !wrote.includes(r.provider));
  if (!others.length) return { kind: "kept", reason: `only ${wrote.join(" and ")} is set up here`, exclusions: [] };
  const strength = (r: Pick<Route, "tier" | "effort">) => priorSuccess(r, REVIEW_PROFILE, policy);
  const floor = Math.min(strength({ tier: FLOOR_TIER }), !auto && i.ownTier ? strength({ tier: i.ownTier, effort: i.ownEffort }) : 1);
  const exclusions: Exclusion[] = [];
  const able: Route[] = [];
  for (const r of others) {
    const why = exclusionOf(r, REVIEW_PROFILE, i.snapshot) ?? (strength(r) + 1e-9 < floor ? "a smaller model than a review should get" : null);
    if (why) exclusions.push({ routeId: r.id, reason: why }); else able.push(r);
  }
  if (!able.length) {
    // The reason that says most about why: a provider that's there but can't be used now, before one that isn't connected.
    const rank = (x: Exclusion) => (/cooling down/.test(x.reason) ? 0 : /not connected/.test(x.reason) ? 2 : 1);
    const first = [...exclusions].sort((a, b) => rank(a) - rank(b))[0];
    const connected = exclusions.some((x) => x.reason !== "not connected");
    return { kind: "kept", reason: connected ? `no other provider can take the review now (${first.routeId.split("@")[0]}: ${first.reason})` : `only ${wrote.join(" and ")} is connected`, exclusions };
  }
  // The strongest of them; between equals, the one listed first (the registry's order is stable).
  const best = able.reduce((a, b) => (strength(b) > strength(a) + 1e-9 ? b : a));
  return { kind: "other", model: best.model, effort: best.effort, provider: best.provider, route: best.id, exclusions,
    reason: `${wrote.join(" and ")} wrote the change, so a model from ${best.provider} reviews it` };
}
