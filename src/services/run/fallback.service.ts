// When a model declines: the API's server-side fallback, the models it is asked for on, and what of
// a reply that fell back is kept.
import { refusalFallbackOn } from "../outposts/settings.service.js";

// ---------- When a model declines ----------
// The newest models run safety checks that now and then decline a request that was fine (security
// tooling, a biology question). Left alone that ends the run: "the model declined". With the
// API's server-side fallback the same request is carried on by another Claude model inside the
// same call, chosen by Anthropic for the kind of refusal it was. The camp asks for that on the
// models that have it; the feed says when it happens and who took over, and the run's cost counts
// each attempt at the rate of the model that made it. Turn it off with "refusalFallback": false in
// camp/settings.json. (Only on the API. On your subscription Claude Code decides for itself, and
// the feed passes on what it reports.)
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const HAS_FALLBACK = /^claude-(fable-5(-[12])?|mythos-5(-[12])?|opus-5(-[56])?|sonnet-5-[56])$/; // not Haiku: it has none
export const fallsBack = (model: string) => HAS_FALLBACK.test(model) && refusalFallbackOn();

// A reply that fell back holds a "fallback" block where the switch happened. What the first
// model wrote before it stays in the reply, but only its words carry over: its thinking and any
// tool call it had begun belong to the attempt that was declined. So of what comes before the
// last switch, the transcript keeps the text (and web tool calls that have their results) and the
// switch marks themselves, exactly where they were; everything after it is kept whole. Tool
// calls before the switch are never run.
export function afterFallback(content: any[]): { content: any[]; live: any[] } {
  const at = content.map((b) => b?.type).lastIndexOf("fallback");
  if (at < 0) return { content, live: content };
  const answered = new Set(content.slice(0, at).flatMap((b) => (typeof b?.type === "string" && b.type.endsWith("_tool_result") && b.tool_use_id ? [b.tool_use_id] : [])));
  const before = content.slice(0, at).filter((b) =>
    b?.type === "text" || b?.type === "fallback" ||
    (b?.type === "server_tool_use" && answered.has(b.id)) ||
    (typeof b?.type === "string" && b.type.endsWith("_tool_result") && b.type !== "tool_result"));
  return { content: [...before, ...content.slice(at)], live: content.slice(at + 1) };
}
