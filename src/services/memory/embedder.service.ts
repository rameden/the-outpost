// The embedder: a small model that turns a sentence into numbers, so two texts that mean the same
// can be found alike though they share no word ("the login broke" and "auth token expiry").
//
// It runs here, in this process, on this machine: no text is ever sent anywhere to be embedded,
// there's no account and no key. The model is all-MiniLM-L6-v2 with 8-bit weights (23 MB, 384
// numbers a text). It was chosen because the same vectors serve everything they're used for here:
// it's trained on pairs of sentences that mean the same, so a request against a memory line, one
// line against another (tidy, the Constellation) and a query against a page all compare directly,
// with no "query:" or "passage:" prefix to get wrong. Bigger retrieval models score a little
// better on long documents, which a camp's memory isn't made of.
//
// It's run with onnxruntime-node and tokenized with @huggingface/tokenizers, directly: the usual
// wrapper (transformers.js) brings those two and also a browser runtime and an image library, some
// 180 MB more that this never uses. The runtime is the heavy part either way: onnxruntime-node
// 1.30 is about 290 MB in node_modules, because it carries its native libraries for every platform
// at once (about 85 MB of that is macOS's). Both packages are optional dependencies,
// and loaded only when first needed. Where they aren't installed or don't load (a platform without
// a build, an old machine), embedTexts answers null and everything that asks carries on by words alone.
//
// The model runs on a thread of its own (embedder.worker.mjs): the runtime's run() holds the thread
// it's called on until it's done, so on the server's own it would stall every request for 20 to
// 50 ms a pair of texts, all through a camp's first catch-up. The thread is started when the model
// is first wanted and ended once it's gone unused a while (IDLE_MS). Loaded, it adds about 120 MB to
// the process (its footprint on macOS); ended, some 60 MB of that comes back (the runtime's library
// stays mapped once loaded). The next text that wants it starts it again, in about a tenth of a second.
//
// The model's three files are fetched once from Hugging Face, at one pinned revision, checked
// against the SHA-256 each is known to have, and kept in ~/Outposts/.models (OUTPOST_MODELS_DIR to
// put them elsewhere): one copy for every outpost on the machine. That fetch is the only time this
// touches the network, and it carries nothing of yours. Each file is streamed to a .part beside it;
// one that stops coming (STALL_MS) or is cut off is carried on from where it stopped the next time,
// where the host allows (a Range request), so a slow link gets there in steps instead of starting
// over. Offline, or a file that doesn't check out: null again, and it's tried again later.
//
// No imports from the rest of the camp but where outposts live.

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { outpostsHome } from "../../config/outpost.js";

// What's pinned: one model at one revision, each file with its size and SHA-256.
export type Pinned = { id: string; revision: string; files: readonly { path: string; bytes: number; sha256: string }[] };
export const MODEL = {
  id: "Xenova/all-MiniLM-L6-v2",
  revision: "751bff37182d3f1213fa05d7196b954e230abad9",
  dims: 384,
  files: [
    { path: "onnx/model_quantized.onnx", bytes: 22_972_370, sha256: "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1" },
    { path: "tokenizer.json", bytes: 711_661, sha256: "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0" },
    { path: "tokenizer_config.json", bytes: 366, sha256: "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3" },
  ],
} as const;
export const MODEL_BYTES = MODEL.files.reduce((n, f) => n + f.bytes, 0);
// What the vectors are kept under (vectors.store.ts): another model or revision starts them again.
export const MODEL_KEY = `${MODEL.id}@${MODEL.revision.slice(0, 12)}`;

const TOKENS_MAX = 256;   // what the model was trained to read; a longer text is cut there
const CHARS_MAX = 4000;   // no text of 256 tokens is longer: what's past it isn't even tokenized
const BATCH = 2;          // texts put through together. More is no quicker here, and the runtime keeps the most memory a batch ever took: at 2 a camp's first embedding adds some 35 MB, at 8 over 100
const RETRY_MS = 10 * 60_000; // after a failure (offline, most likely): not tried again before this
const RETRY_SOON_MS = 60_000; // after a fetch that stopped partway (what came is kept), or one another outpost is making
const IDLE_MS = 10 * 60_000;  // the model's thread is ended once it has gone this long unused
const STALL_MS = 30_000;      // a fetch that sends nothing for this long is stopped (what came is kept)
const ANSWER_MS = 60_000;     // a request the model's thread hasn't answered in this long is given up on, and the thread with it
const REQUEST_MOST = 32;      // texts in one request: however many are asked for at once, they go in requests of this many, each well under a second, so none comes near ANSWER_MS
// Beside this file: src/services/memory/ from source, dist/ in the built server (scripts/server-build.ts copies it there with the bundle, so the two always match).
const WORKER = fileURLToPath(new URL("./embedder.worker.mjs", import.meta.url));

// Texts in, one unit-length vector each out (so a dot product is the cosine).
export type Embedder = (texts: string[]) => Promise<Float32Array[]>;

// ---------- Stand-ins, for tests ----------
let stand: Embedder | null | undefined; // set by tests; null: as good as unavailable
let epoch = 0; // bumped whenever tests swap the embedder so in-memory caches don't serve stale vectors
export const embedderEpoch = (): number => epoch;
// For tests: stand a function in for the model, or null for "no model to be had". undefined: back to the real one.
export function setEmbedder(e: Embedder | null | undefined) { stand = e; epoch++; }

// For tests of the real path (the fetch, the check, the thread) without the network or the model:
// a stand-in fetch, the two packages by other names (a module of the test's own, or one that isn't
// there), another pinned model, shorter waits. Setting any of them lets the real path run inside a
// test run; undefined puts everything back. Either way the embedder starts again from nothing.
export type Seams = { fetch?: typeof fetch; packages?: { ort: string; tok: string }; model?: Pinned; idleMs?: number; stallMs?: number; answerMs?: number };
let seams: Seams | undefined;
export async function setEmbedderSeams(s: Seams | undefined): Promise<void> {
  seams = s;
  epoch++;
  failed = undefined;
  await unload();
}
const pin = (): Pinned => seams?.model ?? MODEL;

export const modelsDir = () => process.env.OUTPOST_MODELS_DIR || join(outpostsHome(), ".models");
const fileOf = (path: string) => join(modelsDir(), pin().id, pin().revision.slice(0, 12), path);
export const modelFetched = () => pin().files.every((f) => existsSync(fileOf(f.path)));

// The real model is never loaded (or fetched) from inside a test run unless the test stands its own
// pieces in (setEmbedderSeams), nor where it's switched off for the process: CAMP_SEMANTIC=off.
// (CAMP_SEMANTIC=on lets a test run use the real one.)
const barred = () => process.env.CAMP_SEMANTIC === "off" || (!!process.env.NODE_TEST_CONTEXT && process.env.CAMP_SEMANTIC !== "on" && !seams);

// ---------- Where it stands ----------
type Running = { embed: Embedder; close: () => Promise<void>; busy: () => boolean };
let loading: Promise<Embedder | null> | undefined;
let running: Running | undefined;
let failed: { until: number; reason: string } | undefined;
let fetching = false;
let idle: ReturnType<typeof setTimeout> | undefined;

export type EmbedderState = "ready" | "loading" | "fetching" | "idle" | "missing" | "failed" | "off";
// Where it stands, for Settings. idle: fetched, loaded when first needed (or again, once it's been
// put away for want of use). missing: not fetched yet (it is when first needed).
export function embedderState(): { state: EmbedderState; reason?: string } {
  if (stand !== undefined) return { state: stand ? "ready" : "off" };
  if (barred()) return { state: "off" };
  if (running) return { state: "ready" };
  if (loading) return { state: fetching ? "fetching" : "loading" };
  if (failed) return { state: "failed", reason: failed.reason };
  return { state: modelFetched() ? "idle" : "missing" };
}

// It failed lately, and isn't tried again yet: whoever would do work only to hand it texts can skip that work.
export const embedderResting = (): boolean => stand === undefined && !!failed && Date.now() < failed.until;

const fail = (err: any) => {
  failed = { until: Date.now() + (Number(err?.retryMs) || RETRY_MS), reason: String(err?.message ?? err).slice(0, 300) };
};

// ---------- Fetching the model ----------
const sha256Of = (path: string) => new Promise<string>((done, wrong) => {
  const h = createHash("sha256");
  createReadStream(path).on("data", (b) => h.update(b)).on("end", () => done(h.digest("hex"))).on("error", wrong);
});
const sizeOf = (path: string) => { try { return statSync(path).size; } catch { return -1; } };
const soon = (message: string) => Object.assign(new Error(message), { retryMs: RETRY_SOON_MS });

// One file into place at `dest`, checked: streamed to dest.part, and carried on from where that
// stopped when the host allows it. A file that doesn't check out is thrown away, never kept.
export async function download(url: string, dest: string, want: { bytes: number; sha256: string }, opts: { fetch?: typeof fetch; stallMs?: number } = {}): Promise<void> {
  const part = `${dest}.part`, lock = `${dest}.lock`;
  mkdirSync(dirname(dest), { recursive: true });
  const stallMs = opts.stallMs ?? STALL_MS;
  // One fetch at a time writes a file: two writing one .part would spoil it for both. The lock holds
  // who made it (this process's number and a token of this fetch's own), is made with wx, so only one
  // maker wins, and is touched as bytes come in. One whose process is gone, or that nothing has
  // touched for three stall periods (a fetch that died, whose number has since gone to some other
  // process), is stale: it's removed and made again with wx. Two that find it stale at the same
  // moment can both get through that (one removes the lock the other has just made), so a lock is
  // read back once made, before each piece is written and before the file is kept: whoever finds
  // another's there lets go, and leaves the file to the other. And before each piece, the .part must
  // be the length this fetch has made it: if another wrote to it (or cut it) in between, neither
  // copy is to be trusted, so it's thrown away and fetched again soon.
  const mine = `${process.pid}:${randomUUID()}`;
  const holder = (): string => { try { return readFileSync(lock, "utf8"); } catch { return ""; } };
  const take = () => { try { writeFileSync(lock, mine, { flag: "wx" }); } catch { return false; } return holder() === mine; };
  const busy = () => soon("another outpost is fetching the model");
  if (!take()) {
    const was = holder(), pid = Number(was.split(":")[0]);
    let age = Infinity, alive = false;
    try { age = Date.now() - statSync(lock).mtimeMs; } catch { /* just let go of */ }
    try { if (pid === process.pid) alive = !!was; else if (pid) { process.kill(pid, 0); alive = true; } } catch { /* gone */ }
    if (alive && age < 3 * stallMs) throw busy();
    rmSync(lock, { force: true });
    if (!take()) throw busy();
  }
  let touched = Date.now();
  const touch = () => { const now = Date.now(); if (now - touched > stallMs / 3) { touched = now; try { utimesSync(lock, now / 1000, now / 1000); } catch { /* the next one */ } } };
  try {
    let have = sizeOf(part);
    if (have > want.bytes) { rmSync(part, { force: true }); have = -1; }
    const ours = () => { if (holder() !== mine) throw busy(); touch(); };
    if (have < want.bytes) await fetchInto(url, part, Math.max(0, have), want.bytes, opts.fetch ?? fetch, stallMs, ours);
    if (holder() !== mine) throw busy(); // (taken over while this one fetched: the file is the other's now)
    if (await sha256Of(part) !== want.sha256) {
      rmSync(part, { force: true });
      throw new Error(`${dest.split(/[\\/]/).pop()} isn't the file that was expected, so it wasn't kept`);
    }
    renameSync(part, dest);
  } finally { if (holder() === mine) rmSync(lock, { force: true }); }
}

// onChunk: before each piece is written (it throws to stop the fetch, keeping what's there for whoever holds the file now).
async function fetchInto(url: string, part: string, from: number, bytes: number, fetcher: typeof fetch, stallMs: number, onChunk: () => void) {
  const name = url.split("/").pop();
  const mb = (n: number) => `${Math.round(n / 1e5) / 10} MB`;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poke = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error("stalled")), stallMs); };
  const why = (err: any) => (stop.signal.aborted ? `nothing came for ${Math.round(stallMs / 1000)} s` : String(err?.message ?? err));
  poke();
  try {
    let res: Response;
    try { res = await fetcher(url, { signal: stop.signal, ...(from ? { headers: { Range: `bytes=${from}-` } } : {}) }); }
    catch (err) { throw new Error(`the model couldn't be fetched (${why(err)})`); }
    if (from && res.status === 416) { rmSync(part, { force: true }); throw soon(`${name} couldn't be carried on from where it stopped, so it starts again`); }
    if (!res.ok || !res.body) throw new Error(`the model couldn't be fetched (${res.status} for ${name})`);
    // 206 from where it stopped: carried on. Anything else (200: the host doesn't do ranges): from the start.
    const resumed = !!from && res.status === 206 && (res.headers.get("content-range") ?? "").startsWith(`bytes ${from}-`);
    let got = resumed ? from : 0;
    const start = got;
    const out = await openFile(part, resumed ? "a" : "w");
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        poke();
        onChunk();
        if ((await out.stat()).size !== got) throw Object.assign(new Error("written by another"), { shared: true });
        got += chunk.length;
        if (got > bytes) break;
        await out.write(chunk);
      }
    } catch (err: any) {
      if (err?.retryMs) throw err; // (the lock is another's: let go)
      if (err?.shared) { await out.close().catch(() => undefined); rmSync(part, { force: true }); throw soon(`${name} was written by another fetch at the same time, so it starts again`); }
      // Stopped partway: what came is kept, and carried on from there soon.
      throw (got > start ? soon : (m: string) => new Error(m))(`${name} stopped at ${mb(got)} of ${mb(bytes)} (${why(err)}): what came is kept, and it's carried on from there`);
    } finally { await out.close().catch(() => undefined); }
    // Not the length this fetch wrote: another wrote to it too (see download). Neither's to be trusted: again, soon.
    if (got <= bytes && sizeOf(part) !== got) { rmSync(part, { force: true }); throw soon(`${name} was written by another fetch at the same time, so it starts again`); }
    if (got > bytes) { rmSync(part, { force: true }); throw new Error(`${name} is longer than the file that was expected, so it wasn't kept`); }
    if (got < bytes) throw soon(`${name} was cut off at ${mb(got)} of ${mb(bytes)}: what came is kept, and it's carried on from there`);
  } finally { clearTimeout(timer); }
}

// The model's files, on disk and as they should be. Each one that's missing is fetched, checked, and moved into place.
async function fetched(): Promise<void> {
  const p = pin();
  try {
    for (const f of p.files) {
      const path = fileOf(f.path);
      if (existsSync(path)) continue;
      fetching = true;
      await download(`https://huggingface.co/${p.id}/resolve/${p.revision}/${f.path}`, path, f, { fetch: seams?.fetch, stallMs: seams?.stallMs });
    }
  } finally { fetching = false; }
}

// ---------- The model's thread ----------
// The two packages, where the camp's code would load them from. Absent is an answer: that's thrown.
function packages(): { ort: string; tok: string } {
  const names = seams?.packages ?? { ort: "onnxruntime-node", tok: "@huggingface/tokenizers" };
  const where = (name: string) => {
    try { return import.meta.resolve(name); } catch { throw new Error(`${name} isn't installed (it's an optional dependency: npm install brings it where there's a build for this machine)`); }
  };
  return { ort: where(names.ort), tok: where(names.tok) };
}

async function load(): Promise<Running> {
  const pkgs = packages();
  await fetched();
  const p = pin();
  // [0] the thread is in the runtime, [1] it's to stop (embedder.worker.mjs says why).
  const flags = new Int32Array(new SharedArrayBuffer(8));
  const worker = new Worker(WORKER, {
    workerData: {
      ...pkgs, flags: flags.buffer, model: fileOf(p.files[0].path), tokenizer: fileOf(p.files[1].path), config: fileOf(p.files[2].path), sha256: p.files[0].sha256,
      threads: Math.max(1, Math.min(4, Math.floor(cpus().length / 2))), tokensMax: TOKENS_MAX, charsMax: CHARS_MAX, batch: BATCH,
    },
    // (The thread is the model's alone: it never needs the camp's loaders or flags.)
    execArgv: [],
  });
  // The process is ending: no more work starts, and what's in the runtime is waited for (a batch,
  // tens of milliseconds), since a thread ended under it takes the process down with it.
  const ending = () => {
    Atomics.store(flags, 1, 1);
    for (let n = 0; n < 20 && Atomics.load(flags, 0); n++) Atomics.wait(flags, 0, 1, 100);
  };
  process.once("exit", ending);
  const asked = new Map<number, { done: (v: Float32Array[]) => void; wrong: (e: Error) => void }>();
  let next = 0, gone: Error | undefined;
  const end = (why: Error) => {
    gone ??= why;
    for (const a of asked.values()) a.wrong(why);
    asked.clear();
  };
  await new Promise<void>((done, wrong) => {
    const no = (err: Error) => { process.off("exit", ending); wrong(err); };
    worker.once("message", (m: any) => {
      if (m?.ready) return done();
      if (m?.changed) rmSync(fileOf(p.files[0].path), { force: true });
      void worker.terminate();
      no(new Error(m?.failed ?? "the model didn't load"));
    });
    worker.once("error", no);
    worker.once("exit", (code) => no(new Error(`the model's thread ended as it started (${code})`)));
  });
  worker.on("message", (m: any) => {
    const a = asked.get(m?.id);
    if (!a) return;
    asked.delete(m.id);
    // (An error in one request is that request's: the thread is fine, and goes on serving the others.)
    if (m.error) a.wrong(Object.assign(new Error(m.error), { oneRequest: true })); else a.done(m.vectors);
  });
  worker.on("error", (err) => end(err instanceof Error ? err : new Error(String(err))));
  worker.on("exit", () => {
    process.off("exit", ending);
    end(new Error("the model's thread ended"));
    if (running?.close === close) running = undefined;
  });
  // Nothing waits on the thread: a process with nothing else to do ends whether or not it's running.
  worker.unref();
  const close = async () => {
    if (gone) return;
    // What's still out goes by words at once, whatever becomes of the thread (one stuck in the runtime is never answering).
    end(Object.assign(new Error("the model was put away"), { putAway: true }));
    // Released on its own thread before the thread ends (left to the runtime's teardown it can abort the process).
    const ended = new Promise<void>((done) => { worker.once("exit", () => done()); });
    worker.ref();
    worker.postMessage({ close: true });
    await Promise.race([ended, new Promise<void>((done) => setTimeout(done, Math.min(5000, seams?.answerMs ?? 5000)).unref())]);
    // Never ended while it's in the runtime (that aborts the process): a thread stuck there is let
    // be, and goes with the process. (Stop is set before busy is read, as in ending(), without the wait.)
    Atomics.store(flags, 1, 1);
    if (Atomics.load(flags, 0)) worker.unref();
    else await worker.terminate().catch(() => undefined);
  };
  const embed: Embedder = (texts) => {
    if (gone) return Promise.reject(gone);
    const id = next++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Promise<Float32Array[]>((done, wrong) => {
      asked.set(id, { done, wrong });
      const ms = seams?.answerMs ?? ANSWER_MS;
      timer = setTimeout(() => { asked.delete(id); wrong(new Error(`the model gave no answer in ${Math.round(ms / 1000)} s`)); }, ms);
      worker.ref(); // (held while it has work out, so a process waiting on it doesn't end under it)
      worker.postMessage({ id, texts });
    }).finally(() => { clearTimeout(timer); if (!asked.size) worker.unref(); });
  };
  return { embed, close, busy: () => asked.size > 0 };
}

// Put the model away once it has gone unused IDLE_MS: its thread, and the memory that held it, go.
function rest() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (running?.busy()) return rest();
    void unload();
  }, seams?.idleMs ?? IDLE_MS);
  idle.unref?.();
}
async function unload() {
  clearTimeout(idle);
  const r = running;
  running = undefined;
  await r?.close();
}

async function model(): Promise<Embedder | null> {
  if (stand !== undefined) return stand;
  if (barred()) return null;
  if (running) return running.embed;
  if (embedderResting()) return null;
  loading ??= load().then(
    (r) => { running = r; failed = undefined; return r.embed; },
    (err) => { fail(err); return null; },
  ).finally(() => { loading = undefined; });
  return loading;
}

// One vector per text, or null when there's no model to be had (the caller goes by words alone). Never throws.
export async function embedTexts(texts: string[]): Promise<Float32Array[] | null> {
  try {
    const embed = await model();
    if (!embed) return null;
    if (!texts.length) return [];
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += REQUEST_MOST) out.push(...await embed(texts.slice(i, i + REQUEST_MOST)));
    if (stand === undefined) rest();
    return out;
  } catch (err: any) {
    // One request that went wrong: just that one goes by words. Put away while it was out (whatever
    // put it away has said why): by words too. The thread gone, or not answering: it's put away, and
    // the model rests before it's tried again.
    if (stand === undefined) {
      if (err?.oneRequest) rest();
      else if (!err?.putAway) { fail(err); void unload(); }
    }
    return null;
  }
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
