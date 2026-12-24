// What a start does about the builds (scripts/outpost.ts prepareBuilds), and what it says, in a
// made-up checkout with others up beside it or none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareBuilds } from "../../scripts/outpost.ts";
import { world } from "../helpers/builds.ts";

type World = ReturnType<typeof world>;
const start = (w: World, mode: "src" | "prod", o: { alone?: boolean; servers?: boolean; chart?: boolean; make?: () => boolean } = {}) => {
  const said: string[] = [];
  const answer = prepareBuilds(mode, o.alone, { root: w.root, make: o.make ?? (() => false), servers: () => !!o.servers, chart: () => !!o.chart, say: (l) => said.push(l) });
  return { answer, said: said.join("\n") };
};
// Both built, then the code of both changed.
const behind = async () => {
  const w = world();
  await w.make("page"); await w.make("server");
  start(w, "prod");
  w.put("ui/src/main.tsx", "two"); w.put("src/server.ts", "server two");
  return w;
};

test("one outpost's start beside others leaves the page they're on, and says so", async () => {
  for (const up of [{ servers: true }, { chart: true }]) for (const mode of ["src", "prod"] as const) {
    const w = await behind();
    await w.make("page", { next: true }); await w.make("server", { next: true });
    const { answer, said } = start(w, mode, { alone: true, ...up });
    assert.equal(answer, "held");
    assert.match(said, /already running from this checkout/);
    assert.equal(w.served(), "assets/main-one-hello.js");
    assert.equal(w.read("dist/server.js"), "server one");
  }
});

test("with nothing up, one outpost's start puts the new builds in place and says nothing", async () => {
  const w = await behind();
  await w.make("page", { next: true }); await w.make("server", { next: true });
  assert.deepEqual(start(w, "prod", { alone: true }), { answer: "ready", said: "" });
  assert.equal(w.served(), "assets/main-two-hello.js");
  assert.equal(w.read("dist/server.js"), "server two");
});

test("the chart's own start puts them in place whatever else runs, and says whose server is the old one", async () => {
  const w = await behind();
  await w.make("page", { next: true });
  const { answer, said } = start(w, "src", { servers: true });
  assert.equal(answer, "ready");
  assert.match(said, /its server is the old one until it's started again/);
  assert.equal(w.served(), "assets/main-two-hello.js");
  assert.equal(start(w, "src", { servers: true }).said, "", "nothing moved this time");
});

test("a production build that fails runs the one from before, and says when its two halves aren't of the same code", async () => {
  const w = await behind();
  const first = start(w, "prod");
  assert.equal(first.answer, "before");
  assert.match(first.said, /runs the one from before/);
  assert.doesNotMatch(first.said, /aren't from the same code/);
  await w.make("page"); // a start from the source, or a page built by hand
  const then = start(w, "prod");
  assert.equal(then.answer, "before");
  assert.match(then.said, /aren't from the same code/);
  assert.throws(() => { w.put("ui/src/main.tsx", "three"); start(w, "src"); }, /The page couldn't be built, so nothing was started/);
});
