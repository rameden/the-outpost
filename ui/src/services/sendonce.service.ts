// Sending a change once: what every button that starts or steers work, answers a card or spends
// money sends through, so a second press can't do the work a second time.
//
// Each thing sent (an address and its body) gets one key, kept until it's answered. The camp
// remembers a key (src/utils/once.ts, and the router for every route) and answers a repeat with the
// first answer instead of doing it again. So:
// - pressed again while the first is still on its way (a double click, Enter held down, the same
//   button in two places): one request, and both are given its answer;
// - no answer (the connection dropped, it took too long, the answer was cut off): the work may
//   have been done, so the key is kept and a press soon after is the same attempt, not a new one;
// - the camp said no (a 4xx, or a fault of its own that it answered with): it keeps nothing of
//   that, and the next press is a new attempt;
// - the camp said that what it asked gave no answer in time (a 504 in its own words): it can't
//   tell either, so that's held on to like no answer at all.
// "Soon after" is a few minutes from when the failure was shown: that long, the same thing pressed
// again is a retry. Later it may as well be meant afresh (Push after new commits, Run now a second
// time), and the camp may have forgotten the key besides (it keeps one a quarter of an hour, in
// memory), so the page can't tell which: that press says so, once, instead of sending, and the
// press after it goes as a new attempt. A quarter of an hour after the failure it's forgotten
// here as it is at the camp, and a press then is simply a new attempt: a button pressed days after
// an outage says nothing about it. Keys are kept in this page only: a reload forgets them, and so
// does a restart of the camp.
//
// What only reads or drafts (a commit message, a pull request's text), sets something, or acts on
// what may have moved on since the first try (Push, Commit, Retry step) goes with SAME_TWICE: a
// second one comes to the same or is wanted afresh, so it's never held on to and never asked about.

import { ApiError, api, newKey, refused } from "./api.service.ts";

// How long after a try was shown to have failed the same thing pressed again is that try, again.
export const RETRY_FOR_MS = 3 * 60_000;
// A little under what the camp keeps (REMEMBERED_MS in src/utils/once.ts: its time runs from its
// answer, which is never before the try was sent). Counted from when the first try without an
// answer was sent: a later one that failed may never have reached the camp to be counted from.
export const SURE_FOR_MS = 14 * 60_000;
// How long after its failure a try without an answer is remembered at all: what the camp keeps
// (REMEMBERED_MS). Past it, neither side can say anything of it, and the page stops asking.
export const FORGOTTEN_MS = 15 * 60_000;
const KEPT_MAX = 200;

// What a press is told instead of being sent, when an earlier try may have gone through and the camp can no longer say.
export class MaybeSent extends Error {}
const MAYBE = "An earlier try got no answer, so it may have gone through all the same. Look for it before you try again: another try would do it a second time.";
const MAYBE_OTHER = "Your last choice got no answer, so it may have gone through all the same. Look for it before you choose again: this would be a second one.";

// first: when the first try that got no answer was sent. failed: when the last one was shown to have failed.
// asked: another pick for its slot has been asked about already.
type Attempt = { key: string; first?: number; failed?: number; slot?: string; asked?: boolean };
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
  // "same": doing this twice comes to the same as once (it reads or drafts, or sets something: on
  // or off, cleared), or a second one is wanted as itself (a push after new commits). A try that
  // got no answer isn't held on to: only a press while one is on its way is joined.
  twice?: "same";
}
// For those sends, in one word at the call.
export const SAME_TWICE: SendOpts = { twice: "same" };
// The answers that came to a try sent again after one without an answer: the camp may have given
// the first one's, so a list in it can be older than what the page has.
const repeats = new WeakSet<object>();
export const fromRepeat = (answer: unknown): boolean => typeof answer === "object" && answer !== null && repeats.has(answer);
// The camp answered, and the answer was no: a refusal, or a fault it reported itself (it keeps
// neither, so the key would do nothing). A 5xx that isn't its own words came from something in between.
// A 504 is the camp saying that somebody it asked (Slack, say) gave it no answer in time: not a no.
const saidNo = (e: unknown): boolean => refused(e)
  || (e instanceof ApiError && e.status >= 500 && e.status !== 504 && typeof (e.data as { error?: unknown } | undefined)?.error === "string");
// Whether a send that failed may have been done all the same, for whoever words the failure.
export const maybeDone = (e: unknown): boolean => e instanceof MaybeSent || !saidNo(e);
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
  if (a?.failed !== undefined && now - a.failed > FORGOTTEN_MS) { settled(what, a); a = undefined; } // too long ago to say anything of
  if (a?.failed !== undefined && (now - a.failed > RETRY_FOR_MS || now - (a.first ?? a.failed) > SURE_FOR_MS)) {
    settled(what, a);
    if (opts.late !== "send") return Promise.reject(new MaybeSent(MAYBE));
    a = undefined;
  }
  const other = opts.slot ? slots.get(opts.slot) : undefined;
  if (other && other !== what) {
    const was = attempts.get(other);
    if (was?.failed !== undefined && now - was.failed > FORGOTTEN_MS) settled(other, was);
    else if (was?.failed !== undefined && !was.asked) { was.asked = true; return Promise.reject(new MaybeSent(MAYBE_OTHER)); }
    // Asked about already: this one goes. The first keeps its key, in case it's the one pressed again after all.
    slots.delete(opts.slot!);
  }
  const repeat = a?.failed !== undefined;
  if (!a) {
    a = { key: newKey(), slot: opts.slot };
    attempts.set(what, a);
    while (attempts.size > KEPT_MAX) attempts.delete(attempts.keys().next().value as string); // oldest first
  }
  const attempt = a;
  const sent = api<T>(path, body, { ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}), key: attempt.key }).then(
    (r) => { settled(what, attempt); if (repeat && typeof r === "object" && r !== null) repeats.add(r); return r; },
    (e) => {
      // The camp saying no says it wasn't done. Anything else (no answer, an answer cut off on the way) may have been.
      if (saidNo(e) || opts.twice === "same") settled(what, attempt);
      else { attempt.first ??= now; attempt.failed = Date.now(); attempt.asked = false; if (attempt.slot) slots.set(attempt.slot, what); }
      throw e;
    },
  ).finally(() => { if (going.get(what) === sent) going.delete(what); });
  going.set(what, sent);
  return sent;
}

// For tests: forget every attempt.
export function forgetSends() { attempts.clear(); going.clear(); slots.clear(); }
