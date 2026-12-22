// The run's steps and what went wrong in them. A step fails by name when it throws (a view that
// isn't there, a click that did nothing) or when a number it took came out empty; the steps after
// it still run, and the failures are kept for the end, where any at all makes the command end with 1.
export function steps(say: (s: string) => void) {
  const failures: string[] = [];
  let empty: string[] = [];
  const run = {
    pass: 1,
    failures,
    // A number the step that's running put with nothing in it.
    empty: (key: string) => { empty.push(key); },
    fail(name: string, why: string) {
      failures.push(`pass ${run.pass}: "${name}" failed: ${why}`);
      say(`  ${name} FAILED: ${why}`);
    },
    async step(name: string, fn: () => Promise<void>) {
      empty = [];
      try {
        await fn();
        if (empty.length) run.fail(name, `nothing was measured for ${empty.join(", ")}`);
        else say(`  ${name}: ok`);
      } catch (e) { run.fail(name, e instanceof Error ? e.message : String(e)); }
    },
  };
  return run;
}
