// Language servers: errors right after an edit, and navigation by type (TypeScript, Python, Go, Rust).
//
// When a linked folder has it on (link.lsp, off by default), write_file and edit_file there are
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
//   Where there's no sandbox (Windows, Linux without bubblewrap) they don't run at all unless the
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

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { childEnv, gitSafeEnv, sandboxed, sandboxKind, type SandboxKind, type SandboxPlan } from "../run/sandbox.service.js";
import { linkRoot, type Link, type LspFound } from "../projects/links.service.js";
import { inside } from "../../utils/paths.js";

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
const RETRY_MS = 60_000;      // after a server failed to start, or wasn't found, it's tried again after this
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
  const local = [root, ...also].flatMap((r) => [join(r, "node_modules", ".bin"), ...(lang === "python" ? [join(r, ".venv", "bin"), join(r, "venv", "bin"), join(r, ".venv", "Scripts")] : [])]);
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const names = (b: string) => (process.platform === "win32" ? [`${b}.cmd`, `${b}.exe`, b] : [b]);
  for (const [bin, ...args] of SPECS[lang].bins) {
    for (const dir of [...local, ...path, ...(SPECS[lang].also?.() ?? [])]) {
      for (const n of names(bin)) {
        const p = join(dir, n);
        try { if (statSync(p).isFile()) return { bin: p, args }; } catch { /* not here */ }
      }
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
  const out: LspFound = { typescript: null, python: null, go: null, rust: null, sandbox: (seams.kind !== undefined ? seams.kind : sandboxKind()) !== null };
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
};
let seams: LspSeams = {};
export function setLspSeams(s: LspSeams) { seams = s; }

export const lspOn = (link: Link) => !!link.lsp?.on;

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
  used: number;
};
const keyOf = (d: Diag) => `${d.code}\u0000${d.message}`;
const tally = (ds: Diag[]) => { const m = new Map<string, number>(); for (const d of ds) m.set(keyOf(d), (m.get(keyOf(d)) ?? 0) + 1); return m; };

const pool = new Map<string, Server>();
// Stopped but not gone yet: out of the pool, still to be killed if the camp exits first.
const leaving = new Set<Server>();
const failedAt = new Map<string, number>();
let exitHooked = false;

class Server {
  readonly proc: ChildProcess;
  readonly rpc: Rpc;
  readonly ready: Promise<boolean>;
  up = false;
  dead = false;      // no longer used (stopped, or it exited)
  exited = false;
  private stopping = false;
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

  constructor(readonly key: string, readonly root: string, readonly lang: Lang, found: Found, kind: SandboxKind | null) {
    const env = childEnv({ GOPROXY: "off" });
    const win = process.platform === "win32";
    const opts = { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], detached: !win, windowsHide: true };
    if (kind) {
      const caches = SPECS[lang].caches();
      for (const c of caches) { try { mkdirSync(c, { recursive: true }); } catch { /* left out */ } }
      // Read-only, but for its caches (and temp, which every sandboxed command has). .env files in
      // the folder are covered over, as they are for the crew's commands.
      const plan: SandboxPlan = { writable: caches.filter((c) => existsSync(c)).map(realOf), envRoots: [root] };
      const { file, args } = sandboxed(`exec ${[found.bin, ...found.args].map(shq).join(" ")}`, plan, kind);
      this.proc = spawn(file, args, opts);
    } else {
      this.proc = spawn(found.bin, found.args, { ...opts, shell: win && /\.cmd$/i.test(found.bin) });
    }
    this.proc.on("error", () => this.ended());
    this.proc.on("exit", () => this.ended());
    this.proc.stderr?.on("data", (c: Buffer) => { this.stderr = (this.stderr + c.toString("utf8")).slice(-2000); });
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
      return !this.dead;
    }, (e: Error) => { this.why = e.message; if (!this.stopping) failedAt.set(key, Date.now()); this.stop(); return false; });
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

  // Sends a file's text: opens it, or changes it if the server has another. Null closes it.
  sync(abs: string, text: string | null): Doc | null {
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
    doc.used = Date.now();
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
  // follow: tsserver's semantic errors come after its syntax ones).
  settle(need: Doc[], until: number): Promise<boolean> {
    const quiet = seams.quietMs ?? SPECS[this.lang].quietMs;
    const noNews = seams.noNewsMs ?? SPECS[this.lang].noNewsMs;
    return new Promise((done) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (v: boolean) => { clearTimeout(timer); this.wake.delete(check); done(v); };
      const check = () => {
        clearTimeout(timer);
        if (this.dead) return finish(false);
        const now = Date.now();
        if (now >= until) return finish(false);
        const waiting = need.filter((d) => d.seen <= d.sentAt);
        // (Only for a file it has spoken of before: the first word about a file always comes.)
        if (waiting.every((d) => d.seen >= 0 && now - d.sentTime >= noNews)) {
          const left = quiet - (now - this.lastPublish);
          if (left <= 0) return finish(true);
          timer = setTimeout(check, Math.min(left, until - now));
        } else timer = setTimeout(check, Math.min(until - now, ...waiting.filter((d) => d.seen >= 0).map((d) => noNews - (now - d.sentTime))));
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
  private ended() {
    if (this.exited) return;
    this.exited = true;
    this.onExit();
    leaving.delete(this);
    if (!this.up && !this.stopping) failedAt.set(this.key, Date.now());
    this.gone();
    this.rpc.close();
  }
  kill(signal: NodeJS.Signals = "SIGKILL") {
    const pid = this.proc.pid;
    try {
      if (process.platform !== "win32" && pid) process.kill(-pid, signal);
      // Windows has no process groups, and a .cmd server runs under cmd.exe: its tree goes too.
      else if (process.platform === "win32" && pid) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 3_000 });
      else this.proc.kill(signal);
    } catch { try { this.proc.kill(signal); } catch { /* gone */ } }
  }
  // Asks it to stop, then makes sure.
  stop() {
    const polite = this.up && !this.dead;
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

// The folder's server for `lang`, started if it isn't (when it may be). Null when it's off,
// refused, not installed, or failed to start a moment ago.
export function serverFor(link: Link, lang: Lang, tell?: (text: string) => void): Server | null {
  const may = lspAllowed(link);
  if (!may.ok) {
    if (lspOn(link)) once(tell, `refused|${link.name}`, `Language servers in links/${link.name} are off: ${may.why}.`);
    return null;
  }
  const root = realOf(linkRoot(link));
  const key = `${root}\u0000${lang}`;
  const have = pool.get(key);
  if (have && !have.dead) { have.touch(); return have; }
  const failed = failedAt.get(key);
  if (failed && Date.now() - failed < RETRY_MS) return null;
  const found = findServer(lang, root, root === realOf(link.path) ? [] : [link.path]);
  if (!found) {
    failedAt.set(key, Date.now());
    const want = SPECS[lang].bins.map(([b]) => b).join(lang === "python" ? " or " : "");
    once(tell, `missing|${link.name}|${lang}`, `No ${NAMES[lang]} language server for links/${link.name}, so edits there aren't checked for errors. Install ${want} in the project or on your PATH; the camp never downloads one.`);
    return null;
  }
  while (pool.size >= (seams.max ?? MAX_SERVERS)) {
    const oldest = [...pool.values()].sort((a, b) => a.used - b.used)[0];
    oldest.stop();
  }
  if (!exitHooked) { exitHooked = true; process.once("exit", killLspServersNow); }
  const server = new Server(key, root, lang, found, may.kind);
  pool.set(key, server);
  failedAt.delete(key);
  void server.ready.then((ok) => {
    const why = (server.why || server.stderr.trim().split("\n").slice(-3).join(" ")).slice(0, 300);
    if (!ok) once(tell, `failed|${key}`, `The ${NAMES[lang]} language server for links/${link.name} didn't start${why ? `: ${why}` : ""}.`);
  });
  return server;
}

// ---------- Importers ----------

const listed = new Map<string, { at: number; files: string[] }>();
function filesIn(root: string): string[] {
  const had = listed.get(root);
  if (had && Date.now() - had.at < 10_000) return had.files;
  let files: string[] = [];
  try {
    files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], env: gitSafeEnv(), timeout: 3_000 })
      .split("\0").filter(Boolean).map((f) => join(root, f));
  } catch {
    const walk = (dir: string, depth: number) => {
      if (files.length > 20_000) return;
      let names: string[];
      try { names = readdirSync(dir); } catch { return; }
      for (const n of names) {
        if (n.startsWith(".") || n === "node_modules" || n === "dist" || n === "build" || n === "venv" || n === "__pycache__") continue;
        const p = join(dir, n);
        try { const st = statSync(p); if (st.isDirectory()) { if (depth > 0) walk(p, depth - 1); } else files.push(p); } catch { /* gone */ }
      }
    };
    walk(root, 8);
  }
  files = files.filter((f) => langOf(f));
  listed.set(root, { at: Date.now(), files });
  if (listed.size > 50) listed.delete(listed.keys().next().value!);
  return files;
}

const TS_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](\.{1,2}\/[^"'\n]*)["']/g;
const PY_IMPORT = /^[ \t]*(?:from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+\(?([\w ,\t*]+)|import[ \t]+([\w., \t]+))/gm;
const stripExt = (p: string) => p.replace(/\.(?:[cm]?[jt]sx?|d\.ts)$/i, "");

// Whether `text` (the file at `from`) imports `target`.
function imports(from: string, text: string, target: string, lang: Lang, root: string): boolean {
  if (lang === "go" || lang === "rust") return false; // (packages and crates, not files: the edited file alone)
  if (lang === "typescript") {
    const want = stripExt(target);
    for (const m of text.matchAll(TS_IMPORT)) {
      const to = resolve(dirname(from), m[1]);
      if (stripExt(to) === want || join(to, "index") === want) return true;
    }
    return false;
  }
  const want = target.replace(/\.pyi?$/, "").replace(/[\\/]__init__$/, "");
  const asPath = (base: string, dotted: string) => (dotted ? join(base, ...dotted.split(".")) : base);
  const bases = [root, join(root, "src")];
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
}

// The files in the folder that import `abs` (a few: the nearest first).
export function importersOf(abs: string, root: string, budgetMs = 300): string[] {
  const lang = langOf(abs);
  if (!lang) return [];
  const until = Date.now() + budgetMs;
  const out: string[] = [];
  const near = (f: string) => relative(dirname(abs), f).split(sep).length;
  for (const f of filesIn(root).filter((f) => f !== abs && langOf(f) === lang).sort((a, b) => near(a) - near(b))) {
    if (Date.now() > until || out.length >= MAX_IMPORTERS) break;
    let text: string;
    try { if (statSync(f).size > 512 * 1024) continue; text = readFileSync(f, "utf8"); } catch { continue; }
    if (imports(f, text, abs, lang, root)) out.push(f);
  }
  return out;
}

// ---------- Before and after an edit ----------

const readText = (abs: string): string | null => { try { return readFileSync(abs, "utf8"); } catch { return null; } };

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
export type LspEdit = { after: (changed: string[], budgetMs?: number) => Promise<LspReport | null> };

// Before an edit: the files as they are now, and the files that import them, so what the edit
// breaks can be told from what was broken already. Null when the folder has none of this.
export function lspBeforeEdit(link: Link, files: string[], tell?: (text: string) => void): LspEdit | null {
  if (!lspOn(link)) return null;
  const byLang = new Map<Lang, string[]>();
  for (const f of files) { const l = langOf(f); if (l) byLang.set(l, [...(byLang.get(l) ?? []), realOf(f)]); }
  if (!byLang.size) return null;
  const jobs: { server: Server; edited: string[]; old: Map<string, string | null> }[] = [];
  for (const [lang, edited] of byLang) {
    const server = serverFor(link, lang, tell);
    if (!server) continue;
    const old = new Map<string, string | null>();
    for (const abs of edited) old.set(abs, readText(abs));
    for (const abs of edited) for (const imp of importersOf(abs, server.root)) if (!old.has(imp)) old.set(imp, readText(imp));
    jobs.push({ server, edited, old });
  }
  if (!jobs.length) return null;
  const shown = (server: Server, abs: string) => `links/${link.name}/${relative(server.root, abs).split(sep).join("/")}`;
  return {
    after: async (changed, budgetMs) => {
      const now = new Set(changed.map(realOf));
      const reportBy = Date.now() + (budgetMs ?? seams.budgetMs ?? BUDGET_MS);
      const lines: string[] = [];
      const names: string[] = [];
      await Promise.all(jobs.map(async ({ server, edited, old }) => {
        const mine = edited.filter((abs) => now.has(abs));
        if (!mine.length) return;
        let late = false;
        const work = server.serial(async () => {
          const workBy = Date.now() + WORK_MS;
          if (!(await Promise.race([server.ready, until(workBy).then(() => false)]))) return null;
          // The files as they were before the edit: their errors then are what's known, unless
          // the model has been told of more since.
          const fresh: Doc[] = [];
          for (const [abs, text] of old) {
            if (text === null) { server.sync(abs, null); continue; }
            const was = server.docs.get(abs)?.version;
            const doc = server.sync(abs, text)!;
            if (doc.version !== was || doc.seen <= doc.sentAt || !doc.known) fresh.push(doc);
          }
          if (fresh.length && !(await server.settle(fresh, workBy))) return null;
          for (const doc of fresh) {
            const was = tally(doc.errors);
            if (doc.known) for (const [k, n] of was) doc.known.set(k, Math.max(n, doc.known.get(k) ?? 0));
            else doc.known = was;
          }
          // A file the edit made: nothing was known of it.
          const made = mine.filter((abs) => old.get(abs) === null);
          // The edit.
          const docs: Doc[] = [];
          for (const abs of mine) {
            const text = readText(abs);
            const doc = text === null ? null : server.sync(abs, text);
            if (doc) { if (made.includes(abs)) doc.known = new Map(); docs.push(doc); }
          }
          if (!docs.length || !(await server.settle(docs, workBy))) return null;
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
        });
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

// The folder's server for files of `lang`, up and ready to be asked; null (and why) when it isn't.
export async function lspNav(link: Link, lang: Lang, waitMs = NAV_START_MS): Promise<{ nav: Nav } | { why: string }> {
  if (!lspOn(link)) return { why: "off" };
  const may = lspAllowed(link);
  if (!may.ok) return { why: `language servers can't run for links/${link.name}: ${may.why}` };
  const server = serverFor(link, lang);
  if (!server) return { why: `there's no ${NAMES[lang]} language server for links/${link.name} (or it failed to start a moment ago)` };
  const ok = await Promise.race([server.ready, until(Date.now() + waitMs).then(() => null)]);
  if (ok === null) return { why: `the ${NAMES[lang]} language server for links/${link.name} is still starting; ask again in a moment` };
  if (!ok) return { why: `the ${NAMES[lang]} language server for links/${link.name} didn't start` };
  const has = (k: string) => !!server.caps[k];
  // Each question opens the file as it is on disk first, in turn with any edit's work.
  const ask = <T>(method: string, abs: string, line: number, col: number, extra: object, out: (r: any) => T): Promise<T | null> => {
    const real = realOf(abs);
    return Promise.race([
      server.serial(async () => {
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
    if (!server || server.dead) return { lang, why: `the ${NAMES[lang]} language server for links/${link.name} stopped` };
    const done = await Promise.race([
      server.serial(async () => {
        const docs: [string, Doc][] = [];
        for (const f of abs.slice(0, MAX_OPEN)) { const t = readText(f); if (t !== null) { const d = server.sync(f, t); if (d) docs.push([f, d]); } }
        return { docs, settled: await server.settle(docs.map(([, d]) => d), by) };
      }).catch(() => null),
      until(by + 500).then(() => null),
    ]);
    server.touch();
    const errors = new Map<string, Diag[]>();
    const late: string[] = [];
    const docs = done?.docs ?? abs.slice(0, MAX_OPEN).map((f) => [f, server.docs.get(f)] as [string, Doc | undefined]);
    for (const [f, d] of docs) {
      // Settled: every file has been heard from, or has gone quiet since (its errors unchanged).
      if (!d || d.seen < 0 || (!done?.settled && d.seen <= d.sentAt)) { late.push(f); continue; }
      errors.set(f, d.errors);
    }
    return { lang, name: NAMES[lang], root: server.root, errors, late };
  }));
}

// ---------- Stopping ----------

// The servers running now (for tests and Settings).
export const lspServers = () => [...pool.values()].map((s) => ({ root: s.root, lang: s.lang, pid: s.proc.pid, up: s.up }));

// Every server, asked to stop.
export function stopLspServers() { for (const s of [...pool.values()]) s.stop(); }
// The servers whose folder is `root` or inside it (a quest's worktree, about to be removed), asked
// to stop, and waited for: one still there after waitMs is killed. Others' servers keep running.
// Stopped ones leave the pool at once, so they never count against MAX_SERVERS. Never throws.
export async function stopLspServersFor(root: string, waitMs = 2_500): Promise<number> {
  try {
    const at = realOf(root);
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
