// What a run cost, in dollars, from its token usage and the model's price.
// Rates are per million tokens. Cache writes cost 1.25x input (5-minute cache); cache reads
// cost 0.1x input unless the model lists its own rate. The Claude prices, Haiku 5.5's step and the
// web search price are from platform.claude.com/docs/en/about-claude/pricing, read 12/22/2026.

export type Rate = { input: number; output: number; cacheRead?: number; over?: Step };
// A dearer price for a request whose prompt is longer than this many tokens, what it read from and
// wrote to the cache included. The whole request is at that price then, its output too.
export type Step = { tokens: number; input: number; output: number; cacheRead?: number };

const RATES: Record<string, Rate> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-mythos-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-mythos-5": { input: 10, output: 50 },
  "claude-fable-5": { input: 10, output: 50 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-opus-4-5": { input: 5, output: 25 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, over: { tokens: 100_000, input: 0.5, output: 2.5 } },
  "claude-haiku-4-5": { input: 1, output: 5 },
  // DeepSeek's own two models, at its peak-hour prices (01:00-04:00 and 06:00-10:00 UTC on
  // weekdays). The rest of the week is half that, so these estimates run high, never low.
  // Its cache has no write charge. From api-docs.deepseek.com/quick_start/pricing, November 2026.
  "deepseek:deepseek-flash": { input: 0.3, output: 1.2, cacheRead: 0.006 },
  "deepseek:deepseek-v4-pro": { input: 1.32, output: 3.96, cacheRead: 0.044 },
  // OpenAI's chat models, standard processing, from developers.openai.com/api/docs/pricing,
  // November 2026. Prompts over 272k tokens cost more there; these estimates ignore that.
  "openai:gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4 },
  "openai:gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1 },
  "openai:gpt-6.1-sol": { input: 2, output: 10, cacheRead: 0.1 },
  "openai:gpt-6.1-terra": { input: 1, output: 5, cacheRead: 0.05 },
  "openai:gpt-6-astra": { input: 10, output: 50, cacheRead: 1 },
  "openai:gpt-6-sol": { input: 2, output: 10, cacheRead: 0.2 },
  "openai:gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "openai:gpt-5.6-sol": { input: 4, output: 20, cacheRead: 0.4 },
  "openai:gpt-5.6-terra": { input: 2, output: 12, cacheRead: 0.2 },
  "openai:gpt-5.6-luna": { input: 0.2, output: 1.2, cacheRead: 0.02 },
  "openai:gpt-5.5": { input: 5, output: 30, cacheRead: 0.5 },
  "openai:gpt-5.4": { input: 2.5, output: 15, cacheRead: 0.25 },
  "openai:gpt-5.4-mini": { input: 0.75, output: 4.5, cacheRead: 0.075 },
  "openai:gpt-5.4-nano": { input: 0.2, output: 1.25, cacheRead: 0.02 },
  "openai:gpt-5.2": { input: 1.75, output: 14, cacheRead: 0.175 },
  "openai:gpt-5.1": { input: 1.25, output: 10, cacheRead: 0.125 },
  "openai:gpt-5": { input: 1.25, output: 10, cacheRead: 0.125 },
  "openai:gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025 },
  "openai:gpt-5-nano": { input: 0.05, output: 0.4, cacheRead: 0.005 },
  "openai:o3": { input: 2, output: 8, cacheRead: 0.5 },
  "openai:gpt-4.1": { input: 2, output: 8, cacheRead: 0.5 },
  "openai:gpt-4.1-mini": { input: 0.4, output: 1.6, cacheRead: 0.1 },
  "openai:gpt-4o": { input: 2.5, output: 10, cacheRead: 1.25 },
  "openai:gpt-4o-mini": { input: 0.15, output: 0.6, cacheRead: 0.075 },
};

// Dated ids (claude-haiku-4-5-20251001) share their family's price, and so does Claude Code's 1M mark
// (claude-opus-5-6[1m]): the long context costs nothing extra.
const plainId = (model: string) => model.replace(/\[1m\]$/i, "");
function listedRate(model: string): Rate | undefined {
  const id = plainId(model);
  return RATES[id] ?? RATES[id.replace(/-\d{8}$/, "")];
}

// The prices you've set for other providers' models (Settings → Models), by model ("groq:kimi-k3")
// or for every model a provider has ("groq:"). The settings hand them over as they load
// (settings.service.ts): this file is under them and can't ask. Nothing of a price you set is said
// about its cache, so what's read from it is counted like any other input.
let pricesYouSet: () => Record<string, { input: number; output: number }> = () => ({});
export function pricesFrom(read: typeof pricesYouSet) { pricesYouSet = read; }
function setRate(key: string): Rate | undefined {
  const all = pricesYouSet();
  const r = Object.hasOwn(all, key) ? all[key] : undefined;
  return r && { input: r.input, output: r.output, cacheRead: r.input };
}

// A model's own price: the one you set for it, else the listed one, else the one you set for its provider.
export function rateOf(model: string): Rate | undefined {
  const provider = model.slice(0, model.indexOf(":") + 1); // "" for Claude's, whose prices are the listed ones
  if (!provider) return listedRate(model);
  return setRate(model) ?? listedRate(model) ?? setRate(provider);
}

export function priceLabel(model: string): string | undefined {
  const r = rateOf(model);
  if (!r) return undefined;
  if (!r.input && !r.output) return "free";
  const f = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);
  return `${f(r.input)} / ${f(r.output)}`;
}

// A Claude model that isn't in the table yet (a new release) is costed at its family's dearest
// listed rate, so budgets still stop a run on it: counting it as free would switch the budget off
// for exactly the models most likely to be expensive. Only for cost and budgets: the price shown
// beside a model (priceLabel) stays blank until its real price is listed here. The same goes for
// a DeepSeek or OpenAI model that isn't listed yet, so a new one may be counted high until it's added.
// Any other provider's model has no known price (STAND_IN_RATE, below).
const dearestOf = (prefix: string): Rate | undefined =>
  Object.entries(RATES).filter(([id]) => id.startsWith(prefix)).map(([, r]) => r).sort((a, b) => b.input - a.input)[0];
// The family is read from a Claude id however it's written: claude-opus-5-9, claude-3-5-haiku-20241022,
// and Claude Code's own short names (opus, sonnet[1m], opusplan).
const FAMILY = /^(?:claude-)?(?:\d[\d.-]*-)?(fable|mythos|opus|sonnet|haiku)(?:plan)?(?![a-z:/])/i;
function estimateRate(model: string): Rate | undefined {
  const family = FAMILY.exec(plainId(model))?.[1].toLowerCase();
  if (family) return dearestOf(`claude-${family}-`);
  return model.startsWith("deepseek:") ? dearestOf("deepseek:") : model.startsWith("openai:") ? dearestOf("openai:") : undefined;
}

// A model nothing is known about the price of (Gemini's, Groq's, a new maker's) is counted at the
// dearest price in the table, each part of it. Counted as nothing, a run on one would never reach
// its budget; counted high, it stops early, and what it's said to have cost is said to be a guess
// wherever it's shown. A free tier's use is counted too, until you say it's free (pricesYouSet): whether
// your key is on one is between you and the provider, and nothing it answers says so.
export const STAND_IN_RATE: Rate = Object.values(RATES).reduce<Required<Omit<Rate, "over">>>((top, r) => ({
  input: Math.max(top.input, r.input), output: Math.max(top.output, r.output), cacheRead: Math.max(top.cacheRead, r.cacheRead ?? r.input * 0.1),
}), { input: 0, output: 0, cacheRead: 0 });
export const STAND_IN_LABEL = `$${STAND_IN_RATE.input} in / $${STAND_IN_RATE.output} out per million tokens`;

// A model its provider marks as free: OpenRouter's say so in their names, or are listed there at
// nothing in and nothing out (providers.provider.ts hands those over each time it reads the list).
const FREE: Rate = { input: 0, output: 0, cacheRead: 0 };
const listedFree = new Map<string, Set<string>>(); // provider → its models marked free, as last listed
export function noteFree(provider: string, ids: string[]) { listedFree.set(provider, new Set(ids)); }
const isFree = (model: string) => /^openrouter:.*[:/]free$/.test(model) || !!listedFree.get(model.slice(0, model.indexOf(":")))?.has(model.slice(model.indexOf(":") + 1));

// Where to say what a model costs, for whatever says its price isn't known.
export const SET_PRICE = "Say what it costs, or that it's free, in Settings → Models → Prices you've set.";

// Whether what this model costs is its own price (or its family's dearest, or free), and not the stand-in.
export const priceKnown = (model: string) => isFree(model) || !!(rateOf(model) ?? estimateRate(model));

// How much of what this model was counted at is a guess: all of it at the stand-in, none of it otherwise.
// It's worked out as the money is counted and kept beside it (guessedUsd, on every log line), since the
// model may have a price by the time somebody reads the line.
export const guessOf = (model: string, usd: number): number => (priceKnown(model) ? 0 : usd);
// A cost as a record keeps it: the money, and the part of it that's a guess when there is one.
export const guessed = (usd: number | undefined): { guessedUsd?: number } => (usd && usd > 0 ? { guessedUsd: usd } : {});
export const counted = (model: string, usd: number): { costUsd: number; guessedUsd?: number } => ({ costUsd: usd, ...guessed(guessOf(model, usd)) });
// What a run came to, as a record keeps it: its own figures when it has them, else worked out from its tokens.
export const costKept = (r: { model: string; usage: Usage; costUsd?: number; guessedUsd?: number }) =>
  (r.costUsd != null ? { costUsd: r.costUsd, ...guessed(r.guessedUsd) } : counted(r.model, plainCostOf(r.model, r.usage)));

const chargedAt = (model: string): Rate => rateOf(model) ?? estimateRate(model) ?? (isFree(model) ? FREE : STAND_IN_RATE);

// searches: the web searches the API ran for it, left out when there were none.
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number; searches?: number };

// A reply's usage as the Claude API reports it, as we count it.
export function usageFrom(u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; server_tool_use?: { web_search_requests?: number | null } | null }): Usage {
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  return { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, ...(searches > 0 ? { searches } : {}) };
}

// Two calls' usage together.
export function addUsage(a: Usage, b: Usage): Usage {
  const searches = (a.searches ?? 0) + (b.searches ?? 0);
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, ...(searches > 0 ? { searches } : {}) };
}

// $10 for 1,000 web searches, beside the tokens. (One that failed isn't counted, and a web fetch is free.)
const SEARCH_USD = 0.01;
export const searchCost = (u: Pick<Usage, "searches">) => (u.searches ?? 0) * SEARCH_USD;

// The rate a request with a prompt this long is charged at.
export const rateAt = (r: Rate, promptTokens: number): Rate => (r.over && promptTokens > r.over.tokens ? r.over : r);

const tokenCost = (r: Rate, u: Usage) =>
  (u.input * r.input + u.cacheWrite * r.input * 1.25 + u.cacheRead * (r.cacheRead ?? r.input * 0.1) + u.output * r.output) / 1_000_000;

// What one request cost: whether it's past a price step is told by its own prompt, so this is asked
// request by request and added up. For tokens already added up, plainCostOf.
export function costOf(model: string, u: Usage): number {
  return tokenCost(rateAt(chargedAt(model), u.input + u.cacheRead + u.cacheWrite), u) + searchCost(u);
}

// The same with every token at the model's ordinary price: for the usage of several requests added
// up, where nothing says how long each prompt was. Low, then, when some were past a price step.
export function plainCostOf(model: string, u: Usage): number {
  return tokenCost(chargedAt(model), u) + searchCost(u);
}

// What a line in the quest log cost when it was written without its cost, by an outpost from before
// a model with no listed price was counted at the stand-in. What it showed then is what it still
// shows: a Claude, DeepSeek or OpenAI model's price, and nothing for the rest. New lines keep their own.
export function oldCostOf(model: string, u: Usage): number {
  const family = /^claude-(fable|mythos|opus|sonnet|haiku)-/.test(model) || /^(deepseek|openai):/.test(model);
  const r = listedRate(model) ?? (family ? estimateRate(model) : undefined);
  return (r ? tokenCost(r, u) : 0) + searchCost(u);
}

export const usd = (n: number) => (n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
