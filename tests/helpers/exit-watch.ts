// Loaded into every backend test file's process (`--import` in package.json's test:node), so a file
// either runs every test it has and then ends by itself, or fails by name. Two ways one can go wrong:
//
// - It never ends: its tests are done, but something it started still holds the process (a server
//   not closed, a timer, a watcher, the terminal's prompt reading stdin). The runner waits on it for
//   good, and --test-timeout doesn't help: that's per test, and every test has finished. Here, once
//   no test has been running for a minute and the process is still alive, the file fails, with what
//   is still open.
// - --test-force-exit, the runner's own answer to that, ends a file as soon as the tests it knows of
//   are done. A file that registers tests after a top-level `await` (an `await import()` between
//   tests, say) is ended after the first ones, and the rest never run, with nothing failing:
//   triggers.service.test.ts ran 1 of its 23 that way. So it's refused here.
//
// Only in a test runner's child process (one per file); a file run on its own with `node` is left be.
import { afterEach, beforeEach } from "node:test";

const IDLE_MS = Number(process.env.TEST_EXIT_WATCH_MS) || 60_000;

function fail(why: string) {
  process.stderr.write(`\n✖ ${process.argv[1]}: ${why}\n`);
  process.exit(1);
}

if (process.env.NODE_TEST_CONTEXT) {
  if (process.execArgv.includes("--test-force-exit")) {
    fail("--test-force-exit is on. It ends a test file once the tests registered so far are done, so tests registered after a top-level await never run, and nothing fails. Leave it off: tests/helpers/exit-watch.ts fails a file that doesn't end by itself instead.");
  }
  // performance.now, not Date.now: a test that mocks the clock mustn't make this file look idle.
  const now = performance.now.bind(performance);
  let running = 0;
  let since = now();
  beforeEach(() => { running++; });
  afterEach(() => { running--; since = now(); });
  // Unref'd: it never keeps the process alive itself, so it only ever fires in a file something else is holding open.
  setInterval(() => {
    if (running > 0 || now() - since < IDLE_MS) return;
    // (The runner's own three stdio pipes are always among them.)
    const open = process.getActiveResourcesInfo();
    fail(`its tests finished ${Math.round(IDLE_MS / 1000)}s ago, but its process is still running, with these open: ${open.join(", ")}. ` +
      "Close what the file started (a server, a watcher, a timer, a child process) in an after() hook; " +
      "if it loads the terminal's prompt (through ask.service.ts or tools.tool.ts), call rl.close() there too.");
  }, Math.min(1_000, IDLE_MS)).unref();
}
