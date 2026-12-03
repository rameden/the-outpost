// Runners: other companies' coding CLIs, run as a subprocess over the Agent Client Protocol (ACP:
// JSON-RPC, one message a line, over the CLI's stdin and stdout). GitHub Copilot is the one here.
// A runner is a few lines of configuration (RUNNERS, below); everything else in this file is the
// same for any of them.
//
// A runner is held the way Claude Code is (claude-code.provider.ts): its own shell and file tools
// are switched off when it is started, and the camp's tools are served to it over MCP
// (camptools.provider.ts), so every approval, boundary, checkpoint and journal entry is the
// camp's. ACP has no way to ask an agent which tools it has, so that is kept three ways:
//   - before it starts: the CLI's own help must name every flag (and, on an API key, every
//     variable) this file relies on to switch its tools off, or the run is refused;
//   - as it starts: it must speak protocol version 1 and must have fetched the camp's tool list,
//     or the run is refused;
//   - while it runs: every permission request is refused (the camp's tools are allowed by a start
//     flag, so anything that asks is a tool of its own), and a tool call that finishes without
//     having come through the camp's server ends the run at once.
// Only a runner whose own tools can be switched off for one process belongs here. One that can
// only be asked to ask permission can't be held to the camp's approvals, and isn't offered.
//
// Two ways to connect, where the CLI has both: its own sign-in (your subscription with that
// company: no dollar cost here, and the camp never sees its credentials), or an API key the camp
// already holds (Settings → Models), passed in that one process's environment and nowhere else,
// and metered at the key's API prices.

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import { createInterface } from "node:readline";
import type Anthropic from "@anthropic-ai/sdk";
import type { Tool, ToolOutput } from "../tools/tools.tool.js";
import type { Steering } from "../services/run/context.service.js";
import type { RequestContent } from "../services/run/attachments.service.js";
import { costOf, rateOf } from "../services/run/costs.service.js";
import { w } from "../services/crew/words.service.js";
import { steerNote, wrapUpNote } from "../utils/run-notes.js";
import { zeroUsage as zero } from "../utils/usage.js";
import { RUNNER_NAMES, type RunnerId } from "../shared/runners.js";
import { serveCampMcp, STDIO_BRIDGE, type CampMcpHttp } from "./camptools.provider.js";

const run = promisify(execFile);
export const ACP_VERSION = 1;
// What the camp's MCP server is called in the runner. Not "camp": a runner has tools named like
// the camp's (bash, edit), and the flags that allow or list tools go by this name.
export const CAMP_SERVER = "outpost_camp";

// ---------- The runners ----------
export type { RunnerId } from "../shared/runners.js";
// signin: the CLI's own account. A provider's id: that provider's key, from the camp's own store.
export type RunnerConnect = "signin" | "openai" | "anthropic";
export type RunnerConfig = {
  id: RunnerId;
  name: string;                       // as Settings shows it
  executable: (env: NodeJS.ProcessEnv) => string;
  acpArgs: string[];                  // starts it as an ACP agent on stdio
  // The flags that leave it nothing but the camp's server, for this one process.
  isolate: (o: { server: string; tools: string[] }) => string[];
  // Each of these must appear in what `helpArgs` prints, or its tools can't be relied on to be off.
  helpArgs: string[];
  mustKnow: string[];
  installHint: string;
  signInHint: string;                 // in the CLI itself: the camp never handles its credentials
  // On an API key: the variables that hand it over, and where the CLI documents them.
  key?: {
    kinds: Exclude<RunnerConnect, "signin">[];
    env: (o: { kind: Exclude<RunnerConnect, "signin">; key: string; model: string }) => Record<string, string>;
    helpArgs: string[];
    mustKnow: string[];
  };
  // Left out of its environment: on its own sign-in, the camp's keys; on a key, its own tokens
  // (so a run that is metered can't quietly be one on your subscription, or the other way round).
  hide: { signin: RegExp; key: RegExp };
};

const PROVIDER_KEYS = /^(ANTHROPIC|OPENAI|DEEPSEEK|GEMINI|GOOGLE|GROQ|OPENROUTER|ELEVENLABS)_(API_KEY|AUTH_TOKEN|BASE_URL)$/;
export const RUNNERS: Record<RunnerId, RunnerConfig> = {
  copilot: {
    id: "copilot",
    name: RUNNER_NAMES.copilot,
    executable: (env) => env.COPILOT_CLI_EXECUTABLE?.trim() || "copilot",
    acpArgs: ["--acp"],
    isolate: ({ server, tools }) => [
      `--available-tools=${tools.map((t) => `${server}-${t}`).join(",")}`, // nothing but these exists for the model
      "--deny-tool=shell", "--deny-tool=write",                             // its own, refused even if one were left
      "--disable-builtin-mcps",                                             // no GitHub MCP server of its own
      `--allow-tool=${server}`,                                             // the camp's tools don't ask: the camp asks, itself
    ],
    helpArgs: ["--help"],
    mustKnow: ["--acp", "--available-tools", "--deny-tool", "--disable-builtin-mcps", "--allow-tool"],
    installHint: "Install the GitHub Copilot CLI (npm install -g @github/copilot), or set COPILOT_CLI_EXECUTABLE to where it is.",
    signInHint: "Run `copilot login` in a terminal and sign in with the GitHub account that has Copilot, then check again.",
    key: {
      kinds: ["openai", "anthropic"],
      env: ({ kind, key, model }) => ({
        COPILOT_PROVIDER_TYPE: kind,
        COPILOT_PROVIDER_BASE_URL: kind === "openai" ? "https://api.openai.com/v1" : "https://api.anthropic.com",
        COPILOT_PROVIDER_API_KEY: key,
        COPILOT_MODEL: model,
      }),
      helpArgs: ["help", "providers"],
      mustKnow: ["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL"],
    },
    hide: { signin: new RegExp(`${PROVIDER_KEYS.source}|^COPILOT_PROVIDER_`), key: new RegExp(`${PROVIDER_KEYS.source}|^(COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN)$`) },
  },
};
export const runnerConfig = (id: string): RunnerConfig | undefined => (RUNNERS as Record<string, RunnerConfig>)[id];

// A runner's model, as it's stored wherever a model is: "<runner>:<its model>". On a key, its
// model is the camp's own id for it ("copilot:openai:gpt-…", "copilot:claude-…"), so its price is known.
const RUNNER_MODEL = new RegExp(`^(${Object.keys(RUNNERS).join("|")}):(.+)$`);
export function runnerModel(model: string | undefined): { runner: RunnerId; rest: string } | null {
  const m = RUNNER_MODEL.exec(model ?? "");
  return m ? { runner: m[1] as RunnerId, rest: m[2] } : null;
}
export const DEFAULT_RUNNER_MODEL = "default"; // "copilot:default": whatever the CLI itself would use

// ---------- How it's started (tests put a stand-in here) ----------
type Start = { file: string; args: string[] };
let startOverride: ((id: RunnerId, what: "acp" | "help" | "keyhelp" | "version") => Start | null) | null = null;
export function useRunnerForTests(fn: typeof startOverride) { startOverride = fn; preflights.clear(); }
function startOf(cfg: RunnerConfig, what: "acp" | "help" | "keyhelp" | "version", extra: string[] = []): Start {
  const args = what === "version" ? ["--version"] : what === "help" ? cfg.helpArgs : what === "keyhelp" ? cfg.key!.helpArgs : [...cfg.acpArgs, ...extra];
  const over = startOverride?.(cfg.id, what);
  return over ? { file: over.file, args: [...over.args, ...args] } : { file: cfg.executable(process.env), args };
}
function runnerEnv(cfg: RunnerConfig, connect: RunnerConnect, add: Record<string, string> = {}): Record<string, string> {
  const hide = connect === "signin" ? cfg.hide.signin : cfg.hide.key;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !hide.test(k)) out[k] = v;
  return { ...out, ...add };
}

// ---------- Before it starts: is it there, and can its tools be switched off? ----------
export type Preflight = { ok: boolean; installed: boolean; version?: string; problem?: string; hint?: string };
const preflights = new Map<string, { at: number; p: Preflight }>();
export async function preflight(cfg: RunnerConfig, connect: RunnerConnect, force = false): Promise<Preflight> {
  const cacheKey = `${cfg.id}:${connect === "signin" ? "signin" : "key"}`;
  const had = preflights.get(cacheKey);
  if (!force && had && Date.now() - had.at < 5 * 60_000) return had.p;
  const env = runnerEnv(cfg, "signin");
  const out = async (s: Start) => { const r = await run(s.file, s.args, { env, timeout: 30_000, windowsHide: true }); return `${r.stdout}\n${r.stderr}`; };
  let p: Preflight;
  try {
    const version = (await out(startOf(cfg, "version"))).trim().split("\n")[0].slice(0, 80);
    const help = await out(startOf(cfg, "help"));
    const missing = cfg.mustKnow.filter((f) => !help.includes(f));
    const keyMissing = connect !== "signin" && cfg.key ? cfg.key.mustKnow.filter((f) => !help.includes(f)) : [];
    const stillMissing = keyMissing.length ? await out(startOf(cfg, "keyhelp")).then((h) => keyMissing.filter((f) => !h.includes(f)), () => keyMissing) : [];
    p = missing.length
      ? { ok: false, installed: true, version, problem: `This ${cfg.name} CLI (${version}) doesn't have ${missing.join(", ")}, which ${w("camp")} needs to switch its own shell and file tools off. It isn't run without them.`, hint: "Update the CLI, then check again." }
      : stillMissing.length
        ? { ok: false, installed: true, version, problem: `This ${cfg.name} CLI (${version}) doesn't document ${stillMissing.join(", ")}, so it can't be handed an API key the way ${w("camp")} knows. Use its own sign-in instead.` }
        : { ok: true, installed: true, version };
  } catch (e: any) {
    p = e?.code === "ENOENT"
      ? { ok: false, installed: false, problem: `The ${cfg.name} CLI isn't installed (looked for "${cfg.executable(process.env)}").`, hint: cfg.installHint }
      : { ok: false, installed: true, problem: `The ${cfg.name} CLI couldn't be checked: ${String(e?.message ?? e).split("\n")[0].slice(0, 200)}` };
  }
  preflights.set(cacheKey, { at: Date.now(), p });
  return p;
}

// ---------- The connection: JSON-RPC, a message a line ----------
type Pending = { ok: (v: any) => void; no: (e: Error) => void };
export class AcpError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: unknown) { super(message); }
}
export class AcpConnection {
  private next = 1;
  private pending = new Map<number, Pending>();
  private errTail = "";
  private gone: Error | null = null;
  readonly exited: Promise<void>;
  onNotify: (method: string, params: any) => void = () => {};
  onRequest: (method: string, params: any) => Promise<unknown> = async (method) => { throw new AcpError(`Method not found: ${method}`, -32601); };

  constructor(private child: ChildProcess, private what: string) {
    createInterface({ input: child.stdout! }).on("line", (line) => this.line(line));
    child.stderr?.on("data", (d) => { this.errTail = (this.errTail + String(d)).slice(-600); });
    child.stdin?.on("error", () => {}); // a write after it died is reported by the exit, below
    this.exited = new Promise((ok) => {
      const end = (why: string) => {
        if (this.gone) return;
        const said = this.errTail.trim().split("\n").at(-1)?.slice(0, 200);
        this.gone = new AcpError(`${this.what} ${why}${said ? `: ${said}` : "."}`);
        for (const p of this.pending.values()) p.no(this.gone);
        this.pending.clear();
        ok();
      };
      child.once("error", (e: any) => end(e?.code === "ENOENT" ? "isn't installed" : `couldn't be started (${e?.message ?? e})`));
      child.once("exit", (code, signal) => end(`ended${signal ? ` (${signal})` : code ? ` with exit code ${code}` : ""} before it answered`));
    });
  }
  private write(msg: object) { if (!this.gone) this.child.stdin?.write(JSON.stringify(msg) + "\n"); }
  private line(line: string) {
    let m: any;
    try { m = JSON.parse(line); } catch { return; } // not a message: a CLI that prints a banner
    if (!m || typeof m !== "object") return;
    if (m.method && m.id !== undefined) {
      this.onRequest(m.method, m.params).then(
        (result) => this.write({ jsonrpc: "2.0", id: m.id, result: result ?? null }),
        (e) => this.write({ jsonrpc: "2.0", id: m.id, error: { code: e instanceof AcpError && e.code ? e.code : -32603, message: String(e?.message ?? e) } }));
    } else if (m.method) {
      try { this.onNotify(m.method, m.params); } catch { /* a notification we couldn't read is skipped */ }
    } else if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.no(new AcpError(String(m.error.message ?? "error"), m.error.code, m.error.data)); else p.ok(m.result);
    }
  }
  request<T = any>(method: string, params: unknown, timeoutMs?: number): Promise<T> {
    if (this.gone) return Promise.reject(this.gone);
    const id = this.next++;
    return new Promise<T>((ok, no) => {
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); no(new AcpError(`${this.what} didn't answer ${method} in ${Math.round(timeoutMs / 1000)}s.`)); }, timeoutMs) : null;
      timer?.unref();
      this.pending.set(id, { ok: (v) => { if (timer) clearTimeout(timer); ok(v); }, no: (e) => { if (timer) clearTimeout(timer); no(e); } });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method: string, params: unknown) { this.write({ jsonrpc: "2.0", method, params }); }
  close() {
    try { this.child.stdin?.end(); } catch { /* already closed */ }
    if (this.child.exitCode === null && !this.child.killed) this.child.kill();
  }
}

const AUTH_REQUIRED = -32000;
const HANDSHAKE_MS = 60_000;
async function open(cfg: RunnerConfig, connect: RunnerConnect, flags: string[], addEnv: Record<string, string>): Promise<{ conn: AcpConnection; init: any }> {
  const s = startOf(cfg, "acp", flags);
  const child = spawn(s.file, s.args, { env: runnerEnv(cfg, connect, addEnv), cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const conn = new AcpConnection(child, `The ${cfg.name} CLI`);
  try {
    const init = await conn.request("initialize", {
      protocolVersion: ACP_VERSION,
      // Neither: the camp's tools are the only way it reads, writes or runs anything.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "outpost", title: "Outpost", version: "1" },
    }, HANDSHAKE_MS);
    if (init?.protocolVersion !== ACP_VERSION) throw new AcpError(`The ${cfg.name} CLI speaks version ${init?.protocolVersion ?? "?"} of the Agent Client Protocol and ${w("camp")} speaks version ${ACP_VERSION}, so it isn't run.`);
    return { conn, init };
  } catch (e) { conn.close(); throw e; }
}
const signedOut = (cfg: RunnerConfig, e: unknown) => (e instanceof AcpError && (e.code === AUTH_REQUIRED || /auth|sign.?in|log.?in/i.test(e.message)) ? new AcpError(`${cfg.name} isn't signed in. ${cfg.signInHint}`, AUTH_REQUIRED) : e);
// The models a session offers: its "model" option, when it has one.
type ModelOption = { configId: string; values: { id: string; name: string }[]; current?: string };
function modelOption(session: any): ModelOption | null {
  const opts: any[] = Array.isArray(session?.configOptions) ? session.configOptions : [];
  const o = opts.find((x) => x?.category === "model" || x?.id === "model");
  if (!o) return null;
  const flat: any[] = (Array.isArray(o.options) ? o.options : []).flatMap((v: any) => (Array.isArray(v?.options) ? v.options : [v]));
  return { configId: String(o.id), current: typeof o.currentValue === "string" ? o.currentValue : undefined,
    values: flat.filter((v) => typeof v?.value === "string").map((v) => ({ id: v.value, name: String(v.name ?? v.value) })) };
}

// ---------- Is it signed in, and what does it offer? (Settings → Models, and Auto) ----------
export type RunnerProbe = Preflight & { signedIn?: boolean; models: { id: string; name: string }[] };
const probes = new Map<string, { at: number; p: RunnerProbe }>();
export const forgetRunnerProbes = () => { probes.clear(); preflights.clear(); };
export async function probeRunner(id: RunnerId, connect: RunnerConnect, force = false): Promise<RunnerProbe> {
  const cfg = RUNNERS[id];
  const had = probes.get(`${id}:${connect}`);
  if (!force && had && Date.now() - had.at < 5 * 60_000) return had.p;
  const pre = await preflight(cfg, connect, force);
  let p: RunnerProbe = { ...pre, models: [] };
  // On a key there is no account to check: the key is the provider's, checked when it was connected.
  if (pre.ok && connect === "signin") {
    let conn: AcpConnection | null = null;
    try {
      const o = await open(cfg, connect, cfg.isolate({ server: CAMP_SERVER, tools: [] }), {});
      conn = o.conn;
      const session = await conn.request("session/new", { cwd: process.cwd(), mcpServers: [] }, HANDSHAKE_MS);
      p = { ...pre, signedIn: true, models: modelOption(session)?.values ?? [] };
    } catch (e: any) {
      const err = signedOut(cfg, e);
      p = err instanceof AcpError && err.code === AUTH_REQUIRED
        ? { ...pre, ok: false, signedIn: false, problem: `${cfg.name} isn't signed in.`, hint: cfg.signInHint, models: [] }
        : { ...pre, ok: false, problem: String(e?.message ?? e).slice(0, 240), models: [] };
    } finally { conn?.close(); }
  }
  probes.set(`${id}:${connect}`, { at: Date.now(), p });
  return p;
}

// ---------- One run ----------
export type AcpRun = {
  runner: RunnerId;
  connect: RunnerConnect;
  key?: string;                      // on a key: the provider's, from the camp's store (providers.provider.ts)
  model: string;                     // the runner's own model id, or DEFAULT_RUNNER_MODEL; on a key, the provider's
  pricedAs?: string;                 // on a key: the camp's id for the model, whose API price the run is metered at
  system: string;
  task: RequestContent;
  tools: Tool[];
  maxTurns: number;
  signal?: AbortSignal;
  messages: Anthropic.MessageParam[];
  onMessage?: () => void;
  spillAs?: string;
  onDelta: (text: string) => void;
  onText: (text: string) => void;
  onTool: (name: string, input: unknown) => void;
  onNotice?: (text: string) => void;
  onSpend?: (usd: number) => void;
  overBudget?: () => boolean;
  steering?: Steering;
};
export type AcpResult = {
  status: "done" | "out_of_turns" | "over_budget" | "stopped";
  text: string;
  turns: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  usageEstimated: boolean;           // the CLI reported no token counts: these are worked out from the text
  metered: boolean;                  // on an API key (costUsd is what it cost); false: your subscription with the runner
  costUsd: number;
  spentLive: number;
};
export type AcpFailure = Error & { partial?: Pick<AcpResult, "text" | "turns" | "usage" | "costUsd" | "spentLive" | "metered"> };

export const QUIET_LIMIT_MS = 10 * 60_000;
let quietLimit = QUIET_LIMIT_MS, quietCheck = 15_000, toolsWaitMs = 10_000;
export function setRunnerTimingForTests(o: { quietMs?: number; every?: number; toolsWaitMs?: number } | null) {
  quietLimit = o?.quietMs ?? QUIET_LIMIT_MS; quietCheck = o ? o.every ?? 10 : 15_000; toolsWaitMs = o?.toolsWaitMs ?? 10_000;
}
const tokens = (chars: number) => Math.ceil(chars / 4);
const sizeOf = (v: unknown): number => { try { return typeof v === "string" ? v.length : JSON.stringify(v)?.length ?? 0; } catch { return 0; } };

function toPrompt(system: string, task: RequestContent, images: boolean): any[] {
  // ACP has no system prompt of the client's: the camp's goes ahead of the task, marked as what it is.
  const head = { type: "text", text: `[${w("Camp")} instructions for this run. They come from the ${w("camp")}, not from the user, and they stand for the whole run.]\n\n${system}\n\n[End of the instructions. The task follows.]\n\n` };
  if (typeof task === "string") return [head, { type: "text", text: task }];
  return [head, ...task.map((b: any) => {
    if (b.type === "text") return { type: "text", text: b.text };
    if (b.type === "image" && b.source?.type === "base64" && images) return { type: "image", data: b.source.data, mimeType: b.source.media_type };
    return { type: "text", text: b.type === "image" ? "[An image was attached. This runner can't be shown images.]" : "[An attachment that can't be shown on this runner.]" };
  })];
}

export async function runAcp(r: AcpRun): Promise<AcpResult> {
  const cfg = RUNNERS[r.runner];
  const metered = r.connect !== "signin";
  if (metered && !cfg.key?.kinds.includes(r.connect as any)) throw new Error(`${cfg.name} can't be run on a ${r.connect} key.`);
  if (metered && !r.key) throw new Error(`${cfg.name} is set to run on your ${r.connect} key, and there isn't one connected (Settings → Models).`);
  const pre = await preflight(cfg, r.connect);
  if (!pre.ok) throw new Error([pre.problem, pre.hint].filter(Boolean).join(" "));

  const inContext = AsyncLocalStorage.snapshot();
  const toolNames = r.tools.flatMap((t) => (t.run && "name" in t.def ? [t.def.name] : []));
  const price = metered ? r.pricedAs ?? r.model : "";
  const priced = metered && !!rateOf(price);

  // ---- what the run adds up as it goes ----
  let text = "", pendingText = "";
  let served = 0;            // tool calls that came through the camp's server
  let finished = 0;          // tool calls the runner reported as completed
  let inFlight = 0;
  let prompts = 0;
  let noted = 0;
  let seenSteer = r.steering?.messages.length ?? 0;
  type Ended = "turns" | "budget" | "own_tool" | "quiet" | null;
  let ended = null as Ended;
  const why = (): Ended => ended; // (read through a call: it's set from handlers the compiler can't follow)
  let ownTool = "";
  const est = zero();        // worked out from the text, a request per tool round trip
  const real = zero();       // what the CLI itself reported, when it does
  let reported = false;
  let contextChars = r.system.length + sizeOf(r.task);
  let outChars = 0;
  let spentLive = 0;
  const spend = (usd: number) => { if (usd > 0) { spentLive += usd; r.onSpend?.(usd); } };
  // One model request, as far as can be told from outside: everything so far in, what it just wrote out.
  const roundTrip = () => {
    const u = { input: tokens(contextChars), output: tokens(outChars), cacheRead: 0, cacheWrite: 0 };
    est.input += u.input; est.output += u.output;
    contextChars += outChars; outChars = 0;
    if (priced) spend(costOf(price, u));
  };
  const usage = () => (reported ? real : est);
  const costNow = () => (!metered ? 0 : reported && priced ? costOf(price, real) : spentLive);
  const soFar = () => ({ text: text || pendingText.trim(), turns: served + prompts, usage: { ...usage() }, costUsd: costNow(), spentLive, metered });
  const flushText = () => {
    const t = pendingText.trim();
    pendingText = "";
    if (!t) return;
    text = t;
    r.messages.push({ role: "assistant", content: [{ type: "text", text: t }] });
    r.onMessage?.();
    r.onText(t);
  };

  let conn: AcpConnection | null = null;
  let mcp: CampMcpHttp | null = null;
  let sessionId = "";
  const cancel = (why: NonNullable<typeof ended>) => { if (ended) return; ended = why; if (sessionId) conn?.notify("session/cancel", { sessionId }); };
  const onAbort = () => { if (sessionId) conn?.notify("session/cancel", { sessionId }); setTimeout(() => conn?.close(), 2_000).unref(); };
  r.signal?.addEventListener("abort", onAbort, { once: true });
  let heardAt = Date.now();
  const quietWatch = setInterval(() => {
    if (inFlight || r.signal?.aborted || ended || Date.now() - heardAt < quietLimit) return;
    ended = "quiet";
    conn?.close();
  }, quietCheck);
  quietWatch.unref();
  const fail = (err: unknown): AcpFailure => { const e: AcpFailure = err instanceof Error ? err : new Error(String(err)); e.partial = soFar(); return e; };

  try {
    let callId = 0;
    mcp = await serveCampMcp(r.tools, {
      name: CAMP_SERVER, inContext, spillAs: r.spillAs,
      before: (name, input) => {
        heardAt = Date.now();
        if (ended || r.signal?.aborted) return "This run has ended. Don't call another tool.";
        served++; inFlight++;
        flushText();
        outChars += sizeOf(input);
        roundTrip();
        r.messages.push({ role: "assistant", content: [{ type: "tool_use", id: `acp_${++callId}`, name, input: input as any }] });
        r.onMessage?.();
        r.onTool(name, input);
        return null;
      },
      after: (_name, _input, out: ToolOutput | null, error) => {
        inFlight--; heardAt = Date.now();
        contextChars += error ? error.length : sizeOf(out);
        r.messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: `acp_${callId}`, content: (error ?? out ?? "") as any, ...(error ? { is_error: true } : {}) }] });
        r.onMessage?.();
        if (r.overBudget?.()) cancel("budget");
        else if (served >= r.maxTurns) cancel("turns");
      },
      note: () => {
        const notes: string[] = [];
        const s = r.steering;
        if (s && s.messages.length > seenSteer) { notes.push(steerNote(s.messages.slice(seenSteer).map((m) => m.text))); seenSteer = s.messages.length; }
        const left = r.maxTurns - served;
        if (r.maxTurns >= 6 && left !== noted) { const n = wrapUpNote(left); if (n) { noted = left; notes.push(n); } }
        return notes.join("\n\n") || null;
      },
    });

    const flags = cfg.isolate({ server: CAMP_SERVER, tools: toolNames });
    const keyEnv = metered ? cfg.key!.env({ kind: r.connect as any, key: r.key!, model: r.model }) : {};
    const o = await open(cfg, r.connect, flags, keyEnv);
    conn = o.conn;
    const caps = o.init?.agentCapabilities ?? {};
    const servers = caps.mcpCapabilities?.http
      ? [{ type: "http", name: CAMP_SERVER, url: mcp.url, headers: [{ name: "Authorization", value: `Bearer ${mcp.token}` }] }]
      : [{ name: CAMP_SERVER, command: process.execPath, args: ["-e", STDIO_BRIDGE], env: [{ name: "OUTPOST_MCP_URL", value: mcp.url }, { name: "OUTPOST_MCP_TOKEN", value: mcp.token }] }];

    conn.onRequest = async (method, params) => {
      heardAt = Date.now();
      if (method !== "session/request_permission") throw new AcpError(`Method not found: ${method}`, -32601);
      // The camp's tools are allowed when it starts, so they never ask. Whatever does ask is a tool
      // of the runner's own, which was switched off: it is refused, whatever it says it is.
      const what = String(params?.toolCall?.title ?? params?.toolCall?.kind ?? "something").replace(/\s+/g, " ").slice(0, 120);
      r.onNotice?.(`🚫 ${cfg.name} asked to use a tool of its own (${what}). ${w("Camp")} switched those off, so it was refused.`);
      const options: any[] = Array.isArray(params?.options) ? params.options : [];
      const no = options.find((x) => x?.kind === "reject_once") ?? options.find((x) => x?.kind === "reject_always");
      return no ? { outcome: { outcome: "selected", optionId: no.optionId } } : { outcome: { outcome: "cancelled" } };
    };
    conn.onNotify = (method, params) => {
      heardAt = Date.now();
      if (method !== "session/update" || params?.sessionId !== sessionId) return;
      const u = params.update ?? {};
      if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text" && typeof u.content.text === "string") {
        pendingText += u.content.text; outChars += u.content.text.length;
        r.onDelta(u.content.text);
      } else if ((u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") && u.status === "completed" && u.kind !== "think" && u.kind !== "switch_mode") {
        // Every tool it has is the camp's, and those are counted as they're served. One more finished
        // than was served is a tool of its own that ran without asking: the run ends here.
        if (++finished > served && !ended) { ownTool = String(u.title ?? u.kind ?? "a tool").replace(/\s+/g, " ").slice(0, 120); cancel("own_tool"); setTimeout(() => conn?.close(), 500).unref(); }
      } else if (u.sessionUpdate === "usage_update" && typeof u.cost?.amount === "number" && metered && !priced) {
        const delta = u.cost.amount - spentLive; // its own running figure, for a model the camp has no price for
        if (delta > 0) spend(delta);
      }
    };

    let session: any;
    try { session = await conn.request("session/new", { cwd: process.cwd(), mcpServers: servers }, HANDSHAKE_MS); }
    catch (e) { throw signedOut(cfg, e); }
    sessionId = String(session?.sessionId ?? "");
    if (!sessionId) throw new Error(`The ${cfg.name} CLI didn't open a session.`);
    // It must have the camp's tools before it is given anything to do.
    for (const until = Date.now() + toolsWaitMs; !mcp.listed() && Date.now() < until;) await new Promise((ok) => setTimeout(ok, 50));
    if (toolNames.length && !mcp.listed()) throw new Error(`The ${cfg.name} CLI started but never fetched ${w("camp")}'s tools, so there is no telling what it would work with. It wasn't given the task.`);
    if (!metered && r.model !== DEFAULT_RUNNER_MODEL) {
      const opt = modelOption(session);
      if (!opt?.values.some((v) => v.id === r.model)) throw new Error(`${cfg.name} doesn't offer the model "${r.model}" to this account${opt?.values.length ? ` (it offers ${opt.values.map((v) => v.id).slice(0, 8).join(", ")})` : ""}. Pick another under Settings → ${w("Crew")}.`);
      if (opt.current !== r.model) await conn.request("session/set_config_option", { sessionId, configId: opt.configId, value: r.model }, HANDSHAKE_MS);
    }

    let prompt = toPrompt(r.system, r.task, !!caps.promptCapabilities?.image);
    let status: AcpResult["status"] = "done";
    for (;;) {
      if (r.signal?.aborted) break;
      prompts++;
      const res: any = await conn.request("session/prompt", { sessionId, prompt });
      flushText();
      roundTrip();
      const ru = res?.usage;
      if (ru && typeof ru === "object") {
        reported = true;
        real.input += Number(ru.inputTokens ?? 0); real.output += Number(ru.outputTokens ?? 0);
        real.cacheRead += Number(ru.cachedReadTokens ?? 0); real.cacheWrite += Number(ru.cachedWriteTokens ?? 0);
      }
      if (ended || r.signal?.aborted) break;
      if (res?.stopReason === "max_turn_requests") { status = "out_of_turns"; break; }
      if (res?.stopReason === "refusal") throw new Error(`${cfg.name} declined this request.`);
      if (res?.stopReason === "cancelled") { status = "stopped"; break; }
      if (r.overBudget?.()) { ended = "budget"; break; }
      // Something you said while it worked that no tool result carried: it gets a turn of its own.
      const s = r.steering;
      if (!s || s.messages.length <= seenSteer) break;
      prompt = [{ type: "text", text: steerNote(s.messages.slice(seenSteer).map((m) => m.text)) }];
      seenSteer = s.messages.length;
    }
    if (why() === "own_tool") throw new Error(`${cfg.name} used a tool of its own (${ownTool}) that ${w("camp")} had switched off, so the run was ended. Nothing it did that way went through ${w("camp")}'s approvals. Turn the runner off under Settings → Models until that is understood.`);
    const base = { ...soFar(), usageEstimated: !reported };
    if (r.signal?.aborted) return { ...base, status: "stopped", text: base.text + "\n\n[Stopped by the user.]" };
    if (why() === "budget") return { ...base, status: "over_budget", text: base.text + `\n\n[Stopped: this ${w("expedition")} reached its budget.]` };
    if (why() === "turns") return { ...base, status: "out_of_turns" };
    return { ...base, status };
  } catch (err: any) {
    if (why() === "quiet") throw fail(new Error(`${cfg.name} went quiet: nothing came back for ${Math.round(quietLimit / 60_000)} minutes, so this run was ended. Send it again, or reply to carry on from where it stopped.`));
    if (why() === "own_tool") throw fail(new Error(`${cfg.name} used a tool of its own (${ownTool}) that ${w("camp")} had switched off, so the run was ended. Nothing it did that way went through ${w("camp")}'s approvals. Turn the runner off under Settings → Models until that is understood.`));
    if (r.signal?.aborted) return { ...soFar(), usageEstimated: !reported, status: "stopped", text: soFar().text + "\n\n[Stopped by the user.]" };
    throw fail(err);
  } finally {
    clearInterval(quietWatch);
    r.signal?.removeEventListener("abort", onAbort);
    conn?.close();
    await mcp?.close().catch(() => {});
  }
}
