// Who reviews a change: a model from a different maker than the one that wrote it, when there is
// one to be had. A second model from the same family tends to miss what the first one missed.
//
// Like routing.service.ts this is pure: the same authors, reviewer, approvals, candidate snapshot
// and policy always give the same answer, so a test can reproduce any choice. The Quartermaster
// asks as it sends the Warden to review (quartermaster.service.ts), and what was chosen, or why
// nothing was, goes in the routing log beside Auto's picks (autoroute.service.ts).
//
// A stand-in reviewer comes only from a provider you've approved for that (Settings → Limits &
// budget): that provider is sent the diff and the files the reviewer reads, and bills you for it.
// The approval covers being picked here, as the stand-in, and nothing else: a Warden you've put on
// Auto, or on another provider's model, runs where that choice sends it, as any crew member does.
// The reviewer stays as it is (today's behaviour) when the setting is off, when nobody's model is
// on record as having written the change, when the reviewer is already from another maker, and
// when no approved provider can take the review right now: not connected, cooling down or
// rate-limited, not approved for a confidential project, excluded by your model policy, unable to
// call tools, over what's left of the budget, or only offering models clearly weaker than the
// reviewer's own.
import type { Effort } from "../outposts/settings.service.js";
import { POLICY, budgetUsd, estimateRoutes, exclusionOf, isAutoChoice, priorSuccess, type CandidateSnapshot, type Exclusion, type Policy, type Route, type TaskProfile, type Tier } from "./routing.service.js";

export type ReviewerChoice =
  | { kind: "other"; model: string; effort?: Effort; provider: string; route: string; reason: string; exclusions: Exclusion[] }
  | { kind: "kept"; reason: string; exclusions: Exclusion[] };

// "anthropic" for a Claude model, else the provider named before the colon ("openai:gpt-…"). This
// is who runs the model and bills for it, which is what an approval is given to.
export const providerOfModel = (model: string): string => { const i = model.indexOf(":"); return i < 0 ? "anthropic" : model.slice(0, i); };

// Who made the model underneath, whoever serves it: a runner's "copilot:claude-sonnet-…" is
// Anthropic's, OpenRouter's "openrouter:meta-llama/…" and Groq's "groq:llama-…" are both Meta's.
// Two models of one maker are one family for a review, however they're reached. A name nothing
// here recognises is taken to be its provider's own.
const MAKERS: [RegExp, string][] = [
  [/(^|[/:])claude-/, "anthropic"],
  [/(^|[/:])(gpt-|chatgpt|codex|o[1-9](-|$))/, "openai"],
  [/(^|[/:])(gemini|gemma)/, "google"],
  [/(^|[/:])deepseek/, "deepseek"],
  [/(^|[/:])(meta-)?llama/, "meta"],
  [/(^|[/:])(qwen|qwq)/, "alibaba"],
  [/(^|[/:])(mistral|mixtral|codestral|devstral|magistral|ministral)/, "mistral"],
  [/(^|[/:])grok/, "xai"],
  [/(^|[/:])(kimi|moonshot)/, "moonshot"],
  [/(^|[/:])glm/, "zhipu"],
];
export function makerOfModel(model: string): string {
  const id = model.toLowerCase();
  if (!id.includes(":")) return "anthropic";
  const rest = id.slice(id.indexOf(":") + 1);
  for (const [re, maker] of MAKERS) if (re.test(rest)) return maker;
  // OpenRouter names the maker before a slash ("anthropic/claude-…", "meta-llama/…").
  const slash = /^([a-z0-9-]+)\//.exec(rest.replace(/^[a-z0-9-]+:/, ""));
  return slash ? slash[1] : providerOfModel(id);
}

// What a review asks of a route: it reads the diff with the camp's tools, and it isn't a small job.
// The size is a round figure for a brief, the system prompt and a diff read back; the route's own
// context limit is checked again, against the real request, when the run starts.
export const REVIEW_PROFILE: TaskProfile = {
  family: "review", scope: "package", consequence: "normal", difficulty: 0.5,
  needs: { images: false, tools: true, serverTools: false, structured: false, requestTokens: 24_000 },
  followUp: false, signals: ["review of a change"],
};
// The least a stand-in reviewer may be: about as strong as the reviewer it stands in for, less a
// margin of about one tier (on the review's priors: a Sonnet's review, the Warden's default, may go
// to a strong open model; an Opus's may not). Never lower than one of a provider's larger models,
// or the reviewer's own strength when that's lower still: a strong open model's review doesn't go
// to a small fast one for being cheaper. For a reviewer on Auto, whose model isn't known yet, one
// of a provider's larger models.
export const REVIEW_MARGIN = 0.15;
const FLOOR_TIER: Tier = "open-strong";
export function reviewFloor(own: Pick<Route, "tier" | "effort"> | null, policy: Policy = POLICY): number {
  const strength = (r: Pick<Route, "tier" | "effort">) => priorSuccess(r, REVIEW_PROFILE, policy);
  const least = strength({ tier: FLOOR_TIER });
  if (!own) return least;
  const mine = strength(own);
  return Math.max(mine - REVIEW_MARGIN, Math.min(mine, least));
}

export type ReviewerInput = {
  on: boolean;                 // the setting: review with a different provider when possible
  approved: string[];          // the providers approved under Settings → Models, and runners switched on (Claude, the camp's own, needs no approval)
  own: string;                 // what the reviewer would run on: a model, or an Auto choice
  ownEffort?: Effort;
  ownTier: Tier | null;        // the tier of `own` (null: Auto, or a model Auto can't place)
  authors: string[];           // the models that wrote the change
  snapshot: CandidateSnapshot; // every route this camp could run, with credentials, health and the budget left
  policy?: Policy;
};

export const NOT_APPROVED = "not approved under Settings → Models";

export function chooseReviewer(i: ReviewerInput): ReviewerChoice {
  const policy = i.policy ?? POLICY;
  if (!i.on) return { kind: "kept", reason: "reviewing with a different provider is off", exclusions: [] };
  const wrote = [...new Set(i.authors.filter((m) => m && !isAutoChoice(m)).map(makerOfModel))];
  if (!wrote.length) return { kind: "kept", reason: "no model is on record as having written this change", exclusions: [] };
  const auto = isAutoChoice(i.own);
  if (!auto && !wrote.includes(makerOfModel(i.own))) return { kind: "kept", reason: `${i.own} is already from a different maker than the change's author (${wrote.join(", ")})`, exclusions: [] };

  const others = i.snapshot.routes.filter((r) => !wrote.includes(makerOfModel(r.model)));
  if (!others.length) return { kind: "kept", reason: `only ${wrote.join(" and ")} models are set up here`, exclusions: [] };
  const strength = (r: Pick<Route, "tier" | "effort">) => priorSuccess(r, REVIEW_PROFILE, policy);
  const floor = reviewFloor(!auto && i.ownTier ? { tier: i.ownTier, effort: i.ownEffort } : null, policy);
  const exclusions: Exclusion[] = [];
  let able: Route[] = [];
  for (const r of others) {
    const why = exclusionOf(r, REVIEW_PROFILE, i.snapshot)
      ?? (r.provider !== "anthropic" && !i.approved.includes(r.provider) ? NOT_APPROVED : null)
      ?? (strength(r) + 1e-9 < floor ? "a weaker model than the reviewer it would stand in for" : null);
    if (why) exclusions.push({ routeId: r.id, reason: why }); else able.push(r);
  }
  // What a review is expected to cost on each, by the same estimate Auto uses; over what's left of
  // the budget, a route can't take it.
  const fresh = { trigger: "new_task" as const, historyTokens: 0, repeatedFailures: 0 };
  const ests = estimateRoutes(able, REVIEW_PROFILE, fresh, i.snapshot, policy, "economy");
  const est = new Map(ests.map((e) => [e.routeId, e]));
  const charged = budgetUsd(ests, able, REVIEW_PROFILE, fresh, i.snapshot, policy, "economy");
  const left = i.snapshot.budgetLeftUsd;
  if (left != null) able = able.filter((r) => {
    const e = est.get(r.id), usd = e ? charged(e) : 0;
    if (usd <= left) return true;
    exclusions.push({ routeId: r.id, reason: `expected to cost more than the $${Math.max(0, left).toFixed(2)} left in the budget` });
    return false;
  });
  if (!able.length) {
    // The reason that says most about why: a provider that's there but can't be used now, before one that isn't connected.
    const rank = (x: Exclusion) => (/cooling down/.test(x.reason) ? 0 : /not connected/.test(x.reason) ? 3 : x.reason === NOT_APPROVED ? 2 : 1);
    const first = [...exclusions].sort((a, b) => rank(a) - rank(b))[0];
    const connected = exclusions.some((x) => x.reason !== "not connected");
    return { kind: "kept", reason: connected ? `no other provider can take the review now (${first.routeId.split("@")[0]}: ${first.reason})` : `only ${wrote.join(" and ")} is connected`, exclusions };
  }
  // The cheapest of those strong enough: a known price before an assumed one, then the stronger,
  // then the one listed first (the registry's order is stable).
  const cost = (r: Route) => { const e = est.get(r.id); return { known: e?.priceKnown ? 0 : 1, usd: e?.attemptUsd ?? 0 }; };
  const best = [...able].sort((a, b) => {
    const ca = cost(a), cb = cost(b);
    return ca.known - cb.known || ca.usd - cb.usd || strength(b) - strength(a);
  })[0];
  return { kind: "other", model: best.model, effort: best.effort, provider: best.provider, route: best.id, exclusions,
    reason: `${wrote.join(" and ")} wrote the change, so ${makerOfModel(best.model) === best.provider ? `a model from ${best.provider}` : `${best.provider}'s ${makerOfModel(best.model)} model`} reviews it` };
}
