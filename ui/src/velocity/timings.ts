// How long Velocity takes, measured in the page: from the key's release (or Enter, for a typed
// ask) to the ring on the control that was used. The targets (notes/velocity-waves.md): a known
// command half within 0.8 s and nine in ten within 1.2 s; the agent on the API half within 1.5 s
// and nine in ten within 2.0 s.
//
// The last few are kept for the end-to-end check to read: window.__velocity.timings() in the
// page's console, or from a test driving the page. Nothing is sent anywhere.

export type Timing = {
  kind: "known" | "agent";   // a command matched here, or a turn of the Outrider's
  said: string;              // what was asked
  heard: boolean;            // spoken (false: typed)
  ms: number;                // let go (or Enter) to the ring
  words?: number;            // let go to the words being back from the speech engine, when spoken
  server?: number;           // the server's own time for the turn, when it was the agent's
  rung: string;              // what was rung: its hook or class, or "bar" when nothing on the page was
  at: string;                // when, as an ISO time
};

const KEEP = 40;
const kept: Timing[] = [];
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// One turn's clock, started as the key comes up.
export type Clock = { began: number; words?: number };
export const startClock = (): Clock => ({ began: now() });
export const markWords = (c: Clock) => { c.words = now() - c.began; };

export function record(c: Clock, t: Omit<Timing, "ms" | "at" | "words">): Timing {
  const done: Timing = { ...t, ms: Math.round(now() - c.began), ...(c.words !== undefined ? { words: Math.round(c.words) } : {}), at: new Date().toISOString() };
  kept.push(done);
  if (kept.length > KEEP) kept.shift();
  return done;
}

export const timings = (): Timing[] => kept.slice();
export const forgetTimings = () => { kept.length = 0; };

// The median and the ninetieth of a kind, in ms, from what's kept.
export function spread(kind: Timing["kind"]): { n: number; median: number; p90: number } | null {
  const ms = kept.filter((t) => t.kind === kind).map((t) => t.ms).sort((a, b) => a - b);
  if (!ms.length) return null;
  const at = (q: number) => ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)];
  return { n: ms.length, median: at(0.5), p90: at(0.9) };
}
