// Language servers: errors right after an edit, and navigation by type (TypeScript, Python, Go, Rust).
//
// When a linked folder has it on (lspOn: its own setting, link.lsp, or else the default, which is on
// only for a TypeScript folder whose own node_modules holds TypeScript 5 or 6), write_file and edit_file there are
// followed by a word with the folder's language server: the first step of the PostEdit hooks
// (hooks.service.ts), before the folder's own. It waits at most BUDGET_MS and adds to the tool's
// result only errors that are *new*: in the edited file and in the files that import it, that
// weren't there before the edit (or that the model hasn't been told of yet). Warnings and hints are
// left out, and so is anything the server hasn't settled on in time: it's never a guess.
//
// The servers:
// - Found, never fetched: the folder's node_modules/.bin (and, for Python, its .venv/bin or
//   venv/bin), then your PATH (and, for Go and Rust, the toolchain's own bin folder). typescript-
//   language-server for TypeScript and JavaScript; pyright, basedpyright or pylsp for Python; gopls
//   for Go; rust-analyzer for Rust, with build scripts, proc macros and cargo check turned off, since
//   those compile and run the project's code.
// - They run project code (tsconfig plugins, a Python environment's packages), so they run in the
//   sandbox, read-only but for their own cache folders and temp, without the network, with the
//   environment every command the camp starts gets (childEnv: no keys or tokens) and GOPROXY=off.
//   Where there's no sandbox (Linux without bubblewrap) they don't run at all unless the
//   folder's setting says they may run without it.
// - A pool, one per folder (the expedition's worktree of it, if it has one) and language: started
//   when a tool call first works in the folder, so it's warm by the first edit; stopped once it has
//   gone IDLE_MS unused, as the embedder is, or when the quest's worktree it runs in comes down
//   (stopLspServersFor); at most MAX_SERVERS at once (the one used longest ago makes room); killed
//   when the camp exits. tsserver alone can take 0.5–2 GB on a big monorepo.
//
// What "new" means: each open file keeps the errors the model knows of (`known`): the ones it had
// before the camp first looked at it, then, after each report, all it has now. Errors are told
// apart by code and message, not place, since an edit moves lines. A report that misses its time
// leaves `known` as it was, so what it would have said comes with the next edit instead.
//
// A server answers from the files it has open as they were last sent, so before it's asked anything
// each open file that's another on disk by now (a command, a branch switch, a hook) is sent again.
//
// A server that dies is started again: at once the first time, then after a wait that doubles
// (RETRY_MS up to MAX_RETRY_MS), and it's said once, in the server's own words. Running STEADY_MS
// wipes the slate (counted over the servers that came after, one let go of early included), and so does setting the folder's language servers again (lspTryAgain).

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { childEnv, sandboxed, sandboxKind, type SandboxKind, type SandboxPlan } from "../run/sandbox.service.js";
import { linkRoot, type Link, type LinkLsp, type LspFound } from "../projects/links.service.js";
import { leash } from "../../utils/leash.js";
import { inside } from "../../utils/paths.js";
import { CAMP, outpostDir } from "../../config/paths.js";
import { campCheck, filesIn, filesMoved, type FileList } from "./filelist.service.js";

export type Lang = "typescript" | "python" | "go" | "rust";
export const LANGS: Lang[] = ["typescript", "python", "go", "rust"];
export const NAMES: Record<Lang, string> = { typescript: "TypeScript", python: "Python", go: "Go", rust: "Rust" };

const BUDGET_MS = 1_500;      // the most an edit waits for the server's word
const WORK_MS = 60_000;       // the most a server's work for one edit goes on in the background after that
const READY_MS = 60_000;      // the most a server may take to start
const IDLE_MS = 10 * 60_000;  // a server unused this long is stopped
const MAX_SERVERS = 4;
const MAX_OPEN = 50;          // files one server keeps open (each is checked again after every change)
const MAX_IMPORTERS = 8;
const MIN_READ = 24;          // the nearest files read for importers whatever the clock says
const READ_AT_ONCE = 12;      // files read side by side, looking for importers
const RETRY_MS = 60_000;      // after a server failed to start, or wasn't found, it's tried again after this
const MAX_RETRY_MS = 30 * 60_000; // and the most that wait grows to, for one that keeps failing
const STEADY_MS = 10 * 60_000; // a server that ran this long was fine: a death after it is a first one
const LAST_WORDS_MS = 500;    // the most a server's stderr is waited for once it has exited
const SHOW_MAX = 30;          // errors in one report
const SHOW_CHARS = 4_000;

// ---------- Which files, which servers ----------

const LANGUAGE_ID: Record<string, [Lang, string]> = {
  ".ts": ["typescript", "typescript"], ".mts": ["typescript", "typescript"], ".cts": ["typescript", "typescript"],
  ".tsx": ["typescript", "typescriptreact"], ".js": ["typescript", "javascript"], ".mjs": ["typescript", "javascript"],
  ".cjs": ["typescript", "javascript"], ".jsx": ["typescript", "javascriptreact"],
  ".py": ["python", "python"], ".pyi": ["python", "python"],
  ".go": ["go", "go"], ".rs": ["rust", "rust"],
};
export const langOf = (file: string): Lang | null => LANGUAGE_ID[extname(file).toLowerCase()]?.[0] ?? null;

const cacheHome = () => process.env.XDG_CACHE_HOME || (process.platform === "darwin" ? join(homedir(), "Library", "Caches") : join(homedir(), ".cache"));
// quietMs: how long the server has to have said nothing more before its word is taken as all of it.
// noNewsMs: how long after a change with no word about the file it's taken as unchanged
// (typescript-language-server says nothing when a file had no errors and still has none).
// settings: what it's told when it asks for its settings (workspace/configuration), by section.
// also: where the toolchain puts its own tools, looked in after PATH.
type Spec = { bins: [string, ...string[]][]; caches: () => string[]; init?: Record<string, unknown>; settings?: Record<string, unknown>; also?: () => string[]; quietMs: number; noNewsMs: number; markers: string[] };
// rust-analyzer compiles and runs the project's code for build scripts (build.rs), proc macros and
// cargo check on save: all off, here and whenever it asks for its settings again.
export const RUST_ANALYZER_SETTINGS = {
  cargo: { buildScripts: { enable: false } },
  procMacro: { enable: false },
  checkOnSave: false,
  cachePriming: { enable: false },
};
const SPECS: Record<Lang, Spec> = {
  typescript: {
    bins: [["typescript-language-server", "--stdio"]],
    caches: () => [join(cacheHome(), "typescript")],
    // No typings fetched from the network (the sandbox has none anyway); a cap on tsserver's memory.
    init: { disableAutomaticTypingAcquisition: true, maxTsServerMemory: 3072, hostInfo: "outpost" },
    // tsserver's syntax and semantic errors come in separate reports, the second one later.
    quietMs: 350,
    noNewsMs: 700,
    markers: ["tsconfig.json", "jsconfig.json", "package.json"],
  },
  python: {
    bins: [["pyright-langserver", "--stdio"], ["basedpyright-langserver", "--stdio"], ["pylsp"]],
    caches: () => [join(cacheHome(), "pyright"), join(cacheHome(), process.platform === "darwin" ? "Jedi" : "jedi")],
    quietMs: 200,
    noNewsMs: 700,
    markers: ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "Pipfile"],
  },
  go: {
    bins: [["gopls"]],
    // Its own cache and Go's build cache (gopls runs go list); modules are only read (GOPROXY=off).
    caches: () => [join(cacheHome(), "gopls"), process.env.GOCACHE || join(cacheHome(), "go-build")],
    also: () => [join(process.env.GOPATH || join(homedir(), "go"), "bin")],
    quietMs: 300,
    noNewsMs: 700,
    markers: ["go.mod", "go.work"],
  },
  rust: {
    bins: [["rust-analyzer"]],
    caches: () => [],
    init: RUST_ANALYZER_SETTINGS,
    settings: { "rust-analyzer": RUST_ANALYZER_SETTINGS },
    also: () => [join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "bin")],
    quietMs: 400,
    noNewsMs: 1_000,
    markers: ["Cargo.toml"],
  },
};
// The settings a server is started with (for tests).
export const serverInit = (lang: Lang) => SPECS[lang].init ?? {};

export type Found = { bin: string; args: string[] };
// A server for `lang` in the folder: its own install first, then PATH.
export function findServer(lang: Lang, root: string, also: string[] = []): Found | null {
  if (seams.detect) return seams.detect(lang, root);
  const local = [root, ...also].flatMap((r) => [join(r, "node_modules", ".bin"), ...(lang === "python" ? [join(r, ".venv", "bin"), join(r, "venv", "bin")] : [])]);
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const [bin, ...args] of SPECS[lang].bins) {
    for (const dir of [...local, ...path, ...(SPECS[lang].also?.() ?? [])]) {
      const p = join(dir, bin);
      try { if (statSync(p).isFile()) return { bin: p, args }; } catch { /* not here */ }
    }
  }
  return null;
}

// For the folder's settings: the server each language would use here, if any, and whether this
// machine has the sandbox they run in.
const foundCache = new Map<string, { at: number; found: LspFound }>(); // (the page asks often; a look lasts 30s)
export function serversFound(link: Link): LspFound {
  const had = foundCache.get(link.path);
  if (had && Date.now() - had.at < 30_000 && !seams.detect) return had.found;
  const out: LspFound = { onByDefault: lspDecide(undefined, lspFolder(link.path)), typescript: null, python: null, go: null, rust: null, sandbox: (seams.kind !== undefined ? seams.kind : sandboxKind()) !== null };
  for (const lang of LANGS) {
    const f = findServer(lang, link.path);
    out[lang] = f ? (f.bin.includes(`${sep}node_modules${sep}`) || f.bin.includes(`${sep}.venv${sep}`) || f.bin.includes(`${sep}venv${sep}`) ? relative(link.path, f.bin).split(sep).join("/") : basename(f.bin)) : null;
  }
  foundCache.set(link.path, { at: Date.now(), found: out });
  if (foundCache.size > 100) foundCache.delete(foundCache.keys().next().value!);
  return out;
}

// ---------- Settings, and the seams tests use ----------

export type LspSeams = {
  detect?: (lang: Lang, root: string) => Found | null;
  kind?: SandboxKind | null; // the sandbox, as if this were what the machine has
  idleMs?: number; max?: number; budgetMs?: number; quietMs?: number; noNewsMs?: number;
  now?: () => number; // the clock the wait after a server's death goes by
};
let seams: LspSeams = {};
export function setLspSeams(s: LspSeams) { seams = s; }

// Whether a folder's language servers are on. Its own setting, on or off, always wins. Without one
// they're on only for a TypeScript folder (a tsconfig.json at its root) whose own node_modules holds
// TypeScript 5 or 6: TypeScript 7 has no tsserver, and a folder without TypeScript of its own would
// get the camp's. Every other language stays opt-in. (The eval code-typeerror-unnamed: with the
// server on the crew found the caller that imports a function under another name in 8 of 8 trials,
// against 1 of 8 without it, on 0.72x the tokens in.)
export type LspFolder = { tsconfig: boolean; typescript: number | null }; // (TypeScript's major version in its node_modules)
export function lspDecide(setting: LinkLsp | undefined, folder: LspFolder): boolean {
  if (setting) return setting.on === true;
  return folder.tsconfig && (folder.typescript === 5 || folder.typescript === 6);
}

// What the default is read from, looked at again after 30s (lspOn is asked on every tool call).
const folderCache = new Map<string, { at: number; folder: LspFolder }>();
export function lspFolder(path: string): LspFolder {
  const had = folderCache.get(path);
  if (had && Date.now() - had.at < 30_000) return had.folder;
  let typescript: number | null = null;
  try {
    const m = /^(\d+)\./.exec(String(JSON.parse(readFileSync(join(path, "node_modules", "typescript", "package.json"), "utf8")).version ?? ""));
    if (m) typescript = Number(m[1]);
  } catch { /* none of its own */ }
  const folder = { tsconfig: existsSync(join(path, "tsconfig.json")), typescript };
  folderCache.set(path, { at: Date.now(), folder });
  if (folderCache.size > 100) folderCache.delete(folderCache.keys().next().value!);
  return folder;
}

export const lspOn = (link: Link) => lspDecide(link.lsp, lspFolder(link.path));
// On only because of the default (no setting of the folder's own): then a missing server or sandbox
// isn't worth telling the crew about.
const byDefault = (link: Link) => !link.lsp && lspOn(link);

// Whether the folder's servers may run here: on, and in the sandbox (or allowed without one).
export function lspAllowed(link: Link): { ok: true; kind: SandboxKind | null } | { ok: false; why: string } {
  if (!lspOn(link)) return { ok: false, why: "it's off for this folder" };
  const kind = seams.kind !== undefined ? seams.kind : sandboxKind();
  if (!kind && !link.lsp?.withoutSandbox) return { ok: false, why: "language servers run project code, so they run only in the sandbox, which this machine doesn't have (the folder's settings can let them run without it)" };
  return { ok: true, kind };
}

// ---------- JSON-RPC over stdio, as the Language Server Protocol frames it ----------

class Rpc {
  private buf: Buffer = Buffer.alloc(0);
  private next = 1;
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private closed = false;
  constructor(private out: NodeJS.WritableStream, input: NodeJS.ReadableStream,
    private onNotify: (method: string, params: any) => void,
    private onRequest: (method: string, params: any) => unknown) {
    input.on("data", (chunk: Buffer) => this.read(chunk));
  }
  private read(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    if (this.buf.length > 64 * 1024 * 1024) { this.buf = Buffer.alloc(0); return; } // (a server gone wrong)
    for (;;) {
      const head = this.buf.indexOf("\r\n\r\n");
      if (head < 0) return;
      const m = /content-length:\s*(\d+)/i.exec(this.buf.subarray(0, head).toString("ascii"));
      const start = head + 4;
      if (!m) { this.buf = this.buf.subarray(start); continue; }
      const len = Number(m[1]);
      if (this.buf.length < start + len) return;
      const body = this.buf.subarray(start, start + len).toString("utf8");
      this.buf = this.buf.subarray(start + len);
      let msg: any;
      try { msg = JSON.parse(body); } catch { continue; }
      this.handle(msg);
    }
  }
  private handle(msg: any) {
    if (!msg || typeof msg !== "object") return;
    if (msg.method === undefined && msg.id !== undefined) {
      const w = this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      clearTimeout(w.timer);
      if (msg.error) w.fail(new Error(String(msg.error?.message ?? "error"))); else w.ok(msg.result);
    } else if (typeof msg.method === "string" && msg.id !== undefined) {
      let result: unknown = null;
      try { result = this.onRequest(msg.method, msg.params); } catch { /* answered with null */ }
      this.send({ id: msg.id, result: result ?? null });
    } else if (typeof msg.method === "string") {
      try { this.onNotify(msg.method, msg.params); } catch { /* one bad message */ }
    }
  }
  private send(msg: object) {
    if (this.closed) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }), "utf8");
    try { this.out.write(`Content-Length: ${body.length}\r\n\r\n`); this.out.write(body); } catch { /* gone */ }
  }
  request(method: string, params: unknown, timeoutMs: number): Promise<any> {
    if (this.closed) return Promise.reject(new Error("closed"));
    const id = this.next++;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.waiting.delete(id); fail(new Error(`${method} timed out`)); }, timeoutMs);
      timer.unref?.();
      this.waiting.set(id, { ok, fail, timer });
      this.send({ id, method, params });
    });
  }
  notify(method: string, params: unknown) { this.send({ method, params }); }
  close() {
    this.closed = true;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.fail(new Error("closed")); }
    this.waiting.clear();
  }
}

// ---------- One server ----------

export type Diag = { line: number; col: number; message: string; code: string };
type Doc = {
  version: number; text: string; langId: string;
  sentAt: number;       // the publish count when it was last sent: a publish after it is about this text
  sentTime: number;     // and when
  seen: number;         // the publish count of its last diagnostics
  errors: Diag[];
  known?: Map<string, number>; // the errors the model knows of (see the top)
  before?: Map<string, number>; // its errors when files first changed under the server since the last report (Server.moved)
  used: number;
};
const keyOf = (d: Diag) => `${d.code}\u0000${d.message}`;
const tally = (ds: Diag[]) => { const m = new Map<string, number>(); for (const d of ds) m.set(keyOf(d), (m.get(keyOf(d)) ?? 0) + 1); return m; };

type Mark = { count: number; time: number }; // the publish count at a moment, and when it was

const pool = new Map<string, Server>();
// Stopped but not gone yet: out of the pool, still to be killed if the camp exits first.
const leaving = new Set<Server>();
const missingAt = new Map<string, number>(); // when no server was found, by pool key
let exitHooked = false;

// A server that died or never came up, by pool key: how often in a row, when it may be tried again,
// how long servers have run well since, and why (once its last words are in).
type Trouble = { link: string; root: string; count: number; cameUp: boolean; at: number; wait: number; well: number; why: string; told: boolean; words: Promise<void> };
const troubles = new Map<string, Trouble>();
const clock = () => (seams.now ?? Date.now)();

// The line of a server's stderr that says what went wrong: the last that reads like an error, not a
// stack's frame; else its last few lines. Without any, how it ended.
export function lastWords(stderr: string, ended: string): string {
  const lines = stderr.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const said = lines.filter((l) => !/^(?:at |\d+: |-{3,}|<-{2,})/.test(l) && /error\b|fatal|panic|exception|cannot|can't|not found|no such|denied|killed|out of memory/i.test(l)).pop();
  return (said ?? (lines.slice(-3).join(" ") || ended)).slice(0, 300);
}
// What's wrong with a server that isn't running because it keeps failing, and when it's tried again.
const inWords = (t: Trouble) => `${t.cameUp ? (t.count > 1 ? `keeps stopping (${t.count} times now)` : "stopped") : "didn't start"}${t.why ? `: ${t.why.replace(/\.$/, "")}` : ""}`;
const TRY_AGAIN = "turn Language servers off and on again in the folder's settings";

// The folder's servers may be tried again now, whatever went wrong: its setting was set again.
export function lspTryAgain(link: string): void {
  for (const [key, t] of troubles) if (t.link === link) troubles.delete(key);
  missingAt.clear();
}

// A server's sandbox: read-only, but for its caches (and temp, which every sandboxed command has).
// .env files in the folder are covered over, as they are for the crew's commands.
// This outpost's whole camp/ is hidden, not the list of its private files a command's plan has
// (sandboxUnreadable in tools.tool.ts): a server works for no one crew member or run, outlives
// the run that started it, and has no use for anything there.
export const serverPlan = (root: string, caches: string[]): SandboxPlan =>
  ({ writable: caches.filter((c) => existsSync(c)).map(realOf), unreadable: [join(realOf(outpostDir()), CAMP)], envRoots: [root] });

class Server {
  readonly proc: ChildProcess;
  readonly rpc: Rpc;
  readonly ready: Promise<boolean>;
  up = false;
  dead = false;      // no longer used (stopped, or it exited)
  exited = false;
  private stopping = false;
  private failed = false;            // its death is counted (once)
  private upAt = 0;
  private onWords!: () => void;
  readonly words$ = new Promise<void>((r) => { this.onWords = r; }); // resolved once why it ended is known
  tell?: (text: string) => void;     // who last asked for it, to be told if it keeps dying
  // Files being edited right now (a count of the edits on each): new on disk, but the edit's to send.
  editing = new Map<string, number>();
  moved: Mark | null = null;         // when files last changed under it that no edit has taken in yet
  private onExit!: () => void;
  readonly gone$ = new Promise<void>((r) => { this.onExit = r; }); // resolved once its process has exited
  docs = new Map<string, Doc>();
  publishes = 0;
  lastPublish = 0;
  private wake = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: ReturnType<typeof setTimeout>;
  used = Date.now();
  stderr = "";
  why = "";
  caps: Record<string, unknown> = {}; // what it said it can do

  constructor(readonly key: string, readonly link: string, readonly root: string, readonly lang: Lang, found: Found, kind: SandboxKind | null) {
    const env = childEnv({ GOPROXY: "off" });
    const opts = { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], detached: true };
    if (kind) {
      const caches = SPECS[lang].caches();
      for (const c of caches) { try { mkdirSync(c, { recursive: true }); } catch { /* left out */ } }
      const { file, args } = sandboxed(`exec ${[found.bin, ...found.args].map(shq).join(" ")}`, serverPlan(root, caches), kind);
      this.proc = spawn(file, args, opts);
    } else {
      this.proc = spawn(found.bin, found.args, opts);
    }
    // (Killed outright, this process closes its pipes and no more: a server that takes no notice, or
    // what it started, a tsserver or a cargo check, is stopped by the leash.)
    leash(this.proc, "SIGTERM", { group: true });
    this.proc.on("error", (e) => { this.ended(e.message); this.onWords(); });
    this.proc.on("exit", (code, signal) => this.ended(signal ? `it was ended by ${signal}` : `it exited with code ${code}`));
    this.proc.on("close", () => this.onWords()); // (its stderr read to the end, which can come after its exit)
    this.proc.stderr?.on("data", (c: Buffer) => { this.stderr = (this.stderr + c.toString("utf8")).slice(-8000); });
    this.proc.stdin?.on("error", () => { /* it went away; exit says so */ });
    this.rpc = new Rpc(this.proc.stdin!, this.proc.stdout!, (m, p) => this.notified(m, p), (m, p) => this.asked(m, p));
    const uri = pathToFileURL(root).href;
    this.ready = this.rpc.request("initialize", {
      processId: null, // (inside bubblewrap our pid isn't theirs; the camp stops them itself)
      clientInfo: { name: "outpost" },
      rootUri: uri, rootPath: root, workspaceFolders: [{ uri, name: basename(root) }],
      capabilities: {
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: false }, publishDiagnostics: { versionSupport: true, relatedInformation: false },
          definition: { linkSupport: true }, references: {}, hover: { contentFormat: ["markdown", "plaintext"] },
        },
        workspace: { configuration: true, workspaceFolders: true },
        window: { workDoneProgress: false },
      },
      initializationOptions: SPECS[lang].init ?? {},
    }, READY_MS).then((result: any) => {
      if (result?.capabilities && typeof result.capabilities === "object") this.caps = result.capabilities;
      this.rpc.notify("initialized", {});
      this.up = true;
      this.upAt = clock();
      return !this.dead;
    }, (e: Error) => { if (!this.exited) { this.failure(e.message); this.onWords(); } this.stop(); return false; });
    this.touch();
  }

  private asked(method: string, params: any): unknown {
    if (method === "workspace/configuration") return (params?.items ?? []).map((i: any) => SPECS[this.lang].settings?.[i?.section] ?? null);
    if (method === "workspace/workspaceFolders") return [{ uri: pathToFileURL(this.root).href, name: basename(this.root) }];
    return null; // client/registerCapability, window/workDoneProgress/create, and the rest
  }
  private notified(method: string, params: any) {
    if (method !== "textDocument/publishDiagnostics" || typeof params?.uri !== "string") return;
    let abs: string;
    try { abs = fileURLToPath(params.uri); } catch { return; }
    const doc = this.docs.get(abs);
    if (!doc) return;
    if (typeof params.version === "number" && params.version < doc.version) return; // about an older text
    this.publishes++;
    this.lastPublish = Date.now();
    doc.seen = this.publishes;
    doc.errors = (Array.isArray(params.diagnostics) ? params.diagnostics : [])
      .filter((d: any) => (d?.severity ?? 1) === 1 && typeof d?.message === "string")
      .map((d: any) => ({ line: (d.range?.start?.line ?? 0) + 1, col: (d.range?.start?.character ?? 0) + 1, message: d.message.trim(), code: d.code == null ? "" : String(d.code) }));
    for (const f of this.wake) f();
  }

  touch() {
    this.used = Date.now();
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), seams.idleMs ?? IDLE_MS);
    this.idle.unref?.();
  }

  // It died, or didn't come up, without being asked to stop: counted, so it isn't started over and
  // over. `ended` is how, for when it said nothing itself.
  private failure(ended: string) {
    if (this.stopping || this.failed) return;
    this.failed = true;
    const now = clock();
    const had = this.steady() ? undefined : troubles.get(this.key);
    const count = (had?.count ?? 0) + 1;
    // One that had come up is started again at once the first time.
    const n = this.up ? count - 1 : count;
    const t: Trouble = { link: this.link, root: this.root, count, cameUp: this.up, at: now, wait: n ? Math.min(RETRY_MS * 2 ** (n - 1), MAX_RETRY_MS) : 0, well: 0, why: "", told: had?.told ?? false, words: Promise.resolve() };
    troubles.set(this.key, t);
    if (troubles.size > 100) troubles.delete(troubles.keys().next().value!);
    const late = setTimeout(() => this.onWords(), LAST_WORDS_MS); late.unref?.();
    t.words = this.words$.then(() => {
      this.why = t.why = lastWords(this.stderr, ended);
      sayTrouble(t, this.lang, this.tell);
    });
  }
  // How long servers have run well since the last trouble, this one's time in it.
  private well = () => (this.up ? clock() - this.upAt : 0) + (troubles.get(this.key)?.well ?? 0);
  private steady = () => this.up && this.well() >= STEADY_MS;

  // Files changed on disk other than by the edit being checked: what each open file's errors were is
  // kept, so what comes of it isn't put down to the next edit (foldMoved).
  private outside() {
    this.moved = { count: this.publishes, time: Date.now() };
    for (const doc of this.docs.values()) doc.before ??= tally(doc.errors);
  }
  // What changed files brought about is known: it's nothing the next edit did.
  foldMoved() {
    for (const doc of this.docs.values()) {
      if (doc.before && doc.known) for (const [k, n] of tally(doc.errors)) { const more = n - (doc.before.get(k) ?? 0); if (more > 0) doc.known.set(k, (doc.known.get(k) ?? 0) + more); }
      doc.before = undefined;
    }
    this.moved = null;
  }
  // Sends again every open file that's another on disk by now (closes one that's gone): a command, a
  // branch switch or a hook may have changed it since it was last sent. `now` are texts to take for a
  // file's instead of what's on disk. A file in the middle of an edit is left to that edit.
  async refresh(now: ReadonlyMap<string, string | null> = new Map()): Promise<void> {
    const open = [...this.docs.keys()].filter((abs) => now.has(abs) || !this.editing.has(abs));
    const texts = await Promise.all(open.map(async (abs) => (now.has(abs) ? now.get(abs)! : readFile(abs, "utf8").catch(() => null))));
    if (this.dead) return;
    const differ = open.map((abs, i) => [abs, texts[i]] as const).filter(([abs, text]) => this.docs.has(abs) && this.docs.get(abs)!.text !== text);
    if (!differ.length) return;
    this.outside();
    for (const [abs, text] of differ) this.sync(abs, text, false);
  }

  // Sends a file's text: opens it, or changes it if the server has another. Null closes it.
  sync(abs: string, text: string | null, use = true): Doc | null {
    const uri = pathToFileURL(abs).href;
    const doc = this.docs.get(abs);
    if (text === null) {
      if (doc) { this.rpc.notify("textDocument/didClose", { textDocument: { uri } }); this.docs.delete(abs); }
      return null;
    }
    if (!doc) {
      const langId = LANGUAGE_ID[extname(abs).toLowerCase()]?.[1] ?? this.lang;
      const fresh: Doc = { version: 1, text, langId, sentAt: this.publishes, sentTime: Date.now(), seen: -1, errors: [], used: Date.now() };
      this.docs.set(abs, fresh);
      this.rpc.notify("textDocument/didOpen", { textDocument: { uri, languageId: langId, version: 1, text } });
      this.closeOldest();
      return fresh;
    }
    if (use) doc.used = Date.now();
    if (doc.text !== text) {
      doc.version++;
      doc.text = text;
      doc.sentAt = this.publishes;
      doc.sentTime = Date.now();
      this.rpc.notify("textDocument/didChange", { textDocument: { uri, version: doc.version }, contentChanges: [{ text }] });
    }
    return doc;
  }
  private closeOldest() {
    if (this.docs.size <= MAX_OPEN) return;
    const oldest = [...this.docs].sort((a, b) => a[1].used - b[1].used).slice(0, this.docs.size - MAX_OPEN);
    for (const [abs] of oldest) this.sync(abs, null);
  }

  // Waits until every doc in `need` has diagnostics for the text last sent (or has gone noNewsMs
  // without any, so they haven't changed), and the server has been quiet a moment (more may
  // follow: tsserver's semantic errors come after its syntax ones). `also` are docs whose own text
  // didn't change but whose errors may have (they import what did): the same, for diagnostics after
  // publish count `since.count`, sent at `since.time`.
  settle(need: Doc[], until: number, also: Doc[] = [], since = { count: this.publishes, time: Date.now() }): Promise<boolean> {
    const quiet = seams.quietMs ?? SPECS[this.lang].quietMs;
    const noNews = seams.noNewsMs ?? SPECS[this.lang].noNewsMs;
    const all = [...need.map((d) => ({ d, mark: () => d.sentAt, time: () => d.sentTime })), ...also.filter((d) => !need.includes(d)).map((d) => ({ d, mark: () => Math.max(since.count, d.sentAt), time: () => Math.max(since.time, d.sentTime) }))];
    return new Promise((done) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (v: boolean) => { clearTimeout(timer); this.wake.delete(check); done(v); };
      const check = () => {
        clearTimeout(timer);
        if (this.dead) return finish(false);
        const now = Date.now();
        if (now >= until) return finish(false);
        const waiting = all.filter((w) => w.d.seen <= w.mark());
        // (Only for a file it has spoken of before: the first word about a file always comes.)
        if (waiting.every((w) => w.d.seen >= 0 && now - w.time() >= noNews)) {
          const left = quiet - (now - this.lastPublish);
          if (left <= 0) return finish(true);
          timer = setTimeout(check, Math.min(left, until - now));
        } else timer = setTimeout(check, Math.min(until - now, ...waiting.filter((w) => w.d.seen >= 0).map((w) => noNews - (now - w.time()))));
        timer.unref?.();
      };
      this.wake.add(check);
      check();
    });
  }

  // One edit's work at a time, in order.
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const mine = this.queue.then(fn, fn);
    this.queue = mine.catch(() => undefined);
    return mine;
  }

  private gone() {
    if (pool.get(this.key) === this) pool.delete(this.key);
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.idle);
    for (const f of this.wake) f();
  }
  private ended(how: string) {
    if (this.exited) return;
    this.exited = true;
    this.onExit();
    leaving.delete(this);
    this.failure(how);
    this.gone();
    this.rpc.close();
  }
  kill(signal: NodeJS.Signals = "SIGKILL") {
    const pid = this.proc.pid;
    try {
      if (pid) process.kill(-pid, signal);
      else this.proc.kill(signal);
    } catch { try { this.proc.kill(signal); } catch { /* gone */ } }
  }
  // Asks it to stop, then makes sure.
  stop() {
    const polite = this.up && !this.dead;
    const t = troubles.get(this.key);
    if (t && !this.stopping && !this.failed) { if (this.steady()) troubles.delete(this.key); else t.well = this.well(); }
    this.stopping = true;
    this.gone();
    if (this.exited) return;
    leaving.add(this);
    const ask = polite ? this.rpc.request("shutdown", null, 1_000).then(() => this.rpc.notify("exit", null)) : Promise.resolve();
    void ask.catch(() => undefined).finally(() => {
      const t = setTimeout(() => { if (!this.exited) this.kill("SIGTERM"); }, 300); t.unref?.();
      const k = setTimeout(() => { if (!this.exited) this.kill("SIGKILL"); }, 2_000); k.unref?.();
    });
  }
  // The camp is exiting: no time to ask.
  killNow() { this.stopping = true; this.gone(); leaving.delete(this); if (!this.exited) this.kill("SIGKILL"); }
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
function realOf(p: string): string {
  try { return realpathSync.native(p); } catch { /* not there yet */ }
  try { return join(realpathSync.native(dirname(p)), basename(p)); } catch { return resolve(p); }
}

// Tells `tell` something once per folder, language and reason.
const told = new Set<string>();
function once(tell: ((text: string) => void) | undefined, key: string, text: string) {
  if (!tell || told.has(key)) return;
  told.add(key);
  if (told.size > 500) told.delete(told.values().next().value!);
  tell(text);
}

// Says that a server isn't being started for a while because it keeps failing: once, until it has run
// steadily again. (A death it's started again from at once isn't worth a word.)
function sayTrouble(t: Trouble, lang: Lang, tell?: (text: string) => void) {
  if (!tell || t.told || !t.wait || !t.why) return;
  t.told = true;
  tell(`The ${NAMES[lang]} language server for links/${t.link} ${inWords(t)}. Edits there aren't checked for errors until it runs again. It's tried again now and then, less often each time it fails; to have it tried at once, ${TRY_AGAIN}.`);
}

// The folder's server for `lang`, started if it isn't (when it may be). Null when it's off,
// refused, not installed, or being left alone for a while since it failed (lspTrouble says why).
export function serverFor(link: Link, lang: Lang, tell?: (text: string) => void): Server | null {
  const may = lspAllowed(link);
  if (!may.ok) {
    if (lspOn(link) && !byDefault(link)) once(tell, `refused|${link.name}`, `Language servers in links/${link.name} are off: ${may.why}.`);
    return null;
  }
  const root = realOf(linkRoot(link));
  const key = `${root}\u0000${lang}`;
  const have = pool.get(key);
  if (have && !have.dead) { have.touch(); if (tell) have.tell = tell; return have; }
  const trouble = troubles.get(key);
  if (trouble && clock() - trouble.at < trouble.wait) { sayTrouble(trouble, lang, tell); return null; }
  const missing = missingAt.get(key);
  if (missing && Date.now() - missing < RETRY_MS) return null;
  const found = findServer(lang, root, root === realOf(link.path) ? [] : [link.path]);
  if (!found) {
    missingAt.set(key, Date.now());
    const want = SPECS[lang].bins.map(([b]) => b).join(lang === "python" ? " or " : "");
    if (!byDefault(link)) once(tell, `missing|${link.name}|${lang}`, `No ${NAMES[lang]} language server for links/${link.name}, so edits there aren't checked for errors. Install ${want} in the project or on your PATH; the camp never downloads one.`);
    return null;
  }
  while (pool.size >= (seams.max ?? MAX_SERVERS)) {
    const oldest = [...pool.values()].sort((a, b) => a.used - b.used)[0];
    oldest.stop();
  }
  if (!exitHooked) { exitHooked = true; process.once("exit", killLspServersNow); }
  const server = new Server(key, link.name, root, lang, found, may.kind);
  server.tell = tell;
  pool.set(key, server);
  missingAt.delete(key);
  return server;
}

// Why the folder's server for `lang` isn't running, if it has been failing.
async function lspTrouble(link: Link, lang: Lang): Promise<string | null> {
  const t = troubles.get(`${realOf(linkRoot(link))}\u0000${lang}`);
  if (!t) return null;
  await t.words; // (at most LAST_WORDS_MS)
  const left = Math.ceil((t.at + t.wait - clock()) / 60_000);
  return `the ${NAMES[lang]} language server for links/${link.name} ${inWords(t)}; ${left > 0 ? `it's tried again in ${left === 1 ? "a minute" : `${left} minutes`}, or at once if you ${TRY_AGAIN}` : "ask again to have it started again"}`;
}

// ---------- Importers ----------

// What looking for importers needs of a folder's files, worked out once per listing: each language's
// files by their folder, and the folders with a package.json.
type Sources = { byLang: Map<Lang, Map<string, string[]>>; packageDirs: string[] };
const sourcesOf = new WeakMap<FileList, Sources>();
function sources(list: FileList): Sources {
  const had = sourcesOf.get(list);
  if (had) return had;
  const out: Sources = { byLang: new Map(), packageDirs: [] };
  for (const f of list.files) {
    const lang = langOf(f);
    if (!lang) { if (basename(f) === "package.json") out.packageDirs.push(dirname(f)); continue; }
    let dirs = out.byLang.get(lang);
    if (!dirs) out.byLang.set(lang, dirs = new Map());
    const dir = dirname(f);
    const there = dirs.get(dir);
    if (there) there.push(f); else dirs.set(dir, [f]);
  }
  sourcesOf.set(list, out);
  return out;
}
// Those files, the nearest folder's first.
function* nearest(dirs: Map<string, string[]>, from: string): Generator<string> {
  const far = (dir: string) => (dir === from ? 0 : relative(from, dir).split(sep).length);
  for (const { files } of [...dirs].map(([dir, files]) => ({ files, far: far(dir) })).sort((a, b) => a.far - b.far)) yield* files;
}

// Whether a file imports the edited one is read from its import lines, resolved the way the
// language does it (the configs and package.json files that takes are read once a while per folder):
// - TypeScript and JavaScript: relative paths; the nearest tsconfig.json's or jsconfig.json's
//   `paths` and `baseUrl` (through its `extends`); and the folder's own packages by name (a
//   package importing itself, or another in the same monorepo), through `exports`, `main` and the
//   like, and their src/ for a dist/ or lib/.
// - Python: relative and absolute module paths, from the folder and its src/.
// - Go: the edited file's package is all its files, so the others in its folder; and the files
//   that import its package path (go.mod's module path and the folder under it).
// - Rust: the module's path in its crate, in `crate::…` (or `<crate>::…` from another crate of the
//   folder), `super::…` from its siblings, and the parent that declares it (`mod name;`).
// The import graph, not the code map's names (tags.service.ts): a name used is not a file
// imported, common names would bring in strangers, and the map is kept up to date by HEAD's blobs,
// not by the edit that just happened.

const TS_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"'\n]+)["']/g;
const PY_IMPORT = /^[ \t]*(?:from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+\(?([\w ,\t*]+)|import[ \t]+([\w., \t]+))/gm;
const GO_IMPORT = /^[ \t]*import[ \t]*(?:\(([^)]*)\)|(?:[\w.]+[ \t]+)?"([^"\n]+)")/gm;
const stripExt = (p: string) => p.replace(/\.(?:[cm]?[jt]sx?|d\.ts)$/i, "");
const posix = (p: string) => p.split(sep).join("/");
const within = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);

// Reads JSON with comments and trailing commas (tsconfig.json, jsconfig.json). Null if it can't.
const readJsonc = (file: string): any => { const text = readText(file); return text === null ? null : parseJsonc(text); };
function parseJsonc(text: string): any {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; }
    else if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 1; }
    else out += c;
  }
  try { return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")); } catch { return null; }
}

// ---- TypeScript and JavaScript ----

type TsConfig = { paths: [string, string[]][]; pathsBase: string; baseUrl: string | null };
type TsPackage = { name: string; dir: string; json: any };
// What one folder knows for resolving: the configs and packages it has, kept for a little while.
type TsResolver = { at: number; configs: Map<string, TsConfig | null>; packages: Map<string, TsPackage> | null };
const tsResolvers = new Map<string, TsResolver>();
function tsResolver(root: string): TsResolver {
  const had = tsResolvers.get(root);
  if (had && Date.now() - had.at < 10_000) return had;
  const r: TsResolver = { at: Date.now(), configs: new Map(), packages: null };
  tsResolvers.set(root, r);
  if (tsResolvers.size > 50) tsResolvers.delete(tsResolvers.keys().next().value!);
  return r;
}

// One config file's paths and baseUrl, through its extends (the nearer one wins).
function loadTsConfig(file: string, depth = 0): TsConfig | null {
  const json = readJsonc(file);
  if (!json || typeof json !== "object") return null;
  const dir = dirname(file);
  let base: TsConfig = { paths: [], pathsBase: dir, baseUrl: null };
  const ext = Array.isArray(json.extends) ? json.extends : json.extends ? [json.extends] : [];
  for (const e of ext) {
    if (typeof e !== "string" || depth > 5) continue;
    const cands = e.startsWith(".") || e.startsWith("/") ? [resolve(dir, e), resolve(dir, e + ".json"), join(resolve(dir, e), "tsconfig.json")]
      : [join(dir, "node_modules", e), join(dir, "node_modules", e + ".json"), join(dir, "node_modules", e, "tsconfig.json")];
    const found = cands.find((c) => { try { return statSync(c).isFile(); } catch { return false; } });
    const parent = found ? loadTsConfig(found, depth + 1) : null;
    if (parent) base = { paths: parent.paths.length ? parent.paths : base.paths, pathsBase: parent.paths.length ? parent.pathsBase : base.pathsBase, baseUrl: parent.baseUrl ?? base.baseUrl };
  }
  const co = json.compilerOptions ?? {};
  const baseUrl = typeof co.baseUrl === "string" ? resolve(dir, co.baseUrl) : base.baseUrl;
  if (co.paths && typeof co.paths === "object") {
    const paths = Object.entries(co.paths as Record<string, unknown>).map(([k, v]) => [k, (Array.isArray(v) ? v : []).filter((s): s is string => typeof s === "string")] as [string, string[]]);
    return { paths, pathsBase: baseUrl ?? dir, baseUrl };
  }
  // (paths from an extended config stay relative to where they were written, or to the baseUrl)
  return { paths: base.paths, pathsBase: typeof co.baseUrl === "string" && base.paths.length ? baseUrl! : base.pathsBase, baseUrl };
}
// The config that governs a file: the nearest tsconfig.json or jsconfig.json up to the folder's root.
function tsConfigFor(r: TsResolver, dir: string, root: string): TsConfig | null {
  if (r.configs.has(dir)) return r.configs.get(dir)!;
  let found: TsConfig | null = null;
  const file = ["tsconfig.json", "jsconfig.json"].map((n) => join(dir, n)).find((f) => existsSync(f));
  if (file) found = loadTsConfig(file);
  else if (dir !== root && within(dirname(dir), root)) found = tsConfigFor(r, dirname(dir), root);
  r.configs.set(dir, found);
  return found;
}
// The folder's own packages, by name, from the package.json files listed in it.
async function tsPackages(r: TsResolver, dirs: string[]): Promise<Map<string, TsPackage>> {
  if (r.packages) return r.packages;
  const out = new Map<string, TsPackage>();
  for (let i = 0; i < dirs.length; i += READ_AT_ONCE) {
    const some = dirs.slice(i, i + READ_AT_ONCE);
    const texts = await Promise.all(some.map((d) => readFile(join(d, "package.json"), "utf8").catch(() => null)));
    some.forEach((dir, j) => {
      const json = texts[j] === null ? null : parseJsonc(texts[j]!);
      if (typeof json?.name === "string" && !out.has(json.name)) out.set(json.name, { name: json.name, dir, json });
    });
  }
  return r.packages = out;
}
// Every path a package.json's `exports` value can lead to (all conditions).
function leaves(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) leaves(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) leaves(x, out);
  return out;
}
const star = (pattern: string, spec: string): string | null => {
  const i = pattern.indexOf("*");
  if (i < 0) return pattern === spec ? "" : null;
  const pre = pattern.slice(0, i), post = pattern.slice(i + 1);
  return spec.length >= pre.length + post.length && spec.startsWith(pre) && spec.endsWith(post) ? spec.slice(pre.length, spec.length - post.length) : null;
};
// Where a specifier in a package of the folder leads: the paths it may be (without extensions).
function packageTargets(pkg: TsPackage, sub: string): string[] {
  const out: string[] = [];
  const add = (rel: string) => {
    const p = resolve(pkg.dir, rel);
    out.push(p);
    // Built output stands for its source: dist/x.js is src/x.ts.
    const m = /^(?:\.\/)?(?:dist|build|lib|out)\/(.*)$/.exec(rel);
    if (m) out.push(resolve(pkg.dir, "src", m[1]));
  };
  const exp = pkg.json.exports;
  const key = sub ? `./${sub}` : ".";
  if (typeof exp === "string" || Array.isArray(exp)) { if (!sub) for (const l of leaves(exp)) add(l); }
  else if (exp && typeof exp === "object") {
    const keyed = Object.keys(exp).some((k) => k.startsWith("."));
    if (!keyed) { if (!sub) for (const l of leaves(exp)) add(l); }
    else for (const [k, v] of Object.entries(exp)) {
      const s = star(k, key);
      if (s !== null) for (const l of leaves(v)) add(l.replace(/\*/g, s));
    }
  }
  if (sub) { add(sub); add(join("src", sub)); }
  else {
    for (const f of ["source", "types", "typings", "module", "main"]) if (typeof pkg.json[f] === "string") add(pkg.json[f]);
    add("index"); add(join("src", "index"));
  }
  return out;
}
// The paths an import in `from` may lead to, without extensions.
function tsTargets(spec: string, from: string, root: string, r: TsResolver, packages: Map<string, TsPackage>): string[] {
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") return [resolve(dirname(from), spec)];
  if (spec.startsWith("/") || /^[a-z]+:/i.test(spec)) return []; // (node:fs, https://…)
  const out: string[] = [];
  const cfg = tsConfigFor(r, dirname(from), root);
  if (cfg) {
    for (const [pattern, subs] of cfg.paths) {
      const s = star(pattern, spec);
      if (s !== null) for (const sub of subs) out.push(resolve(cfg.pathsBase, sub.replace(/\*/g, s)));
    }
    if (cfg.baseUrl) out.push(resolve(cfg.baseUrl, spec));
  }
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  const pkg = packages.get(name);
  if (pkg) out.push(...packageTargets(pkg, parts.slice(spec.startsWith("@") ? 2 : 1).join("/")));
  return out;
}
async function tsImporter(target: string, root: string, packageDirs: string[]): Promise<(from: string, text: string) => boolean> {
  const want = stripExt(target);
  const r = tsResolver(root);
  const packages = await tsPackages(r, packageDirs);
  const hit = (p: string) => { const s = stripExt(p); return s === want || join(s, "index") === want; };
  return (from, text) => {
    for (const m of text.matchAll(TS_IMPORT)) if (tsTargets(m[1], from, root, r, packages).some(hit)) return true;
    return false;
  };
}

// ---- Python ----

function pyImporter(target: string, root: string): (from: string, text: string) => boolean {
  const want = target.replace(/\.pyi?$/, "").replace(/[\\/]__init__$/, "");
  const asPath = (base: string, dotted: string) => (dotted ? join(base, ...dotted.split(".")) : base);
  const bases = [root, join(root, "src")];
  return (from, text) => {
    for (const m of text.matchAll(PY_IMPORT)) {
      const names = (m[2] ?? "").split(",").map((s) => s.trim()).filter((s) => /^\w+$/.test(s));
      const mods: string[] = [];
      if (m[1] !== undefined) {
        const dots = /^\.*/.exec(m[1])![0].length;
        const rest = m[1].slice(dots);
        const starts = dots ? [resolve(dirname(from), ...Array(dots - 1).fill(".."))] : bases;
        for (const b of starts) { const p = asPath(b, rest); mods.push(p, ...names.map((n) => join(p, n))); }
      } else {
        for (const mod of (m[3] ?? "").split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean)) for (const b of bases) mods.push(asPath(b, mod));
      }
      if (mods.includes(want)) return true;
    }
    return false;
  };
}

// ---- Go ----

// The nearest file named `name` from `dir` up to the folder's root.
function upTo(dir: string, root: string, name: string): string | null {
  for (let d = dir; within(d, root); d = dirname(d)) {
    if (existsSync(join(d, name))) return join(d, name);
    if (d === root) break;
  }
  return null;
}
// The import path of the package in `dir` (go.mod's module path and the folder under it).
function goPackagePath(dir: string, root: string): string | null {
  const mod = upTo(dir, root, "go.mod");
  if (!mod) return null;
  const m = /^[ \t]*module[ \t]+"?([^"\s]+)"?/m.exec(readText(mod) ?? "");
  if (!m) return null;
  const rel = posix(relative(dirname(mod), dir));
  return rel ? `${m[1]}/${rel}` : m[1];
}
function goImports(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(GO_IMPORT)) {
    if (m[2]) out.push(m[2]);
    else for (const s of (m[1] ?? "").matchAll(/"([^"\n]+)"/g)) out.push(s[1]);
  }
  return out;
}
function goImporter(target: string, root: string): { same: (f: string) => boolean; test: (from: string, text: string) => boolean } {
  const dir = dirname(target);
  const pkg = goPackagePath(dir, root);
  return {
    same: (f) => dirname(f) === dir,
    test: (_from, text) => !!pkg && goImports(text).includes(pkg),
  };
}

// ---- Rust ----

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A use of `prefix::a::b` (or `prefix::a::{…, b, …}`).
const rustPath = (prefix: string, segs: string[]) => {
  const head = [prefix, ...segs.slice(0, -1)].map(esc).join("\\s*::\\s*");
  const last = esc(segs[segs.length - 1]);
  return new RegExp(`(?<![\\w:])${head}\\s*::\\s*(?:${last}\\b|\\{[^}]*\\b${last}\\b)`);
};
// The `name = "…"` of a Cargo.toml table ([package], [lib]), read line by line up to the next table's
// header, so a value with a "[" in it (crate-type = ["cdylib"]) doesn't end the table early.
export function tomlName(text: string, table: string): string | null {
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) { inside = new RegExp(`^\\[[ \\t]*${esc(table)}[ \\t]*\\][ \\t]*(?:#.*)?$`).test(line); continue; }
    const m = inside ? /^[ \t]*name[ \t]*=[ \t]*"([^"]+)"/.exec(line) : null;
    if (m) return m[1];
  }
  return null;
}
// Where a .rs file sits in its crate: the crate's folder and name, and its module path (null when
// the file is a crate of its own: a binary in src/bin, a test, an example, a build script).
function rustModule(target: string, root: string): { crateDir: string; crate: string | null; segs: string[] | null } | null {
  const toml = upTo(dirname(target), root, "Cargo.toml");
  if (!toml) return null;
  const crateDir = dirname(toml);
  const text = readText(toml) ?? "";
  const crate = (tomlName(text, "lib") ?? tomlName(text, "package") ?? "").replace(/-/g, "_") || null;
  const rel = posix(relative(join(crateDir, "src"), target)).replace(/\.rs$/, "");
  if (rel.startsWith("../") || rel.startsWith("bin/")) return { crateDir, crate, segs: null };
  const segs = rel.split("/");
  if (segs[segs.length - 1] === "mod") segs.pop();
  if (segs.length === 1 && (segs[0] === "lib" || segs[0] === "main")) segs.pop();
  return { crateDir, crate, segs };
}
function rustImporter(target: string, root: string): ((from: string, text: string) => boolean) | null {
  const at = rustModule(target, root);
  if (!at?.segs) return null;
  const { crateDir, crate, segs } = at;
  const src = join(crateDir, "src");
  const inCrate = (f: string) => within(dirname(f), src);
  // From another crate of the folder, by the crate's name.
  const other = crate ? (segs.length ? rustPath(crate, segs) : new RegExp(`(?<![\\w:])${esc(crate)}\\s*::`)) : null;
  if (!segs.length) return (from, text) => !inCrate(from) && !!other?.test(text);
  const own = rustPath("crate", segs);
  const name = segs[segs.length - 1];
  const sup = new RegExp(`(?<![\\w:])super\\s*::\\s*(?:${esc(name)}\\b|\\{[^}]*\\b${esc(name)}\\b)`);
  const decl = new RegExp(`^[ \\t]*(?:pub(?:\\([^)]*\\))?[ \\t]+)?mod[ \\t]+${esc(name)}[ \\t]*;`, "m");
  // Its siblings (whose `super` is its parent), and its parent's file.
  const sibDir = basename(target) === "mod.rs" ? dirname(dirname(target)) : dirname(target);
  const parents = segs.length === 1 ? [join(src, "lib.rs"), join(src, "main.rs")] : [`${join(src, ...segs.slice(0, -1))}.rs`, join(src, ...segs.slice(0, -1), "mod.rs")];
  return (from, text) => {
    if (!inCrate(from)) return !!other?.test(text);
    if (own.test(text)) return true;
    if (parents.includes(from) && decl.test(text)) return true;
    const fromDir = basename(from) === "mod.rs" ? dirname(dirname(from)) : dirname(from);
    return fromDir === sibDir && sup.test(text);
  };
}

// The files in the folder that import `abs` (at most MAX_IMPORTERS: the nearest first).
// `budgetMs` is for reading the files, counted once they're listed and the resolving is set up:
// the listing (git, under its own timeout) and the configs are paid for either way, and a slow
// one mustn't leave no time to read anything. The nearest MIN_READ are read whatever the clock.
export async function importersOf(abs: string, root: string, budgetMs = 300): Promise<string[]> {
  const lang = langOf(abs);
  if (!lang) return [];
  const { byLang, packageDirs } = sources(await filesIn(root));
  const out: string[] = [];
  let test: ((from: string, text: string) => boolean) | null;
  let same: (f: string) => boolean = () => false;
  if (lang === "typescript") test = await tsImporter(abs, root, packageDirs);
  else if (lang === "python") test = pyImporter(abs, root);
  else if (lang === "go") ({ test, same } = goImporter(abs, root));
  else test = rustImporter(abs, root);
  // (A Go package's own files take at most half the places, so the packages that import it get some.)
  let sameLeft = MAX_IMPORTERS / 2;
  const until = Date.now() + budgetMs;
  let looked = 0;
  const enough = () => out.length >= MAX_IMPORTERS || (looked >= MIN_READ && Date.now() > until);
  const inCamp = campCheck();
  const look = async (batch: string[]) => {
    // (A file in the project can be a symlink into an outpost's camp/: its text isn't read, nor handed to a server.)
    const camps = await Promise.all(batch.map(async (f) => inCamp(await realpath(f).catch(() => f))));
    const some = batch.filter((_, i) => !camps[i]);
    const texts = await Promise.all(some.map(async (f) => {
      if (same(f) || !test) return null;
      try { return (await stat(f)).size > 512 * 1024 ? null : await readFile(f, "utf8"); } catch { return null; }
    }));
    for (const [i, f] of some.entries()) {
      if (enough()) return;
      looked++;
      if (same(f)) { if (sameLeft-- > 0) out.push(f); } else if (texts[i] !== null && test!(f, texts[i]!)) out.push(f);
    }
  };
  let next: string[] = [];
  for (const f of nearest(byLang.get(lang) ?? new Map(), dirname(abs))) {
    if (f === abs) continue;
    if (next.push(f) < READ_AT_ONCE) continue;
    await look(next);
    next = [];
    if (enough()) return out;
  }
  await look(next);
  return out;
}

// ---------- Before and after an edit ----------

const readText = (abs: string): string | null => { try { return readFileSync(abs, "utf8"); } catch { return null; } };

// A command ran in the folder: files may have come or gone, so they're listed again when next needed.
export const lspFilesMoved = (link: Link) => filesMoved(realOf(linkRoot(link)));

// Starts the folder's servers before they're needed, on any tool call that works in the folder: the
// file it names (opened, so its errors before any edit are known), or the languages the folder has.
export function lspWarm(link: Link, files: string[], tell?: (text: string) => void): void {
  if (!lspAllowed(link).ok) { if (lspOn(link)) serverFor(link, "typescript", tell); return; }
  const langs = new Set(files.map(langOf).filter((l): l is Lang => !!l));
  if (!langs.size) {
    const root = linkRoot(link);
    for (const lang of LANGS) if (SPECS[lang].markers.some((m) => existsSync(join(root, m)))) langs.add(lang);
  }
  for (const lang of langs) {
    const server = serverFor(link, lang, tell);
    if (!server) continue;
    const mine = files.filter((f) => langOf(f) === lang).map(realOf);
    if (!mine.length) continue;
    void server.serial(async () => {
      if (!(await server.ready)) return;
      for (const abs of mine) { if (!server.docs.has(abs)) { const t = readText(abs); if (t !== null) server.sync(abs, t); } }
    });
  }
}

export type LspReport = { text: string; count: number; server: string };
// Either `after` the edit or, if it came to nothing, `drop` must be called: until then the files are
// taken to be in the middle of it.
export type LspEdit = { after: (changed: string[], budgetMs?: number) => Promise<LspReport | null>; drop: () => void };

// Before an edit: the files as they are now, and the files that import them, so what the edit
// breaks can be told from what was broken already. Null when the folder has none of this.
export async function lspBeforeEdit(link: Link, files: string[], tell?: (text: string) => void): Promise<LspEdit | null> {
  if (!lspOn(link)) return null;
  const byLang = new Map<Lang, string[]>();
  for (const f of files) { const l = langOf(f); if (l) byLang.set(l, [...(byLang.get(l) ?? []), realOf(f)]); }
  if (!byLang.size) return null;
  const jobs: { server: Server; edited: string[]; old: Map<string, string | null> }[] = [];
  const letGo = ({ server, edited }: (typeof jobs)[number]) => {
    for (const abs of edited) { const n = (server.editing.get(abs) ?? 1) - 1; if (n > 0) server.editing.set(abs, n); else server.editing.delete(abs); }
  };
  try {
    for (const [lang, edited] of byLang) {
      const server = serverFor(link, lang, tell);
      if (!server) continue;
      const old = new Map<string, string | null>();
      for (const abs of edited) { old.set(abs, readText(abs)); server.editing.set(abs, (server.editing.get(abs) ?? 0) + 1); }
      jobs.push({ server, edited, old });
      for (const abs of edited) for (const imp of await importersOf(abs, server.root).catch(() => [])) if (!old.has(imp)) old.set(imp, readText(imp));
    }
  } catch (e) { jobs.forEach(letGo); throw e; }
  if (!jobs.length) return null;
  let over = false;
  const shown = (server: Server, abs: string) => `links/${link.name}/${relative(server.root, abs).split(sep).join("/")}`;
  return {
    drop: () => { if (!over) { over = true; jobs.forEach(letGo); } },
    after: async (changed, budgetMs) => {
      if (over) return null;
      over = true;
      const now = new Set(changed.map(realOf));
      const reportBy = Date.now() + (budgetMs ?? seams.budgetMs ?? BUDGET_MS);
      const lines: string[] = [];
      const names: string[] = [];
      await Promise.all(jobs.map(async (job) => {
        const { server, edited, old } = job;
        const mine = edited.filter((abs) => now.has(abs));
        if (!mine.length) return letGo(job);
        if (mine.some((abs) => old.get(abs) === null)) filesMoved(server.root); // (a new file: it may import the next one edited)
        let late = false;
        const work = server.serial(async () => {
          const workBy = Date.now() + WORK_MS;
          if (!(await Promise.race([server.ready, until(workBy).then(() => false)]))) return null;
          // Whatever else has changed since the server last heard: what comes of that isn't this edit's.
          await server.refresh(old);
          // The files as they were before the edit: their errors then are what's known, unless
          // the model has been told of more since.
          const fresh: Doc[] = [];
          for (const [abs, text] of old) {
            if (text === null) { server.sync(abs, null); continue; }
            const was = server.docs.get(abs)?.version;
            const doc = server.sync(abs, text)!;
            if (doc.version !== was || doc.seen <= doc.sentAt || !doc.known) fresh.push(doc);
          }
          const rest = server.moved ? [...old.keys()].map((abs) => server.docs.get(abs)).filter((d): d is Doc => !!d && !fresh.includes(d)) : [];
          if ((fresh.length || rest.length) && !(await server.settle(fresh, workBy, rest, server.moved ?? undefined))) return null;
          for (const doc of fresh) doc.before = undefined;
          server.foldMoved();
          for (const doc of fresh) {
            const was = tally(doc.errors);
            if (doc.known) for (const [k, n] of was) doc.known.set(k, Math.max(n, doc.known.get(k) ?? 0));
            else doc.known = was;
          }
          // A file the edit made: nothing was known of it.
          const made = mine.filter((abs) => old.get(abs) === null);
          // The edit. The importers' errors come after it, maybe well after the edited files' own:
          // they're waited for too (the ones open; a busy server may have closed one).
          const since = { count: server.publishes, time: Date.now() };
          const docs: Doc[] = [];
          for (const abs of mine) {
            const text = readText(abs);
            const doc = text === null ? null : server.sync(abs, text);
            if (doc) { if (made.includes(abs)) doc.known = new Map(); docs.push(doc); }
          }
          const importers = [...old.keys()].filter((abs) => !mine.includes(abs)).map((abs) => server.docs.get(abs)).filter((d): d is Doc => !!d);
          if (!docs.length || !(await server.settle(docs, workBy, importers, since))) return null;
          if (late) return null; // (too late to say: what it found is said after the next edit)
          // What's new: errors beyond the ones known, in the edited files and their importers.
          const found: string[] = [];
          for (const [abs] of old) {
            const doc = server.docs.get(abs);
            if (!doc || !doc.known) continue;
            const left = new Map(doc.known);
            for (const d of doc.errors) {
              const k = keyOf(d);
              const n = left.get(k) ?? 0;
              if (n > 0) { left.set(k, n - 1); continue; }
              found.push(`${shown(server, abs)}:${d.line}:${d.col}: ${d.message}${d.code ? ` (${server.lang === "typescript" && /^\d+$/.test(d.code) ? `TS${d.code}` : d.code})` : ""}${mine.includes(abs) ? "" : "  [imports the edited file]"}`);
            }
            doc.known = tally(doc.errors);
          }
          return found;
        }).finally(() => letGo(job));
        const said = await Promise.race([work, until(reportBy).then(() => { late = true; return null; })]);
        server.touch();
        if (said?.length) { lines.push(...said); names.push(NAMES[server.lang]); }
      }));
      if (!lines.length) return null;
      let text = lines.slice(0, SHOW_MAX).join("\n");
      if (text.length > SHOW_CHARS) text = text.slice(0, SHOW_CHARS) + "\n…";
      if (lines.length > SHOW_MAX) text += `\n(and ${lines.length - SHOW_MAX} more)`;
      const server = [...new Set(names)].join(" and ");
      return {
        count: lines.length, server,
        text: `[The ${server} language server found ${lines.length === 1 ? "an error" : `${lines.length} errors`} after this edit that ${lines.length === 1 ? "wasn't" : "weren't"} there before:]\n${text}`,
      };
    },
  };
}

// One tool call's edits, in however many folders: a handle for each, opened before `work` and all let
// go of however it ends. (One left open would have its file skipped whenever its server catches up.)
// A server that can't be asked is no reason to refuse the edit.
export async function withLspEdits<T>(edits: Iterable<readonly [Link, string[]]>, tell: ((text: string) => void) | undefined, work: (lsp: ReadonlyMap<Link, LspEdit | null>) => Promise<T>): Promise<T> {
  const lsp = new Map<Link, LspEdit | null>();
  try {
    for (const [link, files] of edits) lsp.set(link, await lspBeforeEdit(link, files, tell).catch(() => null));
    return await work(lsp);
  } finally { for (const e of lsp.values()) e?.drop(); }
}

const until = (at: number) => new Promise<void>((done) => { const t = setTimeout(done, Math.max(0, at - Date.now())); t.unref?.(); });

// ---------- Navigation and diagnostics (symbols, find_references, diagnostics) ----------
//
// The tools ask the folder's server only when it's on for the folder and allowed to run; a server
// that isn't up yet is started and given NAV_START_MS, and otherwise they answer from tree-sitter
// (by name) and say so. Positions in and out are 1-based lines and columns in UTF-16 units, as
// the protocol counts them; paths are real paths under the server's root.

const NAV_START_MS = 5_000;   // the most a tool waits for a server that's still starting
const NAV_ASK_MS = 8_000;     // the most one question may take
const DIAG_MS = 10_000;       // the most diagnostics waits for the server's word on the files

export type Place = { path: string; line: number; col: number };
export type Nav = {
  lang: Lang; name: string; root: string;
  can: { definition: boolean; references: boolean; hover: boolean };
  // Null when the server didn't answer (in time, or at all); an empty list when it found nothing.
  definition(abs: string, line: number, col: number): Promise<Place[] | null>;
  references(abs: string, line: number, col: number): Promise<Place[] | null>;
  hover(abs: string, line: number, col: number): Promise<string | null>;
};

const placeOf = (loc: any): Place | null => {
  const uri = loc?.targetUri ?? loc?.uri;
  const start = (loc?.targetSelectionRange ?? loc?.range)?.start;
  if (typeof uri !== "string" || !start) return null;
  try { return { path: fileURLToPath(uri), line: (start.line ?? 0) + 1, col: (start.character ?? 0) + 1 }; } catch { return null; }
};
const placesOf = (r: any): Place[] => (Array.isArray(r) ? r : r ? [r] : []).map(placeOf).filter((p): p is Place => !!p);

// Hover text as one short line: the first code block (the signature), else the first line.
export function hoverLine(contents: any): string | null {
  const parts = (Array.isArray(contents) ? contents : [contents]).map((c) => (typeof c === "string" ? c : typeof c?.value === "string" ? (c.language ? "```\n" + c.value + "\n```" : c.value) : "")).filter(Boolean);
  const text = parts.join("\n\n");
  const code = /```[^\n]*\n([\s\S]*?)```/.exec(text)?.[1] ?? text;
  const line = code.split("\n").map((l) => l.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return line ? (line.length > 200 ? line.slice(0, 199) + "…" : line) : null;
}

// Why a server that was there is gone, once its last words are in.
async function whyGone(link: Link, lang: Lang, server: Server): Promise<string> {
  await Promise.race([server.words$, until(Date.now() + LAST_WORDS_MS)]);
  return (server.why && (await lspTrouble(link, lang))) || `the ${NAMES[lang]} language server for links/${link.name} stopped; ask again to have it started again`;
}

// The folder's server for files of `lang`, up and ready to be asked; null (and why) when it isn't.
export async function lspNav(link: Link, lang: Lang, waitMs = NAV_START_MS): Promise<{ nav: Nav } | { why: string }> {
  if (!lspOn(link)) return { why: "off" };
  const may = lspAllowed(link);
  if (!may.ok) return { why: `language servers can't run for links/${link.name}: ${may.why}` };
  const server = serverFor(link, lang);
  if (!server) return { why: (await lspTrouble(link, lang)) ?? `there's no ${NAMES[lang]} language server for links/${link.name}` };
  const ok = await Promise.race([server.ready, until(Date.now() + waitMs).then(() => null)]);
  if (ok === null) return { why: `the ${NAMES[lang]} language server for links/${link.name} is still starting; ask again in a moment` };
  if (!ok) return { why: await whyGone(link, lang, server) };
  const has = (k: string) => !!server.caps[k];
  // Each question first sends the open files as they are on disk, and this one, in turn with any edit's work.
  const ask = <T>(method: string, abs: string, line: number, col: number, extra: object, out: (r: any) => T): Promise<T | null> => {
    const real = realOf(abs);
    return Promise.race([
      server.serial(async () => {
        await server.refresh();
        const text = readText(real);
        if (text === null || server.dead) return null;
        server.sync(real, text);
        server.touch();
        const r = await server.rpc.request(method, { textDocument: { uri: pathToFileURL(real).href }, position: { line: line - 1, character: Math.max(0, col - 1) }, ...extra }, NAV_ASK_MS);
        return out(r);
      }).catch(() => null),
      until(Date.now() + NAV_ASK_MS + 1_000).then(() => null),
    ]);
  };
  return {
    nav: {
      lang, name: NAMES[lang], root: server.root,
      can: { definition: has("definitionProvider"), references: has("referencesProvider"), hover: has("hoverProvider") },
      definition: (abs, line, col) => ask("textDocument/definition", abs, line, col, {}, placesOf),
      references: (abs, line, col) => ask("textDocument/references", abs, line, col, { context: { includeDeclaration: false } }, placesOf),
      hover: (abs, line, col) => ask("textDocument/hover", abs, line, col, {}, (r) => hoverLine(r?.contents)),
    },
  };
}

// The errors the folder's servers report now in `files` (real or not; each opened as it is on
// disk). Files with no server for their language are left out. Null for a language whose server
// isn't up, with why.
export type DiagReport = { lang: Lang; name: string; root: string; errors: Map<string, Diag[]>; late: string[] };
export async function lspDiagnostics(link: Link, files: string[], budgetMs = DIAG_MS): Promise<(DiagReport | { lang: Lang; why: string })[]> {
  const byLang = new Map<Lang, string[]>();
  for (const f of files) { const l = langOf(f); if (l) byLang.set(l, [...(byLang.get(l) ?? []), realOf(f)]); }
  const by = Date.now() + budgetMs;
  return Promise.all([...byLang].map(async ([lang, abs]) => {
    const got = await lspNav(link, lang, Math.max(0, by - Date.now()));
    if ("why" in got) return { lang, why: got.why };
    const server = pool.get(`${got.nav.root}\u0000${lang}`);
    if (!server || server.dead) return { lang, why: (await lspTrouble(link, lang)) ?? `the ${NAMES[lang]} language server for links/${link.name} stopped` };
    let asked = false; // (the queue may be long: until its turn came, what the server has is old)
    const done = await Promise.race([
      server.serial(async () => {
        await server.refresh();
        const docs: [string, Doc][] = [];
        for (const f of abs.slice(0, MAX_OPEN)) { const t = readText(f); if (t !== null) { const d = server.sync(f, t); if (d) docs.push([f, d]); } }
        asked = true;
        const of = docs.map(([, d]) => d);
        // (Another file having changed may change what's wrong in one that hasn't.)
        return { docs, settled: await (server.moved ? server.settle([], by, of, server.moved) : server.settle(of, by)) };
      }).catch(() => null),
      until(by + 500).then(() => null),
    ]);
    if (server.dead) return { lang, why: await whyGone(link, lang, server) };
    server.touch();
    const errors = new Map<string, Diag[]>();
    const late = abs.slice(MAX_OPEN);
    const docs = done?.docs ?? abs.slice(0, MAX_OPEN).map((f) => [f, server.docs.get(f)] as [string, Doc | undefined]);
    for (const [f, d] of docs) {
      // Settled: every file has been heard from, or has gone quiet since (its errors unchanged).
      if (!d || !asked || d.seen < 0 || (!done?.settled && d.seen <= Math.max(d.sentAt, server.moved?.count ?? -1))) { late.push(f); continue; }
      errors.set(f, d.errors);
    }
    return { lang, name: NAMES[lang], root: server.root, errors, late };
  }));
}

// ---------- Stopping ----------

// The servers running now (for tests and Settings).
export const lspServers = () => [...pool.values()].map((s) => ({ root: s.root, lang: s.lang, pid: s.proc.pid, up: s.up, editing: s.editing.size }));

// Every server, asked to stop.
export function stopLspServers() { for (const s of [...pool.values()]) s.stop(); }
// The servers whose folder is `root` or inside it (a quest's worktree, about to be removed), asked
// to stop, and waited for: one still there after waitMs is killed. Others' servers keep running.
// Stopped ones leave the pool at once, so they never count against MAX_SERVERS. Never throws.
export async function stopLspServersFor(root: string, waitMs = 2_500): Promise<number> {
  try {
    const at = realOf(root);
    for (const [key, t] of troubles) if (inside(t.root, at)) troubles.delete(key);
    const mine = [...pool.values(), ...leaving].filter((s) => inside(s.root, at));
    if (!mine.length) return 0;
    for (const s of mine) s.stop();
    const wait = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
    const all = () => Promise.all(mine.map((s) => s.gone$));
    await Promise.race([all(), wait(waitMs)]);
    const late = mine.filter((s) => !s.exited);
    for (const s of late) s.killNow();
    if (late.length) await Promise.race([all(), wait(1_000)]);
    return mine.length;
  } catch { return 0; }
}
// Every server, killed now: the camp is exiting.
// Those still stopping too: one stopped a moment ago may not have gone yet.
export function killLspServersNow() { for (const s of [...pool.values(), ...leaving]) s.killNow(); }
// The pids of every server process not yet gone, stopping ones included (for tests).
export const lspProcesses = () => [...pool.values(), ...leaving].filter((s) => !s.exited && s.proc.pid).map((s) => s.proc.pid!);
