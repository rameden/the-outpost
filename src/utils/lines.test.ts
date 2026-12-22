// A stream read a line at a time: what ends a line and what doesn't, and what a chunk's edge may cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { readLines } from "./lines.ts";

async function linesOf(...chunks: (string | Buffer)[]): Promise<string[]> {
  const input = new PassThrough(), lines: string[] = [];
  readLines(input, (l) => lines.push(l));
  for (const c of chunks) { input.write(c); await new Promise((ok) => setImmediate(ok)); } // each arrives on its own
  input.end();
  await new Promise((ok) => input.once("close", ok));
  return lines;
}

test("a JSON message holding U+2028, U+2029 or U+0085 is one line", async () => {
  const messages = [{ a: "one\u2028two" }, { b: "x\u2029y" }, { c: "nel\u0085z" }];
  assert.deepEqual((await linesOf(messages.map((m) => JSON.stringify(m) + "\n").join(""))).map((l) => JSON.parse(l)), messages);
});

test("a line ends at \\n or \\r\\n, wherever the chunks are cut, and never at a lone \\r", async () => {
  assert.deepEqual(await linesOf("a\r\nb\n\nc\rd\n"), ["a", "b", "", "c\rd"]);
  assert.deepEqual(await linesOf("a\r", "\nb", "c", "\n", "d\n"), ["a", "bc", "d"]);
});

test("a character split between chunks comes out whole", async () => {
  const text = "é, ⛺ and \u2028\n";
  assert.deepEqual(await linesOf(...[...Buffer.from(text)].map((b) => Buffer.from([b]))), [text.slice(0, -1)]);
});

test("a last line with no newline after it is read, and nothing is made up when there is none", async () => {
  assert.deepEqual(await linesOf("a\nlast"), ["a", "last"]);
  assert.deepEqual(await linesOf("a\n"), ["a"]);
  assert.deepEqual(await linesOf(), []);
  assert.deepEqual(await linesOf(Buffer.from([0x61, 0xe2, 0x9b])), ["a\ufffd"], "cut off inside a character");
});

test("a very long line in many chunks comes out whole", async () => {
  const chunk = "x".repeat(64 * 1024);
  const [line, ...rest] = await linesOf(...Array.from({ length: 320 }, () => chunk), "\n");
  assert.deepEqual([line.length, rest.length], [320 * chunk.length, 0]);
});
