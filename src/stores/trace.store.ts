// A run's trace: what the model was actually sent, and what came back, turn by turn. The session
// transcript (memory.service.ts) is the conversation as it stood at the end, after compaction replaced its
// middle with a summary, and says nothing of the system prompt or the tools. The trace keeps the
// rest, so a run can be studied or replayed later exactly as it was:
//   - the system prompt (its fixed, steady and moving parts) and the tool definitions, each stored once
//     under a hash of its text in camp/blobs/ and named by that hash in the trace;
//   - every message as it was added, before any compaction, and the transcript as compaction left it;
//   - each turn's model, effort, stop reason, tokens, cost and time;
//   - how the run ended.
// One file per run: camp/traces/<YYYY-MM>/<time>_<agent>_<run>.jsonl.gz, a line of JSON per event
// (written as plain .jsonl while the run is going, gzipped when it ends). Credentials are redacted
// (redact.ts) and base64 pictures are left out. Set OUTPOST_TRACE=off to turn it off.
//
// Nothing in here throws: a trace that can't be written must never stop the run it describes.
//
// No imports from the rest of the camp but atomic.ts and redact.ts, so anything can use it.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, posix } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { PRIVATE_FILE, writeAtomic } from "../utils/atomic.js";
import { redact } from "../utils/redact.js";
import { safeName } from "../utils/paths.js";
import { sha256 } from "../utils/hash.js";
import { campDir } from "../config/paths.js";

export const TRACE_DIR = campDir("traces");
export const BLOB_DIR = campDir("blobs");
// A trace's path is written into the run's records, so it reads the same on every system.
const join = posix.join;

// What a run was, for its records (the quest log, the session file): its own id, the build of the
// app, hashes of the prompt, tools and skills it ran on, and where its trace is.
export type RunStamp = {
  run?: string;     // this run's own id: <expedition>:<quest>:<agent>:<n>, as in the routing and ops logs
  quest?: string;   // the dispatch it was, within its expedition
  commit?: string;  // the build of the app (version.service.ts)
  prompt?: string;  // hash of the fixed part of the system prompt: identity, persona, skills index
  tools?: string;   // hash of the tool definitions
  skills?: string;  // hash of the skills on disk it could read
  trace?: string;   // where its trace was written
  codemap?: string; // the code map: "sent", or why not (repomap.service.ts MapNote); only for crew members that get one
};

export const hashOf = (text: string) => sha256(text, 16);

// ---- blobs: a text stored once, named by its hash ----

const stored = new Set<string>(); // "<camp>|<hash>" already on disk, so it isn't looked for again
const blobPath = (hash: string) => join(BLOB_DIR, hash.slice(0, 2), `${hash}.gz`);

// Store a text (redacted) and return its hash. Returns the hash even when it couldn't be written.
export function saveBlob(text: string): string {
  const clean = redact(text);
  const hash = hashOf(clean);
  const key = `${process.cwd()}|${hash}`;
  if (stored.has(key)) return hash;
  try {
    const path = blobPath(hash);
    if (!existsSync(path)) writeAtomic(path, gzipSync(clean));
    stored.add(key);
  } catch { /* the hash still says which prompt it was */ }
  return hash;
}
export function readBlob(hash: string): string | null {
  try { return gunzipSync(readFileSync(blobPath(hash))).toString("utf8"); } catch { return null; }
}

// ---- skills: one hash for everything a crew member's skill folders hold ----

const skillsMemo = new Map<string, string>();
// Changes when any SKILL.md (or file beside one) under those folders changes. Worked out from the
// files' contents, and remembered while their sizes and times stay the same.
export function skillsDigest(dirs: string[]): string | undefined {
  try {
    const files: { path: string; key: string }[] = [];
    const walk = (dir: string, depth: number) => {
      let names: string[];
      try { names = readdirSync(dir).sort(); } catch { return; }
      for (const name of names) {
        if (name.startsWith(".") || name === "_pending") continue;
        const path = join(dir, name);
        let st;
        try { st = statSync(path); } catch { continue; }
        if (st.isDirectory()) { if (depth < 4) walk(path, depth + 1); }
        else if (st.size < 2_000_000) files.push({ path, key: `${path}:${st.size}:${Math.round(st.mtimeMs)}` });
      }
    };
    for (const d of [...dirs].sort()) walk(d, 0);
    if (!files.length) return undefined;
    const memoKey = `${process.cwd()}|${files.map((f) => f.key).join("|")}`;
    const had = skillsMemo.get(memoKey);
    if (had) return had;
    const h = createHash("sha256");
    for (const f of files) { h.update(f.path); h.update("\0"); try { h.update(readFileSync(f.path)); } catch { /* gone meanwhile */ } h.update("\0"); }
    const digest = h.digest("hex").slice(0, 16);
    if (skillsMemo.size > 50) skillsMemo.clear();
    skillsMemo.set(memoKey, digest);
    return digest;
  } catch { return undefined; }
}

// ---- the trace of one run ----

export type TraceStart = {
  run: string; agent: string;
  expedition?: string; quest?: string; thread?: string; project?: string;
  source?: string; commit?: string; runtime?: string; skills?: string;
  model: string; effort?: string;
  depth?: number; plain?: boolean;
  resumed?: boolean;   // picked up from a run that broke off: its first messages are that run's
  sentBack?: boolean;  // sent back to work it finished: its first messages are that run's
  codemap?: { sent: boolean; why?: string; ms: number; error?: string }; // the code map: sent, or why not, and how long the run waited (repomap.service.ts MapNote)
};
export type TraceTurn = { turn: number; model: string; effort?: string; stop?: string | null; usage?: unknown; costUsd?: number; ms?: number; [more: string]: unknown };
export type TraceEnd = { status: string; turns: number; usage?: unknown; costUsd?: number; seconds?: number; session?: string; model?: string; error?: string };
export type Sent = { prompt: string; steady?: string; moving?: string; tools: string };

export type Trace = {
  path?: string; // where the finished trace is (the .jsonl.gz); undefined when tracing is off
  // The system prompt and tools a model is sent, stored once; returns their hashes.
  sent(model: string, parts: () => { fixed: string; steady?: string; moving: string; tools: unknown }): Sent;
  // Write the messages that are new since the last call (called after every message is added).
  sync(messages: readonly unknown[]): void;
  // The transcript was made smaller: record how, and what it is now.
  compacted(messages: readonly unknown[], how?: Record<string, unknown>): void;
  turn(t: TraceTurn): void;
  note(kind: string, data?: Record<string, unknown>): void;
  end(e: TraceEnd): void;
};

const OFF: Trace = { sent: () => ({ prompt: "", tools: "" }), sync() {}, compacted() {}, turn() {}, note() {}, end() {} };

const safe = (s: string) => safeName(s, 80, "run");
// A base64 picture or PDF is megabytes that teach nothing: its size is kept, not its bytes.
// Everything else that's a string is redacted, but a thinking block's signature and a redacted
// thinking block's data: those only work exactly as they came from the model.
function lean(this: unknown, key: string, value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (key === "signature" || (key === "data" && (this as { type?: unknown } | null)?.type === "redacted_thinking")) return value;
  if (value.length > 4_000 && /^[A-Za-z0-9+/=\r\n]+$/.test(value.slice(0, 400)) && !/\s/.test(value.slice(0, 200))) return `[${value.length.toLocaleString()} base64 characters left out]`;
  return redact(value);
}

let tidied = -Infinity; // when traces left behind by a crash were last looked for

export function startTrace(start: TraceStart, now = Date.now()): Trace {
  if (process.env.OUTPOST_TRACE === "off") return OFF;
  if (now - tidied > 6 * 3_600_000) { tidied = now; tidyTraces(now); }
  let working: string, final: string;
  try {
    const when = new Date(now).toISOString();
    const dir = join(TRACE_DIR, when.slice(0, 7));
    mkdirSync(dir, { recursive: true });
    const name = `${when.replace(/[:.]/g, "-")}_${safe(start.agent)}_${safe(start.run)}`;
    working = join(dir, `${name}.jsonl`);
    final = `${working}.gz`;
  } catch { return OFF; }
  let seen = 0;
  let ended = false;
  let broken = false; // one failed write (a full disk) and the trace stops trying
  const write = (line: Record<string, unknown>) => {
    if (broken || ended) return;
    try { appendFileSync(working, JSON.stringify({ t: new Date().toISOString(), ...line }, lean) + "\n", { mode: PRIVATE_FILE }); }
    catch { broken = true; }
  };
  const sentMemo = new Map<string, Sent>();
  const trace: Trace = {
    path: final,
    sent(model, parts) {
      const had = sentMemo.get(model);
      if (had) return had;
      let s: Sent;
      try {
        const { fixed, steady, moving, tools } = parts();
        s = { prompt: saveBlob(fixed), ...(steady ? { steady: saveBlob(steady) } : {}), ...(moving ? { moving: saveBlob(moving) } : {}), tools: saveBlob(JSON.stringify(tools ?? [])) };
      } catch { s = { prompt: "", tools: "" }; }
      sentMemo.set(model, s);
      write({ type: "sent", model, ...s });
      return s;
    },
    sync(messages) {
      // Fewer than were written: the list was replaced without saying so. Start over from what it is now.
      if (messages.length < seen) { write({ type: "compact", messages }); seen = messages.length; return; }
      for (let i = seen; i < messages.length; i++) write({ type: "msg", i, message: messages[i] });
      seen = messages.length;
    },
    compacted(messages, how = {}) {
      write({ type: "compact", ...how, messages });
      seen = messages.length;
    },
    turn(t) { write({ type: "turn", ...t }); },
    note(kind, data = {}) { write({ type: "note", kind, ...data }); },
    end(e) {
      if (ended) return;
      write({ type: "end", ...e });
      ended = true;
      if (broken) return;
      try {
        writeAtomic(final, gzipSync(readFileSync(working)));
        rmSync(working, { force: true });
      } catch { /* the plain .jsonl stays, and readTrace finds it */ }
    },
  };
  write({ type: "start", ...start });
  return trace;
}

// A trace's lines, from its path as the records give it (the .jsonl.gz), or from the plain .jsonl
// a run that never ended left behind.
export function readTrace(path: string): any[] {
  let text: string;
  try {
    if (existsSync(path)) text = path.endsWith(".gz") ? gunzipSync(readFileSync(path)).toString("utf8") : readFileSync(path, "utf8");
    else if (path.endsWith(".gz") && existsSync(path.slice(0, -3))) text = readFileSync(path.slice(0, -3), "utf8");
    else return [];
  } catch { return []; }
  const out: any[] = [];
  for (const line of text.split("\n")) { if (!line) continue; try { out.push(JSON.parse(line)); } catch { /* a line cut short by a crash */ } }
  return out;
}

// Traces left as plain .jsonl by runs that never ended (a crash, a restart): gzipped once they've
// sat for a day. Returns how many.
export function tidyTraces(now = Date.now()): number {
  let done = 0;
  let months: string[];
  try { months = readdirSync(TRACE_DIR); } catch { return 0; }
  for (const month of months) {
    let names: string[];
    try { names = readdirSync(join(TRACE_DIR, month)); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const path = join(TRACE_DIR, month, name);
      try {
        if (now - statSync(path).mtimeMs < 86_400_000) continue;
        writeAtomic(`${path}.gz`, gzipSync(readFileSync(path)));
        rmSync(path, { force: true });
        done++;
      } catch { /* next time */ }
    }
  }
  return done;
}

// What each month's folder holds, oldest first: how many files, how big, and when one was last
// written. For the weekly review's count of what's kept on disk, and the clean-up that offers the
// old months (housekeeping.service.ts). It throws when a folder can't be read or holds something a
// run didn't write there (a folder, a link), rather than give a size that's only part of it.
export function traceMonths(): { month: string; files: number; bytes: number; newest: number }[] {
  if (!existsSync(TRACE_DIR)) return [];
  return readdirSync(TRACE_DIR).filter((name) => /^\d{4}-\d\d$/.test(name)).sort().map((month) => {
    let files = 0, bytes = 0, newest = 0;
    for (const e of readdirSync(join(TRACE_DIR, month), { withFileTypes: true })) {
      if (!e.isFile()) throw new Error(`${join(TRACE_DIR, month, e.name)} isn't a file`);
      const st = statSync(join(TRACE_DIR, month, e.name));
      files++; bytes += st.size; newest = Math.max(newest, st.mtimeMs);
    }
    return { month, files, bytes, newest };
  });
}

export const traceDirOf = (path: string) => dirname(path);
