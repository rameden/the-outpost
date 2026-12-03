// @ts-check
// The embedder's own thread: embedder.service.ts starts it, and the model is loaded and run here,
// never on the server's own thread. The runtime's run() is a native call that holds the thread it
// runs on until it's done (some 20 to 50 ms a pair of texts): here that holds up only this.
//
// Plain JavaScript, so it runs as it is under tsx, under node and beside the bundled server
// (dist/server.js) alike. It imports nothing by package name: the service resolves the runtime and
// the tokenizer from where the camp's code is and hands over their file URLs, since the working
// folder (an outpost's own) has no node_modules of its own.
//
//   workerData: { ort, tok }          the two packages, as file URLs
//               { model, tokenizer, config } the model's three files, as paths
//               { sha256, threads, tokensMax, charsMax, batch }
//               { flags } a SharedArrayBuffer of two: [0] busy in the runtime, [1] stop (set by the service)
//   in:  { id, texts }  →  out: { id, vectors } (each a Float32Array, its buffer handed over) or { id, error }
//   in:  { close: true } →  the session is released and the thread ends
//   out: { ready: true } once loaded, or { failed, changed } (changed: the model file isn't the pinned one)

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

const port = /** @type {import("node:worker_threads").MessagePort} */ (parentPort);
const w = workerData;
const flags = new Int32Array(w.flags);

// Every call into the runtime is marked busy, and none starts once stop is set. A thread that's
// ended while the runtime is at work aborts the whole process as the work comes back (a native
// error with no one to catch it), so the service, ending, sets stop and waits until busy is clear.
// (Busy is set before stop is read, and stop before busy is: one side always sees the other.)
/** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
async function guarded(fn) {
  Atomics.store(flags, 0, 1);
  try {
    if (Atomics.load(flags, 1)) throw new Error("the model is being put away");
    return await fn();
  } finally {
    Atomics.store(flags, 0, 0);
    Atomics.notify(flags, 0);
  }
}

/** @type {any} */ let ort;
/** @type {any} */ let session;
/** @type {any} */ let tokenizer;
/** @type {Set<string>} */ let wants = new Set();

async function load() {
  const [o, t] = await Promise.all([import(w.ort), import(w.tok)]);
  ort = o.InferenceSession ? o : o.default;
  const tok = t.Tokenizer ? t : t.default;
  const model = readFileSync(w.model);
  // (Checked each time it's loaded: what runs is the file that was pinned, whatever happened to the folder since.)
  if (createHash("sha256").update(model).digest("hex") !== w.sha256) throw Object.assign(new Error("the model on disk had changed, so it was removed: it's fetched again next time"), { changed: true });
  tokenizer = new tok.Tokenizer(JSON.parse(readFileSync(w.tokenizer, "utf8")), JSON.parse(readFileSync(w.config, "utf8")));
  // A few threads at most: this runs beside the crew's work, never in its way. No memory pattern:
  // the runtime would plan its memory afresh for every length of text it meets, and keep each plan.
  session = await guarded(() => ort.InferenceSession.create(model, { intraOpNumThreads: w.threads, interOpNumThreads: 1, enableMemPattern: false }));
  wants = new Set(session.inputNames);
}

/** @param {string[]} texts @returns {Promise<Float32Array[]>} */
async function embedBatch(texts) {
  const rows = texts.map((text) => {
    /** @type {number[]} */ const ids = tokenizer.encode(text.slice(0, w.charsMax)).ids;
    return ids.length > w.tokensMax ? [...ids.slice(0, w.tokensMax - 1), ids[ids.length - 1]] : ids; // cut, keeping the closing mark
  });
  const n = rows.length, len = Math.max(1, ...rows.map((r) => r.length));
  const ids = new BigInt64Array(n * len), mask = new BigInt64Array(n * len);
  rows.forEach((r, i) => r.forEach((id, j) => { ids[i * len + j] = BigInt(id); mask[i * len + j] = 1n; }));
  /** @type {Record<string, unknown>} */
  const feeds = { input_ids: new ort.Tensor("int64", ids, [n, len]), attention_mask: new ort.Tensor("int64", mask, [n, len]) };
  if (wants.has("token_type_ids")) feeds.token_type_ids = new ort.Tensor("int64", new BigInt64Array(n * len), [n, len]);
  const out = (await guarded(() => session.run(feeds)))[session.outputNames[0]];
  const d = /** @type {number} */ (out.dims[2]), data = /** @type {Float32Array} */ (out.data);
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
}

// One request at a time, in the order they came.
/** @type {Promise<unknown>} */ let line = Promise.resolve();
port.on("message", (/** @type {any} */ msg) => {
  if (msg?.close) {
    line = line.then(async () => { try { if (session) await guarded(() => session.release()); } catch { /* going anyway */ } session = undefined; port.close(); });
    return;
  }
  line = line.then(async () => {
    try {
      /** @type {Float32Array[]} */ const vectors = [];
      for (let i = 0; i < msg.texts.length; i += w.batch) vectors.push(...await embedBatch(msg.texts.slice(i, i + w.batch)));
      port.postMessage({ id: msg.id, vectors }, vectors.map((v) => /** @type {ArrayBuffer} */ (v.buffer)));
    } catch (err) {
      port.postMessage({ id: msg.id, error: String(/** @type {any} */ (err)?.message ?? err).slice(0, 300) });
    }
  });
});

load().then(
  () => port.postMessage({ ready: true }),
  (err) => port.postMessage({ failed: String(err?.message ?? err).slice(0, 300), changed: !!err?.changed }),
);
