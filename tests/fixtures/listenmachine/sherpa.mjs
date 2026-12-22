// A stand-in for sherpa-onnx-node, for listenmachine.service.test.ts: the few names the on-machine
// ear's helper process uses (OfflineRecognizer.createAsync, createStream, acceptWaveform,
// decodeAsync), loaded into the real helper in place of the real package.
//
// What a clip does is in its first sample (as a 16-bit number), so a test says it in the clip:
//   1000  words, as a model would hear them: "the work tree is ready", and " (hot: <hex>)" with hot
//         words (in hex, so the ear's fix-up of the words leaves them be)
//   2000  the process ends mid-clip
//   3000  never answered
//   else  "a piece of <n> samples at <rate>", one for each piece the clip was cut into
// A model whose tokens.txt holds "won't load" doesn't; one that holds "loads in <n> ms" takes that long to.
import { readFileSync } from "node:fs";

export const OfflineRecognizer = {
  async createAsync(config) {
    const m = config?.modelConfig;
    if (!m?.tokens || !(m.moonshine || m.transducer) || !m.numThreads) throw new Error("the stand-in wants a model's settings");
    const tokens = readFileSync(m.tokens, "utf8");
    const slow = /loads in (\d+) ms/.exec(tokens);
    if (slow) await new Promise((r) => setTimeout(r, Number(slow[1])));
    if (tokens.includes("won't load")) throw new Error("this model won't load here");
    return {
      createStream(hotwords) {
        const s = { hotwords, samples: new Float32Array(0), rate: 0 };
        return { acceptWaveform({ samples, sampleRate }) { s.samples = samples; s.rate = sampleRate; }, s };
      },
      async decodeAsync(stream) {
        const { samples, rate, hotwords } = stream.s;
        const code = Math.round((samples[0] ?? 0) * 32768);
        if (code === 2000) process.exit(3);
        if (code === 3000) return new Promise(() => {});
        if (code === 1000) return { text: ` the work tree is ready${hotwords ? ` (hot: ${Buffer.from(hotwords).toString("hex")})` : ""} ` };
        return { text: `a piece of ${samples.length} samples at ${rate}` };
      },
    };
  },
};
