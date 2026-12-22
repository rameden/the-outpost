// Answering a repeat of a request with the first answer, not doing it again. A page that lost the
// answer to a message it sent (a dropped connection, a timeout) sends it again with the same key;
// the first one may well have gone through. Keys are remembered for a quarter of an hour, the
// latest few hundred, in memory only. That is three times the longest the page waits for an answer
// (ui/src/services/api.service.ts), so a try it gave up on can still be told from a new one when
// it's pressed again (ui/src/services/sendonce.service.ts counts on it). The time counts from when
// the work was answered, not from when it was asked, and again from each repeat: a page that
// keeps trying keeps being told.
import type http from "node:http";
import { send } from "./http.js";

export const REMEMBERED_MS = 15 * 60_000;

export type Answer = { status: number; body: unknown };
type Seen = { at: number; answer: Promise<Answer>; via: string; done: boolean };

export function createOnce(opts: { max?: number; ttlMs?: number; now?: () => number } = {}) {
  const max = opts.max ?? 500;
  const ttlMs = opts.ttlMs ?? REMEMBERED_MS;
  const now = opts.now ?? Date.now;
  const seen = new Map<string, Seen>();
  const sweep = () => {
    for (const [k, v] of seen) if (v.done && now() - v.at > ttlMs) seen.delete(k); // (one still being worked out is never forgotten for its age)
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
        was.at = now();
        if (was.via !== via && repeat) { const r = repeat(was.via); if (r) return r; }
        return was.answer;
      }
      const answer = work();
      const mine: Seen = { at: now(), answer, via, done: false };
      seen.set(key, mine);
      sweep();
      // (Only this one's own entry is touched after the wait: the key may have been pushed out and taken again meanwhile.)
      const forget = () => { if (seen.get(key) === mine) seen.delete(key); };
      try {
        const done = await answer;
        if (done.status >= 300) forget();
        else { mine.done = true; mine.at = now(); }
        return done;
      } catch (e) { forget(); throw e; }
    },
    size: () => seen.size,
  };
}

// The same for a whole request, whatever route answers it: `work` answers `res` itself, and what it
// sent (a JSON answer, in one piece) is kept for a repeat of `id`, which is sent that instead of
// being done again. A repeat that comes while the first is still being worked out waits for it.
// What can't be kept (an answer that was streamed or wasn't JSON) isn't: a repeat of that one is
// done again, as it would be without a key. A JSON answer too long to keep is remembered as done
// all the same: its repeat isn't done again, it's told that it went through and to read the page afresh.
const KEPT_ANSWER_MAX = 500_000;
const NOT_KEPT: Answer = { status: 599, body: null };
const TOO_LONG = { tooLong: true };
export const WENT_THROUGH = "That went through the first time it was sent. Its answer was too long to keep, so reload the page to see what it did.";
export function createAnsweredOnce(opts: Parameters<typeof createOnce>[0] = {}) {
  const once = createOnce(opts);
  return async (id: string, res: http.ServerResponse, work: () => Promise<void>): Promise<void> => {
    let mine = false;
    const answer = await once.run(id, "", async () => {
      mine = true;
      let text: string | undefined;
      let pieces = false;
      let type = "";
      const head = res.writeHead.bind(res), write = res.write.bind(res), end = res.end.bind(res);
      // (Headers given to writeHead aren't the response's to read back, so the type is read as it goes by.)
      res.writeHead = ((...a: Parameters<typeof head>) => {
        const given = a.find((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown> | undefined;
        type = String(given?.["content-type"] ?? given?.["Content-Type"] ?? "");
        return head(...a);
      }) as typeof res.writeHead;
      res.write = ((...a: Parameters<typeof write>) => { pieces = true; return write(...a); }) as typeof res.write;
      res.end = ((...a: Parameters<typeof end>) => { if (typeof a[0] === "string") text = a[0]; return end(...a); }) as typeof res.end;
      await work();
      const json = (type || String(res.getHeader("content-type") ?? "")).startsWith("application/json");
      if (text === undefined || pieces || !json) return NOT_KEPT;
      return { status: res.statusCode, body: text.length <= KEPT_ANSWER_MAX ? text : TOO_LONG };
    });
    if (mine) return; // it answered for itself
    if (answer === NOT_KEPT) return work();
    if (answer.body === TOO_LONG) return send(res, 409, { error: WENT_THROUGH });
    send(res, answer.status, answer.body, "application/json", true);
  };
}

// The key a page sent, if it's one we'd accept (a short id, nothing else).
export function keyOf(header: string | string[] | undefined): string | undefined {
  const v = Array.isArray(header) ? header[0] : header;
  return v && /^[\w-]{8,80}$/.test(v) ? v : undefined;
}
