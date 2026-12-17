// A test file for tests/integration/exit-watch.test.ts: tests registered on both sides of a top-level
// await, as a file that loads its modules with `await import()` between tests has them.
import { test } from "node:test";

test("before the await", () => {});
await new Promise((ok) => setTimeout(ok, 50));
test("after the await", () => {});
test("after the await, too", () => {});
if (process.env.HOLD_OPEN) setInterval(() => {}, 1_000); // what it started and never stopped
