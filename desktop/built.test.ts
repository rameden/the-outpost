// What the shell was built from, and whether the checkout has moved on (desktop/built.ts).

import assert from "node:assert/strict";
import test from "node:test";
import { argsAgain, behindLine, behindOf, recordOf, type Read } from "./built.ts";

const checkout = (files: Record<string, string>): Read => (path) => (path in files ? Buffer.from(files[path]) : null);

test("a shell is up to date while every file it was built from reads the same", () => {
  const files = { "desktop/main.ts": "one", "desktop/windows.ts": "two" };
  const record = recordOf(Object.keys(files), checkout(files));
  assert.deepEqual(behindOf(record, checkout(files)), { behind: false });
  // Another file in the checkout changing, or one being added, is nothing to it.
  assert.deepEqual(behindOf(record, checkout({ ...files, "src/server.ts": "new" })), { behind: false });
});

test("a file that reads differently, or is gone, puts the shell behind, and is named", () => {
  const files = { "desktop/main.ts": "one", "desktop/windows.ts": "two", "desktop/menu.ts": "three" };
  const record = recordOf(Object.keys(files), checkout(files));
  assert.deepEqual(behindOf(record, checkout({ ...files, "desktop/windows.ts": "two, and the microphone" })), { behind: true, changed: ["desktop/windows.ts"] });
  const { "desktop/menu.ts": _gone, ...rest } = files;
  assert.deepEqual(behindOf(record, checkout(rest)), { behind: true, changed: ["desktop/menu.ts"] });
});

test("the record names each file once, in order, and leaves out what can't be read", () => {
  const files = { "b.ts": "b", "a.ts": "a" };
  const record = JSON.parse(recordOf(["b.ts", "a.ts", "b.ts", "<define:x>"], checkout(files))) as { files: Record<string, string> };
  assert.deepEqual(Object.keys(record.files), ["a.ts", "b.ts"]);
  assert.match(record.files["a.ts"], /^[0-9a-f]{64}$/);
});

test("a shell with no record, or one that isn't a record, is behind by nothing that can be named", () => {
  const read = checkout({ "a.ts": "a" });
  for (const record of [null, "", "{", "null", "[]", "{}", '{"files":{}}', '{"files":[]}', '{"files":{"a.ts":1}}']) {
    assert.deepEqual(behindOf(record, read), { behind: true, changed: [] }, String(record));
  }
});

test("the log's line names the first few files and counts the rest", () => {
  assert.match(behindLine(["desktop/windows.ts"]), /behind the checkout \(desktop\/windows\.ts changed since it was built\)/);
  assert.match(behindLine(["a", "b", "c", "d", "e"]), /\(a, b, c and 2 more changed/);
  assert.match(behindLine([]), /no record of what it was built from/);
});

test("starting again keeps what the app was started with, without the flags it adds itself", () => {
  const own = ["--restarted", "--rebuilt"];
  assert.deepEqual(argsAgain(["main.cjs", "--dev", "--rebuilt"], own, ["--restarted"]), ["main.cjs", "--dev", "--restarted"]);
  assert.deepEqual(argsAgain(["main.cjs", "--restarted"], own, ["--rebuilt"]), ["main.cjs", "--rebuilt"]);
  assert.deepEqual(argsAgain(["main.cjs", "--prod"], own), ["main.cjs", "--prod"]);
});
