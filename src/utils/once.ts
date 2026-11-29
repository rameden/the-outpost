// Answering a repeat of a request with the first answer, not doing it again. A page that lost the
// answer to a message it sent (a dropped connection, a timeout) sends it again with the same key;
// the first one may well have gone through. Keys are remembered for a few minutes, the latest few
// hundred, in memory only: the repeat comes within moments or not at all.

export type Answer = { status: number; body: unknown };
type Seen = { at: number; answer: Promise<Answer>; via: string };

export function createOnce(opts: { max?: number; ttlMs?: number; now?: () => number } = {}) {
  const max = opts.max ?? 500;
  const ttlMs = opts.ttlMs ?? 5 * 60_000;
  const now = opts.now ?? Date.now;
  const seen = new Map<string, Seen>();
  const sweep = () => {
    for (const [k, v] of seen) if (now() - v.at > ttlMs) seen.delete(k);
    while (seen.size > max) seen.delete(seen.keys().next().value as string); // oldest first (insertion order)
  };
  return {
    // The answer for `key`: the first call's (also while it is still being worked out), else `work()`'s.
    // `via` says which route did it first; a repeat on another route gets `repeat(via)` instead, when
    // that's given. An answer that isn't a success isn't kept: the sender may try again and have it work.
    async run(key: string | undefined, via: string, work: () => Promise<Answer>, repeat?: (via: string) => Answer | null): Promise<Answer> {
      if (!key) return work();
      sweep();
      const was = seen.get(key);
      if (was) {
        if (was.via !== via && repeat) { const r = repeat(was.via); if (r) return r; }
        return was.answer;
      }
      const answer = work();
      seen.set(key, { at: now(), answer, via });
      sweep();
      try {
        const done = await answer;
        if (done.status >= 300) seen.delete(key);
        return done;
      } catch (e) { seen.delete(key); throw e; }
    },
    size: () => seen.size,
  };
}

// The key a page sent, if it's one we'd accept (a short id, nothing else).
export function keyOf(header: string | string[] | undefined): string | undefined {
  const v = Array.isArray(header) ? header[0] : header;
  return v && /^[\w-]{8,80}$/.test(v) ? v : undefined;
}
