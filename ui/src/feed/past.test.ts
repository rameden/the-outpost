// The part of a long conversation the page holds: an answer split into whole runs, an older page
// or a fresh read joined to what's held with every run once, what isn't on the page yet, and the
// cards made from it (the same card kept when nothing about it changed).
import { expect, test } from "vitest";
import { apartOf, cardsOf, gapsOf, heldFrom, joinNewest, joinOlder, olderOf, tailStart, type Held } from "./past.ts";
import { partOf, runEvents, runId } from "./past.fixtures.ts";
import type { ExpNode } from "./reducer.ts";
import { resendPlan } from "./hooks/useEditAsk.tsx";

const ids = (h: Held) => h.runs.map((r) => r.id);
const span = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => runId(from + i));
const exps = (h: Held, had?: Parameters<typeof cardsOf>[1]) => cardsOf(h, had) as ExpNode[];
// Load older, as the page does it: the runs before the first of the tail, joined on.
const back = (h: Held, total: number, shape = {}): Held => { const before = olderOf(h)!.before; return joinOlder(h, heldFrom(partOf(total, { last: 30, before }, shape)!), before)!; };

test("an answer is held by run, each whole, with what isn't on the page worked out from where the runs sit", () => {
  const held = heldFrom(partOf(5000, { last: 30 })!);
  expect(ids(held)).toEqual(span(4970, 5000));
  expect(held.runs.every((r) => r.events.length === 3 && r.events.every((e) => e.expeditionId === r.id))).toBe(true);
  expect(held.total).toBe(5000);
  expect(olderOf(held)).toEqual({ before: "r4970", runs: 4970 });
  expect(apartOf(held).size).toBe(0);
  expect([...gapsOf(held)]).toEqual([["r4970", { run: "r4969", skipped: 4970 }]]);
});

test("a short conversation, and a camp from before parts (every event, nothing about runs), read as whole", () => {
  const short = heldFrom(partOf(3, { last: 30 })!);
  expect(ids(short)).toEqual(span(0, 3));
  expect(olderOf(short)).toBeNull();
  expect(gapsOf(short).size).toBe(0);
  const old = heldFrom({ events: Array.from({ length: 40 }, (_, i) => runEvents(i)).flat() });
  expect(ids(old)).toEqual(span(0, 40));
  expect(old.runs.map((r) => r.at)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  expect([old.total, olderOf(old)]).toEqual([40, null]);
  expect(olderOf(heldFrom({ events: [] }))).toBeNull();
  expect(olderOf(null)).toBeNull();
});

test("older pages join on above, each run once, until the first run is reached", () => {
  let held = back(heldFrom(partOf(75, { last: 30 })!), 75);
  expect(ids(held)).toEqual(span(15, 75));
  expect(olderOf(held)).toEqual({ before: "r15", runs: 15 });
  held = back(held, 75);
  expect(ids(held)).toEqual(span(0, 75));
  expect(olderOf(held)).toBeNull();
  expect(gapsOf(held).size).toBe(0);
  const part = heldFrom(partOf(75, { last: 30 })!);
  expect(joinOlder(part, heldFrom({ events: [], runs: [], total: 75 }), "r45")).toBe(part); // nothing came: nothing changes
});

test("an old run still open is held apart, above what isn't shown, until Load older reaches it", () => {
  const shape = { open: [40] };
  let held = heldFrom(partOf(200, { last: 30 }, shape)!);
  expect(ids(held)).toEqual(["r40", ...span(170, 200)]);
  expect([...apartOf(held)]).toEqual(["r40"]);
  expect(tailStart(held.runs)).toBe(1);
  expect(olderOf(held)).toEqual({ before: "r170", runs: 169 }); // 170 before the tail, one of them here
  expect(gapsOf(held).get("r170")).toEqual({ run: "r169", skipped: 129 });
  expect(gapsOf(held).get("r40")).toEqual({ run: "r39", skipped: 40 });
  for (let i = 0; i < 4; i++) held = back(held, 200, shape);
  expect(ids(held)).toEqual(["r40", ...span(50, 200)]);
  held = back(held, 200, shape); // the page that holds it
  expect(ids(held)).toEqual(span(20, 200));
  expect(apartOf(held).size).toBe(0);
  expect(olderOf(held)).toEqual({ before: "r20", runs: 20 });
});

test("the newest part read again keeps the older runs loaded when it reaches back to them, and takes the fresh copy of a run", () => {
  const held = back(heldFrom(partOf(100, { last: 30 })!), 100);
  // Three runs later, and run 99 says something else now.
  const fresh = heldFrom(partOf(103, { last: 30 }, { say: (i) => (i === 99 ? "Changed" : `Answer ${i}`) })!);
  const joined = joinNewest(held, fresh);
  expect(ids(joined)).toEqual(span(40, 103));
  expect(joined.total).toBe(103);
  expect(JSON.stringify(joined.runs.find((r) => r.id === "r99")!.events)).toContain("Changed");
  expect(olderOf(joined)).toEqual({ before: "r40", runs: 40 });
  // So many runs later that the fresh part doesn't reach what was held: it starts again from the newest.
  expect(ids(joinNewest(held, heldFrom(partOf(400, { last: 30 })!)))).toEqual(span(370, 400));
  expect(joinNewest(null, fresh)).toBe(fresh);
});

test("read again, a held run that was still going and isn't sent again isn't kept as if it still were", () => {
  // Run 80 was going when it was read. Since then it ended, and enough came after that the fresh part starts past it.
  const held = back(heldFrom(partOf(100, { last: 30 }, { open: [80] })!), 100, { open: [80] });
  expect(ids(joinNewest(held, heldFrom(partOf(115, { last: 30 })!)))).toEqual(span(85, 115));
  // One held apart goes too, unless the camp sends it again because it's still open.
  const apart = heldFrom(partOf(200, { last: 30 }, { open: [5] })!);
  expect(ids(joinNewest(apart, heldFrom(partOf(201, { last: 30 })!)))).toEqual(span(170, 201)); // (run 170 had finished: it stays)
  expect(ids(joinNewest(apart, heldFrom(partOf(201, { last: 30 }, { open: [5] })!)))).toEqual(["r5", ...span(170, 201)]);
});

test("an older page that doesn't fit what's held says so, so the conversation is read again instead of a run going missing", () => {
  const held = heldFrom(partOf(400, { last: 30 })!);
  // It was asked before a run that isn't where the tail starts any more (what's held was read again meanwhile).
  expect(joinOlder(held, heldFrom(partOf(400, { last: 30, before: "r70" })!), "r70")).toBeNull();
  // The run before the tail isn't the one the tail's first run named: the runs have moved.
  const page = heldFrom(partOf(400, { last: 30, before: "r370" })!);
  const moved: Held = { ...page, runs: page.runs.map((r) => (r.id === "r369" ? { ...r, id: "someone-else" } : r)) };
  expect(joinOlder(held, moved, "r370")).toBeNull();
  expect(ids(joinOlder(held, page, "r370")!)).toEqual(span(340, 400));
});

test("read again after a run has left the conversation, what was held isn't stitched to the fresh part by place alone", () => {
  const held = back(heldFrom(partOf(100, { last: 30 })!), 100); // runs 40 to 99
  // Run 50 was filed elsewhere: every run after it is one place up, under the same name.
  const names = [...span(0, 50), ...span(51, 100)];
  const fresh = heldFrom(partOf(99, { last: 30 })!);
  const renamed: Held = { ...fresh, runs: fresh.runs.map((r) => ({ ...r, id: names[r.at], ...(r.prev ? { prev: names[r.at - 1] } : {}), events: [] })) };
  expect(joinNewest(held, renamed)).toBe(renamed); // (a run in both sits at another place now)
  // And with no run in both, the run before the fresh part has to be the last one kept.
  const far = heldFrom(partOf(131, { last: 30 })!); // runs 101 to 130, the one before them r100
  const kept: Held = { ...held, runs: [...held.runs, { id: "other", at: 100, events: heldFrom(partOf(1, {})!).runs[0].events }] };
  expect(joinNewest(kept, far)).toBe(far);
});

test("cards keep their ids when older runs join on above them, and a card nothing happened to is the very same one", () => {
  const first = heldFrom(partOf(75, { last: 30 })!);
  const cards = exps(first);
  expect(cards.map((c) => c.expId)).toEqual(span(45, 75));
  const joined = back(first, 75);
  const more = exps(joined, cards);
  expect(more.map((c) => c.expId)).toEqual(span(15, 75));
  expect(new Set(more.map((c) => c.id)).size).toBe(60);
  expect(more.slice(30)).toEqual(cards);
  expect(more.slice(30).every((c, i) => c === cards[i])).toBe(true);
  // Read again with one run changed: that card is new, under the same id; the rest are the same ones.
  const fresh = heldFrom(partOf(75, { last: 30 }, { say: (i) => (i === 60 ? "Changed" : `Answer ${i}`) })!);
  const after = exps(joinNewest(joined, fresh), more);
  expect(after.map((c) => c.id)).toEqual(more.map((c) => c.id));
  expect(after.filter((c, i) => c !== more[i]).map((c) => c.expId)).toEqual(["r60"]);
});

test("the runs are made into cards together: a later run settles what an earlier one offered, across a page's edge", () => {
  const next = { id: "n1", who: "artificer", brief: "Do the next thing", label: "Next" };
  const offer = (h: Held): Held => ({ ...h, runs: h.runs.map((r) => (r.id !== "r44" ? r : { ...r, events: r.events.map((e) => (e.type === "expedition_end" ? { ...e, next } : e)) })) });
  const page = offer(heldFrom(partOf(75, { last: 30, before: "r45" })!));
  expect((exps(page).at(-1)!.end as { next?: unknown }).next).toEqual(next); // on its own, the offer stands
  const all = exps(joinOlder(heldFrom(partOf(75, { last: 30 })!), page, "r45")!);
  expect(all[29].expId).toBe("r44");
  expect(all[29].end!.next).toBeUndefined(); // run 45 came after it: the offer is over
});

test("a changed message is forked from the run before it, when that run isn't on the page; the runs after it are counted with the ones not shown", () => {
  const held = heldFrom(partOf(200, { last: 30 }, { open: [40] })!);
  const runs = ids(held), gaps = gapsOf(held);
  expect(resendPlan(runs, "r170", gaps)).toEqual({ before: "r169", later: 29 });
  expect(resendPlan(runs, "r171", gaps)).toEqual({ before: "r170", later: 28 });
  expect(resendPlan(runs, "r40", gaps)).toEqual({ before: "r39", later: 159 });
  expect(resendPlan(runs, "r199", gaps)).toEqual({ before: "r198", later: 0 });
  // A conversation's real first message has nothing before it, parts or not.
  expect(resendPlan(span(0, 3), "r0", gapsOf(heldFrom(partOf(3, { last: 30 })!)))).toEqual({ before: null, later: 2 });
  expect(resendPlan(span(0, 3), "r0")).toEqual({ before: null, later: 2 });
  expect(resendPlan(runs, "not-here", gaps)).toEqual({ before: null, later: 0 });
});
