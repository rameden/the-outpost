// How long to leave something that keeps failing before asking it again: a wait that doubles with
// each failure in a row up to a ceiling, or longer when the other side said when to come back
// (a rate limit's reset), and none once it answers.
//
// The wait is measured on a clock that doesn't jump (performance.now(), unless one is given), not
// the wall clock: a clock set back an hour mustn't add an hour to the wait, and one set forward
// mustn't end it. A "come back at" from the other side is a wall-clock time, so it's made into a
// length of time when it's heard, and capped (told) as it is.

export class Backoff {
  failures = 0;
  until = 0; // on `clock`: nothing is asked before this

  // first: the wait after one failure. most: the ceiling it doubles up to. told: the longest a
  // "come back at" from the other side is honoured for, so a wrong clock can't stop it for a day.
  // clock: what the wait is measured on, in ms (tests give their own).
  constructor(readonly first: number, readonly most: number, readonly told = 3_600_000, public clock: () => number = () => performance.now()) {}

  // How long is left to wait, in ms (0: ask now).
  waiting(): number { return this.failures ? Math.max(0, this.until - this.clock()) : 0; }

  // It failed. retryAt: when the other side said to come back (wall-clock epoch ms), if it did;
  // now: the wall clock it's measured from, when it was heard.
  failed(retryAt?: number, now = Date.now()): void {
    this.failures++;
    const step = Math.min(this.first * 2 ** (this.failures - 1), this.most);
    const said = retryAt && retryAt > now ? Math.min(retryAt - now, this.told) : 0;
    this.until = this.clock() + Math.max(step, said);
  }

  succeeded(): void { this.failures = 0; this.until = 0; }
}

// The same for a list of things, each with a wait of its own by its key: one that keeps failing
// holds nothing else up. Kept in memory, so a restart tries each again. These waits are hours long,
// so they go by the wall clock: the other one stands still while a laptop sleeps, and a day's wait
// would last most of a week. A clock put back to before the failure ends the wait, one try early,
// rather than adding to it.
export class Backoffs {
  private held = new Map<string, { failures: number; at: number; wait: number }>();
  constructor(readonly first: number, readonly most: number, public clock: () => number = () => Date.now()) {}
  waiting(key: string): number {
    const h = this.held.get(key);
    const gone = h ? this.clock() - h.at : 0;
    return h && gone >= 0 ? Math.max(0, h.wait - gone) : 0;
  }
  failed(key: string): void {
    const failures = (this.held.get(key)?.failures ?? 0) + 1;
    this.held.set(key, { failures, at: this.clock(), wait: Math.min(this.first * 2 ** (failures - 1), this.most) });
  }
  succeeded(key: string): void { this.held.delete(key); }
  clear(): void { this.held.clear(); }
}
