// Sending a change once: what every button that starts or steers work, answers a card or spends
// money sends through, so a second press can't do the work a second time.
//
// Each thing sent (an address and its body) gets one key, kept until it's answered. The camp
// remembers a key (src/utils/once.ts, and the router for every route) and answers a repeat with the
// first answer instead of doing it again. So:
// - pressed again while the first is still on its way (a double click, Enter held down, the same
//   button in two places): one request, and both are given its answer;
// - no answer (the connection dropped, it took too long, the answer was cut off): the work may
//   have been done, so the key is kept and the next press is the same attempt, not a new one;
// - refused (a 4xx): nothing was done, and the next press is a new attempt.
// The camp remembers a key for a quarter of an hour after it answered, in memory. A try that got no
// answer longer ago than that can't be told from a new one any more, there or here: the next press
// says so, once, instead of sending, and the press after that goes as a new attempt. Keys are kept in
// this page only: a reload forgets them, and so does a restart of the camp.

import { api, newKey, refused } from "./api.service.ts";

// A little under what the camp keeps (REMEMBERED_MS in src/utils/once.ts: its time runs from its
// answer, which is never before the try was sent). Counted from when the try was sent, so the
// longest wait for an answer (five minutes) still leaves most of it.
export const SURE_FOR_MS = 14 * 60_000;
const KEPT_MAX = 200;

// What a press is told instead of being sent, when an earlier try may have gone through and the camp can no longer say.
export class MaybeSent extends Error {}
const MAYBE = "An earlier try got no answer, so it may have gone through all the same. Look for it before you try again: another try would do it a second time.";
const MAYBE_OTHER = "Your last choice got no answer, so it may have gone through all the same. Look for it before you choose again: this would be a second one.";

type Attempt = { key: string; lost?: number; slot?: string }; // lost: when the last try that got no answer was sent
const attempts = new Map<string, Attempt>(); // by what's sent
const going = new Map<string, Promise<unknown>>();
const slots = new Map<string, string>(); // a slot's send that got no answer

export interface SendOpts {
  timeoutMs?: number;
  // What this is one of, where only one of several sends may be done (a pick among choices): a
  // different send for the same slot, after one that got no answer, is asked about first.
  slot?: string;
  // "send": the camp itself turns a repeat of this down (a card already answered, a run already
  // resumed or stopped, a message already off the queue), so a try long after one that got no
  // answer is simply sent, and the camp says what became of the first.
  late?: "send";
}
// For those sends, in one word at the call.
export const CAMP_SAYS: SendOpts = { late: "send" };

const settled = (what: string, a: Attempt) => {
  if (attempts.get(what) === a) attempts.delete(what);
  if (a.slot && slots.get(a.slot) === what) slots.delete(a.slot);
};

export function sendOnce<T = unknown>(path: string, body: object = {}, opts: SendOpts = {}): Promise<T> {
  const what = `${path}\u0000${JSON.stringify(body)}`;
  const flying = going.get(what);
  if (flying) return flying as Promise<T>;
  const now = Date.now();
  let a = attempts.get(what);
  if (a?.lost !== undefined && now - a.lost > SURE_FOR_MS) {
    settled(what, a);
    if (opts.late !== "send") return Promise.reject(new MaybeSent(MAYBE));
    a = undefined;
  }
  const other = opts.slot ? slots.get(opts.slot) : undefined;
  if (other && other !== what) {
    const was = attempts.get(other);
    if (was) settled(other, was); else slots.delete(opts.slot!);
    if (was?.lost !== undefined) return Promise.reject(new MaybeSent(MAYBE_OTHER));
  }
  if (!a) {
    a = { key: newKey(), slot: opts.slot };
    attempts.set(what, a);
    while (attempts.size > KEPT_MAX) attempts.delete(attempts.keys().next().value as string); // oldest first
  }
  const attempt = a;
  const sent = api<T>(path, body, { ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}), key: attempt.key }).then(
    (r) => { settled(what, attempt); return r; },
    (e) => {
      // A refusal says it wasn't done. Anything else (no answer, an answer cut off, a fault part-way) may have been.
      if (refused(e)) settled(what, attempt);
      else { attempt.lost = now; if (attempt.slot) slots.set(attempt.slot, what); }
      throw e;
    },
  ).finally(() => { if (going.get(what) === sent) going.delete(what); });
  going.set(what, sent);
  return sent;
}

// For tests: forget every attempt.
export function forgetSends() { attempts.clear(); going.clear(); slots.clear(); }
