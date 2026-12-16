// How long to leave something that keeps failing before asking it again: a wait that doubles with
// each failure in a row up to a ceiling, or longer when the other side said when to come back
// (a rate limit's reset), and none once it answers.

export class Backoff {
  failures = 0;
  until = 0; // epoch ms: nothing is asked before this

  // first: the wait after one failure. most: the ceiling it doubles up to. told: the longest a
  // "come back at" from the other side is honoured for, so a wrong clock can't stop it for a day.
  constructor(readonly first: number, readonly most: number, readonly told = 3_600_000) {}

  // How long is left to wait at `now`, in ms (0: ask now).
  waiting(now: number): number { return Math.max(0, this.until - now); }

  // It failed at `now`. retryAt: when the other side said to come back (epoch ms), if it did.
  failed(now: number, retryAt?: number): void {
    this.failures++;
    const step = Math.min(this.first * 2 ** (this.failures - 1), this.most);
    const said = retryAt && retryAt > now ? Math.min(retryAt - now, this.told) : 0;
    this.until = now + Math.max(step, said);
  }

  succeeded(): void { this.failures = 0; this.until = 0; }
}
