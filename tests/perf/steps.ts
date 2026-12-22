// The run's steps and what went wrong in them. A step fails by name when it throws (a view that
// isn't there, a click that did nothing) or when a number it took came out empty; the steps after
// it still run, and the failures are kept for the end, where any at all makes the command end with 1.
// After each step, failed or not, `back` puts the page as the next step expects it. When it can't,
// the rest of that pass's steps aren't run: each is a failure by name, and none leaves a number.
import type { Failure } from "./stats.ts";

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function steps(say: (s: string) => void) {
  const failures: Failure[] = [];
  let pass = 1, spoiled = "";
  let empty: string[] | null = null; // the running step's numbers that came out empty; null between steps
  const run = {
    failures,
    // A new pass, on a page of its own.
    begin(n: number) { pass = n; spoiled = ""; },
    // A number put with nothing in it: the running step's failure, or one by itself between steps.
    empty(key: string) { if (empty) empty.push(key); else run.fail(key, "nothing was measured"); },
    fail(step: string, why: string) {
      failures.push({ pass, step, why });
      say(`  ${step} FAILED: ${why}`);
    },
    async step(name: string, fn: () => Promise<void>, back?: (ok: boolean) => Promise<void>) {
      if (spoiled) { run.fail(name, `not run: ${spoiled}`); return; }
      const why: string[] = [];
      empty = [];
      try { await fn(); } catch (e) { why.push(said(e)); }
      if (empty.length) why.push(`nothing was measured for ${empty.join(", ")}`);
      empty = null;
      try { await back?.(!why.length); } catch (e) {
        spoiled = `the page couldn't be put back after "${name}" (${said(e)})`;
        why.push(`the page couldn't be put back after it: ${said(e)}`);
      }
      if (why.length) run.fail(name, why.join("; ")); else say(`  ${name}: ok`);
    },
  };
  return run;
}
