// A stand-in for @huggingface/tokenizers, for embedder.service.test.ts: a word is its letters' sum.
export class Tokenizer {
  constructor(json, config) { if (!json || !config) throw new Error("the stand-in wants both files"); }
  encode(text) {
    const words = text.split(/\s+/).filter(Boolean).map((w) => [...w].reduce((n, c) => n + c.charCodeAt(0), 0));
    return { ids: [101, ...words, 102] };
  }
}
