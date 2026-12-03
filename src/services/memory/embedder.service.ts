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
// wrapper (transformers.js) also brings a browser runtime and an image library, some 170 MB this
// never uses. Both packages are optional dependencies and loaded only when first needed. Where
// they aren't installed or don't load (a platform without a build, an old machine), embedTexts
// answers null and everything that asks carries on by words alone.
//
// The model's three files are fetched once from Hugging Face, at one pinned revision, checked
// against the SHA-256 each is known to have, and kept in ~/Outposts/.models (OUTPOST_MODELS_DIR to
// put them elsewhere): one copy for every outpost on the machine. That fetch is the only time this
// touches the network, and it carries nothing of yours. Offline, or a file that doesn't check out:
// null again, and it's tried again later.
//
// No imports from the rest of the camp but where outposts live.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { outpostsHome } from "../../config/outpost.js";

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
const BATCH = 2;          // texts put through together. More is no quicker here, and the runtime keeps the most memory a batch ever took: at 2 a camp's first embedding adds some 35 MB to the process, at 8 over 100
const RETRY_MS = 10 * 60_000; // after a failure (offline, most likely): not tried again before this

// Texts in, one unit-length vector each out (so a dot product is the cosine).
export type Embedder = (texts: string[]) => Promise<Float32Array[]>;

let stand: Embedder | null | undefined; // set by tests; null: as good as unavailable
let loading: Promise<Embedder | null> | undefined;
let ready: Embedder | undefined;
let failed: { at: number; reason: string } | undefined;
let fetching = false;

// For tests: stand a function in for the model, or null for "no model to be had". undefined: back to the real one.
export function setEmbedder(e: Embedder | null | undefined) { stand = e; }

export const modelsDir = () => process.env.OUTPOST_MODELS_DIR || join(outpostsHome(), ".models");
const fileOf = (path: string) => join(modelsDir(), MODEL.id, MODEL.revision.slice(0, 12), path);
export const modelFetched = () => MODEL.files.every((f) => existsSync(fileOf(f.path)));

// The real model is never loaded (or fetched) from inside a test run, nor where it's switched off
// for the process: CAMP_SEMANTIC=off. (CAMP_SEMANTIC=on lets a test run use it.)
const barred = () => process.env.CAMP_SEMANTIC === "off" || (!!process.env.NODE_TEST_CONTEXT && process.env.CAMP_SEMANTIC !== "on");

export type EmbedderState = "ready" | "loading" | "fetching" | "idle" | "missing" | "failed" | "off";
// Where it stands, for Settings. idle: fetched, loaded when first needed. missing: not fetched yet (it is when first needed).
export function embedderState(): { state: EmbedderState; reason?: string } {
  if (stand !== undefined) return { state: stand ? "ready" : "off" };
  if (barred()) return { state: "off" };
  if (ready) return { state: "ready" };
  if (loading) return { state: fetching ? "fetching" : "loading" };
  if (failed) return { state: "failed", reason: failed.reason };
  return { state: modelFetched() ? "idle" : "missing" };
}

const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

// The model's files, on disk and as they should be. Each one that's missing is fetched, checked, and moved into place.
async function fetched(): Promise<void> {
  for (const f of MODEL.files) {
    const path = fileOf(f.path);
    if (existsSync(path)) continue;
    fetching = true;
    const res = await fetch(`https://huggingface.co/${MODEL.id}/resolve/${MODEL.revision}/${f.path}`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`the model couldn't be fetched (${res.status} for ${f.path})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== f.sha256) throw new Error(`${f.path} isn't the file that was expected, so it wasn't kept`);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.part`;
    writeFileSync(tmp, buf);
    renameSync(tmp, path);
  }
  fetching = false;
}

async function load(): Promise<Embedder> {
  // (Names the type checker doesn't follow: both packages are optional, and absent is an answer.)
  const ortName = "onnxruntime-node", tokName = "@huggingface/tokenizers";
  const [ort, tok] = await Promise.all([import(ortName), import(tokName)]) as [any, any];
  await fetched();
  const model = readFileSync(fileOf(MODEL.files[0].path));
  // (Checked each time it's loaded: what runs is the file that was pinned, whatever happened to the folder since.)
  if (sha256(model) !== MODEL.files[0].sha256) { rmSync(fileOf(MODEL.files[0].path), { force: true }); throw new Error("the model on disk had changed, so it was removed: it's fetched again next time"); }
  const tokenizer = new tok.Tokenizer(JSON.parse(readFileSync(fileOf(MODEL.files[1].path), "utf8")), JSON.parse(readFileSync(fileOf(MODEL.files[2].path), "utf8")));
  // A few threads at most: this runs beside the crew's work, never in its way. No memory pattern:
  // the runtime would plan its memory afresh for every length of text it meets, and keep each plan.
  const session = await ort.InferenceSession.create(model, { intraOpNumThreads: Math.max(1, Math.min(4, Math.floor(cpus().length / 2))), interOpNumThreads: 1, enableMemPattern: false });
  const wants = new Set<string>(session.inputNames);
  let line: Promise<unknown> = Promise.resolve();
  // The session is released before the process ends, however it ends: left to its own teardown,
  // the runtime can abort on the way out (seen twice in some forty exits, as a libc++ mutex error
  // after the work was done). Not while a batch is running: that's left alone. (Releasing it
  // sooner, when idle, was tried and gives no memory back: loaded, the model is some 125 MB.)
  let busy = 0;
  process.once("exit", () => { if (!busy) { try { void session.release(); } catch { /* going anyway */ } } });
  const batch = (texts: string[]): Promise<Float32Array[]> => { busy++; return embedBatch(texts).finally(() => { busy--; }); };
  const embedBatch = async (texts: string[]): Promise<Float32Array[]> => {
    const rows = texts.map((t) => {
      const ids: number[] = tokenizer.encode(t.slice(0, CHARS_MAX)).ids;
      return ids.length > TOKENS_MAX ? [...ids.slice(0, TOKENS_MAX - 1), ids[ids.length - 1]] : ids; // cut, keeping the closing mark
    });
    const n = rows.length, len = Math.max(1, ...rows.map((r) => r.length));
    const ids = new BigInt64Array(n * len), mask = new BigInt64Array(n * len);
    rows.forEach((r, i) => r.forEach((id, j) => { ids[i * len + j] = BigInt(id); mask[i * len + j] = 1n; }));
    const feeds: Record<string, unknown> = { input_ids: new ort.Tensor("int64", ids, [n, len]), attention_mask: new ort.Tensor("int64", mask, [n, len]) };
    if (wants.has("token_type_ids")) feeds.token_type_ids = new ort.Tensor("int64", new BigInt64Array(n * len), [n, len]);
    const out = (await session.run(feeds))[session.outputNames[0]];
    const d = out.dims[2] as number, data = out.data as Float32Array;
    // The mean of each text's own tokens (not the padding), brought to length one.
    return rows.map((r, i) => {
      const v = new Float32Array(d);
      for (let j = 0; j < r.length; j++) { const o = (i * len + j) * d; for (let k = 0; k < d; k++) v[k] += data[o + k]; }
      let norm = 0;
      for (let k = 0; k < d; k++) norm += v[k] * v[k];
      norm = Math.sqrt(norm) || 1;
      for (let k = 0; k < d; k++) v[k] /= norm;
      return v;
    });
  };
  // One batch at a time, in the order asked.
  return (texts) => {
    const run = line.then(async () => {
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) out.push(...await batch(texts.slice(i, i + BATCH)));
      return out;
    });
    line = run.catch(() => undefined);
    return run;
  };
}

async function model(): Promise<Embedder | null> {
  if (stand !== undefined) return stand;
  if (barred()) return null;
  if (ready) return ready;
  if (failed && Date.now() - failed.at < RETRY_MS) return null;
  loading ??= load().then(
    (e) => { ready = e; failed = undefined; return e; },
    (err) => { failed = { at: Date.now(), reason: String(err?.message ?? err).slice(0, 300) }; return null; },
  ).finally(() => { loading = undefined; fetching = false; });
  return loading;
}

// One vector per text, or null when there's no model to be had (the caller goes by words alone). Never throws.
export async function embedTexts(texts: string[]): Promise<Float32Array[] | null> {
  try {
    const embed = await model();
    if (!embed) return null;
    return texts.length ? await embed(texts) : [];
  } catch (err: any) {
    if (stand === undefined) failed = { at: Date.now(), reason: String(err?.message ?? err).slice(0, 300) };
    return null;
  }
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
