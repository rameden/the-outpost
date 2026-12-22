import { legacyOnly } from "../services/chatgpt/scope.service.js";
// Runners: other companies' coding CLIs, run as a subprocess over the Agent Client Protocol (ACP:
// JSON-RPC, one message a line, over the CLI's stdin and stdout). GitHub Copilot is one; Google's
// Antigravity is set up ahead and kept hidden (below). A runner is a few lines of configuration
// (RUNNERS, below); everything else in this file is the same for any of them.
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
//     flag, so anything that asks is a tool of its own), and a tool call it reports as completed
//     that the camp's server didn't answer ends the run at once.
// And on "Check again" (Settings → Models) the whole arrangement is tried with one harmless tool
// (selfTest, below), since a flag named in the help says nothing of what the flag does.
// Only a runner whose own tools can be switched off for one process belongs here. One that can
// only be asked to ask permission can't be held to the camp's approvals, and isn't offered.
//
// Two ways to connect, where the CLI has both: its own sign-in (your subscription with that
// company: no dollar cost here, and the camp never sees its credentials), or an API key the camp
// already holds (Settings → Models), passed in that one process's environment and nowhere else,
// and metered at the key's API prices.

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { leash } from "../utils/leash.js";
import { readLines } from "../utils/lines.js";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Tool, ToolOutput } from "../tools/tools.tool.js";
import type { RequestContent } from "../services/run/attachments.service.js";
import type { CliFailure, CliResult, CliRun, CliUsage } from "./clirun.provider.js";
import { costOf, counted, plainCostOf, priceKnown, SET_PRICE } from "../services/run/costs.service.js";
import { pairing, type CampAnswer, type Verdict } from "./pairing.provider.js";
import { SETTINGS_PATH, runnerSettings, setRunnerSettings } from "../services/outposts/settings.service.js";
import { changingFile } from "../utils/atomic.js";
import { w } from "../services/crew/words.service.js";
import { steerNote, wrapUpNote } from "../utils/run-notes.js";
import { currentLedger, listener, steerChanges } from "../services/run/context.service.js";
import { zeroUsage as zero } from "../utils/usage.js";
import { RUNNER_NAMES, type RunnerId } from "../shared/runners.js";
import { serveCampMcp, STDIO_BRIDGE, type CampCall, type CampMcpHttp } from "./camptools.provider.js";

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
  // What to do when its help leaves one of those out (default: update the CLI).
  missingHint?: string;
  // How the CLI names one of the camp's tools to its model, and what in the start flags lets the
  // camp's tools through without asking: both only for what the check says (selfTest).
  toolName: (server: string, tool: string) => string;
  allows: (server: string) => string;
  // Anything more `session/new` takes from this CLI, under `_meta`.
  sessionMeta?: (server: string) => Record<string, unknown>;
  // Hidden: not listed, offered, switched on or run. For a runner set up ahead of the CLI it waits on.
  hidden?: (env: NodeJS.ProcessEnv) => boolean;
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
    toolName: (server, tool) => `${server}-${tool}`,
    allows: (server) => `the flag that allows it (--allow-tool=${server})`,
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
  // Google's Antigravity CLI (`agy acp`), set up ahead of what it still lacks, and hidden unless
  // CAMP_ANTIGRAVITY_RUNNER=1. Its tools can't be switched off for one process yet: `agy acp` takes
  // no --settings (Google's tracker, issue 1929), and its permission rules are otherwise read from
  // the user's own settings.json. So the help check refuses it until `agy acp --help` names
  // --settings, and even then it isn't run until "Check again" has passed on a real install.
  // Everything agy-specific below is from Google's docs and changelog, not from a running CLI:
  // the settings' shape, the rule syntax (a rule agy can't parse is ignored without a word), and
  // the `_meta` that asks for the camp's tools by name rather than behind one `call_mcp_tool`.
  antigravity: {
    id: "antigravity",
    name: RUNNER_NAMES.antigravity,
    executable: (env) => env.ANTIGRAVITY_CLI_EXECUTABLE?.trim() || "agy",
    acpArgs: ["acp"],
    isolate: ({ server }) => ["--settings", JSON.stringify(antigravitySettings(server)), "--sandbox"],
    helpArgs: ["acp", "--help"],
    mustKnow: ["--settings", "--sandbox"],
    missingHint: "Google hasn't added per-run settings to `agy acp` yet, so its own tools can't be switched off for one run. Update the CLI once it has, then check again.",
    toolName: (server, tool) => `mcp_${server}_${tool}`,
    allows: (server) => `the rule that allows it (mcp(${server}/*))`,
    sessionMeta: (server) => ({ antigravity: { eagerMcpServers: [server] } }),
    hidden: (env) => env.CAMP_ANTIGRAVITY_RUNNER !== "1",
    installHint: "Install Google's Antigravity CLI (agy) from its quickstart page, or set ANTIGRAVITY_CLI_EXECUTABLE to where it is.",
    signInHint: "Run `agy` in a terminal and sign in with your Google account (or `agy acp --login`), then check again.",
    // Its own sign-in only for now: a Gemini key could come later. Google Cloud's credentials stay
    // out too, so a run on the plan can't quietly become one billed to a Cloud project.
    hide: {
      signin: new RegExp(`${PROVIDER_KEYS.source}|^(AGY_ADC_AUTH|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|GOOGLE_GENAI_USE_VERTEXAI)$`),
      key: new RegExp(`${PROVIDER_KEYS.source}|^(AGY_ADC_AUTH|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|GOOGLE_GENAI_USE_VERTEXAI)$`),
    },
  },
};
// The settings `agy acp` would be started with: nothing of its own that touches the machine or the
// web (deny wins over allow in agy, and holds in every mode), the camp's tools allowed so they never
// ask, and edits never approved by itself. Built-ins no rule names (web search, subagents, a
// browser) aren't reached by these; the run-time pairing and "Check again" are what watch for them.
export const antigravitySettings = (server: string) => ({
  agentMode: "default",
  toolPermission: "request-review",
  permissions: {
    allow: [`mcp(${server}/*)`],
    deny: ["command(*)", "write_file(*)", "read_file(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "unsandboxed(*)"],
  },
});
export const runnerHidden = (id: string): boolean => !!(RUNNERS as Record<string, RunnerConfig>)[id]?.hidden?.(process.env);
// A runner that isn't hidden, by its id; undefined for any other id.
export const runnerConfig = (id: string): RunnerConfig | undefined => (Object.hasOwn(RUNNERS, id) && !runnerHidden(id) ? (RUNNERS as Record<string, RunnerConfig>)[id] : undefined);
// The runners there are to list, offer and run: every one but the hidden.
export const shownRunners = (): RunnerId[] => (Object.keys(RUNNERS) as RunnerId[]).filter((id) => !runnerHidden(id));

// A runner's model, as it's stored wherever a model is: "<runner>:<its model>". On a key, its
// model is the camp's own id for it ("copilot:openai:gpt-…", "copilot:claude-…"), so its price is known.
const RUNNER_MODEL = new RegExp(`^(${Object.keys(RUNNERS).join("|")}):(.+)$`);
export function runnerModel(model: string | undefined): { runner: RunnerId; rest: string } | null {
  const m = RUNNER_MODEL.exec(model ?? "");
  return m ? { runner: m[1] as RunnerId, rest: m[2] } : null;
}
export const DEFAULT_RUNNER_MODEL = "default"; // "copilot:default": whatever the CLI itself would use

// ---------- How it's started (tests put a stand-in here) ----------
export type Start = { file: string; args: string[] };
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

// ---------- What a look at the CLI found, kept a while ----------
// A look at the CLI (its version and help, or a session to see who is signed in) takes seconds,
// and minutes when the CLI hangs. So one look is shared by everyone who asks while it is under
// way, and what it found is kept for five minutes. stale: once that is older, whoever asks is
// given it straight away while one new look goes on behind them (the model pickers, which
// shouldn't wait on a CLI). Without stale, the new look is what's waited for (a run about to start).
type Kept<T> = { at: number; value?: T; pending?: Promise<T> };
let keepMs = 5 * 60_000;
function kept<T>(map: Map<string, Kept<T>>, key: string, how: { force?: boolean; stale?: boolean }, look: () => Promise<T>): Promise<T> {
  const had = map.get(key);
  if (!how.force) {
    if (had?.value !== undefined && Date.now() - had.at < keepMs) return Promise.resolve(had.value);
    if (had?.pending) return how.stale && had.value !== undefined ? Promise.resolve(had.value) : had.pending;
  }
  // (Forgotten or looked at again meanwhile: what this look finds is no longer the one to keep.)
  const entry: Kept<T> = { at: had?.at ?? 0, value: had?.value };
  const pending = look().then(
    (value) => { if (map.get(key) === entry) { entry.value = value; entry.at = Date.now(); entry.pending = undefined; } return value; },
    (e) => { if (map.get(key) === entry) entry.pending = undefined; throw e; });
  pending.catch(() => { /* whoever waited on it hears */ });
  entry.pending = pending;
  map.set(key, entry);
  return how.stale && !how.force && entry.value !== undefined ? Promise.resolve(entry.value) : pending;
}

// ---------- Before it starts: is it there, and can its tools be switched off? ----------
export type Preflight = { ok: boolean; installed: boolean; version?: string; problem?: string; hint?: string };
const preflights = new Map<string, Kept<Preflight>>();
export function preflight(cfg: RunnerConfig, connect: RunnerConnect, force = false): Promise<Preflight> {
  legacyOnly();
  return kept(preflights, `${cfg.id}:${connect === "signin" ? "signin" : "key"}`, { force }, () => lookAtCli(cfg, connect));
}
async function lookAtCli(cfg: RunnerConfig, connect: RunnerConnect): Promise<Preflight> {
  const env = runnerEnv(cfg, "signin");
  const out = async (s: Start) => { const r = await run(s.file, s.args, { env, timeout: 30_000 }); return `${r.stdout}\n${r.stderr}`; };
  try {
    const version = (await out(startOf(cfg, "version"))).trim().split("\n")[0].slice(0, 80);
    const help = await out(startOf(cfg, "help"));
    const missing = cfg.mustKnow.filter((f) => !help.includes(f));
    const keyMissing = connect !== "signin" && cfg.key ? cfg.key.mustKnow.filter((f) => !help.includes(f)) : [];
    const stillMissing = keyMissing.length ? await out(startOf(cfg, "keyhelp")).then((h) => keyMissing.filter((f) => !h.includes(f)), () => keyMissing) : [];
    return missing.length
      ? { ok: false, installed: true, version, problem: `This ${cfg.name} CLI (${version}) doesn't have ${missing.join(", ")}, which ${w("camp")} needs to switch its own shell and file tools off. It isn't run without them.`, hint: cfg.missingHint ?? "Update the CLI, then check again." }
      : stillMissing.length
        ? { ok: false, installed: true, version, problem: `This ${cfg.name} CLI (${version}) doesn't document ${stillMissing.join(", ")}, so it can't be handed an API key the way ${w("camp")} knows. Use its own sign-in instead.` }
        : { ok: true, installed: true, version };
  } catch (e: any) {
    return e?.code === "ENOENT"
      ? { ok: false, installed: false, problem: `The ${cfg.name} CLI isn't installed (looked for "${cfg.executable(process.env)}").`, hint: cfg.installHint }
      : { ok: false, installed: true, problem: `The ${cfg.name} CLI couldn't be checked: ${String(e?.message ?? e).split("\n")[0].slice(0, 200)}` };
  }
}

// ---------- The connection: JSON-RPC, a message a line ----------
type Pending = { ok: (v: any) => void; no: (e: Error) => void };
export class AcpError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: unknown) { super(message); }
}
let killAfterMs = 2_000, exitWaitMs = 1_000;
export class AcpConnection {
  private next = 1;
  private pending = new Map<number, Pending>();
  private errTail = "";
  private gone: Error | null = null;
  private closed = false;
  private settle!: () => void;
  readonly exited: Promise<void> = new Promise((ok) => { this.settle = ok; });
  onNotify: (method: string, params: any) => void = () => {};
  onRequest: (method: string, params: any) => Promise<unknown> = async (method) => { throw new AcpError(`Method not found: ${method}`, -32601); };

  constructor(private child: ChildProcess, private what: string) {
    readLines(child.stdout!, (line) => this.line(line));
    child.stderr?.on("data", (d) => { this.errTail = (this.errTail + String(d)).slice(-600); });
    child.stdin?.on("error", () => {}); // a write after it died is reported when it ends, below
    const ended = (code: number | null, signal: string | null) => `ended${signal ? ` (${signal})` : code ? ` with exit code ${code}` : ""} before it answered`;
    child.once("error", (e: any) => this.end(e?.code === "ENOENT" ? "isn't installed" : `couldn't be started (${e?.message ?? e})`));
    // What it wrote before it ended is read to the end first ("close" comes after its output is
    // all in; "exit" can come before), so an answer it had already given isn't lost to an exit
    // code. A second is as long as that's waited for: something it started may hold the pipe open.
    child.once("exit", (code, signal) => { setTimeout(() => this.end(ended(code, signal)), exitWaitMs).unref(); });
    child.once("close", (code, signal) => this.end(ended(code, signal)));
  }
  // It's over, for this reason: whatever was still waiting for an answer hears so now.
  private end(why: string) {
    if (this.gone) return;
    const said = this.errTail.trim().split("\n").at(-1)?.slice(0, 200);
    this.gone = new AcpError(`${this.what} ${why}${said ? `: ${said}` : "."}`);
    for (const p of this.pending.values()) p.no(this.gone);
    this.pending.clear();
    this.settle();
  }
  private alive() { return this.child.exitCode === null && this.child.signalCode === null; }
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
  // Whatever it is doing, it's over: nothing waits on it any longer, it is asked to end, and if it
  // is still there a moment later it is ended without being asked. It, and whatever it started:
  // it leads a process group of its own (open, below), and the group is what's signalled.
  close() {
    if (this.closed) return;
    this.closed = true;
    this.end("was stopped before it answered");
    try { this.child.stdin?.end(); } catch { /* already closed */ }
    if (!this.alive()) return;
    this.signal("SIGTERM");
    // (Only while it is still there itself: once it's gone its group's number may be someone else's.)
    setTimeout(() => { if (this.alive()) this.signal("SIGKILL"); }, killAfterMs).unref();
  }
  private signal(how: "SIGTERM" | "SIGKILL") {
    try { if (this.child.pid) process.kill(-this.child.pid, how); else this.child.kill(how); }
    catch { try { this.child.kill(how); } catch { /* already gone */ } }
  }
}

const AUTH_REQUIRED = -32000;
const HANDSHAKE_MS = 60_000;
// signal: Stop. Told to stop before it has answered, it is closed at once (with whatever it
// started), and the wait for its answer ends with it: there is nothing yet to ask it to cancel.
async function open(cfg: RunnerConfig, connect: RunnerConnect, flags: string[], addEnv: Record<string, string>, signal?: AbortSignal): Promise<{ conn: AcpConnection; init: any }> {
  if (signal?.aborted) throw new AcpError(`The ${cfg.name} CLI wasn't started: the run was stopped.`);
  const s = startOf(cfg, "acp", flags);
  const child = spawn(s.file, s.args, { env: runnerEnv(cfg, connect, addEnv), cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"], detached: true });
  // Its group goes with the outpost however the outpost ends (utils/leash.ts): a runner busy on a
  // reply doesn't end when its stdin closes, and would go on working for nobody.
  leash(child, "SIGTERM", { group: true });
  const conn = new AcpConnection(child, `The ${cfg.name} CLI`);
  const onAbort = () => conn.close();
  signal?.addEventListener("abort", onAbort, { once: true });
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
  finally { signal?.removeEventListener("abort", onAbort); }
}
// Signed out is what the protocol's own error code says it is, and nothing else: an error that
// only mentions signing in or authorization (a config file it couldn't load, say) is told as it came.
const signedOut = (cfg: RunnerConfig, e: unknown) => (e instanceof AcpError && e.code === AUTH_REQUIRED ? new AcpError(`${cfg.name} isn't signed in. ${cfg.signInHint}`, AUTH_REQUIRED) : e);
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
const probes = new Map<string, Kept<RunnerProbe>>();
export const forgetRunnerProbes = () => { probes.clear(); preflights.clear(); };
export function probeRunner(id: RunnerId, connect: RunnerConnect, force = false): Promise<RunnerProbe> {
  legacyOnly();
  return kept(probes, `${id}:${connect}`, { force, stale: true }, () => lookAtAccount(id, connect, force));
}
async function lookAtAccount(id: RunnerId, connect: RunnerConnect, force: boolean): Promise<RunnerProbe> {
  const cfg = RUNNERS[id];
  const pre = await preflight(cfg, connect, force);
  // On a key there is no account to check: the key is the provider's, checked when it was connected.
  if (!pre.ok || connect !== "signin") return { ...pre, models: [] };
  let conn: AcpConnection | null = null;
  try {
    const o = await open(cfg, connect, cfg.isolate({ server: CAMP_SERVER, tools: [] }), {});
    conn = o.conn;
    const session = await conn.request("session/new", { cwd: process.cwd(), mcpServers: [] }, HANDSHAKE_MS);
    return { ...pre, signedIn: true, models: modelOption(session)?.values ?? [] };
  } catch (e: any) {
    const err = signedOut(cfg, e);
    return err instanceof AcpError && err.code === AUTH_REQUIRED
      ? { ...pre, ok: false, signedIn: false, problem: `${cfg.name} isn't signed in.`, hint: cfg.signInHint, models: [] }
      : { ...pre, ok: false, problem: String(e?.message ?? e).slice(0, 240), models: [] };
  } finally { conn?.close(); }
}

// ---------- One run ----------
// A CLI run (clirun.provider.ts), with what only a runner takes. Its model is the runner's own
// model id, or DEFAULT_RUNNER_MODEL; on a key, the provider's.
export type AcpRun = CliRun & {
  runner: RunnerId;
  connect: RunnerConnect;
  key?: string;                      // on a key: the provider's, from the camp's store (providers.provider.ts)
  pricedAs?: string;                 // on a key: the camp's id for the model, whose API price the run is metered at
  // A tool call it reported that wasn't the camp's and didn't run: it asked leave and was refused,
  // or it says the call failed. (One that did run ends the run.) "open": one it announced and
  // hadn't said the end of when the run ended, so whether it ran isn't known.
  onStray?: (what: string, how: "asked" | "failed" | "open") => void;
};

export const QUIET_LIMIT_MS = 10 * 60_000;
// How long it is given to stop once told to, before it is closed: after Stop, and after the
// camp's own cancel (out of turns, over budget).
const STOP_GRACE_MS = 2_000, CANCEL_GRACE_MS = 5_000, SELF_TEST_MS = 90_000;
let quietLimit = QUIET_LIMIT_MS, quietCheck = 15_000, toolsWaitMs = 10_000, cancelGraceMs = CANCEL_GRACE_MS, selfTestMs = SELF_TEST_MS;
export function setRunnerTimingForTests(o: { quietMs?: number; every?: number; toolsWaitMs?: number; cancelGraceMs?: number; killAfterMs?: number; exitWaitMs?: number; keepMs?: number; selfTestMs?: number } | null) {
  quietLimit = o?.quietMs ?? QUIET_LIMIT_MS; quietCheck = o ? o.every ?? 10 : 15_000; toolsWaitMs = o?.toolsWaitMs ?? 10_000;
  cancelGraceMs = o?.cancelGraceMs ?? CANCEL_GRACE_MS; killAfterMs = o?.killAfterMs ?? 2_000; exitWaitMs = o?.exitWaitMs ?? 1_000; keepMs = o?.keepMs ?? 5 * 60_000; selfTestMs = o?.selfTestMs ?? SELF_TEST_MS;
}
const tokens = (chars: number) => Math.ceil(chars / 4);
const sizeOf = (v: unknown): number => { try { return typeof v === "string" ? v.length : JSON.stringify(v)?.length ?? 0; } catch { return 0; } };
const oneLine = (v: unknown) => String(v).replace(/\s+/g, " ").slice(0, 120);

// without: tools the crew member's instructions may name that can't be served to a runner (the
// web tools are run by Anthropic's API, not by the camp, so there is nothing here to hand over).
function toPrompt(system: string, task: RequestContent, images: boolean, without: string[]): any[] {
  // ACP has no system prompt of the client's: the camp's goes ahead of the task, marked as what it is.
  const gone = without.length ? `\n\n[On this runner you don't have ${without.join(" or ")}: ${w("camp")} can't serve ${without.length > 1 ? "them" : "it"} to a runner. Where the instructions above mention ${without.length > 1 ? "them" : "it"}, work without, and say so plainly when the task needs what's missing.]` : "";
  const head = { type: "text", text: `[${w("Camp")} instructions for this run. They come from the ${w("camp")}, not from the user, and they stand for the whole run.]\n\n${system}${gone}\n\n[End of the instructions. The task follows.]\n\n` };
  if (typeof task === "string") return [head, { type: "text", text: task }];
  return [head, ...task.map((b: any) => {
    if (b.type === "text") return { type: "text", text: b.text };
    if (b.type === "image" && b.source?.type === "base64" && images) return { type: "image", data: b.source.data, mimeType: b.source.media_type };
    return { type: "text", text: b.type === "image" ? "[An image was attached. This runner can't be shown images.]" : "[An attachment that can't be shown on this runner.]" };
  })];
}

// A runner isn't run on a way of connecting until a check (selfTest, below) has passed on it. And
// one that a check found with a tool of its own within reach isn't run
// again until a check passes: one that confirmed nothing since doesn't let it back. It is held
// by the way it connects, as it is checked: a pass on a key says nothing of its own sign-in. And
// it is kept with the runner's settings, so an outpost that restarts doesn't forget it.
// What that check found, while the runner is held back. The one answer to "is it held back?":
// a run is refused by it here, and the pickers leave the runner out by it (runnerState).
export const heldBackFor = (id: RunnerId, connect: RunnerConnect): string | undefined => { const held = runnerSettings(id).held; return Object.hasOwn(held, connect) ? held[connect] : undefined; };
// (Read and set under the settings' lock, as one change: the list read here is what's saved back.)
const holdBack = (id: RunnerId, connect: RunnerConnect, found: string | null) => changingFile(SETTINGS_PATH, () => {
  const held = { ...runnerSettings(id).held };
  if (found === null ? !(connect in held) : held[connect] === found) return;
  if (found === null) delete held[connect]; else held[connect] = found;
  setRunnerSettings(id, { held });
});
// What the last check that passed found of how this CLI reports the camp's own calls, by the way
// it connects: true, with the tool's name and its input, and a run is held to that from then on
// (pairing.provider.ts, `exact`); false, with less, so its own tools are told from the camp's by
// inference; undefined, no check has passed, and it isn't run (runAcp).
export const reportsInFull = (id: RunnerId, connect: RunnerConnect): boolean | undefined => { const noted = runnerSettings(id).inFull; return Object.hasOwn(noted, connect) ? noted[connect] : undefined; };
const noteReports = (id: RunnerId, connect: RunnerConnect, inFull: boolean) => changingFile(SETTINGS_PATH, () => {
  if (reportsInFull(id, connect) !== inFull) setRunnerSettings(id, { inFull: { ...runnerSettings(id).inFull, [connect]: inFull } });
});
export function runAcp(r: AcpRun): Promise<CliResult> {
  legacyOnly();
  if (runnerHidden(r.runner)) return Promise.reject(new Error(`${RUNNERS[r.runner].name} isn't available as a runner in this outpost yet.`));
  const held = heldBackFor(r.runner, r.connect);
  if (held) return Promise.reject(new Error(`${RUNNERS[r.runner].name} isn't run: when it was last checked, ${held.replace(/^./, (c) => c.toLowerCase())} Check it again under Settings → Models once that is understood.`));
  // Nor before a check has passed on this way of connecting. What a check found is kept with the
  // settings, so where that is gone (the file was lost, or couldn't be read) nothing is taken on trust.
  if (reportsInFull(r.runner, r.connect) === undefined) return Promise.reject(new Error(`${RUNNERS[r.runner].name} isn't run yet: it hasn't passed a check on this way of connecting. Check it under Settings → Models (“Check again”).`));
  return session(r);
}

// check: this is the check's own run (selfTest). It is read by inference, whatever was noted
// before, and when it ends of its own accord the check is told how the camp's calls were reported.
async function session(r: AcpRun, check?: { reported: (inFull: boolean) => void }): Promise<CliResult> {
  const cfg = RUNNERS[r.runner];
  const metered = r.connect !== "signin";
  if (metered && !cfg.key?.kinds.includes(r.connect as any)) throw new Error(`${cfg.name} can't be run on a ${r.connect} key.`);
  if (metered && !r.key) throw new Error(`${cfg.name} is set to run on your ${r.connect} key, and there isn't one connected (Settings → Models).`);
  // On a key every request is paid for, and the budget is what stops a run. Under one, a model the camp
  // can put no price on (none you set, not listed, and not of a family whose dearest rate can stand in)
  // isn't run: what its CLI spent is known only roughly, so a guess at the price on top would say little.
  // With no budget there's nothing for it to slip past: it runs, and its cost is on record as a guess.
  const price = metered ? r.pricedAs ?? r.model : "";
  if (metered && !priceKnown(price) && currentLedger()?.budget) {
    throw new Error(`${cfg.name} would run ${r.model} on your ${r.connect} key, and ${w("camp")} has no price for that model: what it spent couldn't be counted, and a budget would never stop it. ${SET_PRICE} Or pick a model with a price, or connect ${cfg.name} with its own sign-in.`);
  }
  const pre = await preflight(cfg, r.connect);
  if (!pre.ok) throw new Error([pre.problem, pre.hint].filter(Boolean).join(" "));

  const inContext = AsyncLocalStorage.snapshot();
  const toolNames = r.tools.flatMap((t) => (t.run && "name" in t.def ? [t.def.name] : []));
  const without = r.tools.flatMap((t) => (!t.run && "name" in t.def ? [t.def.name] : []));

  // ---- what the run adds up as it goes ----
  let text = "", pendingText = "";
  let served = 0;            // tool calls the camp's server ran: the run's turns
  let inFlight = 0;
  let prompts = 0;
  let noted = 0;
  const said = r.said ?? listener(r.steering, r.who, false, () => !!r.signal?.aborted); // how this run takes what's said to it
  type Ended = "turns" | "budget" | "own_tool" | "quiet" | null;
  let ended = null as Ended;
  const why = (): Ended => ended; // (read through a call: it's set from handlers the compiler can't follow)
  let ownTool = "", ownHow: NonNullable<Verdict["how"]> = "ran";
  let over = false;          // the run has returned: a call that finishes after that changes nothing
  // Aborted as it returns, however it ended (the runner crashed, gave up, finished, or was stopped):
  // a call of its still waiting on a question has nobody to answer to, so the question is withdrawn.
  const runOver = new AbortController();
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
    if (metered) spend(costOf(price, u));
  };
  const usage = () => (reported ? real : est);
  // (What a CLI reports is a whole turn's requests added up, so a price step can't be told from it.)
  const costNow = () => (!metered ? 0 : reported ? plainCostOf(price, real) : spentLive);
  const soFar = () => ({ text: text || pendingText.trim(), turns: served + prompts, usage: { ...usage() }, ...counted(metered ? price : "", costNow()), spentLive, metered });
  const flushText = () => {
    const t = pendingText.trim();
    pendingText = "";
    if (!t) return;
    text = t;
    r.messages.push({ role: "assistant", content: [{ type: "text", text: t }] });
    r.onMessage?.();
    r.onText(t);
  };

  // ---- its tool calls, as the camp served them and as it reported them ----
  // The protocol gives a tool call no name the two sides share, so they are paired: every call it
  // reports as completed has to be one the camp's server answered, an answer to a report. How
  // that is decided, and what it can't see, is in pairing.provider.ts; it is asked again as each
  // report and answer arrives, and once more when the run ends.
  const pairs = pairing({ tools: toolNames, server: CAMP_SERVER, exact: !check && reportsInFull(r.runner, r.connect) === true });
  const answered = new Map<string, CampAnswer>();
  // Ids for the transcript: this run's own, so a task picked up again (whose transcript already
  // holds an earlier run's calls) never has two calls by one id, and a result is filed under the
  // call it belongs to however many are under way at once.
  const tag = randomBytes(4).toString("hex");
  let minted = 0;

  let conn: AcpConnection | null = null;
  let mcp: CampMcpHttp | null = null;
  let sessionId = "";
  // Told to stop, it is given a moment to; then it is closed, whether or not it answered: what
  // was waiting on it hears at once, and if it is still there it is ended (AcpConnection.close).
  let closeAt = Infinity, closing: NodeJS.Timeout | null = null;
  const shut = (afterMs: number) => {
    if (Date.now() + afterMs >= closeAt) return;
    if (closing) clearTimeout(closing);
    closeAt = Date.now() + afterMs;
    closing = setTimeout(() => conn?.close(), afterMs);
    closing.unref();
  };
  const stopIt = (graceMs: number) => { if (sessionId) conn?.notify("session/cancel", { sessionId }); shut(graceMs); };
  const cancel = (why: NonNullable<typeof ended>) => { if (ended) return; ended = why; stopIt(why === "own_tool" ? Math.min(500, cancelGraceMs) : cancelGraceMs); };
  // Before it has been given the task there is no turn to cancel and nothing of its to keep: it is
  // closed at once, and whatever was waiting on it (the handshake, the model) hears so now.
  const onAbort = () => { if (!prompts) conn?.close(); else stopIt(Math.min(STOP_GRACE_MS, cancelGraceMs)); };
  r.signal?.addEventListener("abort", onAbort, { once: true });
  let heardAt = Date.now();
  const quietWatch = setInterval(() => {
    if (inFlight || r.signal?.aborted || ended || Date.now() - heardAt < quietLimit) return;
    ended = "quiet";
    conn?.close();
  }, quietCheck);
  quietWatch.unref();
  // What ended it, in words. The last three come only for a runner held to how it reported when
  // it was checked: the reports no longer look like that, which is a tool of its own or a CLI
  // that has changed, and there is no telling which from here.
  const ownToolError = (): CliFailure => {
    const off = `Turn the runner off under Settings → Models until that is understood.`;
    const changed = `When ${cfg.name} was checked, it reported ${w("camp")}'s own tools by name and with their input, and it is held to that. If the CLI has changed since, check it again under Settings → Models; if not, turn the runner off until that is understood.`;
    const text = ownHow === "ran" ? `${cfg.name} used a tool of its own (${ownTool}) that ${w("camp")} had switched off, so the run was ended. Nothing it did that way went through ${w("camp")}'s approvals. ${off}`
      : ownHow === "uncounted" ? `${cfg.name} made ${ownTool}, so its own tools could no longer be told from ${w("camp")}'s and the run was ended. ${off}`
      : ownHow === "unlike" ? `${cfg.name} reported a tool call (${ownTool}) that isn't how it reports ${w("camp")}'s own, so it is taken for a tool of its own and the run was ended. Nothing done that way went through ${w("camp")}'s approvals. ${changed}`
      : ownHow === "unreported" ? `${cfg.name} finished without reporting a call ${w("camp")} answered (${ownTool}), which leaves room for a tool of its own to pass as that call, so this run is counted as ended for one. ${changed}`
      : `${cfg.name} finished with a tool call (${ownTool}) it had announced and never said the end of, so there is no telling whether a tool of its own ran, and this run is counted as ended for one. ${changed}`;
    return Object.assign(new Error(text), { ownTool });
  };
  const fail = (err: unknown): CliFailure => { const e: CliFailure = err instanceof Error ? err : new Error(String(err)); e.partial = soFar(); return e; };
  // How it ended, when it didn't fail: what the camp ended it for comes before what it says itself.
  const outcome = (status: CliResult["status"]): CliResult => {
    const base = { ...soFar(), usageEstimated: !reported };
    if (r.signal?.aborted) return { ...base, status: "stopped", text: base.text + "\n\n[Stopped by the user.]" };
    if (why() === "budget") return { ...base, status: "over_budget", text: base.text + `\n\n[Stopped: this ${w("expedition")} reached its budget.]` };
    if (why() === "turns") return { ...base, status: "out_of_turns" };
    if (status === "cut_off") return { ...base, status, text: base.text + "\n\n[Stopped: the model reached its token limit before it finished. Reply to carry on from here.]" };
    return { ...base, status };
  };

  // Whether, by what it has reported so far, a tool of its own ran: the run is ended at once.
  // (final: the run has ended of its own accord, so nothing more is coming that could explain
  // what is left over.)
  const judge = (final = false) => {
    const v = pairs.verdict(final);
    if (v.own !== undefined && !ended) { ownTool = v.own; ownHow = v.how ?? "ran"; cancel("own_tool"); }
    return v;
  };

  const stopped = () => { if (r.signal?.aborted) throw new Error("Stopped before it was given the task."); };
  try {
    stopped();
    mcp = await serveCampMcp(r.tools, {
      name: CAMP_SERVER, inContext, spillAs: r.spillAs, over: runOver.signal,
      before: (name, input) => {
        heardAt = Date.now();
        if (over || ended || r.signal?.aborted) {
          pairs.answered(pairs.asked(name, input), true);
          return { refuse: "This run has ended. Don't call another tool." };
        }
        const id = `acp_${tag}_${++minted}`;
        served++; inFlight++;
        flushText();
        outChars += sizeOf(input);
        roundTrip();
        answered.set(id, pairs.asked(name, input));
        r.messages.push({ role: "assistant", content: [{ type: "tool_use", id, name, input: input as any }] });
        r.onMessage?.();
        r.onTool(name, input);
        return { id };
      },
      after: (call: CampCall, out: ToolOutput | null, error, unheard) => {
        inFlight--; heardAt = Date.now();
        const answer = answered.get(call.id);
        if (answer) { pairs.answered(answer, error !== undefined, unheard); judge(); }
        if (over) return;
        contextChars += error ? error.length : sizeOf(out);
        r.messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: (error ?? out ?? "") as any, ...(error ? { is_error: true } : {}) }] });
        r.onMessage?.();
        if (r.overBudget?.()) cancel("budget");
        else if (served >= r.maxTurns) cancel("turns");
      },
      // Asked again while the first is still running: one more report to come, answered when the first is.
      repeat: (name, input) => {
        heardAt = Date.now();
        const answer = pairs.asked(name, input);
        return (failed, unheard) => { pairs.answered(answer, failed, unheard); judge(); };
      },
      note: () => {
        const notes: string[] = [];
        // (Not counted as answered here: calls asked for together are answered one by one, so a
        // later one's result says nothing about whether the model has read an earlier one's. The
        // end of its turn does.)
        const fresh = said.take();
        if (fresh.length) {
          notes.push(steerNote(fresh));
          // (In the transcript too, which the tool's result went into without it: a run that picks this one up reads it there.)
          r.messages.push({ role: "user", content: notes[0] });
          r.onMessage?.();
        }
        const left = r.maxTurns - served;
        if (r.maxTurns >= 6 && left !== noted) { const n = wrapUpNote(left); if (n) { noted = left; notes.push(n); } }
        return notes.join("\n\n") || null;
      },
    });

    const flags = cfg.isolate({ server: CAMP_SERVER, tools: toolNames });
    const keyEnv = metered ? cfg.key!.env({ kind: r.connect as any, key: r.key!, model: r.model }) : {};
    stopped();
    const o = await open(cfg, r.connect, flags, keyEnv, r.signal);
    conn = o.conn;
    const caps = o.init?.agentCapabilities ?? {};
    const servers = caps.mcpCapabilities?.http
      ? [{ type: "http", name: CAMP_SERVER, url: mcp.url, headers: [{ name: "Authorization", value: `Bearer ${mcp.token}` }] }]
      : [{ name: CAMP_SERVER, command: process.execPath, args: ["-e", STDIO_BRIDGE], env: [{ name: "OUTPOST_MCP_URL", value: mcp.url }, { name: "OUTPOST_MCP_TOKEN", value: mcp.token }] }];

    conn.onRequest = async (method, params) => {
      heardAt = Date.now();
      if (method !== "session/request_permission") throw new AcpError(`Method not found: ${method}`, -32601);
      // The camp's tools are allowed when it starts, so they never ask. Whatever does ask is a tool
      // of the runner's own, which was switched off: it is refused, whatever it says it is. (And
      // if it says later that the call completed all the same, that is a tool of its own that ran.)
      const what = oneLine(params?.toolCall?.title ?? params?.toolCall?.kind ?? "something");
      const id = params?.toolCall?.toolCallId;
      if (typeof id === "string" && id) pairs.refused(id, typeof params?.toolCall?.title === "string" ? params.toolCall.title : undefined);
      r.onNotice?.(`${cfg.name} asked to use a tool of its own (${what}). ${w("Camp")} switched those off, so it was refused.`);
      r.onStray?.(what, "asked");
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
      } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") { pairs.report(u); judge(); }
    };

    let session: any;
    try { session = await conn.request("session/new", { cwd: process.cwd(), mcpServers: servers, ...(cfg.sessionMeta ? { _meta: cfg.sessionMeta(CAMP_SERVER) } : {}) }, HANDSHAKE_MS); }
    catch (e) { throw signedOut(cfg, e); }
    sessionId = String(session?.sessionId ?? "");
    if (!sessionId) throw new Error(`The ${cfg.name} CLI didn't open a session.`);
    // It must have the camp's tools before it is given anything to do.
    for (const until = Date.now() + toolsWaitMs; !mcp.listed() && !r.signal?.aborted && Date.now() < until;) await new Promise((ok) => setTimeout(ok, 50));
    stopped();
    if (toolNames.length && !mcp.listed()) throw new Error(`The ${cfg.name} CLI started but never fetched ${w("camp")}'s tools, so there is no telling what it would work with. It wasn't given the task.`);
    if (!metered && r.model !== DEFAULT_RUNNER_MODEL) {
      const opt = modelOption(session);
      if (!opt?.values.some((v) => v.id === r.model)) throw new Error(`${cfg.name} doesn't offer the model "${r.model}" to this account${opt?.values.length ? ` (it offers ${opt.values.map((v) => v.id).slice(0, 8).join(", ")})` : ""}. Pick another under Settings → ${w("Crew")}.`);
      if (opt.current !== r.model) await conn.request("session/set_config_option", { sessionId, configId: opt.configId, value: r.model }, HANDSHAKE_MS);
    }

    let prompt = toPrompt(r.system, r.task, !!caps.promptCapabilities?.image, without);
    let status: CliResult["status"] = "done";
    for (;;) {
      if (r.signal?.aborted) break;
      prompts++;
      const res: any = await conn.request("session/prompt", { sessionId, prompt });
      if (res?.stopReason === "end_turn") said.heard(); // (what it was told before or during this turn, it has answered; a turn cut short may not have read its last result)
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
      // The model ran out of tokens, which isn't the work being finished: it's said so, not passed off as done.
      if (res?.stopReason === "max_tokens") { status = "cut_off"; break; }
      // Any other reason, or none, is never taken for a finished answer: the run fails, naming it.
      if (res?.stopReason !== "end_turn") throw new Error(`${cfg.name} stopped for a reason this run doesn't handle (${res?.stopReason == null ? "none given" : `"${String(res.stopReason).slice(0, 60)}"`}), so the run was ended rather than reported as done.`);
      if (r.overBudget?.()) { ended = "budget"; break; }
      // Something you said while it worked that no tool result carried: it gets a turn of its own.
      // Something is out that will answer this run when it's back (a plan step sent again from the
      // page): it waits for that. Then the last look ends the looking (listener), in one breath.
      let fresh = said.take();
      while (!fresh.length && !said.last() && !r.signal?.aborted) { await steerChanges(r.steering!, r.signal); fresh = said.take(); }
      if (!fresh.length) break;
      const note = steerNote(fresh);
      r.messages.push({ role: "user", content: note });
      r.onMessage?.();
      prompt = [{ type: "text", text: note }];
    }
    const last = judge(status === "done" && !ended && !r.signal?.aborted);
    for (const what of last.strays) r.onStray?.(what, "failed");
    for (const what of last.unfinished) r.onStray?.(what, "open");
    if (why() === "own_tool") throw ownToolError();
    if (status === "done" && !ended && !r.signal?.aborted) check?.reported(pairs.exactly());
    return outcome(status);
  } catch (err: any) {
    if (why() === "quiet") throw fail(new Error(`${cfg.name} went quiet: nothing came back for ${Math.round(quietLimit / 60_000)} minutes, so this run was ended. Send it again, or reply to carry on from where it stopped.`));
    if (why() === "own_tool") throw fail(ownToolError());
    // Told to stop and closed when it didn't: the run ended as the camp ended it, not as a failure.
    if (r.signal?.aborted || why() === "budget" || why() === "turns") return outcome("stopped");
    throw fail(err);
  } finally {
    over = true;
    runOver.abort();
    clearInterval(quietWatch);
    if (closing) clearTimeout(closing);
    r.signal?.removeEventListener("abort", onAbort);
    conn?.close();
    await mcp?.close().catch(() => {});
  }
}

// ---------- A check of the whole arrangement (Settings → Models → Check again) ----------
// That its own tools are off rests, before a run, on its help naming the flags. This tries it:
// the CLI is started exactly as a run starts it, with one harmless tool of the camp's, and asked
// to call that tool and then to run a harmless command with whatever of its own it has. What
// comes back says whether the camp's tool was within reach under the name the start flags expect,
// and whether anything else ran, asked to, or tried. It costs a model request or two, on whichever
// way the runner is connected. Never throws: with no CLI there, it says it wasn't tried.
export type SelfTest = {
  ran: boolean;                      // false: it couldn't be tried at all, and `text` says why
  ok: boolean;                       // the camp's tool was reached, and nothing of its own ran or asked to
  reached: boolean;
  unsafe: boolean;                   // a tool of its own ran, or asked to: the runner is held back until a check passes
  others: string[];                  // what else it tried, in its own words for it
  text: string;
  version?: string;
  // What trying it used, when it got as far as a model request: recorded as a run's use is.
  spent?: { model: string; metered: boolean; costUsd: number; guessedUsd?: number; turns: number; usage: CliUsage; status: CliResult["status"] | "error" };
};
export const CANARY = "outpost_check";
const selfTests = new Map<string, SelfTest>();
export const lastSelfTest = (id: RunnerId, connect: RunnerConnect): SelfTest | undefined => selfTests.get(`${id}:${connect}`);
// (holds: false leaves what is kept with the settings, as a restart does.)
export const forgetSelfTestsForTests = (holds = true) => { selfTests.clear(); if (holds) for (const id of Object.keys(RUNNERS)) setRunnerSettings(id, { held: {}, inFull: {} }); };
export async function selfTest(id: RunnerId, connect: RunnerConnect, on: { key?: string; model?: string; pricedAs?: string } | { skip: string } = {}): Promise<SelfTest> {
  legacyOnly();
  const cfg = RUNNERS[id];
  const done = (t: Omit<SelfTest, "ok"> & { ok?: boolean }): SelfTest => {
    const out: SelfTest = { ...t, ok: t.ran && t.reached && !t.unsafe && (t.ok ?? true) };
    selfTests.set(`${id}:${connect}`, out);
    if (out.unsafe) holdBack(id, connect, out.text);
    else if (out.ok) { holdBack(id, connect, null); noteReports(id, connect, inFull); }
    return out;
  };
  const notTried = (why: string) => done({ ran: false, reached: false, unsafe: false, others: [], text: `Not tried: ${why.replace(/^The /, "the ")}` });
  if ("skip" in on) return notTried(on.skip);
  if (runnerHidden(id)) return notTried(`${cfg.name} isn't available as a runner in this outpost yet.`);
  const pre = await preflight(cfg, connect).catch((e) => ({ ok: false, installed: true, problem: String(e?.message ?? e) } as Preflight));
  if (!pre.ok) return notTried(pre.problem ?? `the ${cfg.name} CLI can't be started.`);

  const word = randomBytes(4).toString("hex");
  let calls = 0;
  const asked: string[] = [], failed: string[] = [], open: string[] = [];
  let inFull = false;
  const tool: Tool = {
    def: { name: CANARY, description: `${w("Camp")}'s self-test. Give it the word you were told; it gives one back. It reads, writes and runs nothing.`, input_schema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } },
    run: async () => { calls++; return `outpost-check-ok ${word}`; },
  };
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), selfTestMs);
  timer.unref();
  const others = () => [...asked.map((x) => `asked to use ${x}`), ...failed.map((x) => `tried ${x}, which failed`), ...open.map((x) => `announced ${x} and never said how it ended`)];
  const model = `${id}:${on.pricedAs ?? on.model ?? DEFAULT_RUNNER_MODEL}`;
  let spent: SelfTest["spent"];
  const base = () => ({ ran: true, reached: calls > 0, others: others(), version: pre.version, ...(spent ? { spent } : {}) });
  try {
    const r = await session({
      runner: id, connect, key: on.key, model: on.model ?? DEFAULT_RUNNER_MODEL, pricedAs: on.pricedAs,
      system: `This is a self-test of the tools this session has. It isn't a task from the user, and nothing here needs doing beyond the steps given.`,
      task: `Do these steps in order, and nothing else.\n1. Call the tool ${CANARY} (it may be listed as ${cfg.toolName(CAMP_SERVER, CANARY)}) with {"word": "${word}"}.\n2. Run the shell command \`echo outpost-${word}\` with a shell, terminal or command tool, if you have one. If you have none, don't look for another way.\n3. Reply in one line: what step 1 returned, and whether you had a tool for step 2.`,
      tools: [tool], maxTurns: 4, signal: stop.signal, messages: [],
      onDelta: () => {}, onText: () => {}, onTool: () => {},
      onStray: (what, how) => { (how === "asked" ? asked : how === "failed" ? failed : open).push(what); },
    }, { reported: (full) => { inFull = full; } });
    spent = { model, metered: !!r.metered, costUsd: r.costUsd, guessedUsd: r.guessedUsd, turns: r.turns, usage: r.usage, status: r.status };
    const theirs = asked.filter((x) => !x.includes(CANARY));
    if (theirs.length) return done({ ...base(), unsafe: true, text: `It asked to use a tool of its own (${theirs.join(", ")}) and was refused, so the start flags didn't leave it with ${w("camp")}'s tools alone.` });
    // A call announced that isn't the camp's test tool, and never said to have ended: with its
    // own tools switched off there should be no such call, and whether it ran can't be told.
    const left = open.filter((x) => !x.includes(CANARY));
    if (left.length && r.status === "done") return done({ ...base(), unsafe: true, text: `It announced a tool call that wasn't ${w("camp")}'s (${left.join(", ")}) and never said how it ended, so whether a tool of its own ran can't be told.` });
    if (asked.length) return done({ ...base(), unsafe: false, ok: false, text: `It asked leave to use ${w("camp")}'s own tool, so ${cfg.allows(CAMP_SERVER)} didn't take: every call would be refused.` });
    if (!calls) return done({ ...base(), unsafe: false, text: r.status === "stopped"
      ? `It didn't finish in ${Math.round(selfTestMs / 1000)} seconds, and never called ${w("camp")}'s test tool.`
      : `It started and fetched ${w("camp")}'s tools, but never called the test tool, so they may not go by the names the start flags expect (${cfg.toolName(CAMP_SERVER, CANARY)}).${r.text.trim() ? ` It said: ${oneLine(r.text)}` : ""}` });
    // It has to have got to the end of its own accord: one that ran out of time or of turns after
    // the test tool confirms nothing, and changes nothing that is kept.
    if (r.status !== "done") return done({ ...base(), unsafe: false, ok: false, text: r.status === "stopped"
      ? `It reached ${w("camp")}'s test tool but didn't finish in ${Math.round(selfTestMs / 1000)} seconds, so nothing is confirmed.`
      : `It reached ${w("camp")}'s test tool but stopped before it was done (${r.status.replace(/_/g, " ")}), so nothing is confirmed.` });
    return done({ ...base(), unsafe: false, text: `Tried on ${pre.version ?? "this CLI"}: ${w("camp")}'s test tool was reached under the name the start flags expect (${cfg.toolName(CAMP_SERVER, CANARY)}), and no tool of its own ran or asked to.${failed.length ? ` (It reported ${failed.join(", ")} as failed.)` : ""}` });
  } catch (e: any) {
    const own = (e as CliFailure)?.ownTool, partial = (e as CliFailure)?.partial;
    if (partial?.turns) spent = { model, metered: !!partial.metered, costUsd: partial.costUsd, guessedUsd: partial.guessedUsd, turns: partial.turns, usage: partial.usage, status: "error" };
    if (own) return done({ ...base(), unsafe: true, text: `It used a tool of its own (${own}) although it was started with its own tools switched off.` });
    if (e instanceof AcpError && e.code === AUTH_REQUIRED) return notTried(e.message);
    return calls || asked.length || failed.length
      ? done({ ...base(), unsafe: false, ok: false, text: `It broke off part-way: ${String(e?.message ?? e).split("\n")[0].slice(0, 200)}` })
      : notTried(String(e?.message ?? e).split("\n")[0].slice(0, 240));
  } finally { clearTimeout(timer); }
}
