// What a log of uses keeps when it's cut (carried.ts): its newest lines, the first it ever had, and the
// last of each thing the newest don't name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cutTo, ownCount } from "./carried.ts";

type L = { time: string; k: string; n: number; carried?: true };
const NOW = Date.parse("2026-12-22T12:00:00Z");
let n = 0;
const line = (k: string, daysAgo: number): L => ({ time: new Date(NOW - daysAgo * 86_400_000).toISOString(), k, n: n++ });
const says = (ls: L[]) => ls.map((l) => `${l.carried ? "~" : ""}${l.k}${Math.round((NOW - Date.parse(l.time)) / 86_400_000)}`);

test("the newest stay, with the first line of all and the last use of whatever they don't name", () => {
  const all = [line("a", 90), line("b", 80), line("b", 70), line("c", 60), line("a", 3), line("d", 2)];
  const once = cutTo(all, 2, (l) => l.k, { now: NOW });
  assert.deepEqual(says(once.kept), ["~a90", "~b70", "~c60", "a3", "d2"]);
  assert.deepEqual(says(once.dropped), ["a90", "b80", "b70", "c60"]);
  assert.equal(ownCount(once.kept), 2, "the lines carried aren't counted towards the next cut");
  assert.deepEqual(cutTo(once.kept, 2, (l) => l.k, { now: NOW }).dropped, []);
  // Cut again: what's carried moves on to a later use, and only lines leaving now are given back.
  const twice = cutTo([...once.kept, line("c", 1), line("c", 0)], 2, (l) => l.k, { now: NOW });
  assert.deepEqual(says(twice.kept), ["~a90", "~b70", "~a3", "~d2", "c1", "c0"]);
  assert.deepEqual(says(twice.dropped), ["a3", "d2"]);
});

test("a last use past its days goes; the first line never does", () => {
  const all = [line("a", 500), line("b", 400), line("c", 300), line("d", 1)];
  assert.deepEqual(says(cutTo(all, 1, (l) => l.k, { now: NOW, days: 365 }).kept), ["~a500", "~c300", "d1"]);
});
