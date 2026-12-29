import { currentPlan, PlanDecision, legacyOnly } from "../chatgpt/scope.service.js";
// One agent loop, reused by every character in camp.
// A character = persona + tools + skill folders. The loop doesn't care who it's running.

import Anthropic from "@anthropic-ai/sdk";
import { homedir } from "node:os";
import { CAMP_ROOT, displayPath, offeredNow, type Tool } from "../../tools/tools.tool.js";
import { steerNote, wrapUpNote } from "../../utils/run-notes.js";
import { inputSize } from "../../utils/usage.js";
import { wikiIndex } from "../memory/wiki.service.js";
import { emit } from "./events.service.js";
import { identityBlock, mentionedCrewAll, type CrewId } from "../crew/crew.service.js";
import { w } from "../crew/words.service.js";
import { MEMORY_MAX_CHARS, USING_MEMORY, continuityBlock, ensureWorkspace, recordSession, type SessionSource } from "../memory/memory.service.js";
import { meaningFor, prepareMeaning } from "../memory/meaning.service.js";
import { aboutBlock, aboutRoom } from "../../stores/memlog.store.js";
import { archivedIn, rulesBlock, rulesIn } from "../../stores/rules.store.js";
import { noteRuleBearing, toolSummary } from "../memory/rulehealth.service.js";
import { checkRulesAtEnd } from "../memory/rulecheck.service.js";
import { outpostBlock } from "../../config/outpost.js";
import { ADHD_STYLE } from "../../config/replystyle.js";
import { logAboutRelevant } from "../../stores/recalllog.store.js";
import { requestText, type RequestContent } from "./attachments.service.js";
import { adhdRepliesOn, agentSettings, campRuntime, compactAt, DEFAULT_TURNS, TURN_EXTENSIONS, type Effort, type Runtime } from "../outposts/settings.service.js";
import { runClaudeCode } from "../../providers/claude-code.provider.js";
import { NOT_RUN_STOPPED } from "../../providers/camptools.provider.js";
import type { CliFailure, CliResult, CliRun } from "../../providers/clirun.provider.js";
import { retryAfterMs } from "../../utils/retryafter.js";
import { ProviderError, maySend, otherModel, providerChat } from "../../providers/providers.provider.js";
import { forgetRunnerProbes, runAcp, runnerConfig, runnerModel, type RunnerId } from "../../providers/acp.provider.js";
import { runnerUse } from "../../providers/runners.provider.js";
import { anthropicClient, refusedByAnthropic } from "../../providers/anthropic.provider.js";
import { compactionPoint, contextWindow } from "../../providers/windows.provider.js";
import { DEFAULT_MODEL, claudeModels, knownModel, listModels, modelsBlock, resolveModel } from "../../providers/models.provider.js";
import { currentExpeditionId, currentLedger, currentQuestId, currentCarries, currentRunKey, currentSignal, currentSteering, currentThread, currentWork, isHeadless, toSayUnpriced, conversationModel, holding, isUnattended, steerChanges, hearsForRun, listener, type Work } from "./context.service.js";
import { autoLabel, parseChoice, profileTask, RequestSizer, routeId, type Decision, type Route } from "../routing/routing.service.js";
import { PROVIDER_CAPS, TaskRouter, Verification, autoMode, gradeOf, lastRouteOf, logOutcome, noteOutcome, tierOf, type RouteStep, type RouteUse } from "../routing/autoroute.service.js";
import { OpJournal, campClosing, journaled } from "./oplog.service.js";
import { leftBy } from "./kept.service.js";
import { claiming } from "../projects/folderclaims.service.js";
import { hooked, preCompactHooks, stopBrief, stopHooksFor } from "./hooks.service.js";
import { RunStore, resumeMessages, transcriptText, SENT_BACK_NOTE } from "../../stores/runstore.store.js";
import { MAX_INLINE_CHARS, MAX_INLINE_CHARS_ELSEWHERE, SUMMARY_CUT, capInline, compact, spillToolResults, tokensOf } from "./compaction.service.js";
import { filesWrittenBy } from "./checkpoints.service.js";
import { noteSkillRun, noteSkillsInlined, skillKeyOf } from "../skills/curator.service.js";
import { Reviewer, digest, draftsWaiting, emptyOutcome, logReview, proposeFromText, repeatsOf, reviewEvery, reviewNotice, reviewPrompt, reviewTools, runReview, type ReviewScope } from "../memory/learning.service.js";
import { allQuests } from "../../stores/questlog.store.js";
import { rateOf, costOf, plainCostOf, searchCost, SET_PRICE, usageFrom, usd } from "./costs.service.js";
import { connectorTrouble, connectorsFor, mcpToolsFor } from "../integrations/mcp.service.js";
import { linksBlock, projectInstructions, worktreeBlock } from "../projects/links.service.js";
import { codeMapForRun } from "../code/repomap.service.js";
import { GENERAL, getProject } from "../projects/conversations.service.js";
import { NOTES_MAX, leftOutBlock, projectNotesBlock, projectRememberFor, projectSteadyBlock } from "../projects/projects.service.js";
import { keeper } from "../memory/keeping.service.js";
import { feedbackBlock } from "../memory/feedback.service.js";
import { currentProjectId } from "./context.service.js";
import { blockedDomains, cliWebCall, gitHubShut, goneWhenOff, HELD_OVER, HELD_WHY, isConfidential, sharedHeld, sharedHeldFrom, trustedHere, webAccess, withNotes, type NotesHeld } from "./webaccess.service.js";
import { skillsDigest, startTrace, type RunStamp } from "../../stores/trace.store.js";
import { appCommit } from "../outposts/version.service.js";
import { logError } from "../../stores/errlog.store.js";
import { BINDING_BETA, DROP_BOUND_THINKING, isPassingFailure, pause, retryWaits, thinkingBoundElsewhere } from "./retry.service.js";
import { afterFallback, FALLBACK_BETA, fallsBack } from "./fallback.service.js";
import { allSkillDirs, alwaysBlock, alwaysOn, fitsBlock, skillIndex, skillNames } from "./skillindex.service.js";
import { announcingFiles } from "./filecards.service.js";
import { apiToolWaiting, runTurnTools } from "./turntools.service.js";
import { RouteTranscript } from "./transcript.service.js";
import { crewBegan, crewDone, crewPage } from "../browser/browser.service.js";
import { later } from "../../utils/later.js";

const smallModel = later(() => import("../../providers/small.provider.js"));

// A crew member on a long quest is watched through its words: the feed keeps a quest that's out
// as one closed row, with the last thing it said under it. One that only makes calls says nothing
// for as long as it works, which reads as hung. So it's asked for a line where the work changes,
// in the turn that makes the next calls: a turn of words alone would end the quest there.
// Not the Quartermaster's: what it says is the conversation itself.
const SAYING_WHERE_YOU_ARE =
  "## Saying where you are\n" +
  "Whoever is waiting sees your words, not your tool calls. On long work, write one short line when the work changes " +
  "(reading to changing, changing to checking, the next of several items, a find that matters): what's done and what you're on " +
  "(\"12 of 42 reviewed, one problem so far; running the sandbox tests\"). " +
  "Write it in the same turn as the calls it leads into, never as a turn by itself. A few lines over a long task, none on a short one.";

export type { Effort } from "../outposts/settings.service.js";

const MAX_TOKENS = 32_000; // replies stream, so long ones can't time out; thinking counts against this too
const MAX_RETRY_AFTER_MS = 30_000; // the longest a pinned model's "try again in…" is honoured between tries; past that the run says so instead of sitting
const MAX_CUTOFFS = 3;     // give up if a character keeps hitting the token limit
export const MAX_STOP_CHECKS = 2; // times the API loop runs a folder's Stop hooks when the model stops (the quest's checks run them after that)

// How much a model's context holds, in tokens. Tests make it small.
let contextForTests: number | null = null;
export const setContextForTests = (tokens: number | null) => { contextForTests = tokens; };
// How many characters of pictures and PDFs one request carries (capInline). Tests make it small.
let inlineCapForTests: number | null = null;
export const setInlineCapForTests = (chars: number | null) => { inlineCapForTests = chars; };
const CONTEXT_ELSEWHERE: Record<string, number> = { deepseek: 128_000, gemini: 1_000_000, groq: 128_000, openai: 128_000, openrouter: 32_000 }; // as autoroute.service.ts has them

// Long quests: once a prompt passes 120k tokens (100k on Haiku 5.5, whose price goes up past that),
// the API clears the oldest tool results (keeping the 8 most recent) so the run doesn't run out of
// context. clear_at_least stops one-tool-per-turn clears that thrash the prompt cache. Plans and
// memory writes are never cleared; old dispatch reports may be cleared once past the keep window
// (they're still in the quest log / session).
// fixed: the system prompt and the tools, in estimated tokens.
const contextManagement = (model: string, fixed: number): Anthropic.Beta.BetaContextManagementConfig => ({
  edits: [{
    type: "clear_tool_uses_20250919",
    trigger: { type: "input_tokens", value: Math.min(120_000, compactionPoint(model, fixed) ?? Infinity) },
    keep: { type: "tool_uses", value: 8 },
    clear_at_least: { type: "input_tokens", value: 20_000 },
    exclude_tools: ["submit_plan", "remember"],
  }],
});

// The requests inside one reply. Usually it's one, the usage as it stands. When the API ran tools of
// its own (a web search), it read the prompt again for each round and the usage adds the rounds up;
// when a fallback served the reply, the usage is the last attempt's alone. Either way each is listed
// in usage.iterations, with the model that answered it (none named, or one with no known price: the one asked).
type OneRequest = { type: string; model: string; usage: Usage };
export function requestsIn(model: string, turn: Usage, iterations: unknown): OneRequest[] {
  const list = (Array.isArray(iterations) ? iterations : []).filter((i: any) => i && typeof i === "object");
  if (!list.length) return [{ type: "message", model, usage: { ...turn, searches: 0 } }];
  return list.map((i: any) => ({ type: String(i.type), model: typeof i.model === "string" && rateOf(i.model) ? i.model : model, usage: { ...usageFrom(i), searches: 0 } }));
}
const answers = (requests: OneRequest[]) => requests.filter((r) => r.type === "message" || r.type === "fallback_message"); // (not a compaction's, or an advisor's)

// What one reply cost: each request in it at its model's rate for a prompt of its length, and the
// web searches, counted once for the whole reply.
export const replyCost = (model: string, turn: Usage, iterations: unknown): number =>
  requestsIn(model, turn, iterations).reduce((sum, r) => sum + costOf(r.model, r.usage), searchCost(turn));

// How much of a reply's cost was for prompts past the model's price step (none after a fallback,
// whose attempts each have a model of their own).
const pastStep = (requests: OneRequest[]) =>
  (requests.some((r) => r.type === "fallback_message") ? 0 : requests.reduce((sum, r) => sum + costOf(r.model, r.usage) - plainCostOf(r.model, r.usage), 0));

// How many turns this agent gets per run: what this one run was given, else your override, else
// the code default, else 20.
export function resolveTurns(spec: Pick<AgentSpec, "id" | "maxTurns" | "forRun">): number {
  return spec.forRun?.maxTurns ?? agentSettings(spec.id).maxTurns ?? spec.maxTurns ?? DEFAULT_TURNS;
}

// What the Quartermaster is told about a crew member, so its plans and briefs fit how they really
// run: model, effort, turn limit, tools, skills and connectors, as set right now (your overrides
// and the project's included). It's worked out each time the Quartermaster sets out.
// A model's name, with a 1M-context id ("claude-fable-5-2[1m]") named after its base model.
const modelName = (id: string): string => {
  const known = knownModel(id)?.name;
  if (known) return known;
  const base = knownModel(id.replace(/\[1m\]$/i, ""))?.name;
  return base ? `${base} (1M context)` : id;
};

// What a run is told of the connectors it was given and doesn't have, so that it says so rather than
// working as if there were none. (In the prompt, since every way of running a model is sent that,
// and it's gone from the next run once the connector is back.)
const withoutBlock = (lines: string[]) => lines.length ? `## Connectors missing from this run
${lines.join("\n")}
Their tools aren't among yours, for this whole run. If the task needs one, say in your answer which connector was missing and what couldn't be done or checked without it. Don't guess at what it would have told you.` : "";

export function crewSetup(spec: AgentSpec): string {
  const { model, effort } = resolveModel(spec);
  const choice = parseChoice(model);
  const runsOn = choice.kind === "auto"
    ? `${autoLabel(choice.preference)} (picks the model and effort run by run)`
    : `${modelName(model)}, ${effort ? `${effort} effort` : "the model's default effort"}`;
  const web = webAccess();
  const tools = offeredNow(spec.tools).map((t) => ("name" in t.def ? t.def.name : "")).filter((n) => n && !(web === "off" && goneWhenOff(n)));
  const skills = skillNames(spec.skillDirs);
  const connectors = connectorsFor(spec.id, web, gitHubShut(), trustedHere()); // (less the ones a confidential project, or a trigger's run, leaves out)
  return [
    `runs on ${runsOn}`,
    `${resolveTurns(spec)} turns per run`,
    `tools: ${tools.join(", ") || "none"}`,
    `skills: ${skills.join(", ") || "none"}`,
    ...(connectors.length ? [`connectors: ${connectors.map((c) => { const wrong = connectorTrouble(c); return wrong ? `${c} (${wrong})` : c; }).join(", ")}`] : []),
  ].join("; ");
}

// What a run that used every turn says at the end, so whoever reads it knows what to do next.
// allowances: how many times it was given n turns (more than one when it carried on).
export const turnsNote = (name: string, n: number, allowances = 1) =>
  `\n\n[Stopped: used all ${allowances > 1 ? `${n * allowances} turns (${n}, then ${allowances - 1} more allowance${allowances > 2 ? "s" : ""} of ${n} in the same run)` : `${n} turns`} before finishing. ` +
  `Send ${name} back to continue, or raise the turn limit in ${name}'s model picker.]`;

// What a run is told as it carries on past its turn limit, in the same conversation.
const carryOnNote = (n: number, of: number, turns: number) =>
  `[${w("Camp")} note: you used this run's ${turns} turns without finishing, so you have ${turns} more to carry on (${n} of ${of}). ` +
  `Everything you've read and done is still here: pick up exactly where you stopped, and don't redo finished steps.` +
  (n === of ? ` This is the last allowance: you'll be told when it's time to wrap up.` : "") + "]";

// The newer web search/fetch versions (which filter results before they reach the model) only run
// on Fable, Mythos, Opus and Sonnet models; anything else gets the basic versions so the Scout keeps working.
const DYNAMIC_WEB_TOOLS = /^claude-((fable|mythos)-|opus-(5|4-[678])|sonnet-(5|4-6))/;
function toolsFor(model: string, defs: Anthropic.ToolUnion[]): Anthropic.ToolUnion[] {
  if (DYNAMIC_WEB_TOOLS.test(model)) return defs;
  return defs.map((d) => {
    const type = (d as { type?: string }).type;
    if (type === "web_search_20260209") return { ...d, type: "web_search_20250305" } as Anthropic.ToolUnion;
    if (type === "web_fetch_20260209") return { ...d, type: "web_fetch_20250910" } as Anthropic.ToolUnion;
    return d;
  });
}

export type AgentSpec = {
  id: CrewId;          // ties the agent to its fixed identity (crew.service.ts) and workspace (camp/agents/<id>/)
  name: string;
  emoji: string;
  role: string;        // one line; the Quartermaster sees this when choosing who to send
  persona: string;     // how this character works (identity, crew, and boundaries are added from crew.service.ts)
  tools: Tool[];
  skillDirs: string[]; // folders of skills this character may use
  maxTurns?: number;
  model?: string;      // e.g. give the Quartermaster a bigger model, scouts a cheaper one
  effort?: Effort;     // how hard this character thinks; lower is cheaper and faster
  // Set for this one run (a scheduled job's own model, effort or turn limit). It was asked for
  // this piece of work in particular, so it comes ahead of how the crew member is set in mission
  // control; model, effort and maxTurns above are only what's used when nothing else is set.
  forRun?: { model?: string; effort?: Effort; maxTurns?: number };
  // A map of the linked folders' code in the prompt, ranked for the task (repomap.service.ts):
  // true, or "changed" to start from the files changed on the branch (the Warden's review).
  codeMap?: boolean | "changed";
  // Its tools are its whole kit: nothing is added to them where it runs. Not dispatch_helper for
  // someone whose helpers are on, not project_remember in a project, not their connectors. For a
  // run that has to be exactly what it was handed: a panel quest, which only reads (panel.service.ts).
  kitOnly?: boolean;
};

export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  searches?: number; // web searches the API ran, when there were any (costs.service.ts)
};

// A run that failed part-way: the error carries what it had done and spent, so it's still logged.
export type AgentFailure = Error & { partial?: AgentResult };

// A crew member sent back to work it just finished carries that run's transcript with it, so it
// goes on with everything it read and changed still in context instead of being briefed cold.
// Whoever sends it keeps one of these for the work and hands it to each run: a run that finds
// messages here starts from them, and every run leaves its own here when it ends.
// authors: which model wrote each of those messages (null where none is known), so the run it is
// sent back on gives each provider only what it can take (transcript.service.ts).
// on: every model that transcript has been on (a CLI's replies have no author).
export type Carried = { messages?: Anthropic.MessageParam[]; authors?: (string | null)[]; on?: string[] };

export type AgentResult = {
  text: string;        // the character's final words: a report, or the Quartermaster's summary
  status: "done" | "refused" | "cut_off" | "out_of_turns" | "over_budget" | "stopped" | "error";
  turns: number;
  usage: Usage;
  // What its last model request read in (input + cache read + cache write): how full its context
  // was when it ended, where usage is every request added up. None for a runner, which doesn't say.
  lastInput?: number;
  model: string;
  effort?: Effort;
  session?: string;    // where this run's full transcript was saved
  runtime?: Runtime | RunnerId;   // what ran it: your subscription (claude-code), the API, or a runner on its own sign-in (its id: no dollar cost)
  costUsd?: number;    // Claude Code's own figure at API prices (an estimate on a subscription)
  // Auto: what you picked ("auto:balanced"…), each route it ran on and why, and what each one cost.
  route?: { choice: string; steps: RouteStep[]; use: RouteUse[] };
  // What it ran on, for its records: its own id, the build of the app, hashes of its prompt, tools and skills, and where its trace is.
  stamp?: RunStamp;
  // The skills it had: always on, put in whole because the task matched, suggested by name, and
  // the ones it opened (skillindex.service.ts). For the quest log and the skills' hit rate.
  skills?: RunSkills;
};
// asked: the ones the request named (a /skill command), which went in whole whatever its words.
export type RunSkills = { always: string[]; inlined: string[]; suggested: string[]; read: string[]; asked?: string[] };

// Which skills a run opens: a read of a SKILL.md, by whatever tool reads files.
function noticingSkills(t: Tool, read: Set<string>): Tool {
  const run = t.run;
  if (!run || !("name" in t.def) || !["read_file", "view_file", "Read"].includes(t.def.name)) return t;
  return { ...t, run: async (input: any) => {
    const out = await run(input);
    const key = typeof input?.path === "string" ? skillKeyOf(input.path) : typeof input?.file_path === "string" ? skillKeyOf(input.file_path) : null;
    if (key) read.add(key);
    return out;
  } };
}

let runCount = 0;

// A browser_* call's tab, for its "tool" event: the crew member's own, as the browser has it when
// they call, so the feed's row under their step can show that tab (BrowsingRow). None for any other
// tool, or before they have a tab (the browser_open that makes their first one).
// (The Claude Code runtime names its tools mcp__camp__browser_open.)
export function toolTab(tool: string, crew: string, pageOf: (id: string) => { id: string } | undefined = crewPage): { tab?: string } {
  const tab = /(^|__)browser_/.test(tool) ? pageOf(crew)?.id : undefined;
  return tab ? { tab } : {};
}

// What a tool call looks like in the conversation. A shell command is shown as the command itself
// (and where it ran), not as JSON; every path loses the outpost's own folder and your home folder.
export function preview(input: unknown, tool = ""): string {
  // A folder is looked for as it's written and as JSON writes it.
  const forms = (dir: string) => [...new Set([JSON.stringify(dir).slice(1, -1), dir])];
  const short = (s: string) => {
    for (const root of forms(CAMP_ROOT)) { for (const sep of ["/", "\\\\", "\\"]) s = s.split(root + sep).join(""); s = s.split(root).join("."); }
    for (const home of forms(homedir())) s = s.split(home).join("~");
    return s;
  };
  const cmd = /(^|__)bash$/i.test(tool) && input && typeof (input as any).command === "string" ? (input as { command: string; cwd?: unknown }) : null;
  if (cmd) {
    const line = short(cmd.command).replace(/\s*\n\s*/g, " ⏎ ").trim();
    const where = typeof cmd.cwd === "string" && cmd.cwd ? `  (in ${short(cmd.cwd)})` : "";
    return (line.length > 200 ? line.slice(0, 200) + "…" : line) + where;
  }
  const s = short(JSON.stringify(input) ?? "");
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}

type Part = string | false | undefined;
const joinParts = (list: Part[]) => list.filter((p): p is string => !!p).join("\n\n");
// The system prompt after its fixed part (identity, persona, skill index), in the order that lets
// the most of it be read back from the cache. First what's steady: the same for this crew member
// and project from one task to the next, until a rule, the wiki, the project's brief/pins or a
// setting changes. Then what moves with each task: the skills it looks like, the worktree and
// branch it's on, memory chosen for it, the project's notes, and feedback. The API caches up to a breakpoint only if everything before it is byte-for-byte what
// it was, so one task-matched skill ahead of the steady part would make all of it new every time.
// (What's said about models goes after the moving part, added by the caller for each route.)
// What only a crew member gets: a plain chat (a model, not a crew member) has no skills, wiki,
// project brief/pins, sessions, project notes or feedback of its own. It gets the rest, the same as before.
export const CREW_ONLY = ["fits", "wiki", "project", "codemap", "continuity", "projectNotes", "feedback"] as const;
type BlockKey = "outpost" | "instructions" | "links" | "wiki" | "rules" | "style" | "project"
  | "fits" | "worktrees" | "codemap" | "continuity" | "about" | "projectNotes" | "leftOut" | "feedback" | "extra";
// Each block is its text, or what makes it (only called when the run gets that block).
export function systemParts(b: Partial<Record<BlockKey, Part | (() => Part)>>, plain = false): { steady: string; moving: string } {
  const get = (k: BlockKey): Part => {
    if (plain && (CREW_ONLY as readonly string[]).includes(k)) return undefined;
    const v = b[k];
    return typeof v === "function" ? v() : v;
  };
  return {
    steady: joinParts([get("outpost"), get("instructions"), get("links"), get("wiki"), get("rules"), get("style"), get("project")]),
    moving: joinParts([get("fits"), get("worktrees"), get("codemap"), get("continuity"), get("about"), get("projectNotes"), get("leftOut"), get("feedback"), get("extra")]),
  };
}

// What a run is told in place of the notes kept across projects, when they're held from whoever its
// model belongs to (webaccess.service.ts): what it's without, why, and what to do about it. A plain
// chat has only the note about you to be without.
export const heldNotesBlock = (name: string, plain = false): string => plain
  ? `## About the user\nNot loaded for this chat: ${HELD_WHY(name)}, so the note about the user isn't sent to it.`
  : "## Notes kept across projects (not loaded for this run)\n" +
    `Your memory, the note about the user and the ${w("camp")} wiki aren't sent to ${name}: ${HELD_WHY(name)}. They're not in this prompt, and recall and the file tools leave them out. ` +
    "Work from this project's notes, its files and what the user says. remember still saves a note for later runs. " +
    "If the task needs something those notes would have held, say so in your reply rather than guess.";

// The crew members a request @mentions, by name, other than the one running it (for Auto: a lead
// asked to send work to someone is handing it over).
const othersMentioned = (text: string, me: CrewId) => mentionedCrewAll(text).filter((c) => c.id !== me).map((c) => c.name);

// Plan branch: select the workspace reader from this crew member's actual
// tool set, without constructing a legacy prompt, opening Auto or a key client.
export async function runPlanAgent(spec: AgentSpec, needsRead: boolean, loop: (reader?: Tool) => Promise<void>) {
  const scope = currentPlan();
  if (!scope || scope.signal !== currentSignal() || currentProjectId() || spec.id !== "scout") throw new PlanDecision();
  scope.signal.throwIfAborted();
  const reader = needsRead ? offeredNow(spec.tools.filter(t => "name" in t.def && t.def.name === "read_file"))[0] : undefined;
  if (needsRead && !reader?.run) throw new PlanDecision();
  await loop(reader);
}

export async function runAgent(
  spec: AgentSpec,
  task: RequestContent, // text, or text plus image/PDF blocks the user attached
  // plain: not a crew member at all (a plain chat with a model): no identity, memory, skills,
  // wiki or session history of its own; just what it's told here, and the tools it's handed.
  opts: { extraSystem?: string; depth?: number; source?: SessionSource; plain?: boolean;
    leaf?: boolean;      // a helper sent by a quest (it keeps no notes about the project)
    holdsNotes?: boolean; // what it's told (extraSystem) may hold the notes kept across projects: another run's transcript, which had them
    carried?: Carried } = {} // its transcript, kept from one run to the next when it's sent back to the same work
): Promise<AgentResult> {
  legacyOnly();
  const me = { who: spec.name, emoji: spec.emoji, depth: opts.depth ?? 0, questId: currentQuestId() };
  const onTab = (tool: string) => toolTab(tool, spec.id);
  const startedAt = Date.now();
  await claudeModels(); // so effort support is known (cached for 10 minutes). Only Claude's list: asking each other provider here would hold up every run's start (providerChat checks their effort levels itself).
  // A conversation can name its own model (picked beside the message box): whoever you're talking
  // to answers on it. Crew sent out on quests keep the models they're set to (see withQuest).
  const picked = conversationModel();
  const own = resolveModel(spec);
  // Auto ("auto", "auto:economy"…) is a choice, not a model: the route is chosen below, once the
  // request it has to carry is known. Anything else is a model you pinned, used as it always was.
  const choice = parseChoice(picked ?? own.model);
  let model = choice.kind === "manual" ? choice.model : DEFAULT_MODEL;
  let effort = choice.kind === "auto" ? undefined
    : picked && picked !== own.model ? (knownModel(picked)?.efforts.includes(own.effort as Effort) ? own.effort : undefined) : own.effort;
  const maxTurns = resolveTurns(spec);
  // Who carries on past the turn limit (with its context, instead of being briefed again cold):
  // crew the Quartermaster sends, whoever you talk to yourself, and the Quartermaster's own run (a
  // long build spends its turns sending quests, and stopping half-way through a plan leaves you to
  // say "continue"). Not a scheduled job's runs, which are meant to be cheap and have nobody
  // waiting on them. (A headless run has: whoever, or whatever, ran the command.)
  const extensions = (isUnattended() && !isHeadless()) || opts.source === "job" ? 0 : TURN_EXTENSIONS;
  let carried = 0; // how many of them this run has used
  if (!opts.plain) ensureWorkspace(spec.id);
  // The prompt comes in three parts, and the order is for caching as much as for the model. First
  // what stays the same from one run to the next: who you are, how you work, your skills. Then
  // what's steady for this crew member and project: the outpost, the project's instructions, the
  // wiki, the rules, the project's brief and pins (systemParts). Then what moves with each task:
  // the skills it looks like, memory and recent sessions, the project's notes, feedback, the
  // conversation so far. The API
  // caches a prompt up to a breakpoint and only if everything before it is byte-for-byte what it
  // was: with the moving part first (as it once was) no run could reuse the one before it; now the
  // fixed and steady parts, and the tools ahead of them, are read back from the cache when the
  // same crew member runs again within a few minutes (sent back to fix a failing check, a quick
  // follow-up, two quests side by side).
  const parts = joinParts;
  const always = opts.plain ? [] : alwaysOn(spec.id, spec.skillDirs);
  noteSkillsInlined(always.map((s) => s.key)); // inlined into this prompt: that's a use (curator.service.ts)
  const fixed = opts.plain
    ? spec.persona
    : parts([
        identityBlock(spec.id),
        `## How you work\n${spec.persona}`,
        USING_MEMORY,
        ...(spec.id === "quartermaster" ? [] : [SAYING_WHERE_YOU_ARE]),
        `## Your skills\nBefore you start, go down this list. If a skill fits the task or any part of it (a commit, a review, a write-up along the way), ` +
          "open its SKILL.md and follow it: it's how this user wants that work done, and working from habit instead is the usual reason work comes back.\n" +
          `${skillIndex(spec.skillDirs, always.map((s) => s.dir))}` + alwaysBlock(spec.id, spec.skillDirs),
      ]);
  const taskText = requestText(task);
  // The skills this task looks like (skillindex.service.ts): strong matches in full, the rest named.
  // What was suggested and what the run then opened is counted when it ends (curator.service.ts).
  const fits = opts.plain ? { text: "", inlined: [], suggested: [], asked: [] } : (spec.id === "quartermaster"
    ? fitsBlock(allSkillDirs(), taskText, [], true) // it picks who does the work, so every crew member's skills, named for its briefs
    : fitsBlock(spec.skillDirs, taskText, always.map((s) => s.dir)));
  noteSkillsInlined(fits.inlined);
  const skillsRead = new Set<string>();
  // What the request means, for choosing memory lines by more than their words (meaning.service.ts): used if it's ready in a moment.
  if (!opts.plain) await prepareMeaning(taskText);
  const meaning = meaningFor(taskText);
  // The code map: waited for while it's built (bounded), and whether it was sent goes in the trace and quest log (C-1).
  const map = !opts.plain && spec.codeMap ? await codeMapForRun(taskText, spec.codeMap === "changed") : undefined;
  const codemap = map?.text ?? "";
  logAboutRelevant(taskText, currentExpeditionId(), meaning); // which lines of the note about you bore on this request
  // The user's rules, ahead of every note and in full (rules.store.ts): the camp's, this project's, this crew
  // member's own. Each place's notes are fitted into what its rules leave, so the prompt doesn't grow by them.
  // A plain chat gets only the camp's, as it gets only the note about the user.
  const here = currentProjectId();
  const rulePlaces = { project: !opts.plain && here !== GENERAL ? here : null, agent: opts.plain ? null : spec.id };
  const rules = rulesBlock(rulePlaces);
  const rulesGiven = rulesIn(rulePlaces).map((r) => ({ id: r.id, text: r.text })); // scored after the run (rulehealth.service.ts)
  const left = (max: number, used: number) => Math.max(0, max - used);
  // The notes kept across projects (this crew member's memory, the note about you, the wiki) go where
  // the strictest project's text may (webaccess.service.ts, sharedHeldFrom). Whose a model is, by the
  // name you know them by, when the notes are held from them; null when it gets them. Asked once
  // for each model this run meets, so the run's prompt doesn't change under it.
  const heldBy = new Map<string, string | null>();
  const heldFrom = (m: string): string | null => {
    if (!heldBy.has(m)) {
      const o = otherModel(m), r = o ? null : runnerModel(m);
      const who = o ? { id: o.provider, name: o.name } : r ? { id: r.runner, name: runnerConfig(r.runner)?.name ?? r.runner } : null;
      heldBy.set(m, who && sharedHeldFrom(who.id) ? who.name : null);
    }
    return heldBy.get(m)!;
  };
  // Each block is made once, whichever form of the prompt asks for it first.
  const once = <T,>(fn: () => T) => { let got: { v: T } | undefined; return () => (got ??= { v: fn() }).v; };
  const shared = {
    outpost: outpostBlock(),
    instructions: projectInstructions(),
    links: linksBlock(), // the folders only: which worktree and branch this run is on moves (worktreeBlock)
    rules: rules.text,
    style: adhdRepliesOn() && ADHD_STYLE, // Settings → General, or /adhd: here, so switching it leaves the fixed part cached
    project: once(() => projectSteadyBlock(spec.id)), // steady project header, description, survey brief and pinned files/links
    fits: fits.text,
    worktrees: worktreeBlock(),
    codemap,
    projectNotes: once(() => projectNotesBlock(spec.id, undefined, taskText, meaning, left(NOTES_MAX, rules.room.project))),
    leftOut: leftOutBlock(),
    feedback: once(() => feedbackBlock(spec.id, currentProjectId())),
    extra: opts.extraSystem,
  };
  // With the notes, as every run on Claude or a provider you've approved has it.
  const withNotesParts = once(() => systemParts({
    ...shared,
    wiki: wikiIndex,
    continuity: () => continuityBlock(spec.id, taskText, meaning, left(MEMORY_MAX_CHARS, rules.room.agent)),
    about: aboutBlock(taskText, meaning, aboutRoom(rules.room.camp)), // never under ABOUT_FLOOR, however many camp rules
  }, opts.plain));
  // Without them: no wiki index, no memory, and where the note about you would be, why.
  const heldParts = new Map<string, { steady: string; moving: string }>();
  const partsFor = (m: string): { steady: string; moving: string } => {
    const name = heldFrom(m);
    if (!name) return withNotesParts();
    if (!heldParts.has(name)) heldParts.set(name, systemParts({
      ...shared,
      continuity: () => continuityBlock(spec.id, taskText, meaning, 0, true),
      about: heldNotesBlock(name, !!opts.plain),
    }, opts.plain));
    return heldParts.get(name)!;
  };
  // What's said about models names the one answering, so it's worked out for each route. It goes
  // last: an Auto route switch only invalidates that trailing piece, not the rest of the moving part.
  const without: string[] = []; // the connectors this run started without, and why (filled in below, with the tools)
  if (!(choice.kind === "manual" && heldFrom(model))) withNotesParts(); // read here, as a run's memory always was (a run pinned to a model they're held from never reads them)
  const steadyFor = (m: string) => partsFor(m).steady;
  const movingFor = (m: string) => parts([partsFor(m).moving, withoutBlock(without), modelsBlock(m)]);
  const systemFor = (m: string) => parts([fixed, steadyFor(m), movingFor(m)]); // as one text, for the runtimes that take it that way (their prefix caching gains from the same order)

  // The character's own tools plus any MCP connectors assigned to it (camp/mcp.json).
  // In a project, the crew can keep notes about it; a project can also turn the web tools off.
  const project = getProject(currentProjectId());
  const inProject = !!project && project.id !== "general";
  const web = webAccess(); // (what each setting leaves of the web: webaccess.service.ts)
  // (MCP connectors too: the ones a confidential project leaves out are said in mcp.service.ts, allowedIn.)
  const isWeb = (t: Tool) => "name" in t.def && goneWhenOff(t.def.name);
  // A task in a conversation can be picked up again (after a dropped connection, a crash, a switch
  // of model): what its tools changed is journaled so it's never done twice (oplog.service.ts).
  const thread = currentThread();
  // (A crew member sent back to the same quest, to fix a failing check, is a run of its own.)
  const runId = `${currentExpeditionId() ?? "solo"}:${currentQuestId() ?? "-"}:${spec.id}:${(++runCount).toString(36)}`;
  // What it is for, so that after a restart its journal and transcript go back to this work and not
  // to another quest of the same crew member (the run's own agent is its lead).
  const runFor: Work = currentWork() ?? { key: currentQuestId() ? "quest" : "lead" };
  const journal = thread ? new OpJournal(`${thread}:${spec.id}`, runId, currentCarries(), currentExpeditionId() ?? "solo", runFor) : null;
  const notice = (text: string, retry?: true) => emit({ type: "notice", ...me, text, ...(retry ? { retry } : {}) });
  for (const text of map?.tell ?? []) notice(text); // a file newly left out of the code map
  // The next allowance of turns begins: the feed says so, and what the run is told comes back.
  const carryOn = (): string => {
    carried++;
    notice(`${spec.name} used its ${maxTurns} turns and is carrying on, ${carried} of ${extensions}.`);
    return carryOnNote(carried, extensions, maxTurns);
  };
  // The API runs web search and fetch itself, so what a run may not read there goes with the tool.
  const leaveOut = blockedDomains();
  const leavingOut = (t: Tool): Tool => (isWeb(t) && !t.run && leaveOut.length ? { ...t, def: { ...t.def, blocked_domains: leaveOut } as Tool["def"] } : t);
  // (Only the tools it can use here, decided now for the whole run: tools.tool.ts offeredNow.)
  const tools = [...offeredNow(spec.tools).filter((t) => !(web === "off" && isWeb(t))).map(leavingOut), ...(inProject && !opts.plain && !opts.leaf && !spec.kitOnly ? [projectRememberFor(spec.id, keeper)] : []), ...(opts.plain || spec.kitOnly ? [] : await mcpToolsFor(spec.id, web, {
    gitHubShut: gitHubShut(),
    trusted: trustedHere(),
    signal: currentSignal(),
    late: (server) => notice(`${server} isn't answering, so ${spec.name} is starting without its tools. It's still being tried: the next run has them if it answers.`),
    without: (server, why) => without.push(`- ${server}: ${why}`),
  }))]
    .map((t) => announcingFiles(t, spec.id, me))
    .map((t) => noticingSkills(t, skillsRead))
    .map((t) => hooked(t, me, spec.id)) // a linked folder's hooks: inside the journal, so a reused result doesn't run them again
    .map((t) => claiming(t, spec.id)) // a quest takes a folder at its first change there, before that folder's hooks see the call (folderclaims.service.ts)
    .map((t) => (journal ? journaled(t, journal, notice) : t));
  const defsFor = (m: string) => toolsFor(m, tools.map((t) => t.def));
  let defs = defsFor(model);
  const handlers = new Map<string, NonNullable<Tool["run"]>>();
  for (const t of tools) {
    if (t.run && "name" in t.def) handlers.set(t.def.name, t.run);
  }
  const ledger = currentLedger(); // shared by everyone in this expedition
  const overBudget = () => !!ledger?.budget && ledger.spent >= ledger.budget;
  // Its transcript is saved every turn (runstore.store.ts): a run that replies to one that broke off
  // carries on from that one's messages, with this message on the end. With none saved, it starts
  // from the task alone, as it always did (the journal still guards what was changed).
  const store = thread && journal ? new RunStore(thread, spec.id, runId, currentCarries(), runFor) : null;
  const restored = store?.restored ?? null;
  // Sent back to work it finished (opts.carried): that run's transcript, then why it's back.
  const prior = !restored && opts.carried?.messages?.length ? opts.carried.messages : null;
  const messages: Anthropic.MessageParam[] = restored ? resumeMessages(restored.messages, task)
    : prior ? resumeMessages(prior, task, SENT_BACK_NOTE, true) : [{ role: "user", content: task }];
  // On a switch, or sent back on another model, each provider gets a transcript it can take (transcript.service.ts).
  const transcript = new RouteTranscript(restored ?? (prior ? { messages: prior, authors: opts.carried?.authors } : null), messages);
  if (restored) {
    journal!.seedCounts(restored.ops);
    notice(`Picked up from the saved transcript of the run that was cut off (${restored.messages.length} messages), so finished steps aren't done again.`);
  }
  // What the model is sent and what comes back is kept turn by turn (trace.store.ts), and this run's
  // records are stamped with what it ran on: the build of the app, its prompt, tools and skills.
  const commit = appCommit();
  const skillsHash = opts.plain ? undefined : skillsDigest(spec.skillDirs);
  const trace = startTrace({ run: runId, agent: spec.id, expedition: currentExpeditionId(), quest: currentQuestId(), thread, project: currentProjectId(),
    source: opts.source ?? "user", commit, skills: skillsHash, model, effort, depth: opts.depth ?? 0,
    ...(opts.plain ? { plain: true } : {}), ...(restored ? { resumed: true } : {}), ...(prior ? { sentBack: true } : {}), ...(map ? { codemap: map.note } : {}) }, startedAt);
  const sentTo = (m: string) => trace.sent(m, () => ({ fixed, steady: steadyFor(m), moving: movingFor(m), tools: defsFor(m) }));
  const ccReplies = new Map<string, { model?: string; stop?: string | null; usage: Usage }>(); // on the subscription: each reply's tokens, for the trace
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let stepUsd = 0;        // how much of what it cost was for prompts past their model's price step
  let lastIn = 0;         // what the last request to the API read in (on the subscription: ccReplies' last)
  let lastText = "";
  let cutoffs = 0;         // replies cut off in a row (one that finishes starts the count again)
  let stopChecks = 0;
  let turn = 0;
  let asking = false;     // this turn's request is out and no reply has come: it isn't counted as a turn
  let spentHere = 0;      // what this run's replies cost, attempt by attempt
  let fellBack = false;   // another model carried on for at least one reply
  let reviewAtEnd = () => {}; // the learning review, once a run has finished well (set below, with the reviewers)
  const finish = (status: AgentResult["status"], note = ""): AgentResult => {
    // (The cost worked out reply by reply is the right one: after a fallback the tokens were used at two
    // models' rates, and a price that goes up with a prompt's length goes by each request's own.)
    const lastReply = [...ccReplies.values()].at(-1);
    const lastInput = lastReply ? inputSize(lastReply.usage) : lastIn;
    const result: AgentResult = { text: lastText + note, status, turns: asking ? turn - 1 : turn, usage, ...(lastInput ? { lastInput } : {}), model, effort, ...(fellBack || router || spentHere > 0 ? { costUsd: spentHere } : {}),
      ...(router ? { route: { choice: autoMode(router.mode), steps: router.steps, use: [...router.use.values()] } } : {}) };
    // Every conversation lands in this agent's own session history, so the next one can build on it.
    const asked = requestText(task).replace(/^\(Sent directly by the user[^)]*\)\s*/, "");
    // (A plain chat has no crew member to keep it for: its conversation is its record.)
    if (opts.carried) { opts.carried.messages = messages; opts.carried.authors = messages.map((m) => transcript.authorOf(m) ?? null); opts.carried.on = [...ranOn]; }
    const sent = sentTo(model);
    const stamp: RunStamp = { run: runId, ...(me.questId ? { quest: me.questId } : {}), ...(commit ? { commit } : {}), ...(sent.prompt ? { prompt: sent.prompt } : {}),
      ...(sent.tools ? { tools: sent.tools } : {}), ...(skillsHash ? { skills: skillsHash } : {}), ...(trace.path ? { trace: trace.path } : {}),
      ...(map ? { codemap: map.note.why ?? "sent" } : {}) };
    result.stamp = stamp;
    if (!opts.plain) {
      const skills: RunSkills = { always: always.map((a) => a.key), inlined: fits.inlined, suggested: fits.suggested, read: [...skillsRead], ...(fits.asked.length ? { asked: fits.asked } : {}) };
      if (Object.values(skills).some((l) => l?.length)) result.skills = skills;
      if (spec.id !== "quartermaster") noteSkillRun(skills); // (the Quartermaster names skills in briefs: not opening one isn't a miss)
    }
    if (status === "done") reviewAtEnd();
    if (!opts.plain) result.session = recordSession(spec.id, { source: opts.source ?? "user", task: asked, result: result.text, status, messages,
      meta: { ...stamp, model, ...(currentExpeditionId() ? { expedition: currentExpeditionId() } : {}), ...(thread ? { thread } : {}) } });
    return result;
  };

  // Messages the user sends while this expedition runs reach every agent working in it (and one
  // said to this agent alone reaches only them).
  // Whoever the run's messages are for (its lead) is who reads them for the run: what they
  // take is read, and what they never took is carried to the next turn (context.service.ts, listener).
  const steering = currentSteering();
  const hears = listener(steering, spec.id, hearsForRun(), () => !!signal?.aborted || campClosing());
  const takeSteer = (): string | null => {
    const texts = hears.take();
    return texts.length ? steerNote(texts) : null;
  };

  // When a run uses every turn or is stopped, the report says what it got done, so the next run
  // (or you) can pick up without redoing it. (Through a CLI the steps are kept as they're reported.)
  const cliSteps: string[] = [];
  const handoff = (): string => {
    const calls: string[] = [];
    // (A call Stop kept from starting isn't a step it took.)
    const notRun = new Set(messages.flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? (m.content as any[]).filter((b) => b?.type === "tool_result" && b.content === NOT_RUN_STOPPED).map((b) => String(b.tool_use_id)) : [])));
    for (const m of messages) {
      if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
      for (const b of m.content as any[]) if (b.type === "tool_use" && !notRun.has(String(b.id))) calls.push(`${String(b.name).replace(/^mcp__camp__/, "")} ${preview(b.input)}`);
    }
    if (!calls.length) calls.push(...cliSteps);
    const files = filesWrittenBy(currentRunKey()).map(displayPath);
    if (!calls.length && !files.length) return "";
    return `\n\n[Handoff for whoever continues. Files this run changed: ${files.join(", ") || "none"}. ` +
      `Its last steps:\n${calls.slice(-12).map((c) => `- ${c}`).join("\n")}\nBrief the next run with this so it doesn't repeat finished work.]`;
  };

  const budgetNote = () => `\n\n[Stopped: this ${w("expedition")} reached its ${usd(ledger?.budget ?? 0)} budget.${ledger?.unpriced?.length ? ` The price of ${ledger.unpriced.map((m) => m.slice(m.indexOf(":") + 1)).join(" and ")} isn't known, so what it used counted as $0 and isn't in that figure. ${SET_PRICE}` : ""}]`;
  // Said before the first request: what a model with no price uses counts as nothing, so the budget is no limit on it.
  const sayUnpriced = (m: string) => {
    if (toSayUnpriced(m, ledger)) emit({ type: "notice", ...me, text: `The price of ${m.slice(m.indexOf(":") + 1)} isn't known, so its use counts as $0 and the ${usd(ledger.budget)} budget can't stop it. ${SET_PRICE}` });
  };
  const signal = currentSignal(); // set when the user can press Stop
  const stoppedNote = "\n\n[Stopped by the user.]";
  // A stopped run says what it had done too, so whoever picks it up doesn't start over.
  const stoppedWithHandoff = () => stoppedNote + handoff();

  // A failure part-way (a network error, the plan's limit) still leaves a transcript and a cost.
  let failedCost: number | undefined;
  let onRunner: AgentResult["runtime"] | null = null; // a runner took this run: on its own sign-in (its id), or on a key ("api")
  // A model from another provider ("groq:…"): the same loop as the API's, talking to them instead.
  let other = otherModel(model);

  // ---------- Auto ----------
  // The route is chosen here, right before the first dispatch, from what the request has to carry,
  // and looked at again before each one after that (routing.service.ts decides; autoroute.service.ts knows the camp).
  // Size is kept incrementally: system+tools refresh when the route changes; each new message is
  // counted once so decide/check/observe share one estimate instead of re-walking the transcript.
  const sizer = new RequestSizer();
  sizer.setFixed(systemFor(model), defs);
  sizer.setMessages(messages);
  const syncSize = () => sizer.setFixed(systemFor(model), defs);
  const reqTokens = () => { syncSize(); return sizer.tokens(); };
  const confidential = isConfidential(webAccess());
  // Whether the notes kept across projects are held from the model of the moment: what this run's
  // tools go by (webaccess.service.ts, notesHeldFrom), and said to you once for each provider it
  // happens with. (Not in a confidential project: there such a model doesn't run at all, and says so.)
  const notes: NotesHeld = { from: null };
  const toldHeld = new Set<string>();
  // Once a model that gets the notes has had this task, its transcript may hold them (what recall
  // answered, what the model said of its memory). Auto is told, so it doesn't then move the task to
  // a provider they're held from (routing.service.ts, exclusionOf).
  // Every model this run's transcript has been on, kept with it: the ones the transcript it starts
  // from (picked up again, or sent back to its work) was on, and each one this run is put on. One
  // saved before that was kept says each reply's author (the API loop's) and the model it was last on.
  const startedOn = (restored ? restored.on ?? [...restored.authors, restored.model] : prior ? opts.carried?.on ?? opts.carried?.authors ?? [] : []).filter((m): m is string => !!m);
  const ranOn = new Set(startedOn);
  // The transcript it starts from may hold the notes too, unless every model it's known to have been
  // on is one they're held from. Under Auto the route its log says the task was last on counts as
  // one more, but doesn't say by itself: the log leaves out a run you pinned to a model. With
  // nothing known, it may.
  const lastRoute = choice.kind === "auto" && thread ? lastRouteOf(`${thread}:${spec.id}`, spec.id)?.replace(/@[^@]*$/, "") : undefined;
  const startHoldsNotes = (): boolean => {
    if (!restored && !prior) return false;
    const on = [...startedOn, ...(lastRoute ? [lastRoute] : [])];
    return !on.length || on.some((m) => !heldFrom(m));
  };
  let notesGiven = !!opts.holdsNotes || startHoldsNotes();
  const noteHeld = (m: string) => {
    const name = (notes.from = heldFrom(m));
    ranOn.add(m);
    if (!name) notesGiven = true;
    if (!name || confidential || notesGiven || toldHeld.has(name)) return; // (notesGiven: it doesn't run there at all, and says so: work, below)
    toldHeld.add(name);
    const lacks = opts.plain ? "the note about you" : "its memory, the note about you and the wiki", back = opts.plain ? "it" : "them";
    notice(otherModel(m)
      ? `${spec.name} is on ${name}, which isn't approved for confidential work, so while ${HELD_OVER()} it works without ${lacks}. To give ${back} back, approve ${name} for confidential projects (Settings → Models) or put ${spec.name} on a Claude model.`
      : `${spec.name} is on ${name}'s CLI, which can't be approved for confidential work, so while ${HELD_OVER()} it works without ${lacks}. To give ${back} back, put ${spec.name} on a Claude model or on a provider you've approved.`);
  };
  let router: TaskRouter | null = null;
  const pinnedChecks = new Verification(); // a pinned model's run: whether it checked its own work (Auto's router keeps its own)
  let compactedAt = 0; // the size it was left at last time, so a transcript that can't shrink isn't tried every turn
  // How many tokens the provider counts for each one estimated, from the last reply. Only ever more than
  // one: it can count fewer because it cleared old tool results, which says nothing about the estimate.
  let counted = 1;
  const applyRoute = (r: Route) => { const was = model; model = r.model; effort = r.effort; other = otherModel(model); defs = defsFor(model); compactedAt = 0; if (r.model !== was) counted = 1; noteHeld(model); syncSize(); };
  const announce = (d: Extract<Decision, { kind: "selected" }>, switched: boolean) =>
    emit({ type: "route", ...me, model: d.primary.model, ...(d.primary.effort ? { effort: d.primary.effort } : {}), choice: autoMode(router!.mode), trigger: d.trigger, reason: d.reason, switched });
  // Look again (a trigger fired, or the route can't take the next request). Waits, cancellably,
  // when every route is cooling down but one will be back before the task's deadline.
  // The first choice is made the same way, with no route yet: a task picked up again starts from
  // the route it was on (and changes only if it's worth it); a new one from nothing.
  const reroute = async (trigger: Parameters<TaskRouter["decide"]>[0], evidence?: string, incumbent?: string): Promise<AgentResult | null> => {
    const first = !router!.route;
    for (;;) {
      if (signal?.aborted) return finish("stopped", stoppedWithHandoff());
      const before = router!.route?.id;
      const size = reqTokens();
      const d = first ? router!.decide(trigger, size, 0, evidence, incumbent) : router!.decide(trigger, size, size, evidence);
      const refused = router!.refusalToTell();
      if (d.kind === "selected") {
        if (refused) notice(`${refused} ${d.primary.model} carries on.`);
        const held = router!.heldToTell();
        if (held) notice(`${held} This runs on ${d.primary.model} instead.`);
        if (d.primary.id !== before) { applyRoute(d.primary); announce(d, !first); }
        else if (trigger === "scope_change" || trigger === "repeated_failure") announce(d, false);
        return null;
      }
      if (d.retryAfterMs != null && d.retryAfterMs <= router!.waitLeft()) {
        notice([refused, d.reason].filter(Boolean).join(" "));
        if (!(await pause(d.retryAfterMs, signal))) return finish("stopped", stoppedWithHandoff());
        continue;
      }
      // What refused comes first, in its own words, since they say what to put right; then why nothing
      // else could take it, which may be the thing to put right instead.
      const why = router!.refusalWords();
      if (why) throw new ProviderError(`${why} Auto couldn't carry on: ${d.reason}`);
      throw new Error(`Auto couldn't ${first ? "pick a model" : "carry on"}: ${d.reason}`);
    }
  };
  if (choice.kind === "auto") {
    const { models } = await listModels();
    const text = requestText(task);
    router = new TaskRouter({
      mode: choice.preference, task: `${thread ?? currentExpeditionId() ?? "solo"}:${spec.id}`, run: runId, agent: spec.id, models, confidential,
      notesGiven: () => notesGiven && sharedHeld(),
      budgetLeft: () => (ledger?.budget != null ? ledger.budget - ledger.spent : undefined),
      profile: { text, fixedTokens: sizer.fixed(), context: opts.extraSystem, role: spec.id, mentions: othersMentioned(text, spec.id), hasImages: Array.isArray(task) && task.some((b: any) => b?.type === "image"), tools: tools.some((t) => !!t.run),
        serverTools: tools.some(isWeb) && /\b(web|online|internet|latest|news|website|search the)\b|https?:\/\//i.test(text) },
      requestTokens: reqTokens(),
    });
  }
  // Saved after every message added (written in the background: what's on disk may be a save or two
  // behind, which the journal covers, as runstore.store.ts says).
  // Once the run is cut off (the outpost is closing, or you pressed Stop) nothing more is saved:
  // what's on disk is the run as it stood then, which is what gets picked up or resumed. (Saved
  // after that, it would hold "aborted" as the result of a call that was under way, and the same
  // call made again would no longer be known to the journal as the one that may have got half-way.)
  const saveRun = () => {
    trace.sync(messages);
    if (campClosing() || signal?.aborted || !store) return;
    store.save({ model, turn, messages, authorOf: (m) => transcript.authorOf(m), ops: journal?.callCounts() ?? [], on: [...ranOn] });
    // What was said to the run and is in this save is on its way to disk (context.service.ts, listener).
    let flat: string | undefined;
    hears.saved((words) => (flat ??= JSON.stringify(messages)).includes(JSON.stringify(words).slice(1, -1)));
  };
  const add = (m: Anthropic.MessageParam) => { messages.push(m); sizer.addMessage(m); saveRun(); };
  // Something more for the model on the end of what it was last sent (the task, as a run begins).
  const noteOnLast = (text: string) => {
    const last = messages[messages.length - 1];
    if (last?.role !== "user") return add({ role: "user", content: text });
    last.content = typeof last.content === "string" ? [{ type: "text", text: last.content }, { type: "text", text }] : [...last.content, { type: "text", text }];
    sizer.setMessages(messages);
    saveRun();
  };

  // ---------- Keeping within the context ----------
  // Looked at before each request (compaction.service.ts): past the set share of the model's context, or
  // on a Claude model past its own point well short of that (compactsAt, windows.provider.ts), old
  // tool results are cleared, and if that isn't enough the middle of the transcript becomes a
  // summary, written on the cheapest route; oversized recent tool results are spilled to files.
  // Independent of compactAt (even when optional compaction is off), every send is checked against
  // the hard ceiling (context minus response reserve): oversized tool results are spilled, and if
  // the request still won't fit, Auto reroutes or the run stops with a clear reason.
  const contextOf = (m: string) => contextForTests ?? router?.route?.caps.contextTokens ?? (otherModel(m) ? CONTEXT_ELSEWHERE[otherModel(m)!.provider] ?? 32_000 : contextWindow(m) ?? 200_000);
  const reserveOf = (m: string, ctx: number) => {
    const maxOut = router?.route?.caps.maxOutput
      ?? (otherModel(m) ? PROVIDER_CAPS[otherModel(m)!.provider]?.maxOutput ?? 8_192 : MAX_TOKENS);
    return maxOut <= Math.floor(ctx * 0.3) ? maxOut : Math.floor(ctx * 0.25);
  };
  // true: Stop was pressed while it waited (on a PreCompact hook, or on the summary), and the
  // transcript is as it was before it began.
  const keepInContext = async (): Promise<boolean> => {
    // First what a request can carry in bytes, which the token counts below don't see (capInline).
    const elsewhere = router?.route ? router.route.provider !== "anthropic" : !!otherModel(model);
    const light = capInline(messages, inlineCapForTests ?? (elsewhere ? MAX_INLINE_CHARS_ELSEWHERE : MAX_INLINE_CHARS));
    if (light.dropped) {
      messages.splice(0, messages.length, ...light.messages);
      sizer.setMessages(messages);
      trace.note("inline_left_out", { dropped: light.dropped }); // (in messages the trace already has)
      saveRun();
      notice(`Left ${light.dropped} older picture${light.dropped === 1 ? "" : "s"} or PDF${light.dropped === 1 ? "" : "s"} out of what ${spec.name} is sent: with the newer ones they were more than one request can carry. The newest are still shown.`);
    }
    const share = compactAt();
    const ctx = contextOf(model);
    const reserve = reserveOf(model, ctx);
    const hardLimit = ctx - reserve;
    const size = reqTokens();
    const overHard = size > hardLimit;

    // Optional compaction is off (compactAt: 0): skip pruning/summarisation, but still spill
    // oversized tool results when the request exceeds context minus response reserve.
    if (!share) {
      if (!overHard) return false;
      const fixedPart = size - tokensOf(messages);
      const step = spillToolResults(messages, Math.max(0, hardLimit - fixedPart), { spillAs: spec.id });
      if (step.spilled) {
        const before = tokensOf(messages);
        messages.splice(0, messages.length, ...step.messages);
        sizer.setMessages(messages);
        const after = tokensOf(messages);
        trace.compacted(messages, { before, after, pruned: 0, spilled: step.spilled, summarised: 0, hard: true });
        saveRun();
        notice(`Saved ${step.spilled} large tool result${step.spilled === 1 ? "" : "s"} to file to stay within ${spec.name}'s context window.`);
      }
      return false;
    }

    const fixedPart = size - tokensOf(messages); // the system prompt and the tools: not for compacting
    const limit = Math.min(Math.floor(ctx * share), compactionPoint(model, fixedPart, counted) ?? Infinity, hardLimit);
    // Bypass the 15% hysteresis whenever the request is at or over the hard ceiling.
    if (size < limit || (compactedAt && size < compactedAt * 1.15 && !overHard)) return false;
    // (Past the hard ceiling too it's made small enough for the point, not just for the window.)
    const msgLimit = Math.max(0, Math.min(Math.max(1_000, limit - fixedPart), hardLimit - fixedPart));
    const project = currentProjectId();
    // The PreCompact hooks of the folders this run has worked in: what they say is for the summary to keep.
    // (A hook is ended by Stop itself, hooks.service.ts; the summary's request by the signal it's asked with.)
    const keep = await preCompactHooks(currentRunKey(), { who: me, depth: me.depth + 1, crew: spec.id }).catch(() => null);
    if (signal?.aborted) return true;
    const done = await compact(messages, {
      limit: msgLimit, keep, spillAs: spec.id, signal,
      // (A transcript that has had the notes kept across projects is summarised where they may go.)
      summarise: async (system, prompt, asking) => (await smallModel()).askSmall(system, prompt, 2_000, { project, shared: notesGiven, signal: asking, what: "Summarising a long run", ifCut: SUMMARY_CUT }),
    }).catch(() => null);
    if (signal?.aborted) return true;
    if (done) {
      messages.splice(0, messages.length, ...done.messages);
      sizer.setMessages(messages);
      // (Every message it replaced is already in the trace, as it was; this is what the model is sent from here on.)
      trace.compacted(messages, { before: done.before, after: done.after, pruned: done.pruned, ...(done.spilled ? { spilled: done.spilled } : {}), summarised: done.summarised });
      saveRun();
      notice(`The conversation had grown long for ${spec.name}, so it was made smaller (about ${Math.round(done.before / 1000)}k tokens to ${Math.round(done.after / 1000)}k): ` +
        [
          done.pruned ? `${done.pruned} old tool result${done.pruned === 1 ? "" : "s"} cleared` : "",
          done.spilled ? `${done.spilled} large tool result${done.spilled === 1 ? "" : "s"} saved to file` : "",
          done.summarised ? `${done.summarised} earlier messages replaced by a summary${done.fallback ? " (put together without a model: the summariser didn't answer)" : ""}` : "",
        ].filter(Boolean).join(", ") + ".");
    }
    compactedAt = reqTokens();
    return false;
  };
  const ensureFits = async (): Promise<AgentResult | null> => {
    for (let switches = 0; switches < 3; switches++) {
      if (await keepInContext()) return finish("stopped", stoppedWithHandoff());
      const ctx = contextOf(model);
      const reserve = reserveOf(model, ctx);
      const hardLimit = ctx - reserve;
      const size = reqTokens();
      if (size <= hardLimit) return null;
      if (router) {
        const beforeRoute = router.route?.id;
        const stopped = await reroute(
          "capacity",
          `the conversation (~${Math.round(size / 1000)}k tokens) plus ~${Math.round(reserve / 1000)}k reply reserve exceeds ${model}'s ${Math.round(ctx / 1000)}k context`,
        );
        if (stopped) return stopped;
        if (router.route?.id !== beforeRoute) continue;
      }
      throw new Error(
        `The request (~${Math.round(size / 1000)}k tokens) exceeds ${model}'s ${Math.round(ctx / 1000)}k context window ` +
        `(with ~${Math.round(reserve / 1000)}k reserved for the reply) even after compaction.${router ? "" : pinnedHint}`
      );
    }
    const ctx = contextOf(model);
    const reserve = reserveOf(model, ctx);
    throw new Error(
      `The request (~${Math.round(reqTokens() / 1000)}k tokens) still exceeds ${model}'s ${Math.round(ctx / 1000)}k context window ` +
      `(with ~${Math.round(reserve / 1000)}k reserved for the reply) after compaction and rerouting.`
    );
  };
  const retryAfterOf = (err: any): number | undefined => {
    if (err instanceof ProviderError) return err.retryAfterMs;
    const h = err?.headers;
    return retryAfterMs(typeof h?.get === "function" ? h.get("retry-after") : h?.["retry-after"]);
  };
  const pinnedHint = ` Pick Auto for this conversation (beside the message box) or for the ${w("crew")} member to let another model carry on.`;

  // One request to the model, as this run sends it: the system prompt, tools, model and effort of
  // the moment. The run's own turns go through here, and so does a learning review (learning.service.ts),
  // which is how the two are sure to send the same thing ahead of the conversation.
  type Reply = { content: any[]; stop_reason: string | null; model?: string; usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; server_tool_use?: { web_search_requests?: number | null } | null; iterations?: unknown } };
  // The models that refused this conversation because of what stands before their thinking: from Fable
  // 5.1 and Opus 5.5 on, a thinking block counts only with the system prompt, tools and messages it was
  // written after, and Opus 5.6 always refuses a request where those changed. A compacted
  // transcript, a run picked up or sent back with a new prompt, and a switch of model all change
  // them. From then on the API is asked to leave such blocks out, on every request to that model:
  // the refusal would come back otherwise. (Only once it's needed: the model works its reasoning out again.)
  const dropsThinking = new Set<string>();
  const send = async (outgoing: Anthropic.MessageParam[], onDelta?: (delta: string) => void): Promise<Reply> => {
    const asked = model;
    try {
      return await request(outgoing, onDelta);
    } catch (err) {
      if (signal?.aborted || dropsThinking.has(asked) || !thinkingBoundElsewhere(err)) throw err;
      dropsThinking.add(asked);
      trace.note("thinking_dropped", { model: asked, why: String((err as Error).message).slice(0, 400) });
      return request(outgoing, onDelta);
    }
  };
  const request = async (outgoing: Anthropic.MessageParam[], onDelta?: (delta: string) => void): Promise<Reply> => {
    if (other) {
      return providerChat({ provider: other.provider, model: other.model, system: systemFor(model), messages: outgoing as any, tools: defs, maxTokens: MAX_TOKENS, signal,
        ...(effort ? { effort } : {}), ...(onDelta ? { onDelta } : {}) });
    }
    const steady = steadyFor(model), moving = movingFor(model);
    const stream = anthropicClient().beta.messages.stream({
      model,
      max_tokens: MAX_TOKENS,
      betas: ["context-management-2025-06-27", ...(fallsBack(model) ? [FALLBACK_BETA] : []), ...(dropsThinking.has(model) ? [BINDING_BETA] : [])],
      context_management: contextManagement(model, sizer.fixed()),
      ...(fallsBack(model) ? { fallbacks: "default" as const } : {}),
      ...(effort ? { output_config: { effort } } : {}),
      ...(dropsThinking.has(model) ? { thinking: DROP_BOUND_THINKING } : {}),
      // Four cache layers, the API's limit (the automatic one takes a slot too): a breakpoint
      // after the fixed part of the prompt (with the tools ahead of it), one after the steady
      // part, one after the moving part, and automatic caching for the conversation, which
      // grows by one turn each loop.
      cache_control: { type: "ephemeral" },
      system: [
        { type: "text" as const, text: fixed, cache_control: { type: "ephemeral" as const } },
        ...(steady ? [{ type: "text" as const, text: steady, cache_control: { type: "ephemeral" as const } }] : []),
        ...(moving ? [{ type: "text" as const, text: moving, cache_control: { type: "ephemeral" as const } }] : []),
      ],
      tools: defs as unknown as Anthropic.Beta.BetaToolUnion[],
      messages: outgoing as unknown as Anthropic.Beta.BetaMessageParam[],
    // Under Auto the router owns retries, so one budget covers the whole task across models.
    }, { signal, ...(router ? { maxRetries: 0 } : {}) });
    // Words appear in mission control as they're written.
    if (onDelta) stream.on("text", onDelta);
    return stream.finalMessage() as Promise<Reply>;
  };

  // ---------- The learning review (off unless it's turned on in Settings → Skills) ----------
  // Every so many tool calls a copy of this run is asked what's worth keeping. It only proposes
  // (memory and skills, into the queues you approve from), and the run never waits for it.
  const every = opts.plain ? null : reviewEvery();
  // Briefs like this one that keep coming back with no skill for them: the review is asked to write one.
  let repeats: string[] | null = null;
  const repeatsHere = () => (repeats ??= fits.inlined.length || fits.suggested.length ? [] : repeatsOf(spec.name, taskText, allQuests()));
  const scope = (): ReviewScope => ({ agent: spec.id, name: spec.name, toolNames: tools.flatMap((t) => ("name" in t.def ? [t.def.name] : [])),
    ...(repeatsHere().length ? { repeats: repeatsHere() } : {}), ...(rulesGiven.length ? { rules: rulesGiven } : {}),
    ...(inProject && project ? { project: project.id } : {}), ...(currentExpeditionId() ? { run: currentExpeditionId()!, id: runId } : {}) });
  const spend = (usd: number) => { if (ledger) ledger.spent += usd; };
  let apiCalls = 0;      // tool calls made on the API loop, for the review of a run a CLI then takes over
  let apiTurns = 0;      // the turns the API loop had of such a run
  let tookOver = false;  // a CLI took the run over part-way: its review is that CLI's, never a request of ours
  const reviewer = !every ? null : new Reviewer(every, async (snapshot, already) => {
    if (signal?.aborted || overBudget() || tookOver) return null;
    return runReview({
      ...scope(), model, signal, overBudget, spend,
      ask: async (msgs) => {
        const by = model;
        const r = await send(msgs);
        const u = usageFrom(r.usage);
        return { content: afterFallback(r.content).content, stop_reason: r.stop_reason, usage: u, costUsd: replyCost(by, u, r.usage.iterations) };
      },
    }, snapshot, already);
  });
  // On a Claude subscription there's no request of ours to send again, so the review is a short
  // Claude Code run of its own: the same system prompt, model and tool list, the work so far told
  // to it, and every one of those tools answering as a review's tool (nothing else is allowed).
  const codeReviewer = !every ? null : new Reviewer(every, async (snapshot, already) => {
    if (signal?.aborted || overBudget()) return null;
    const sc = scope(), out = emptyOutcome(), by = model;
    const waiting = await draftsWaiting();
    let error: string | undefined;
    const r = await runClaudeCode({
      model: by, effort, system: systemFor(by), tools: reviewTools(tools, sc, out), signal, messages: [], maxTurns: 4,
      task: `${digest(requestText(task), snapshot)}\n\n${reviewPrompt(sc, already, waiting)}`,
      mayUse: (name) => (name.startsWith("mcp__camp__") ? null : `Refused: ${name} isn't available in a learning review. Do not retry.`),
      onSpend: spend, overBudget,
      onDelta: () => {}, onText: () => {}, onTool: () => {},
    }).catch((err: CliFailure) => { error = String(err?.message ?? err).slice(0, 200); return err.partial ?? null; });
    if (!r) return null;
    spend(r.costUsd - r.spentLive); // settle up with Claude Code's own total
    await proposeFromText(r.text, sc, out); // a skill written out in the reply, for crew without propose_skill
    logReview({ time: new Date().toISOString(), agent: sc.agent, model: by, runtime: "claude-code", ...(sc.run ? { run: sc.run } : {}), ...(sc.project ? { project: sc.project } : {}),
      turns: r.turns, usage: r.usage, costUsd: r.costUsd, memory: out.memory.length, skills: out.skills.length, refused: out.refused.length, ...(error ? { error } : {}) });
    reviewNotice(sc, out);
    return { proposed: [...out.memory, ...out.skills.map((k) => `skill ${k}`)] };
  });

  reviewAtEnd = () => {
    reviewer?.finish(() => structuredClone(router || restored || prior ? transcript.forRoute(messages, model) : messages));
    codeReviewer?.finish(() => structuredClone(messages));
  };

  // ---------- The two CLIs a run can go through ----------
  // Which one the model of the moment runs on, if either, as the one branch in work() needs it:
  // what the result is recorded as, how the run is started, and what only that CLI has.
  type Cli = {
    runtime: NonNullable<AgentResult["runtime"]>;
    run: (run: CliRun) => Promise<CliResult>;
    pricedAs?: string;                                      // the model its use is priced as here (none for a runner on its own sign-in, which costs nothing, or for Claude Code, which has prices of its own: it gives the run's total and is told the budget)
    barred?: () => string | null;                           // why this run may not go to it at all, if it may not
    onTool?: () => void;                                    // after each tool call it reports
    setAside?: (err: any) => Promise<AgentResult | null>;   // under Auto, when it couldn't be given the task: it is set aside and Auto chooses again (a result: the run ended there)
  };
  const cliFor = (m: string): Cli | null => {
    // A runner: another company's CLI, over the Agent Client Protocol. It has no session of its
    // own to carry on in, no reply-by-reply token counts, and nothing the learning review can run on.
    if (runnerModel(m)) {
      const use = runnerUse(m);
      return {
        runtime: use.metered ? "api" : use.runner,
        pricedAs: use.metered ? use.pricedAs ?? use.model : undefined,
        barred: () => (maySend(use.runner, webAccess()) ? null
          : `${spec.name} is set to run on ${use.name} (${m}), but this project is marked confidential, so nothing from it is sent to another provider. Put ${spec.name} back on a Claude model for this project (the project's settings → Models).`),
        run: (run) => runAcp({ ...run, runner: use.runner, connect: use.connect, key: use.key, model: use.model, pricedAs: use.pricedAs }),
        setAside: (err) => {
          forgetRunnerProbes();
          const said = String(err?.message ?? err);
          router!.refused(use.runner, `${use.name} couldn't be used: ${said.slice(0, 400)}`);
          return reroute("provider_unavailable", `${use.name} couldn't be used (${said.slice(0, 160)})`);
        },
      };
    }
    // Your Claude subscription, through Claude Code.
    if (campRuntime() === "claude-code" && !other) {
      return {
        runtime: "claude-code",
        run: (run) => runClaudeCode({
          ...run, effort, webCall: cliWebCall,
          onReply: (reply) => ccReplies.set(reply.id, reply),
          // Out of turns, it carries on in the same session, so what it has read is still in context.
          // (What's left of them: a run taken over part-way may have used some on the API loop.)
          ...(extensions > carried ? { carryOn: { times: extensions - carried, next: carryOn } } : {}),
          budgetLeftUsd: ledger?.budget != null ? ledger.budget - ledger.spent : undefined,
        }),
        onTool: () => codeReviewer?.note(1),
      };
    }
    return null;
  };

  const work = async (): Promise<AgentResult> => {
    if (router) {
      const was = thread ? lastRouteOf(`${thread}:${spec.id}`, spec.id) : undefined;
      const stopped = await reroute(was ? "resume" : "new_task", was ? "the task was picked up again" : undefined, was);
      if (stopped) return stopped;
    }
    if (other) {
      // A project you've marked confidential (web: careful, or off) keeps its files with Claude:
      // another provider would be sent the prompt, and with it whatever the crew reads there.
      // The exception is a provider you've approved for confidential work (Settings → Models).
      if (!maySend(other.provider, webAccess())) {
        throw new Error(`${spec.name} is set to run on ${other.name} (${other.model}), but this project is marked confidential, so nothing from it is sent to another provider. ` +
          `If ${other.name} is approved for this work, say so under Settings → Models. Otherwise put ${spec.name} back on a Claude model for this project (the project's settings → Models).`);
      }
    }
    // Pinned to a model the notes are held from, a run doesn't take up work whose transcript (or what
    // it's told, opts.holdsNotes) may hold them: it would be sent whole. Auto keeps such a task
    // where the notes may go; a pinned run can only say so, and what to change.
    const heldHere = router ? null : heldFrom(model);
    if (heldHere && notesGiven) {
      throw new Error(`${spec.name} is set to run on ${heldHere}, but this work was begun on a model that has ${opts.plain ? "the note about you" : `${spec.name}'s memory, the note about you and the wiki`}, and what it has done so far may hold them. ` +
        `While ${HELD_OVER()}, they aren't sent to ${heldHere}. ` +
        (other ? `Approve ${heldHere} for confidential projects (Settings → Models), or put ${spec.name} back on a Claude model to carry this on.` : `Put ${spec.name} back on a Claude model, or on a provider you've approved, to carry this on.`));
    }
    // ---------- Through a CLI: Claude Code on your subscription, or a runner ----------
    // Either takes the whole task from here: its CLI holds the conversation (and Claude Code
    // compacts its own), and it works with the camp's tools, journaled and with their approvals
    // (the only ones a runner has). A task picked up again is told its transcript in words, ahead
    // of the message that picked it up; nothing of the CLI's own session is resumed, so what
    // decides whether a step is done again is the journal, as on every other path.
    //
    // from: the API loop below was part-way through this run when Auto's choice became a model a
    // CLI runs (on a Claude subscription, a Claude model: a request of ours for it would go to the
    // API, on a key you may not have and didn't choose). The CLI has the rest of the run, the same
    // way: told in words what was done so far, with the turns that are left. done: the turns that
    // got a reply. Null: no CLI runs the model of the moment, and the API loop asks it.
    const throughCli = async (from?: { done: number; left: number }): Promise<AgentResult | null> => {
      const done = from?.done ?? 0;
      // (A CLI's token counts are the run's, unless the API loop had turns of it first: then they're added.)
      const tally = (u: CliResult["usage"]) => {
        if (!done) { Object.assign(usage, u); return; }
        usage.input += u.input; usage.output += u.output; usage.cacheRead += u.cacheRead; usage.cacheWrite += u.cacheWrite;
      };
      let toldAtStart: string | null = null;
      for (let cli = cliFor(model); cli; cli = cliFor(model)) {
        const barred = cli.barred?.();
        if (barred) throw new Error(barred);
        if (signal?.aborted) return finish("stopped", stoppedWithHandoff());
        if (overBudget()) return finish("over_budget", budgetNote());
        // (Only a runner is noted as what took the run. A failure on Claude Code is put down to it
        // by the outpost's runtime as it stands when the run fails: see the end of runAgent.)
        onRunner = cli.runtime === "claude-code" ? null : cli.runtime;
        let spentLive = 0;
        const before = done ? `[Outpost note: this task was under way on another model, which couldn't carry on, so you're taking it over from here. What was done so far is below: carry on from where it stopped, and don't redo steps that already finished.]\n\n${transcriptText(messages)}\n\n[End of what was done so far. The task as it was given follows.]\n\n`
          : restored ? `[Outpost note: this task broke off part-way and was picked up again. Its transcript as it stood is below: carry on from where it stopped, and don't redo steps that already finished.]\n\n${transcriptText(restored.messages)}\n\n[End of the restored transcript. What was said on picking it up again follows.]\n\n`
          : prior ? `[Outpost note: you finished this work and reported on it, and you're being sent back to it. Your own transcript of it is below, so you don't start over.]\n\n${transcriptText(prior)}\n\n[End of your transcript. Why you're back follows.]\n\n` : "";
        // (What you said before it could look: since the API loop last did, or while this run
        // waited to begin. The CLI hears what's said from its start on.)
        const fresh = takeSteer();
        if (fresh) noteOnLast(fresh); // (in the transcript too: a run that picks this one up reads it there)
        // (A CLI before this one was set aside before it took a step: what it had been handed with the task, this one is too.)
        const said: string | null = [done ? null : toldAtStart, fresh].filter(Boolean).join("\n\n") || null;
        toldAtStart = said;
        const given: RequestContent = !said ? task : typeof task === "string" ? `${task}\n\n${said}` : [...task, { type: "text", text: said }];
        const cliTask: RequestContent = !before ? given : typeof given === "string" ? before + given : [{ type: "text", text: before }, ...given];
        if (from) {
          notice(`${model} runs through ${cli.runtime === "claude-code" ? "Claude Code, on your subscription" : "a CLI of its own"}, so it has the task from here${done ? ", told what was done so far" : ""}.`);
          tookOver = true;
          apiTurns = done;
          if (cli.runtime === "claude-code") codeReviewer?.note(apiCalls);
          apiCalls = 0;
        }
        if (cli.pricedAs) sayUnpriced(cli.pricedAs);
        saveRun();
        try {
          const r = await cli.run({
            model, system: systemFor(model), task: cliTask, tools, signal, messages, steering, said: hears, who: spec.id, spillAs: spec.id, onMessage: saveRun,
            // Each tool round trip counts as a turn, like the API loop's.
            maxTurns: from?.left ?? maxTurns,
            // The shared tally moves with every reply, so parallel quests and the Quartermaster see
            // each other's spending while they run, and the run ends itself once the budget is gone.
            onSpend: (usd) => { spentLive += usd; if (ledger) ledger.spent += usd; },
            overBudget,
            onDelta: (delta) => emit({ type: "text_delta", ...me, delta }),
            onText: (text) => emit({ type: "text", ...me, text }),
            onTool: (tool, input) => { emit({ type: "tool", ...me, tool, input: preview(input, tool), ...onTab(tool) }); cliSteps.push(`${tool} ${preview(input, tool)}`); cli.onTool?.(); },
            onNotice: (text) => emit({ type: "notice", ...me, text }),
          });
          if (ledger) ledger.spent += r.costUsd - spentLive; // settle up with the CLI's own total (a runner's: what its token counts come to)
          // (Taken over part-way, the run's turns, tokens and cost are both parts'.)
          tally(r.usage);
          turn = done + r.turns;
          asking = false;
          lastText = r.text;
          // (carried: the allowances a Claude Code session carried on through. A runner is never given one.)
          const result = finish(r.status, r.status === "out_of_turns" ? turnsNote(spec.name, maxTurns, 1 + carried) + handoff() : r.status === "stopped" ? (/\[Stopped/.test(r.text) ? "" : stoppedNote) + handoff() : "");
          return { ...result, runtime: cli.runtime, costUsd: spentHere + r.costUsd };
        } catch (err: any) {
          const partial = (err as CliFailure).partial;
          // Auto picked a runner and it couldn't even be given the task (its CLI went missing or
          // signed out since it was last checked): that isn't the task's failure. It's set aside, and
          // Auto chooses again, which may be the other CLI, another runner, or the API below.
          if (cli.setAside && router && !partial?.turns && !signal?.aborted) {
            const stopped = await cli.setAside(err);
            if (stopped) return stopped;
            onRunner = null;
            continue;
          }
          if (partial) { tally(partial.usage); turn = done + partial.turns; asking = false; lastText = partial.text || lastText; failedCost = spentHere + partial.costUsd; }
          throw err;
        }
      }
      return null;
    };
    const viaCli = await throughCli();
    if (viaCli) return viaCli;

    // ---------- On the API, with an API key ----------
    // allowed grows by maxTurns each time the run carries on past its limit: the messages stay as
    // they are, so it goes on with everything it has read, told so in the last message it was sent.
    let allowed = maxTurns;
    let resultsOnly = false; // the last message answers a reply with an API tool still waiting: nothing may be added to it
    const carryOnHere = () => {
      allowed += maxTurns;
      const text = carryOn();
      const last = messages[messages.length - 1];
      // (After a paused turn the last message is the model's own, sent back as it is to resume it.)
      // (Nor after a turn whose results have to go back on their own.)
      if (last?.role !== "user" || resultsOnly) return;
      last.content = typeof last.content === "string" ? [{ type: "text", text: last.content }, { type: "text", text }] : [...last.content, { type: "text", text }];
      sizer.setMessages(messages);
      trace.note("carry_on", { text }); // added to a message the trace already has
      saveRun();
    };
    // What you said before this run could look (it waited for a folder, a worktree was set up) goes with the task.
    const early = takeSteer();
    if (early) noteOnLast(early);
    // Until this turn's reply comes, every way out (Stop, the budget, Auto's re-choice, a wait
    // between tries, a failure) reports only the turns that got one: finish reads asking.
    for (turn = 1; ; turn++) {
      asking = true;
      if (signal?.aborted) return finish("stopped", stoppedWithHandoff());
      if (overBudget()) return finish("over_budget", budgetNote());
      if (turn > allowed) {
        if (carried >= extensions) break;
        carryOnHere();
      }
      // Auto: the route is checked before every dispatch (still available, still big enough), and
      // looked at again if the last turn's tool calls turned up a reason to.
      const fitBeforeCheck = await ensureFits();
      if (fitBeforeCheck) return fitBeforeCheck;
      if (router) {
        const t = router.check(reqTokens());
        if (t) { const stopped = await reroute(t.trigger, t.evidence); if (stopped) return stopped; }
      }
      let resp!: Reply;
      const askedAt = Date.now();
      const servedBy = () => router?.route;
      let route = servedBy();
      for (let attempt = 0, got = false; !got; attempt++) {
        if (signal?.aborted) return finish("stopped", stoppedWithHandoff());
        const fitBeforeSend = await ensureFits();
        if (fitBeforeSend) return fitBeforeSend;
        // Auto's choice is now a model a CLI runs (throughCli says when): the rest of the run is
        // that CLI's. Back with nothing, it was set aside and Auto chose again: this loop asks.
        if (router && cliFor(model)) {
          const taken = await throughCli({ done: turn - 1, left: Math.max(1, allowed - (turn - 1)) });
          if (taken) return taken;
          tookOver = false;
          continue;
        }
        route = servedBy();
        sayUnpriced(model);
        const outgoing = router || restored || prior ? transcript.forRoute(messages, model) : messages;
        try {
          resp = await send(outgoing, (delta) => emit({ type: "text_delta", ...me, delta }));
          got = true;
          hears.heard(); // (whatever was said and taken before this request, the model has now answered)
        } catch (raw: any) {
          if (signal?.aborted) return finish("stopped", stoppedWithHandoff()); // Stop cut the reply off mid-stream
          const err: any = (other ? null : refusedByAnthropic(raw)) ?? raw;
          const passing = err instanceof ProviderError ? err.passing : isPassingFailure(err);
          if (router && (passing || err instanceof ProviderError)) {
            // A provider that refused outright (a spent balance, a key it no longer takes) isn't asked
            // again in this task. A model that did leaves its provider's others to try.
            const from = otherModel(model)?.provider ?? "anthropic";
            const next = err instanceof ProviderError && !err.passing
              ? (err.account ? router.refused(from, err.message) : router.refusedModel(from, model, err.message, err.status === 404), { do: "switch" as const, evidence: `${model} couldn't be used (${String(err.message).slice(0, 100)})` })
              : router.failed(retryAfterOf(err), retryWaits);
            if (next.do === "give_up") { err.message = `${err.message} (Auto ${next.why}.)`; throw err; }
            if (next.do === "wait") {
              notice(`The reply was cut off (${String(err?.message ?? err).slice(0, 120)}). Asking ${model} again in ${Math.round(next.ms / 1000)}s.`, true);
              if (!(await pause(next.ms, signal))) return finish("stopped", stoppedWithHandoff());
              continue;
            }
            const stopped = await reroute("provider_unavailable", next.evidence);
            if (stopped) return stopped;
            continue;
          }
          // A pinned model, Claude or another provider's, gets the same few tries: a rate limit, a
          // server error or a dropped connection passes, and there's no other model to turn to.
          if (attempt >= retryWaits.length || !passing) {
            if (passing && err instanceof Error) err.message += pinnedHint;
            throw err;
          }
          // No sooner than the provider asked for, within reason.
          const wait = Math.max(retryWaits[attempt], Math.min(retryAfterOf(err) ?? 0, MAX_RETRY_AFTER_MS));
          notice(`The reply was cut off (${String(err?.message ?? err).slice(0, 120)}). Asking again in ${Math.round(wait / 1000)}s (${attempt + 1} of ${retryWaits.length}).`, true);
          if (!(await pause(wait, signal))) return finish("stopped", stoppedWithHandoff());
        }
      }
      // Whatever wrote the reply, its tool-call ids are kept in the form every provider takes, each
      // its own (transcript.service.ts): the transcript may go to another model later, on a switch
      // under Auto, a pinned model changed before a pick-up, or the work sent back.
      resp.content = transcript.fixIds(resp.content, turn);
      // Another model carried on after this one declined: say so, and keep only what carries over.
      const { content: kept, live } = afterFallback(resp.content);
      for (const b of resp.content) {
        if (b?.type !== "fallback") continue;
        fellBack = true;
        const why = b.trigger?.category ? ` (${String(b.trigger.category).replace(/_/g, " ")})` : "";
        emit({ type: "notice", ...me, text: `${b.from?.model ?? model} declined this request${why}; ${b.to?.model ?? resp.model ?? "another model"} carried on.` });
      }
      if (Array.isArray(resp.usage.iterations) && resp.usage.iterations.some((i: any) => i?.type === "fallback_message")) fellBack = true; // (a later reply in a conversation that already fell back has no block)
      const reply: Anthropic.MessageParam = { role: "assistant", content: kept as unknown as Anthropic.ContentBlockParam[] };
      transcript.author(reply, model);
      const estimate = reqTokens(); // of the request as it was sent
      add(reply);
      asking = false;
      resultsOnly = false;
      const turnUsage = usageFrom(resp.usage);
      usage.input += turnUsage.input;
      usage.output += turnUsage.output;
      usage.cacheRead += turnUsage.cacheRead;
      usage.cacheWrite += turnUsage.cacheWrite;
      if (turnUsage.searches) usage.searches = (usage.searches ?? 0) + turnUsage.searches;
      const requests = requestsIn(model, turnUsage, resp.usage.iterations);
      const asked = answers(requests);
      lastIn = inputSize(asked.at(-1)?.usage ?? turnUsage); // the conversation as it stands: not every round of a web search added up
      // The first is the request as we sent it (not known when searches come with no rounds listed). A short
      // one says little: what the API adds to every prompt is a large part of it.
      if (estimate >= 20_000 && asked.length && (requests.length > 1 || !turnUsage.searches)) counted = Math.min(2, Math.max(1, inputSize(asked[0].usage) / estimate));
      const cost = replyCost(model, turnUsage, resp.usage.iterations);
      const step = pastStep(requests);
      spentHere += cost;
      stepUsd += step;
      trace.turn({ turn, model, ...(effort ? { effort } : {}), stop: resp.stop_reason, usage: turnUsage, costUsd: cost, ms: Date.now() - askedAt, ...sentTo(model),
        ...(resp.model && resp.model !== model ? { answeredBy: resp.model } : {}), ...(fellBack ? { fellBack: true } : {}) });
      if (router && route) router.account(route, cost, turnUsage.input + turnUsage.cacheRead + turnUsage.cacheWrite, turnUsage.output, { stepUsd: step, searchUsd: searchCost(turnUsage), carries: lastIn });
      if (ledger) ledger.spent += cost;

      const text = resp.content
        .flatMap((b) => (b.type === "text" ? [b.text] : []))
        .join("\n")
        .trim();
      if (text) {
        lastText = text;
        emit({ type: "text", ...me, text });
      }

      // Server tools (web search) can pause a long turn; sending it back resumes it.
      if (resp.stop_reason === "pause_turn") continue;

      // A refusal can cut a tool call off mid-input, so never run that turn's tools.
      if (resp.stop_reason === "refusal") {
        emit({ type: "notice", ...me, text: `${spec.name} declined this request.` });
        return finish("refused", "\n\n[Stopped: the model declined this request.]");
      }

      // Cut off at the token limit, or where the conversation filled the model's context window:
      // any tool call in this response may have truncated input (a half-written file, say), so
      // don't run it. Ask the character to retry or continue. A full context window is made
      // smaller before the next request (keepInContext); with that turned off, asking again
      // would only fill it again, so the run says it was cut off.
      if (resp.stop_reason === "max_tokens" || resp.stop_reason === "model_context_window_exceeded") {
        const full = resp.stop_reason === "model_context_window_exceeded";
        const limit = full ? "the model's context window" : "the output token limit";
        if (full && !compactAt()) {
          return finish("cut_off", "\n\n[Stopped: the conversation filled the model's context window, and making it smaller is turned off.]");
        }
        if (++cutoffs > MAX_CUTOFFS) {
          return finish("cut_off", `\n\n[Stopped: responses kept hitting ${limit}.]`);
        }
        emit({ type: "notice", ...me, text: `${spec.name} hit ${full ? "the context window" : "the token limit"}; asking them to retry.` });
        const cut = live.flatMap((b) => (b.type === "tool_use" ? [b] : []));
        const cutMsg: Anthropic.MessageParam = {
          role: "user",
          content: cut.length
            ? cut.map((b) => ({
                type: "tool_result" as const,
                tool_use_id: b.id,
                is_error: true,
                content:
                  `Not run: your response hit ${limit}, so this call's input may be ` +
                  "cut off. Retry it, splitting large content into smaller pieces if needed.",
              }))
            : `Your response was cut off by ${limit}. Continue from where you stopped.`,
        };
        add(cutMsg);
        continue;
      }
      // A reason this loop doesn't know (or none at all) is never taken for a finished answer:
      // the run fails, with the reason named, and any tool call in the reply is left unrun.
      if (resp.stop_reason !== "tool_use" && resp.stop_reason !== "end_turn" && resp.stop_reason !== "stop_sequence") {
        throw new Error(`The model's reply stopped for a reason this run doesn't handle (${resp.stop_reason === null ? "none given" : `"${resp.stop_reason}"`}), so the run was ended rather than reported as done.`);
      }
      cutoffs = 0; // a reply that finished: a later cut-off starts the count again
      // No tool requested: this character is done, unless the user said something in the meantime.
      if (resp.stop_reason !== "tool_use") {
        let said = takeSteer();
        for (;;) {
          // Something is out that will answer this agent when it's back (a plan step the user sent
          // again from the page, for the Quartermaster): it waits for that rather than finish.
          while (!said && holding(steering, spec.id) && !signal?.aborted) { await steerChanges(steering!, signal); said = takeSteer(); }
          if (said || stopChecks >= MAX_STOP_CHECKS || (opts.depth ?? 0) >= 2 || signal?.aborted) break;
          // A linked folder's Stop hooks, here as well as with the quest's checks: a ✗ goes back to the
          // model before it reports. Twice at most, so a hook that never passes can't keep it here.
          const stop = await stopHooksFor(currentRunKey(), { who: me, depth: me.depth + 1, crew: spec.id, again: stopChecks > 0 });
          if (stop?.failed && !signal?.aborted) {
            stopChecks++;
            emit({ type: "notice", ...me, text: `A Stop hook failed: ${spec.name} carries on to fix it (${stopChecks} of ${MAX_STOP_CHECKS}).` });
            said = [stopBrief(stop.text), takeSteer()].filter(Boolean).join("\n\n");
            break;
          }
          stopChecks = MAX_STOP_CHECKS; // passed (or nothing to run): not again in this run
          // The hooks took a while: what was said meanwhile, or sent out for this agent to wait on, is looked at again.
          said = takeSteer();
        }
        // The last look, and the end of looking, in one breath: from here what's said to the run
        // is carried to the next turn, and nothing more is sent out for this agent to wait on.
        if (!said && hears.last()) return finish("done");
        if (!said) continue; // (stopped while it waited on what was out: the top of the loop ends it as stopped)
        const steerMsg: Anthropic.MessageParam = { role: "user", content: said };
        add(steerMsg);
        continue;
      }

      if (signal?.aborted) return finish("stopped", stoppedWithHandoff());
      // Over budget: stop before running more tools (a dispatch would start a whole new quest).
      if (overBudget()) {
        emit({ type: "notice", ...me, text: `Budget reached; ${spec.name} is stopping.` });
        return finish("over_budget", budgetNote());
      }

      // This turn's tool calls, run and answered in order (turntools.service.ts).
      const uses = live.flatMap((b) => (b.type === "tool_use" ? [b] : []));
      const { results, calls } = await runTurnTools(uses, {
        handlers, signal, who: spec.id, notice,
        onTool: (block) => emit({ type: "tool", ...me, tool: block.name, input: preview(block.input, block.name), ...onTab(block.name) }),
      });
      // Riding along with the results: anything the user said meanwhile, and a heads-up near the turn
      // limit. Only in the last allowance: with another to come, it would wrap up where it could carry on.
      // Held back while a tool of the API's own waits on these results: it takes results alone
      // (what the user said is still there to take on the next turn).
      resultsOnly = apiToolWaiting(live);
      const notes = resultsOnly ? [] : [takeSteer(), maxTurns >= 6 && carried >= extensions ? wrapUpNote(allowed - turn) : null].filter((n): n is string => !!n);
      const toolMsg: Anthropic.MessageParam = { role: "user", content: [...results, ...notes.map((text) => ({ type: "text" as const, text }))] };
      add(toolMsg);
      reviewer?.note(uses.length);
      apiCalls += uses.length;
      // What the tools turned up: a failure reproduced after distinct fixes, or a bigger task than it looked.
      if (router) router.observe(calls, reqTokens());
      else pinnedChecks.note(calls);
    }
    return finish("out_of_turns", turnsNote(spec.name, maxTurns, 1 + carried) + handoff());
  };
  // Every run's outcome goes in the routing log: Auto's, and a pinned model's (the baseline Auto is
  // compared with). The journal is closed for a run that ended on its own terms, and left open for
  // one that failed part-way, so the run that picks it up again can reuse what it did.
  const settle = (r: AgentResult) => {
    const total = r.costUsd ?? spentHere;
    // The trace is closed with how it ended (on the subscription, each reply's tokens first: Claude Code ran the turns itself).
    trace.sync(messages);
    let n = apiTurns; // (after the turns the API loop had of it, if a CLI took the run over part-way)
    for (const reply of ccReplies.values()) trace.turn({ turn: ++n, model: reply.model ?? r.model, stop: reply.stop ?? null, usage: reply.usage, costUsd: costOf(reply.model ?? r.model, reply.usage) });
    trace.end({ status: r.status, turns: r.turns, usage: r.usage, costUsd: total, seconds: Math.round((Date.now() - startedAt) / 1000), model: r.model,
      ...(r.session ? { session: r.session } : {}), ...(r.status === "error" ? { error: r.text.slice(-600) } : {}) });
    // Which of its rules bore on the run, by their words against the request and the tool calls (no model);
    // and which of its places' retired rules did, which keeps them from expiring (ruleopt.service.ts).
    const retiredHere = archivedIn(rulePlaces).map((r) => ({ id: r.id, text: r.text }));
    const healthIds = { run: currentExpeditionId() ?? runId, id: runId, agent: spec.id, ...(here !== GENERAL ? { project: here } : {}) };
    noteRuleBearing([...rulesGiven, ...retiredHere], requestText(task), messages, healthIds);
    // Whether its rules held, by the small model, when it was corrected or sampled (and kept in mind
    // for a thumbs-down; rulecheck.service.ts). A learning review under way is waited for: if it
    // wrote verdicts for this run, it has answered and there's no check.
    if (r.status !== "error") try {
      const reviewing = [reviewer?.pending, codeReviewer?.pending].filter((p): p is Promise<unknown> => !!p);
      checkRulesAtEnd({ ...healthIds, task: requestText(task), summary: toolSummary(messages), reply: r.text, ...(reviewing.length ? { reviewing: Promise.allSettled(reviewing) } : {}) }, rulesGiven);
    } catch { /* a check is never a reason to fail a run */ }
    try {
      if (router) return router.finish(r.status, total);
      const asked = requestText(task);
      const { family, difficulty } = profileTask({ text: asked, role: spec.id, mentions: othersMentioned(asked, spec.id), requestTokens: 0 });
      const id = routeId(model, effort);
      const grade = gradeOf(r.status, pinnedChecks.state);
      const tier = tierOf(model);
      logOutcome({ task: `${thread ?? currentExpeditionId() ?? "solo"}:${spec.id}`, run: runId, agent: spec.id, mode: "manual", status: r.status, ok: r.status === "done", ...(grade ? { grade } : {}),
        seconds: Math.round((Date.now() - startedAt) / 1000), usd: total, switches: 0, family,
        routes: [{ route: id, usd: total, input: usage.input + usage.cacheRead + usage.cacheWrite, output: usage.output, turns: r.turns, ...(stepUsd > 0 ? { stepUsd } : {}), ...(usage.searches ? { searchUsd: searchCost(usage) } : {}) }] });
      if (grade && tier) noteOutcome({ id, tier, effort }, family, difficulty, grade);
    } catch { /* the log is a record, never a reason to fail a run */ }
  };
  // The run is over on its own terms: its journal and transcript are closed, and nothing of it is
  // continued. Except when it was cut off: by the outpost closing (a restart, an update), or by you
  // pressing Stop (kept.service.ts has the rule). Then both are left as a crash would leave them, so
  // the run that carries on from here (a reply after the restart; Resume after a Stop) doesn't make
  // the same change twice. Nothing of the transcript is written now (see saveRun): the journal is
  // already there if the process goes this instant, and the transcript's last saves are written as it exits.
  const close = (r: AgentResult) => {
    crewDone(spec.id); // (they're no longer using the browser, and nothing waits to be given back to them)
    const left = leftBy(r.status, signal);
    hears.end(!!left); // (kept with the transcript, or unread again: context.service.ts, listener)
    if (left) { journal?.abandon(left === "stopped"); store?.abandon(); return; }
    journal?.end();
    store?.finish();
  };
  crewBegan(spec.id); // (one more run of theirs: what the browser keeps for them is kept until their last has ended)
  try {
    // A journal that can't be written (a full disk) fails the run here, like any failure: its
    // transcript is let go of (nothing holds it), and so is the run.
    journal?.begin();
    saveRun();
    if (!router) noteHeld(model); // (Auto says so as it picks each route)
    const r = await withNotes(notes, work);
    close(r);
    settle(r);
    return r;
  } catch (err: any) {
    if (signal?.aborted) { const r = finish("stopped", stoppedWithHandoff()); close(r); settle(r); return r; }
    crewDone(spec.id); // (a run that failed is over too: it isn't left driving the browser, or holding it open)
    journal?.abandon();
    saveRun();
    hears.end(true); // (its transcript is kept, with what it had taken that a save of it has)
    store?.abandon();
    const e: AgentFailure = err instanceof Error ? err : new Error(String(err));
    logError(`run:${spec.id}`, e, { run: runId, model }); // the feed shows it once; camp/errors.jsonl keeps it
    const partial = finish("error", `\n\n[Failed: ${e.message}]`);
    // What the failure is put down to: the runner that took the run, or else your subscription when
    // that is the outpost's runtime now, as it's read here. So a failure before the run reached
    // Claude Code counts as the subscription's, and one on Claude Code doesn't if the runtime was
    // switched to the API while it ran.
    const cli = onRunner ?? (campRuntime() === "claude-code" && !other ? "claude-code" as const : null);
    e.partial = cli ? { ...partial, runtime: cli, costUsd: failedCost ?? spentHere } : partial; // (spentHere: what the API loop's turns cost before a CLI took the run over, and else nothing)
    settle(e.partial);
    throw e;
  }
}
