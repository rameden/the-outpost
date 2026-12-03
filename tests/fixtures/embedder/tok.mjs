// A stand-in for @huggingface/tokenizers, for embedder.service.test.ts: a word is its letters' sum.
// Some words misbehave on purpose: "boom" fails that one request, "crash" ends the model's thread
// mid-request, "hang" never comes back (a loop in the thread's own code), "freeze" is a token the
// stand-in runtime never answers (stuck in the runtime), and "slow" takes a millisecond a text.
export class Tokenizer {
  constructor(json, config) { if (!json || !config) throw new Error("the stand-in wants both files"); }
  encode(text) {
    if (/\bboom\b/.test(text)) throw new Error("the stand-in couldn't read that");
    if (/\bcrash\b/.test(text)) process.exit(3);
    if (/\bhang\b/.test(text)) for (;;) { /* never back */ }
    if (/\bfreeze\b/.test(text)) return { ids: [101, 424242, 102] };
    if (/\bslow\b/.test(text)) { const until = Date.now() + 1; while (Date.now() < until) { /* a millisecond */ } }
    const words = text.split(/\s+/).filter(Boolean).map((w) => [...w].reduce((n, c) => n + c.charCodeAt(0), 0));
    return { ids: [101, ...words, 102] };
  }
}
