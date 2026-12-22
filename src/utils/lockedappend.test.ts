import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("lockedappend");
const { appendLocked } = await import("./lockedappend.ts");
const said = mock.method(console, "error", () => {});

test("the line goes in under the lock and the trim follows it", () => {
  const did: string[] = [];
  appendLocked("a.lock", () => { assert.ok(existsSync("a.lock")); did.push("append"); }, () => did.push("trim"));
  assert.deepEqual(did, ["append", "trim"]);
  assert.ok(!existsSync("a.lock"));
});

test("a lock that can't be had costs the trim, not the line, and is waited for once", () => {
  writeFileSync("b.lock", `${process.ppid} someone-else\n`); // a live process that isn't this one
  const did: string[] = [];
  const go = () => { const t = performance.now(); appendLocked("b.lock", () => did.push("append"), () => did.push("trim")); return performance.now() - t; };
  go();
  assert.deepEqual(did, ["append"]);
  assert.ok(go() < 500 && go() < 500, "the next ones don't wait");
  assert.deepEqual(did, ["append", "append", "append"]);
  assert.equal(said.mock.callCount(), 1);
  assert.match(String(said.mock.calls[0].arguments[0]), /b\.lock is held by pid \d+\. What's written goes in without it/);
  rmSync("b.lock");
});

test("a write that fails says so, and isn't tried twice", () => {
  let tries = 0;
  assert.throws(() => appendLocked("c.lock", () => { tries++; throw new Error("no space"); }, () => {}), /no space/);
  assert.equal(tries, 1);
  assert.ok(!existsSync("c.lock"));
});
