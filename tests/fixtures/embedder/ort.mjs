// A stand-in for onnxruntime-node, for embedder.service.test.ts: the same few names the embedder's
// thread uses, and an answer that depends only on the token ids (each token four numbers).
export class Tensor {
  constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }
}
export const InferenceSession = {
  async create(model, options) {
    if (!(model instanceof Uint8Array) || !options) throw new Error("the stand-in wants the model's bytes and options");
    return {
      inputNames: ["input_ids", "attention_mask"],
      outputNames: ["last_hidden_state"],
      async run(feeds) {
        const [n, len] = feeds.input_ids.dims, d = 4, ids = feeds.input_ids.data;
        if (ids.includes(424242n)) return new Promise(() => {}); // (the token the tokenizer's "freeze" gives: never answered)
        const data = new Float32Array(n * len * d);
        for (let i = 0; i < n * len; i++) { const id = Number(ids[i]); data.set([id % 2, id % 3, 1, id % 5], i * d); }
        return { last_hidden_state: { dims: [n, len, d], data } };
      },
      async release() {},
    };
  },
};
