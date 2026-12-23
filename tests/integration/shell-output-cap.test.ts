// A command that prints more than a bash call keeps (SHELL_MAX_BYTES in tools.tool.ts, 2,000,000
// characters): whoever reads the result must either get the end of it, where a test run's summary
// or a verdict line is, or be told in words that some of it was left out. runShell does both: the
// start and the end come back, with a line between them saying how much isn't there.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("shell-output-cap");
const { runShell, rl } = await import("../../src/tools/tools.tool.ts");

after(() => rl.close());

const NODE = JSON.stringify(process.execPath);
// Prints `lines` lines of 100 characters, then the verdict, and waits for all of it to be written.
const printer = (lines: number) =>
  `${NODE} -e "const line = 'x'.repeat(99) + '\\n'; for (let i = 0; i < ${lines}; i++) process.stdout.write(line); process.stdout.write('VERDICT-OK\\n');"`;
// Words that would tell the reader some of the output isn't there.
const SAYS_CUT = /\b(cut|truncated|left out|dropped|omitted|not shown|too long|too much output|only the (first|last))\b/i;

test("about 3 MB of output, then a verdict: the verdict comes back, or the result says output was cut", async () => {
  const out = await runShell(printer(30_000), { timeoutMs: 30_000 });
  assert.doesNotMatch(out, /^(Exit code|Stopped|Couldn't run)/, "the command itself ran to its end");
  const notice = out.replace(/^x*$/gm, "").trim(); // what's there besides the filler lines
  assert.ok(out.endsWith("\nVERDICT-OK"), "the end of it is there");
  assert.match(notice, /1,000,011 characters of output left out here/, "and it says how much isn't");
  assert.ok(out.length < 2_001_000, `no more than a call keeps, and the line: ${out.length}`);
  assert.ok(out.includes("VERDICT-OK") || SAYS_CUT.test(notice),
    `the last line is gone and nothing says so: ${out.length} characters came back of 3,000,011 printed; besides the filler lines the result holds ${JSON.stringify(notice.slice(0, 200))}; it ends ${JSON.stringify(out.slice(-40))}`);
});

test("control: a small output ending in a verdict comes back whole", async () => {
  const out = await runShell(printer(20), { timeoutMs: 30_000 });
  const lines = out.split("\n");
  assert.equal(lines.length, 21);
  assert.ok(lines.slice(0, 20).every((l) => l === "x".repeat(99)));
  assert.equal(lines[20], "VERDICT-OK");
});

test("control: output just under the cap comes back whole, verdict and all", async () => {
  const out = await runShell(printer(19_000), { timeoutMs: 30_000 }); // 1,900,000 characters
  assert.equal(out.length, 19_000 * 100 + "VERDICT-OK".length);
  assert.ok(out.endsWith("\nVERDICT-OK"));
});
