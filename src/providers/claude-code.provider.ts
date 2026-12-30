import { legacyOnly } from "../services/chatgpt/scope.service.js";
// The Claude Code runtime: crew members run on YOUR Claude subscription, through the Claude Code
// CLI installed on this computer and signed in with your Claude account (Pro or Max).
//
// - The Agent SDK drives `claude` (the same pattern as the Adventurer's Guild). No API key reaches
//   it: ANTHROPIC_API_KEY and friends are stripped, so it can't bill the API by accident.
// - The camp keeps its own system prompt (identity, crew, boundaries, memory, sessions, skills).
//   Your own Claude Code settings, hooks, CLAUDE.md, skills, and MCP servers are not loaded, and
//   nothing is saved as a Claude Code session.
// - Claude Code's built-in file and shell tools are switched off. The camp's own tools (dispatch,
//   remember, read/edit/grep/glob, bash with approvals, wiki, skills, jobs, connectors…) are served
//   to it from an in-process MCP server, so every camp boundary and approval still applies. Only
//   web search and fetch come from Claude Code's built-ins (for the Scout).
// - Usage counts against your plan's limits. Claude Code reports what it would have cost on the
//   API; the camp shows that as an estimate and uses it for budgets.

import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import type { HookCallback, Options, SDKMessage, SDKUserMessage, McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import type { Tool } from "../tools/tools.tool.js";
import type { CliFailure, CliResult, CliRun, CliUsage } from "./clirun.provider.js";
import { campMcp, NOT_RUN_STOPPED, SIDE_BY_SIDE } from "./camptools.provider.js";
import { steerNote, wrapUpNote } from "../utils/run-notes.js";
import { listener, steerChanges } from "../services/run/context.service.js";
import { w } from "../services/crew/words.service.js";
import { costOf, priceKnown } from "../services/run/costs.service.js";
import { noteCredit, noteRateLimit, noteUsage, pausedUntil, pauseMessage, planUsedUpUntil, type UsageWindow } from "../stores/limits.store.js";
import { zeroUsage as zero } from "../utils/usage.js";
import { inReply } from "../services/run/replyin.service.js";
import { leash } from "../utils/leash.js";
import { later } from "../utils/later.js";

const agentSdk = later(() => import("@anthropic-ai/claude-agent-sdk"));

// The model a reply is priced as: the one asked for, or the one that answered when no price is known for
// that (a run that named no model gets Claude Code's own default, and only its replies say which). Before
// anything has answered, a run that named none is priced as the dearest of the family that default is of.
export function pricedBy(asked: string, answered?: string): string {
  if (priceKnown(asked)) return asked;
  return answered && priceKnown(answered) ? answered : asked || "claude-sonnet-";
}

const run = promisify(execFile);
export const LOGIN_HELP = "Run `claude auth login` in a terminal and sign in with your Claude account (Pro or Max), then try again.";

// Server tools in the camp's definitions map to Claude Code's own built-ins.
const BUILTIN_FOR: Record<string, string> = { web_search: "WebSearch", web_fetch: "WebFetch" };
const MCP_PREFIX = "mcp__camp__";

export function claudeExecutable(env = process.env) {
  return env.CLAUDE_CODE_EXECUTABLE?.trim() || "claude";
}
// How it's started: its name. run is how to ask it a one-line question, sdk is what the Agent SDK is told.
// The SDK runs your own `claude`, whatever version that is, so the MCP servers go on its command
// line ('argv'), which every version reads. Sending them in the start-up request ('initialize', the
// SDK's default since 0.3.333) needs Claude Code 2.1.326 or newer.
// It's started the way the SDK would start it, and put on a leash (utils/leash.ts): an outpost
// killed outright would otherwise leave a CLI that's waiting on the model running until the reply
// came, and asking for another. stderr: the last of what it said there, for when it fails (the SDK
// adds it to its own error only when it starts the CLI itself).
type SdkStart = Pick<Options, "pathToClaudeCodeExecutable" | "mcpServersDelivery" | "spawnClaudeCodeProcess">;
function claudeStart(stderr?: { tail: string }): { run: { file: string }; sdk: SdkStart } {
  const name = claudeExecutable();
  const spawnClaudeCodeProcess: SdkStart["spawnClaudeCodeProcess"] = ({ command, args, cwd, env, signal }) => {
    const child = spawn(command, args, { cwd, env, signal, stdio: ["pipe", "pipe", "pipe"] });
    child.on("error", () => { /* the SDK hears of it too, and says so */ });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => { if (stderr) stderr.tail = (stderr.tail + d).slice(-2000); });
    child.stderr.on("error", () => { /* closed with the CLI */ });
    leash(child);
    return child;
  };
  return { run: { file: name }, sdk: { pathToClaudeCodeExecutable: name, mcpServersDelivery: "argv", spawnClaudeCodeProcess } };
}
// The SDK's error for a CLI that exited badly, with what the CLI said on its way out.
const withStderr = (err: unknown, stderr: { tail: string }): unknown => {
  const said = stderr.tail.trim();
  if (!(err instanceof Error) || !said || !/^Claude Code process (exited|terminated)/.test(err.message) || err.message.includes(said)) return err;
  err.message += `\n${said.split("\n").slice(-12).join("\n")}`;
  return err;
};

// What of the outpost's own environment the CLI gets. An outpost started from inside a Claude
// Code session (`npm run ui` from one, say) has that session's CLAUDE* variables: its session id,
// messaging socket and token, entrypoint, account and email, effort. The SDK only fills in
// CLAUDE_CODE_ENTRYPOINT and CLAUDE_AGENT_SDK_VERSION when they're missing, so those would win
// too. There, they all stay behind but the few that say how you log in and where the API is (an
// OAuth token can be how a headless box logs in, CLAUDE_CONFIG_DIR where your login lives).
// Started any other way, every CLAUDE* variable is yours and goes through as it is.
const loginVars = /^CLAUDE_(CONFIG_DIR|CODE_(OAUTH_TOKEN|USE_(BEDROCK|VERTEX|FOUNDRY)|SKIP_(BEDROCK|VERTEX|FOUNDRY)_AUTH|CLIENT_(CERT|KEY|KEY_PASSPHRASE)|EXECUTABLE))$/;
export function passedOn(env: NodeJS.ProcessEnv): Record<string, string> {
  const inSession = !!env.CLAUDECODE;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/^ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL|PROFILE)$/.test(k)) continue;
    if (inSession && k.startsWith("CLAUDE") && !loginVars.test(k)) continue;
    out[k] = v;
  }
  return out;
}

// The environment for the CLI: everything but API credentials (so it uses your login) and a
// Claude Code session's own variables, and without your own Claude Code memory: the CLI puts the
// MEMORY.md of the folder it runs in (~/.claude/projects/<folder>/memory/) into every run's first
// message otherwise. The crew's memory is the camp's own, in its prompt; settingSources: [] already
// keeps your settings, CLAUDE.md files, hooks and plugins out, but not that.
function cliEnv(): Record<string, string> {
  const out = passedOn(process.env);
  return { ...out, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
}
// The same for reading your plan's usage, which Claude Code counts as nonessential traffic: with that
// off it never asks for the figures, and answers with what the last `claude` you used yourself left
// in its cache, or nothing. So here only what else that turns off is (unless you turned it off yourself).
export function usageEnv(own: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: _, ...env } = cliEnv();
  const yours = own.CLAUDECODE ? undefined : own.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
  return { ...env, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_FEEDBACK_COMMAND: "1",
    ...(yours ? { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: yours } : {}) };
}

// ---------- Login check (cached for 5 minutes) ----------
export type LoginStatus = { ok: boolean; problem?: string; plan?: string; version?: string };
let loginCache: { at: number; status: LoginStatus } | null = null;

// signal: the check gives up when it's aborted (a run's Stop), and throws; what it had isn't kept.
export async function claudeLogin(force = false, signal?: AbortSignal): Promise<LoginStatus> {
  if (!force && loginCache && Date.now() - loginCache.at < 5 * 60_000) return loginCache.status;
  signal?.throwIfAborted();
  const exe = claudeExecutable();
  let status: LoginStatus;
  try {
    const { file } = claudeStart().run;
    const version = (await run(file, ["--version"], { env: cliEnv(), timeout: 30_000, signal })).stdout.trim().split("\n")[0];
    const raw = (await run(file, ["auth", "status", "--json"], { env: cliEnv(), timeout: 30_000, signal })).stdout;
    const s = JSON.parse(raw.trim() || "{}");
    const keyed = typeof s.apiKeySource === "string" && s.apiKeySource !== "none";
    const thirdParty = typeof s.apiProvider === "string" && s.apiProvider !== "firstParty";
    status = !s.loggedIn
      ? { ok: false, problem: `Claude Code isn't signed in. ${LOGIN_HELP}`, version }
      : keyed
        ? { ok: false, problem: `Claude Code is signed in with an API key (${s.apiKeySource}), which bills the API, not your subscription. ${LOGIN_HELP}`, version }
        : thirdParty
          ? { ok: false, problem: `Claude Code is set up for ${s.apiProvider}, not a Claude account. ${LOGIN_HELP}`, version }
          : { ok: true, plan: typeof s.subscriptionType === "string" ? s.subscriptionType : undefined, version };
  } catch (e: any) {
    if (signal?.aborted) throw e;
    status = e?.code === "ENOENT"
      ? { ok: false, problem: `Claude Code isn't installed (looked for "${exe}"). Install it (npm install -g @anthropic-ai/claude-code), or set CLAUDE_CODE_EXECUTABLE.` }
      : { ok: false, problem: `Couldn't check Claude Code's sign-in: ${e?.message ?? e}` };
  }
  loginCache = { at: Date.now(), status };
  return status;
}

// ---------- The camp's tools, served to Claude Code ----------
// An MCP server (inside this process) exposing the agent's camp tools (camptools.provider.ts).
// stopped: once it says so (Stop, or the budget), a call still waiting its turn in line isn't run.
// over: aborted when the run has ended, however it did: a question its calls still wait on is withdrawn.
function campServer(tools: Tool[], inContext: <R>(fn: () => R) => R, note: () => string | null = () => null, spillAs?: string, stopped: () => boolean = () => false, over?: AbortSignal): McpSdkServerConfigWithInstance {
  return { type: "sdk", name: "camp", instance: campMcp(tools, { inContext, note, spillAs, over, before: () => (stopped() ? { refuse: NOT_RUN_STOPPED } : undefined) }) };
}
export { SIDE_BY_SIDE };

// ---------- What a session may call ----------
// Every call is looked at in a PreToolUse hook. Claude Code asks canUseTool only about a call that
// nothing before it settled, and it settles some alone: it fetches from a list of documentation
// sites of its own (GitHub's pages among them) without asking. A hook is shown every call, whatever
// the permission mode, and what it refuses stays refused. canUseTool then answers for what the hook
// let by: the camp's tools and the web tools the run was given, and no other.
//
// The permission mode is said, so one set in your own Claude Code isn't taken up. The web tools a
// session isn't given are named as disallowed too, which takes them out of what the model is shown.
type Judged = { refuse: string } | { input: Record<string, unknown> };
const WEB_TOOLS = Object.values(BUILTIN_FOR);
function gate(ours: string[], judge: (name: string, input: Record<string, unknown>) => Judged): Pick<Options, "permissionMode" | "disallowedTools" | "hooks" | "canUseTool"> {
  const look = (name: string, input: Record<string, unknown>): Judged => {
    // A hook that throws lets the call go ahead, so what goes wrong here is a refusal. (The SDK has
    // onFailure: "block" for that, but refuses to start a Claude Code too old to know of it.)
    try {
      const j = judge(name, input);
      if ("refuse" in j || name.startsWith(MCP_PREFIX) || ours.includes(name)) return j;
      return { refuse: `That tool isn't available in the ${w("camp")}. Use the ${w("camp")}'s own tools (mcp__camp__…).` };
    } catch (e: any) {
      return { refuse: `Not run: the ${w("camp")} couldn't check this call (${e?.message ?? e}).` };
    }
  };
  const before: HookCallback = async (call) => {
    if (call.hook_event_name !== "PreToolUse") return {};
    // (Claude Code's own look-up of the tools it holds back from the prompt: it reads nothing but their definitions.)
    if (call.tool_name === "ToolSearch") return {};
    const input = (call.tool_input ?? {}) as Record<string, unknown>;
    const j = look(call.tool_name, input);
    if ("refuse" in j) return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: j.refuse } };
    return j.input === input ? {} : { hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: j.input } };
  };
  return {
    permissionMode: "default",
    disallowedTools: WEB_TOOLS.filter((t) => !ours.includes(t)),
    hooks: { PreToolUse: [{ hooks: [before] }] },
    canUseTool: async (name, input) => {
      const j = look(name, input);
      return "refuse" in j ? { behavior: "deny", message: j.refuse } : { behavior: "allow", updatedInput: j.input };
    },
  };
}

// ---------- One run ----------
// A CLI run (clirun.provider.ts), with what only Claude Code takes.
export type ClaudeCodeRun = CliRun & {
  effort?: string;
  budgetLeftUsd?: number;          // remaining expedition budget, if any
  // Called with each model reply's tokens as they're known (more than once for a reply that arrives in pieces: the last word on an id stands). For the run's trace.
  onReply?: (reply: { id: string; model?: string; stop?: string | null; usage: CliUsage }) => void;
  // A narrower door: called with each tool's full name before it runs; a string refuses it with that message.
  // (A learning review keeps the run's whole tool list, so the prompt matches, and answers only its own few.)
  mayUse?: (name: string) => string | null;
  // Claude Code runs web search and fetch itself: each call is shown here before it goes, to be
  // refused or sent on with what it may ask for (webaccess.service.ts cliWebCall).
  webCall?: (name: string, input: Record<string, unknown>) => { refuse: string } | { input: Record<string, unknown> };
  // A run that uses all maxTurns without finishing may carry on in the same session, with what it
  // has read and done still in its context, up to `times` more allowances of maxTurns. next(n) is
  // called as allowance n (1-based) begins and returns what the model is told; the caller says so
  // in the feed there too. Left out, running out of turns ends the run, as it always did.
  carryOn?: { times: number; next: (n: number) => string };
  // More for Claude Code's own environment, on top of what the camp always gives it.
  env?: Record<string, string>;
};

// Tests swap in a fake `query` (Claude Code itself can't run in the test suite).
type QueryFn = (p: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => AsyncIterable<SDKMessage>;
let queryOverride: QueryFn | null = null;
export function useQueryForTests(fn: QueryFn | null) {
  queryOverride = fn;
  loginCache = null;
}

// How long a session may say nothing at all while it's the model's turn to speak, before the run
// is ended as a failure. A reply that stalls part-way (a dropped connection Claude Code doesn't
// notice) would otherwise hold the run, and its place in the queue, for good. Time spent on a tool
// call, yours or its own, or waiting for your approval isn't counted: only silence from the model.
export const QUIET_LIMIT_MS = 10 * 60_000;
let quietLimit = QUIET_LIMIT_MS, quietCheck = 15_000;
export function setQuietLimitForTests(ms: number | null, every = 10) {
  quietLimit = ms ?? QUIET_LIMIT_MS;
  quietCheck = ms === null ? 15_000 : every;
}

export async function runClaudeCode(r: ClaudeCodeRun): Promise<CliResult> {
  legacyOnly();
  // Stop before the session starts (while the sign-in is checked, or before the run was called):
  // the run ends here. The abort listener below is added only once these awaits are over, and a
  // listener added to a signal already aborted never fires, so each await is followed by a look.
  const halted = (): CliResult => ({ text: "\n\n[Stopped by the user.]", said: "", turns: 0, usage: zero(), costUsd: 0, spentLive: 0, status: "stopped" });
  if (r.signal?.aborted) return halted();
  let login: LoginStatus;
  try {
    login = await claudeLogin(false, r.signal);
  } catch (err) {
    if (r.signal?.aborted) return halted();
    throw err;
  }
  if (r.signal?.aborted) return halted();
  if (!login.ok) throw new Error(login.problem);
  const query: QueryFn = queryOverride ?? ((await agentSdk()).query as unknown as QueryFn);
  if (r.signal?.aborted) return halted();

  const inContext = AsyncLocalStorage.snapshot(); // this run's budget, quest, and Stop signal
  const builtins = r.tools.flatMap((t) => (!t.run && "name" in t.def && BUILTIN_FOR[t.def.name] ? [BUILTIN_FOR[t.def.name]] : []));
  const abort = new AbortController();
  // The run is over (it finished, failed, was stopped, or Claude Code exited): a call of its still
  // waiting on a question has nobody to answer to, so the question is withdrawn.
  const over = new AbortController();
  const onAbort = () => abort.abort();
  // The reply the model is writing, until it is all in: a call may start before then (replyin.service.ts).
  let reply = Promise.resolve();
  let replyEnded: (() => void) | null = null;
  const endReply = () => { replyEnded?.(); replyEnded = null; };
  abort.signal.addEventListener("abort", endReply, { once: true });
  const inRun = <R>(fn: () => R): R => inContext(() => inReply(() => reply, fn));
  r.signal?.addEventListener("abort", onAbort, { once: true });

  // Streaming input keeps the session open for MCP tool calls; we close it when the result arrives.
  let finished!: () => void;
  const done = new Promise<void>((ok) => (finished = ok));
  const first: SDKUserMessage = {
    type: "user",
    message: { role: "user", content: r.task as any },
    parent_tool_use_id: null,
  } as SDKUserMessage;
  // After the task, what the run is told goes in at a point the camp chooses, so it is known to
  // have been read: with a tool's result (turnNote), or as a turn of its own once the model has
  // finished one (below, at the result). Written into the session as it arrived, it could reach
  // Claude Code just as the session closed, and be taken by nobody.
  const asUser = (content: any): SDKUserMessage => ({ type: "user", message: { role: "user", content }, parent_tool_use_id: null } as SDKUserMessage);
  const said = r.said ?? listener(r.steering, r.who, false, () => abort.signal.aborted);
  // Messages the run itself sends into the open session (the word to carry on after a turn limit, something you said).
  const queued: SDKUserMessage[] = [];
  let poke: (() => void) | undefined;
  const send = (m: SDKUserMessage) => { queued.push(m); poke?.(); };
  async function* prompt() {
    yield first;
    for (;;) {
      if (queued.length) { yield queued.shift()!; continue; }
      const more = new Promise<"more">((ok) => { poke = () => ok("more"); });
      const what = await Promise.race([done.then(() => "done" as const), more]);
      poke = undefined;
      if (what === "done") return;
    }
  }
  const times = Math.max(0, r.carryOn?.times ?? 0);
  let carried = 0;     // how many more allowances of turns this run has been given so far
  let allowanceFrom = 0; // the reply count the current allowance began at
  let noted = 0; // the turn count the last wrap-up note was given at
  const wrapUp = () => {
    // With another allowance to come, a note to wrap up would have the run stop where it could carry on.
    if (carried < times) return null;
    const left = r.maxTurns - (replies.size - allowanceFrom);
    if (r.maxTurns < 6 || left === noted) return null;
    const note = wrapUpNote(left);
    if (note) noted = left;
    return note;
  };
  // What rides along with a tool's result: anything you said meanwhile, and a heads-up near the turn limit.
  const turnNote = () => {
    const texts = said.take();
    return [texts.length ? steerNote(texts) : null, wrapUp()].filter(Boolean).join("\n\n") || null;
  };

  const stderr = { tail: "" };
  const options: Options = {
    abortController: abort,
    cwd: process.cwd(),
    ...claudeStart(stderr).sdk,
    model: r.model,
    ...(r.effort ? { effort: r.effort as Options["effort"] } : {}),
    systemPrompt: r.system,
    tools: builtins,                                  // only web search/fetch, if any
    mcpServers: { camp: campServer(r.tools, inRun, turnNote, r.spillAs, () => abort.signal.aborted, over.signal) },
    ...gate(builtins, (name, input) => {
      const refused = r.mayUse?.(name);
      return refused ? { refuse: refused } : inContext(() => r.webCall?.(name, input)) ?? { input };
    }),
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    includePartialMessages: true,
    maxTurns: r.maxTurns,
    ...(r.budgetLeftUsd != null ? { maxBudgetUsd: Math.max(0.01, r.budgetLeftUsd) } : {}),
    env: { ...cliEnv(), ...r.env },
  };

  let text = "";
  type Result = Extract<SDKMessage, { type: "result" }>;
  let resultMsg: Result | null = null;
  const results: Result[] = []; // one for each turn of the session: more than one when the run carried on
  // The turn limit it was carrying on from, when the session ended before a word of the next
  // allowance: the run ran out of turns. (One that broke off part-way through it is a failure.)
  const lastOutOfTurns = (): Result | null => (carried && results.at(-1)?.subtype === "error_max_turns" && replies.size === allowanceFrom ? results.at(-1)! : null);
  let budgetStop = false;
  // What the turn under way said of its end before its result came: the made-up message Claude
  // Code ends a turn with after an API error (its error, max_output_tokens for a reply it could
  // no longer get past the output limit), and a refusal no other model took up.
  let turnSaw: Seen = {}, endSaw: Seen = {};
  // Usage so far, by model reply (a reply can arrive in several pieces with the same id and usage).
  const replies = new Map<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>();
  let spentLive = 0;
  const soFar = () => {
    const usage = zero();
    for (const u of replies.values()) { usage.input += u.input; usage.output += u.output; usage.cacheRead += u.cacheRead; usage.cacheWrite += u.cacheWrite; }
    return { text, turns: replies.size, usage, costUsd: spentLive, spentLive };
  };
  const noteUsage = (message: any) => {
    const u = message?.usage;
    if (!message?.id || !u) return;
    const before = replies.get(message.id);
    const now = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
    replies.set(message.id, now);
    r.onReply?.({ id: message.id, model: message.model, stop: message.stop_reason ?? null, usage: now });
    const by = pricedBy(r.model, message.model);
    const delta = costOf(by, now) - (before ? costOf(by, before) : 0);
    if (delta > 0) { spentLive += delta; r.onSpend?.(delta); }
    if (r.overBudget?.() && !abort.signal.aborted) { budgetStop = true; abort.abort(); }
  };
  const stopped = (): CliResult => budgetStop
    ? { ...soFar(), status: "over_budget", said: text, text: text + `\n\n[Stopped: this ${w("expedition")} reached its budget.]` }
    : { ...soFar(), status: "stopped", said: text, text: text + "\n\n[Stopped by the user.]" };
  // The watch for a session gone quiet (QUIET_LIMIT_MS). calls: the tool calls asked for and not
  // yet answered; while there are any, the wait is for a tool (or for you), not for the model.
  let heardAt = Date.now(), wentQuiet = false;
  const calls = new Set<string>();
  const hear = (m: SDKMessage) => {
    heardAt = Date.now();
    const blocks: any[] = (m.type === "assistant" || m.type === "user") && Array.isArray(m.message.content) ? (m.message.content as any[]) : [];
    for (const b of blocks) {
      if (b?.type === "tool_use") calls.add(String(b.id));
      else if (b?.type === "tool_result") calls.delete(String(b.tool_use_id));
    }
  };
  const quietWatch = setInterval(() => {
    if (calls.size || abort.signal.aborted || Date.now() - heardAt < quietLimit) return;
    wentQuiet = true;
    abort.abort();
  }, quietCheck);
  quietWatch.unref();
  const quiet = () => failure(new Error(`Claude Code went quiet: nothing came back from the model for ${Math.round(quietLimit / 60_000)} minutes, so this run was ended. Send it again, or reply to carry on from where it stopped.`), soFar(), r.model);
  try {
    for await (const m of query({ prompt: prompt(), options })) {
      hear(m);
      if (m.type === "rate_limit_event") {
        noteRateLimit(m.rate_limit_info);
      } else if (m.type === "system" && ((m as any).subtype === "model_refusal_fallback" || (m as any).subtype === "model_refusal_no_fallback")) {
        // Claude Code's own handling of a model that declines: it may retry on another model, or not.
        // Either way the feed says what it reported. (Whether it retries is its decision, not the camp's.)
        const s = m as any;
        if (s.subtype === "model_refusal_no_fallback") turnSaw.refused = true;
        const why = s.api_refusal_category ? ` (${String(s.api_refusal_category).replace(/_/g, " ")})` : "";
        r.onNotice?.(s.subtype === "model_refusal_fallback"
          ? `${s.original_model ?? r.model} declined this request${why}; ${s.fallback_model ?? "another model"} carried on.`
          : `${s.original_model ?? r.model} declined this request${why}, and no other model took it up.`);
      } else if (m.type === "stream_event" && !m.parent_tool_use_id) {
        const ev: any = m.event;
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") r.onDelta(ev.delta.text);
        else if (ev.type === "message_start") { endReply(); reply = new Promise<void>((ok) => (replyEnded = ok)); }
        else if (ev.type === "message_stop") endReply();
      } else if (m.type === "assistant" && !m.parent_tool_use_id && (m as any).error) {
        // Not the model's words: Claude Code's own message for an API error that ended the turn.
        // The result after it says what happened, so it isn't the answer or a part of the transcript.
        turnSaw.error = String((m as any).error);
      } else if (m.type === "assistant" && !m.parent_tool_use_id) {
        const blocks = (m.message.content ?? []) as any[];
        r.messages.push({ role: "assistant", content: blocks.filter((b) => b.type !== "thinking") });
        r.onMessage?.();
        said.heard(); // (what it was told before this reply, it has now answered)
        for (const b of blocks) {
          if (b.type === "text" && b.text.trim()) { text = b.text.trim(); r.onText(text); }
          if (b.type === "tool_use") r.onTool(String(b.name).replace(MCP_PREFIX, ""), b.input);
        }
        noteUsage(m.message);
      } else if (m.type === "user" && !m.parent_tool_use_id && Array.isArray(m.message.content)) {
        r.messages.push({ role: "user", content: m.message.content as any });
        r.onMessage?.();
      } else if (m.type === "result") {
        endReply();
        results.push(m);
        const saw = turnSaw;
        turnSaw = {};
        // Out of turns with an allowance to spare: the session is still open (a streaming session
        // ends a turn with a result and waits for the next message), so the run is told to carry
        // on in it rather than ending and being briefed again from nothing.
        if (m.subtype === "error_max_turns" && carried < times && !abort.signal.aborted && !r.overBudget?.()) {
          carried++;
          allowanceFrom = replies.size;
          noted = 0;
          send(asUser(r.carryOn!.next(carried)));
          continue;
        }
        resultMsg = m;
        endSaw = saw;
        // The model finished its turn. Something you said that no tool result carried gets a turn
        // of its own, and while something is out that will answer this run (a plan step sent
        // again from the page, for the Quartermaster) the session stays open for it. Then the
        // last look ends the looking (listener), so nothing is taken up after the session closes.
        // (Not after a turn that ended any other way: the run is over, and what's unread is carried on.)
        if (m.subtype === "success" && !abort.signal.aborted && !r.overBudget?.()) {
          let fresh = said.take();
          while (!fresh.length && !said.last() && !abort.signal.aborted) { await steerChanges(r.steering!, abort.signal); fresh = said.take(); }
          if (fresh.length && !abort.signal.aborted) {
            const note = steerNote(fresh);
            r.messages.push({ role: "user", content: note });
            r.onMessage?.();
            send(asUser(note));
            continue;
          }
        }
        finished();
      }
    }
  } catch (err: any) {
    finished();
    if (wentQuiet) throw quiet();
    if (abort.signal.aborted) return stopped();
    // Claude Code exits with an error after a result that isn't a success ("Claude Code returned an
    // error result: Reached maximum budget"). The result already says what happened, and it's read
    // below, so reaching a budget or running out of turns ends the run cleanly, not as a failure.
    // That includes a session that closed after its turn limit when it was asked to carry on.
    resultMsg ??= lastOutOfTurns();
    if (!resultMsg) throw failure(withStderr(err, stderr), soFar(), r.model);
  } finally {
    finished();
    endReply();
    over.abort();
    clearInterval(quietWatch);
    r.signal?.removeEventListener("abort", onAbort);
    void refreshPlanUsage(); // the run used some of your plan: read how full its windows are now
  }

  if (wentQuiet) throw quiet();
  if (abort.signal.aborted) return stopped();
  resultMsg ??= lastOutOfTurns();
  if (!resultMsg) throw failure(new Error("Claude Code ended without a result."), soFar(), r.model);
  // A streaming session reports usage and turns per turn of its own (one per message it was sent),
  // so a run that carried on adds them up; its cost is a running total, so the last one is the whole.
  const usage = zero();
  let turns = 0;
  for (const res of results) {
    const u = res.usage as any;
    usage.input += u?.input_tokens ?? 0;
    usage.output += u?.output_tokens ?? 0;
    usage.cacheRead += u?.cache_read_input_tokens ?? 0;
    usage.cacheWrite += u?.cache_creation_input_tokens ?? 0;
    turns += res.num_turns ?? 0;
  }
  const base = { turns, usage, costUsd: resultMsg.total_cost_usd ?? spentLive, spentLive };
  const end = endOf(resultMsg, endSaw);
  if (end === "done") return { ...base, status: "done", text: (("result" in resultMsg && resultMsg.result) || text).trim() };
  if (end === "out_of_turns") return { ...base, status: "out_of_turns", said: text, text }; // agent.service.ts adds the note
  if (end === "over_budget") return { ...base, status: "over_budget", said: text, text: text + `\n\n[Stopped: this ${w("expedition")} reached its budget.]` };
  if (end === "refused") return { ...base, status: "refused", said: text, text: text + "\n\n[Stopped: the model declined this request.]" };
  if (end === "cut_off") return { ...base, status: "cut_off", said: text, text: text + "\n\n[Stopped: the model reached its token limit before it finished. Reply to carry on from here.]" };
  if (end === "full") return { ...base, status: "cut_off", said: text, text: text + "\n\n[Stopped: the conversation filled the model's context window. Reply to carry on from here.]" };
  if (end !== "error") throw failure(new Error(`Claude Code stopped for a reason this run doesn't handle (${end.unknown}).`), { ...base, text }, r.model);
  const why = ("errors" in resultMsg ? resultMsg.errors : []).join("; ") || ("result" in resultMsg && resultMsg.result) || resultMsg.subtype;
  throw failure(new Error(`Claude Code stopped with an error: ${why}`), { ...base, text }, r.model);
}

// ---------- How a session ended ----------
// The result's subtype, stop_reason (why the last reply ended) and terminal_reason (why Claude
// Code's loop ended; the SDK's TerminalReason), with what the turn said before its result (Seen).
// A run is done only for an end it knows to be finished: a reason it doesn't know fails it.
// Claude Code sends a reply cut at the output limit back for more itself, three times in a row,
// before it ends the turn; so a cut-off here ends the run at once (the API loop's own count of
// cut-offs in a row is that loop's, and isn't used here).
type Seen = { error?: string; refused?: boolean };
type Ending = { subtype: string; is_error?: boolean; stop_reason?: string | null; terminal_reason?: string };
export function endOf(res: Ending, saw: Seen = {}): "done" | "refused" | "cut_off" | "full" | "out_of_turns" | "over_budget" | "error" | { unknown: string } {
  const stop = res.stop_reason ?? null, end = res.terminal_reason;
  if (res.subtype === "error_max_turns" || end === "max_turns") return "out_of_turns";
  if (res.subtype === "error_max_budget_usd" || end === "budget_exhausted") return "over_budget";
  if (stop === "refusal" || saw.refused) return "refused";
  if (stop === "max_tokens" || saw.error === "max_output_tokens") return "cut_off";
  if (stop === "model_context_window_exceeded" || end === "prompt_too_long") return "full";
  // Anything else said as an error (an API error, a rate limit, a sign-in gone) fails the run with what it said.
  if (res.subtype !== "success" || res.is_error) return "error";
  // A loop that ended other than by finishing: a hook, a deferred or backgrounded tool, an abort
  // nobody here asked for, an API error that wasn't said as one, or a reason newer than this code.
  if (end !== undefined && end !== "completed") return { unknown: end };
  // No reason at all: a turn with no reply to give one (completed), or an older CLI that sends neither.
  if (stop === null || stop === "end_turn" || stop === "stop_sequence") return "done";
  return { unknown: stop }; // tool_use (a call left unanswered), pause_turn, compaction, or a new one
}

// If the plan's usage limit is why it failed, say that (and when it resets) instead of a raw error.
// (model: the one it ran on, whose own weekly limit may be what's used up.)
function failure(err: any, partial: CliFailure["partial"], model: string): CliFailure {
  const until = pausedUntil(Date.now(), model);
  const e: CliFailure = until ? new Error(pauseMessage(until, model)) : err instanceof Error ? err : new Error(String(err));
  e.partial = partial;
  return e;
}

// ---------- One call, from a Claude Code started ahead of time ----------
// For a turn that is one tool call and nothing else, and has to be quick: Velocity's Outrider.
// Measured through the outpost on the plan (Haiku 5.5, the agent's phrases), a turn as a crew
// member's run is sent took 1.95 s at the median and 2.43 s for nine in ten. Where it went: about
// 0.17 s for Claude Code to start, 0.6 to 1.1 s of thinking before the call (Claude Code asks for
// adaptive thinking, and --thinking=disabled doesn't change what it sends), and now and then a few
// words before the call. So a call here is sent:
//  - with thinking off and the tool call forced, as the API path sends it (in the request's body:
//    CLAUDE_CODE_EXTRA_BODY, the one way Claude Code takes either);
//  - with your own Claude Code memory left out (it's put into every first message otherwise) and
//    every tool listed, not deferred behind a search: there are five;
//  - from a Claude Code started before the ask (a spare: the SDK's startup()), so the ask goes to
//    one that's already up. A spare sends nothing until it's asked, so it costs your plan nothing.
// What's left is the model's first byte, about 0.7 s, and its call, about 0.15 s.
// It ends as soon as the call has been carried out (ask.end), with no second reply, and at once at
// the plan's usage limit, with what that says: nothing is carried out.
// thinkingOff: whether the model takes thinking off (small.provider.ts, thinksHow).
export type OneCall = { model: string; system: string; tools: Tool[]; thinkingOff: boolean };
export type OneCallAsk = {
  task: string;
  signal: AbortSignal;                         // cancelled, or the call is done: the session ends
  inContext: <R>(fn: () => R) => R;            // where its tool calls run (the turn they're for)
  onTool: (name: string, input: unknown) => void;
  onFirstByte?: () => void;                    // the model's reply has begun
};
export type OneCallResult = { text: string; usage: CliUsage; costUsd: number; warm: boolean };
// The plan is used up: limit is when it resets (ms), or true when Claude Code didn't say.
export type OneCallLimit = CliFailure & { limit: number | true };
const oneLineOf = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160);

// Claude Code with the model's thinking off, for a model that takes that (small.provider.ts says which).
export const NO_THINKING_ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_THINKING: "1",
  CLAUDE_CODE_EXTRA_BODY: JSON.stringify({ thinking: { type: "disabled" } }),
};
// A model that always thinks refuses a request that says not to, and some of those refuse a forced call
// as well: it's asked for little effort, and left to make the call itself (the prompt asks for one).
const oneCallEnv = (thinkingOff: boolean): Record<string, string> => ({
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  ENABLE_TOOL_SEARCH: "false",
  ...(thinkingOff ? { CLAUDE_CODE_DISABLE_THINKING: "1" } : {}),
  CLAUDE_CODE_EXTRA_BODY: JSON.stringify({ ...(thinkingOff ? { thinking: { type: "disabled" } } : {}), tool_choice: { type: thinkingOff ? "any" : "auto", disable_parallel_tool_use: true } }),
});

type Warm = { query(prompt: AsyncIterable<SDKUserMessage>): AsyncIterable<SDKMessage> & { close?: () => void }; close(): void };
type StartFn = (p: { options: Options }) => Promise<Warm>;
// In tests a spare is the stand-in query, started when it's asked.
const fakeStart = (query: QueryFn): StartFn => async ({ options }) => ({ query: (prompt) => query({ prompt, options }), close() {} });

// What a session for these calls is started with. turn: where each tool call runs, read when it runs.
function oneCallOptions(o: OneCall, turn: () => (<R>(fn: () => R) => R) | null, stderr: { tail: string }, abort?: AbortController): Options {
  return {
    ...(abort ? { abortController: abort } : {}),
    cwd: process.cwd(),
    ...claudeStart(stderr).sdk,
    model: o.model,
    systemPrompt: o.system,
    tools: [],
    mcpServers: { camp: campServer(o.tools, (fn) => (turn() ?? ((f) => f()))(fn)) },
    ...gate([], (_, input) => ({ input })),
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    includePartialMessages: true,
    maxTurns: 1,
    ...(o.thinkingOff ? {} : { effort: "low" as const }),
    env: { ...cliEnv(), ...oneCallEnv(o.thinkingOff) },
  };
}

// A Claude Code started now, for one later call with these settings. take() hands it over once it
// is up (null before then, or if it couldn't start: the call starts its own); close() ends it.
export type Spare = { key: string; readonly at: number; ready(): boolean; take(): { warm: Warm; use: (c: <R>(fn: () => R) => R) => void; stderr: { tail: string } } | null; close(): void };
export const spareKey = (o: OneCall) => JSON.stringify([o.model, o.system, o.tools.map((t) => ("name" in t.def ? t.def.name : ""))]);
export function startSpare(o: OneCall): Spare {
  const stderr = { tail: "" };
  let ctx: (<R>(fn: () => R) => R) | null = null;
  let warm: Warm | null = null, taken = false, closed = false;
  const spare: Spare = {
    key: spareKey(o), at: Date.now(),
    ready: () => !!warm && !taken && !closed,
    take() {
      if (!warm || taken || closed) return null;
      taken = true;
      return { warm, use: (c) => { ctx = c; }, stderr };
    },
    close() {
      closed = true;
      if (warm && !taken) { try { warm.close(); } catch { /* gone already */ } }
    },
  };
  void (async () => {
    try {
      legacyOnly();
      if (!(await claudeLogin()).ok || closed) return;
      const start: StartFn = (queryOverride ? fakeStart(queryOverride) : (await agentSdk()).startup as unknown as StartFn);
      const w = await start({ options: oneCallOptions(o, () => ctx, stderr) });
      if (closed) { try { w.close(); } catch { /* gone */ } return; }
      warm = w;
    } catch { /* no spare: the call starts its own */ }
  })();
  return spare;
}

export async function oneCall(o: OneCall & OneCallAsk & { spare?: Spare | null }): Promise<OneCallResult> {
  legacyOnly();
  const halted = (): OneCallResult => ({ text: "", usage: zero(), costUsd: 0, warm: false });
  if (o.signal.aborted) return halted();
  const got = o.spare && o.spare.key === spareKey(o) ? o.spare.take() : null;
  const abort = new AbortController();
  const stderr = got?.stderr ?? { tail: "" };
  let q: AsyncIterable<SDKMessage> & { close?: () => void };
  const first: SDKUserMessage = { type: "user", message: { role: "user", content: o.task }, parent_tool_use_id: null } as SDKUserMessage;
  let ended!: () => void;
  const over = new Promise<void>((ok) => (ended = ok));
  async function* prompt() { yield first; await over; } // open until the call is done, so its answer can go back
  if (got) {
    got.use(o.inContext);
    q = got.warm.query(prompt());
  } else {
    const login = await claudeLogin(false, o.signal).catch((e) => { if (o.signal.aborted) return null; throw e; });
    if (!login || o.signal.aborted) return halted();
    if (!login.ok) throw new Error(login.problem);
    const query: QueryFn = queryOverride ?? ((await agentSdk()).query as unknown as QueryFn);
    if (o.signal.aborted) return halted();
    q = query({ prompt: prompt(), options: oneCallOptions(o, () => o.inContext, stderr, abort) });
  }
  const end = () => { ended(); abort.abort(); try { q.close?.(); } catch { /* gone */ } };
  if (o.signal.aborted) end(); else o.signal.addEventListener("abort", end, { once: true });

  let text = "", costUsd = 0, said = "";
  const usage = zero();
  const replies = new Map<string, CliUsage>();
  let by: string | undefined; // the model that answered, as its replies name it
  const total = () => { const u = zero(); for (const r of replies.values()) { u.input += r.input; u.output += r.output; u.cacheRead += r.cacheRead; u.cacheWrite += r.cacheWrite; } return u; };
  const spent = () => [...replies.values()].reduce((usd, u) => usd + costOf(pricedBy(o.model, by), u), 0); // reply by reply: a price can go up with a prompt's length
  const cost = () => ({ costUsd: costUsd || spent() });
  const partial = () => ({ text, turns: replies.size, usage: total(), ...cost(), spentLive: 0 });
  // At the plan's usage limit: said as the outpost says it, with when it resets if that's known.
  const limit = (fallback?: string): OneCallLimit | null => {
    const until = planUsedUpUntil(Date.now(), o.model);
    if (!until && !fallback) return null;
    const e = new Error(until ? pauseMessage(until, o.model) : `Your Claude plan's usage limit is used up (Claude Code said: ${oneLineOf(fallback!)}).`) as OneCallLimit;
    e.partial = partial();
    e.limit = until ?? true;
    return e;
  };
  let begun = false;
  const read = async () => {
    for await (const m of q) {
      if (m.type === "stream_event" && !begun) { begun = true; o.onFirstByte?.(); }
      if (m.type === "rate_limit_event") {
        noteRateLimit(m.rate_limit_info);
        // The plan is used up: said at once, whatever Claude Code would go on to do (wait, or fail).
        const info = m.rate_limit_info as { status?: string; isUsingOverage?: boolean };
        const no = info?.status === "rejected" && !info.isUsingOverage ? limit("the plan's limit was reached") : null;
        if (no) throw no;
      } else if (m.type === "assistant" && !m.parent_tool_use_id && (m as any).error) {
        said = String((m as any).error);
      } else if (m.type === "assistant" && !m.parent_tool_use_id) {
        const blocks = (m.message.content ?? []) as any[];
        const u = (m.message as any).usage;
        by = m.message.model ?? by;
        if (m.message.id && u) replies.set(m.message.id, { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 });
        for (const b of blocks) {
          if (b.type === "text" && b.text.trim()) text = b.text.trim();
          if (b.type === "tool_use") o.onTool(String(b.name).replace(MCP_PREFIX, ""), b.input);
        }
      } else if (m.type === "result") {
        costUsd = m.total_cost_usd ?? 0;
        if (endOf(m, said ? { error: said } : {}) === "error") {
          const why = ("errors" in m ? m.errors : []).join("; ") || ("result" in m && m.result) || m.subtype;
          const no = limit(said === "rate_limit" ? String(why) : undefined);
          if (no) throw no;
          throw failure(new Error(`Claude Code stopped with an error: ${why}`), partial(), o.model);
        }
        return;
      }
    }
  };
  // Ended from outside (the call was carried out, or cancelled): over now. Claude Code takes a moment
  // more to close (up to about 2 s), and nothing waits for that.
  const stopped = new Promise<"stopped">((ok) => { if (o.signal.aborted) ok("stopped"); else o.signal.addEventListener("abort", () => ok("stopped"), { once: true }); });
  const reading = read();
  reading.catch(() => { /* said below, unless it was ended from outside */ });
  try {
    await Promise.race([reading, stopped]);
  } catch (err: any) {
    if (err?.partial) throw err;
    if (!o.signal.aborted) throw failure(withStderr(err, stderr), partial(), o.model);
  } finally {
    o.signal.removeEventListener("abort", end);
    end();
    void refreshPlanUsage(); // it used some of your plan: read how full its windows are now
  }
  Object.assign(usage, total());
  return { text, usage, ...cost(), warm: !!got };
}

// A single question with no tools (the eval judge, on the subscription). The camp's own small jobs go through small.provider.ts.
export async function askClaudeCode(system: string, prompt: string, model: string): Promise<{ text: string; costUsd: number }> {
  legacyOnly();
  const r = await runClaudeCode({
    model, system, task: prompt, tools: [], maxTurns: 1, messages: [],
    onDelta: () => {}, onText: () => {}, onTool: () => {},
  });
  return { text: r.text, costUsd: r.costUsd };
}

// ---------- Models your subscription can use ----------
// ---------- Your plan's usage ----------
// What Claude Code's `/usage` shows, as windows the camp understands. Percentages there are 0–100.
export function usageWindows(rate: any): UsageWindow[] {
  if (!rate || typeof rate !== "object") return [];
  const out: UsageWindow[] = [];
  const add = (type: string, w: any) => {
    if (!w || typeof w.utilization !== "number") return;
    const at = w.resets_at ? Date.parse(w.resets_at) : NaN;
    out.push({ type, utilization: w.utilization / 100, ...(Number.isFinite(at) ? { resetsAt: at } : {}) });
  };
  for (const type of ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"]) add(type, rate[type]);
  // A weekly limit of its own for one model, named as your plan names it.
  for (const m of Array.isArray(rate.model_scoped) ? rate.model_scoped : []) {
    const name = String(m?.display_name ?? "").replace(/[^\w .-]/g, "").trim().slice(0, 30);
    if (name) add(`model:${name}`, m);
  }
  return out;
}

// When the figures in an answer were read: Claude Code may answer from its cache, and an old figure
// mustn't pass for one read now. An answer that doesn't say counts as now.
export function usageReadAt(rate: any, now = Date.now()): number {
  const at = Date.parse(rate?.seven_day_breakdown?.as_of ?? "");
  return Number.isFinite(at) ? Math.min(at, now) : now;
}

// Reads your plan's usage from Claude Code and notes it. Like the model list, it opens a session
// and closes it without sending a message, so it uses none of your plan. At most once a minute;
// never throws (the meter just keeps what it had). Returns whether it got figures.
let usageAsked = 0;
let usageInFlight: Promise<boolean> | null = null;
export function refreshPlanUsage(force = false): Promise<boolean> {
  if (queryOverride) return Promise.resolve(false); // tests
  if (usageInFlight) return usageInFlight;
  if (!force && Date.now() - usageAsked < 60_000) return Promise.resolve(false);
  usageAsked = Date.now();
  usageInFlight = (async () => {
    try {
      if (!(await claudeLogin()).ok) return false;
      const { query } = await agentSdk();
      const abort = new AbortController();
      let release!: () => void;
      const held = new Promise<void>((ok) => (release = ok));
      async function* idle(): AsyncGenerator<SDKUserMessage> { await held; }
      const q = query({
        prompt: idle(),
        options: { abortController: abort, cwd: process.cwd(), ...claudeStart().sdk, tools: [], ...gate([], (_, input) => ({ input })), settingSources: [], strictMcpConfig: true, persistSession: false, env: usageEnv() },
      });
      const drain = (async () => { try { for await (const _ of q) { /* nothing is sent, so nothing arrives */ } } catch { /* closed */ } })();
      try {
        // The SDK marks this call experimental: if it changes or goes, the meter falls back to what the run events say.
        const ask = (q as any).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
        if (typeof ask !== "function") return false;
        const u: any = await Promise.race([
          ask.call(q, { skipBehaviors: true }),
          new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), 20_000).unref()),
        ]);
        const windows = u?.rate_limits_available ? usageWindows(u.rate_limits) : [];
        // Credit first: noteUsage decides from it whether a used-up window means "on credit".
        const readAt = usageReadAt(u?.rate_limits);
        noteCredit(u?.rate_limits?.extra_usage, readAt);
        noteUsage(windows, readAt);
        return windows.length > 0 || !!u?.rate_limits?.extra_usage;
      } finally {
        release();
        abort.abort();
        await drain;
      }
    } catch {
      return false;
    } finally {
      usageInFlight = null;
    }
  })();
  return usageInFlight;
}

export type ClaudeCodeModel = { id: string; name: string; efforts: string[] };
let modelsCache: { at: number; models: ClaudeCodeModel[] } | null = null;

// Asks Claude Code which models this login can use. It opens a session and closes it without
// sending a message, so it uses none of your plan. Cached for 10 minutes; null if it can't tell.
export async function claudeCodeModels(): Promise<ClaudeCodeModel[] | null> {
  legacyOnly();
  if (modelsCache && Date.now() - modelsCache.at < 10 * 60_000) return modelsCache.models;
  if (queryOverride) return null; // tests
  try {
    if (!(await claudeLogin()).ok) return null;
    const { query } = await agentSdk();
    const abort = new AbortController();
    let release!: () => void;
    const held = new Promise<void>((ok) => (release = ok));
    async function* idle(): AsyncGenerator<SDKUserMessage> { await held; }
    const q = query({
      prompt: idle(),
      options: { abortController: abort, cwd: process.cwd(), ...claudeStart().sdk, tools: [], ...gate([], (_, input) => ({ input })), settingSources: [], strictMcpConfig: true, persistSession: false, env: cliEnv() },
    });
    const drain = (async () => { try { for await (const _ of q) { /* nothing is sent, so nothing arrives */ } } catch { /* closed */ } })();
    try {
      const list = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), 30_000).unref()),
      ]);
      const models = list
        .map((m) => ({ id: m.resolvedModel ?? m.value, name: prettyModel(m.resolvedModel ?? m.value), efforts: m.supportsEffort === false ? [] : (m.supportedEffortLevels ?? []) }))
        .filter((m, i, all) => /^claude-/.test(m.id) && all.findIndex((x) => x.id === m.id) === i);
      if (!models.length) return null;
      modelsCache = { at: Date.now(), models };
      return models;
    } finally {
      release();
      abort.abort();
      await drain;
    }
  } catch {
    return null;
  }
}

// "claude-opus-5-5" → "Claude Opus 5.5" (Claude Code's own names are things like "Default (recommended)").
function prettyModel(id: string): string {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : id;
}
