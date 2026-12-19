// @ts-check
// The on-machine ear's own process: listenmachine.service.ts starts it, and the speech model is
// loaded and run here, never in the server. sherpa-onnx carries its own copy of onnxruntime, which
// the memory model (embedder.service.ts) also loads, a different version under the same name: in
// a process of its own the two never meet. And a model that holds a gigabyte gives all of it back
// when this ends.
//
// Plain JavaScript, so it runs as it is under tsx, under node and beside the bundled server
// (dist/server.js) alike. It imports nothing by package name: the service resolves sherpa-onnx
// from where the camp's code is and hands over its file URL, since the working folder (an
// outpost's own) has no node_modules of its own.
//
// Sound comes in over the IPC channel as samples, held in memory for the one clip and let go with
// the answer: nothing is written anywhere and nothing of it is logged.
//
//   in:  { load: { pkg, config } }                 pkg: sherpa-onnx's file URL; config: the recognizer's
//   out: { ready: true } or { failed }
//   in:  { id, pieces: Float32Array[], rate, hotwords? }   the clip, cut into pieces (each decoded on its own)
//   out: { id, texts: string[] } or { id, error }
//   in:  { close: true }                           the recognizer is let go and the process ends
// It ends by itself when the server goes (the channel closes).

/** @type {any} */ let recognizer;
/** @type {Promise<void>} */ let line = Promise.resolve(); // one clip at a time, in the order they came

const send = (/** @type {any} */ m) => { try { process.send?.(m); } catch { /* the server is gone */ } };

process.on("disconnect", () => process.exit(0));
process.on("message", (/** @type {any} */ m) => {
  if (m?.load) return void load(m.load);
  if (m?.close) { recognizer = undefined; return void line.finally(() => process.exit(0)); }
  if (m?.id !== undefined) line = line.then(() => decode(m));
});

/** @param {{ pkg: string, config: any }} o */
async function load({ pkg, config }) {
  try {
    const mod = await import(pkg);
    const sherpa = mod.OfflineRecognizer ? mod : mod.default;
    recognizer = await sherpa.OfflineRecognizer.createAsync(config);
    send({ ready: true });
  } catch (err) {
    send({ failed: String(/** @type {any} */ (err)?.message ?? err).slice(0, 300) });
    process.exit(1);
  }
}

/** @param {{ id: number, pieces: Float32Array[], rate: number, hotwords?: string }} m */
async function decode({ id, pieces, rate, hotwords }) {
  try {
    if (!recognizer) throw new Error("the model isn't loaded");
    const texts = [];
    for (const samples of pieces) {
      const stream = hotwords ? recognizer.createStream(hotwords) : recognizer.createStream();
      stream.acceptWaveform({ samples, sampleRate: rate });
      const r = await recognizer.decodeAsync(stream);
      texts.push(String(r?.text ?? "").trim());
    }
    send({ id, texts });
  } catch (err) {
    send({ id, error: String(/** @type {any} */ (err)?.message ?? err).slice(0, 300) });
  }
}
