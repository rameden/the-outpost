// Reading a list an MCP server gives in pages: all of it, or as far as it goes and why it stopped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pages } from "./mcppages.service.ts";

const LIMITS = { most: 10, within: 1000, now: () => 0 };

test("every page is read, in order", async () => {
  const asked: (string | undefined)[] = [];
  const list: Record<string, { items: number[]; nextCursor?: string }> = { "": { items: [1, 2], nextCursor: "b" }, b: { items: [], nextCursor: "c" }, c: { items: [3] } };
  assert.deepEqual(await pages(async (c) => { asked.push(c); return list[c ?? ""]; }, LIMITS), { items: [1, 2, 3] });
  assert.deepEqual(asked, [undefined, "b", "c"]);
});

test("a server that never stops paging is stopped, whether its pages are full or empty", async () => {
  let n = 0;
  const full = await pages(async () => ({ items: [1, 2, 3], nextCursor: `p${n++}` }), LIMITS);
  assert.equal(full.items.length, 10);
  assert.match(full.cut!, /more than 10/);
  n = 0;
  const empty = await pages(async () => ({ items: [], nextCursor: `p${n++}` }), LIMITS);
  assert.equal(n, 100);
  assert.match(empty.cut!, /after 100 pages/);
});

test("a page marker given before ends the list, one page back or several", async () => {
  let n = 0;
  const same = await pages(async () => { n++; return { items: [n], nextCursor: "again" }; }, LIMITS);
  assert.deepEqual([same.items, n], [[1, 2], 2]);
  assert.match(same.cut!, /circle/);
  n = 0;
  const round = await pages(async () => ({ items: [n], nextCursor: ["a", "b", "c"][n++ % 3] }), LIMITS);
  assert.deepEqual(round.items, [0, 1, 2, 3]);
  assert.match(round.cut!, /circle/);
});

test("a list as long as the limit is whole; one longer, on one page or more, is cut and says so", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(await pages(async () => ({ items: ten }), LIMITS), { items: ten });
  for (const page of [{ items: [...ten, 10] }, { items: [...ten, 10], nextCursor: "more" }]) {
    const r = await pages(async () => page, LIMITS);
    assert.deepEqual(r.items, ten);
    assert.match(r.cut!, /more than 10/);
  }
  // Exactly the limit, with another page offered: whether anything is on it isn't known.
  const offered = await pages(async () => ({ items: ten, nextCursor: "more" }), LIMITS);
  assert.deepEqual(offered.items, ten);
  assert.match(offered.cut!, /said there was more after the first 10\b/);
  assert.doesNotMatch(offered.cut!, /more than/);
});

test("no other page is asked for once it has taken too long", async () => {
  let at = 0;
  const r = await pages(async () => { at += 600; return { items: [at], nextCursor: `p${at}` }; }, { ...LIMITS, now: () => at });
  assert.deepEqual(r.items, [600, 1200]);
  assert.match(r.cut!, /too long/);
});

test("the first page's failure is the list's; a later one leaves what came before, unless it's fatal", async () => {
  await assert.rejects(pages(async () => { throw new Error("no"); }, LIMITS), /no/);
  const later = async (c?: string) => { if (c) throw new Error("lost"); return { items: [1], nextCursor: "b" }; };
  const r = await pages(later, LIMITS);
  assert.deepEqual(r.items, [1]);
  assert.match(r.cut!, /didn't give the next page/);
  await assert.rejects(pages(later, { ...LIMITS, fatal: () => true }), /lost/);
});

test("a later page that isn't a list is one that failed: what came before it is kept", async () => {
  for (const items of [undefined, null, 7, {}]) {
    const r = await pages(async (c?: string) => (c ? { items: items as any } : { items: [1, 2], nextCursor: "b" }), LIMITS);
    assert.deepEqual(r.items, [1, 2]);
    assert.match(r.cut!, /didn't give the next page/);
  }
});
