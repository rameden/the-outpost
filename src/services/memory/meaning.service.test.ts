// Finding memory by meaning as well as by words: the blend of the two orders, the vectors kept in
// step with the camp's files, and that it all falls back to words when there's no model.
// A stand-in embedder is used throughout: no model is fetched or loaded here.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync, statSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("meaning");
const ix = await import("./searchindex.service.ts");
const { setEmbedder, embedderState, MODEL, MODEL_KEY } = await import("./embedder.service.ts");
const m = await import("./meaning.service.ts");
const { bearing, fitMemory, fuseRanks, RRF_K } = await import("./memfit.service.ts");
const { appendMemory, writeMemory, fullMemory } = await import("./memory.service.ts");
const { recallTool, recallHybrid, recallSearch } = await import("./recall.service.ts");
const { saveWikiPage } = await import("./wiki.service.ts");
const { buildGraph } = await import("./memgraph.service.ts");
const { proposeTidy } = await import("./keeping.service.ts");
const { setSemanticRecall } = await import("../outposts/settings.service.ts");
const { vectors, closeVectors, VECTORS_PATH } = await import("../../stores/vectors.store.ts");
const { readRecalls } = await import("../../stores/recalllog.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { ix.closeIndex(); rl.close(); setEmbedder(undefined); });

// The stand-in: a text is the subjects it touches (each a direction), so two texts on one subject
// are close whatever their words. A text on none of them gets a direction of its own.
const SUBJECTS = [/login|sign[- ]?in|auth|credential|password/i, /deploy|ship|release|rollout/i, /colou?r|palette|teal|hue|shade/i, /commit|gpg|signature/i, /kiln|firing|glaze/i];
let embedded: string[] = [];
const standIn = async (texts: string[]) => texts.map((t) => {
  embedded.push(t);
  const v = new Float32Array(MODEL.dims);
  SUBJECTS.forEach((s, k) => { if (s.test(t)) v[k] = 1; });
  if (!v.some(Boolean)) { let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0; v[SUBJECTS.length + (h % (MODEL.dims - SUBJECTS.length))] = 1; }
  const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0));
  return v.map((x) => x / norm);
});
const recall = (id: string, input: object) => recallTool(id as any).run!(input).then(String);

test("two orders are blended by place: what both hold first, then what either puts at its top", () => {
  const fused = fuseRanks([["a", "b", "c"], ["c", "d"]]);
  assert.deepEqual([...fused.keys()], ["c", "a", "b", "d"]);
  assert.equal(fused.get("c"), 1 / (RRF_K + 3) + 1 / (RRF_K + 1));
  assert.equal(fused.get("b"), fused.get("d"), "second in one order each: the same score, and the first order's stays ahead");
  assert.deepEqual([...fuseRanks([["x", "y"], []]).keys()], ["x", "y"], "one order alone comes back as it was");
  assert.equal(fuseRanks([]).size, 0);
});

test("a line that means the same as the request bears on it though they share no word; without meaning, it's as before", () => {
  const rows = [
    "- 2026-01-02 The staging password rotates every Monday",
    "- 2026-01-03 Lunch orders go in before eleven",
    "- 2026-01-04 Invoices are numbered by quarter",
    "- 2026-01-05 The office plants are watered on Fridays",
    "- 2026-01-06 Fix the sign-in page before the demo",
  ];
  const all = rows.map((_, i) => i), task = "People can't get past the sign-in page";
  const byWords = bearing(rows, all, task);
  assert.deepEqual([...byWords.keys()], [4], "words find the line that says sign-in");
  // (As meaning.service's would answer: how close each line is to the request.)
  const meaning = (line: string) => (/password|sign-in/.test(line) ? 0.6 : 0.05);
  const both = bearing(rows, all, task, meaning);
  assert.deepEqual([...both.keys()], [4, 0], "both ways find line 4, so it's first; meaning alone brings in the password line");
  assert.equal(both.get(4), byWords.get(4), "a line the words found keeps its word score");
  assert.equal(both.get(0), 0.6, "one that only meaning found is scored by how close it is");
  assert.deepEqual([...bearing(rows, all, task, () => undefined)], [...byWords], "no vectors yet: by words");
  assert.deepEqual([...bearing(rows, all, task, () => 0.5)], [...byWords], "everything equally close says nothing: by words");

  // And in a memory too long for its room, that line is among the ones loaded.
  const filler = Array.from({ length: 30 }, (_, n) => `- 2026-02-${String(n + 1).padStart(2, "0")} Filler note number ${n} about nothing in particular at all`);
  const text = [rows[0], ...filler].join("\n");
  assert.ok(!fitMemory(text, 900, task).text.includes("staging password"), "by words, the old line is left out");
  const fit = fitMemory(text, 900, task, meaning);
  assert.ok(fit.text.includes("staging password"), "by meaning, it's loaded");
  assert.equal(fit.relevant.get(0), 0.6);
});

test("with no model, recall is by words and nothing fails", async () => {
  appendMemory("scout", "Credentials for staging live in the vault under team/staging");
  appendMemory("scout", "Ship on Tuesdays, after the freeze lifts");
  assert.equal(embedderState().state, "off", "the real model is never loaded inside a test run");
  assert.equal(m.semanticOn(), false);
  assert.equal(await m.queryVectors("anything"), null);
  assert.equal(m.meaningFor("anything"), undefined);
  assert.equal(await m.catchUp(), 0);
  assert.deepEqual(await m.pairsByMeaning(["a", "b"]), []);
  assert.match(await recall("scout", { query: "how do I log in" }), /Nothing in your past work/);
  assert.match(await recall("scout", { query: "staging credentials" }), /vault under team\/staging/);
  setEmbedder(null); // a model that can't be loaded
  assert.equal(m.semanticOn(), false);
  assert.match(await recall("scout", { query: "staging credentials" }), /vault under team\/staging/);
});

test("a query that shares no word with a line finds it by meaning", async () => {
  setEmbedder(standIn);
  assert.equal(m.semanticOn(), true);
  assert.equal(recallSearch("scout" as any, "why can't I sign in").found.length, 0, "by words: nothing");
  const found = await recall("scout", { query: "why can't I sign in" });
  assert.match(found, /From your memory.*\n.*Credentials for staging live in the vault/);
  assert.doesNotMatch(found, /Ship on Tuesdays/, "what isn't close isn't offered");
  assert.ok(readRecalls().some((r) => r.where === "agent:scout" && r.how === "recall" && /credentials for staging/i.test(r.key)), "and its recall is written down like any other");
  assert.match(await recall("scout", { query: "what's for dinner tonight" }), /Nothing in your past work/, "a query close to nothing still finds nothing");
});

test("words and meaning together: what both find comes first, and a longer piece needs to be closer than a line does", async () => {
  appendMemory("scout", "The login form posts to /session and sets a cookie");
  saveWikiPage({ create: true, section: "facts", title: "Passwords", summary: "Where secrets go", text: "Every password is kept in the vault, never in a file." });
  saveWikiPage({ create: true, section: "facts", title: "Mixed", summary: "A bit of everything", text: "Auth, releases, the palette, a commit and the kiln are all covered somewhere." });
  const { found, meant } = await recallHybrid("scout" as any, "login form");
  assert.match(found[0].text, /login form posts/, "the line with the words, which is also close in meaning");
  assert.ok(found.some((r) => /Credentials for staging/.test(r.text)), "the line that only means the same is there too");
  assert.ok(found.some((r) => r.from.includes("passwords") && r.id?.startsWith("wiki:")), "and the page about passwords, with an id to read it by");
  assert.ok(!found.some((r) => r.from.includes("mixed")), "a page only loosely alike (five subjects, one shared: close enough for a line, not for a page) isn't");
  assert.ok(meant >= 2);
  // Switched off in Settings: by words alone again.
  setSemanticRecall(false);
  assert.equal(m.semanticOn(), false);
  assert.equal((await recallHybrid("scout" as any, "why can't I sign in")).found.length, 0);
  setSemanticRecall(true);
});

test("only texts that have no vector are embedded: a changed line, not the memory around it", async () => {
  await m.catchUp();
  embedded = [];
  assert.equal(await m.catchUp(), 0, "everything's in step");
  assert.deepEqual(embedded, []);
  appendMemory("scout", "Glaze firings go to cone 6");
  assert.equal(await m.catchUp(), 1);
  assert.deepEqual(embedded, ["Glaze firings go to cone 6"], "the new line, without its date");
  // Pinning a line, or rewriting the file around it, changes no text: nothing is embedded again.
  embedded = [];
  writeMemory("scout", fullMemory("scout").replace(/(\d{4}-\d{2}-\d{2}) Ship on/, "$1 📌 Ship on"));
  assert.equal(await m.catchUp(), 0);
  // A line changed, or forgotten, leaves a vector no line has: it's gone from the file at the next catch-up.
  writeMemory("scout", fullMemory("scout").replace("Glaze firings go to cone 6", "Glaze firings go to cone 5"));
  assert.equal(await m.catchUp(), 1, "the changed line is embedded");
  closeVectors();
  assert.equal(vectors(MODEL_KEY, MODEL.dims).has("Glaze firings go to cone 6"), false, "and the old one's vector isn't in the file");
  assert.ok(vectors(MODEL_KEY, MODEL.dims).has("Glaze firings go to cone 5"));
  writeMemory("scout", fullMemory("scout").split("\n").filter((l) => !l.includes("cone 5")).join("\n"));
  assert.equal(await m.catchUp(), 0);
  closeVectors();
  assert.equal(vectors(MODEL_KEY, MODEL.dims).has("Glaze firings go to cone 5"), false, "a forgotten line's vector goes too");
  appendMemory("scout", "Glaze firings go to cone 6"); // (as it was, for the tests that follow)
  assert.equal(await m.catchUp(), 1);
  // The file is derived: thrown away, it's made again from the camp's files.
  const had = vectors(MODEL_KEY, MODEL.dims).count;
  assert.ok(had >= 5);
  assert.equal(await m.rebuildVectors(), had);
  closeVectors();
  assert.equal(vectors(MODEL_KEY, MODEL.dims).count, had);
  assert.equal(m.meaningStatus().vectors, had);
});

test("a prompt's memory uses the request's meaning once it's been prepared", async () => {
  const task = "The rollout failed halfway";
  assert.equal(m.meaningFor(task), undefined, "not prepared: by words");
  await m.prepareMeaning(task);
  const meaning = m.meaningFor(task)!;
  assert.ok(meaning("Ship on Tuesdays, after the freeze lifts")! > 0.9);
  assert.ok(meaning("Glaze firings go to cone 6")! < 0.1);
  assert.equal(meaning("a line nobody has embedded"), undefined);
});

test("the map joins lines that mean the same, and a tidy is told which notes say the same", async () => {
  const places = [{ where: "agent:scout", name: "Scout's memory", kind: "agent" as const, lines: [
    { text: "Credentials for staging live in the vault under team/staging" },
    { text: "The login form posts to /session and sets a cookie" },
    { text: "Glaze firings go to cone 6" },
  ] }];
  assert.equal(buildGraph(places, []).edges.length, 0, "by words, nothing joins them");
  const edges = buildGraph(places, [], undefined, m.vectorOf()).edges;
  assert.equal(edges.length, 1);
  assert.equal(edges[0].kind, "alike");
  assert.deepEqual([edges[0].a, edges[0].b].sort(), buildGraph(places, []).nodes.slice(0, 2).map((n) => n.id).sort());

  writeMemory("scribe", ["- 2026-01-01 Sign each commit with gpg", "- 2026-01-02 Every change needs a verified signature", "- 2026-01-03 Lunch orders go in before eleven", "- 2026-01-04 Invoices are numbered by quarter"].join("\n"));
  let asked = "";
  await proposeTidy("agent:scribe", async (_system, prompt) => { asked = prompt; return "- 2026-01-02 Sign each commit with gpg\n- 2026-01-03 Lunch orders go in before eleven\n- 2026-01-04 Invoices are numbered by quarter"; });
  assert.match(asked, /saying much the same thing[^]*1\. "Sign each commit with gpg"\n   "Every change needs a verified signature"/);
  assert.doesNotMatch(asked, /2\. "/, "only the pair that's close");
});

test("recall similarity cutoffs: RECALL_AT gates memory lines and RECALL_ALONE gates longer pieces", async () => {
  // Unit vectors with exact cosines against basis e0 = (1, 0, 0, ...): (s, sqrt(1-s^2), 0, ...).
  const atSim = (s: number, axis: number) => {
    const v = new Float32Array(MODEL.dims);
    v[0] = s;
    v[axis] = Math.sqrt(Math.max(0, 1 - s * s));
    return v;
  };
  const query = "alpha beta gamma delta";
  const belowAt = "Epsilon zeta note sitting just under threshold";
  const aboveAt = "Eta theta note sitting just over threshold";
  const wikiMid = "Iota kappa passage between memory bar and long-piece bar.";
  const wikiHigh = "Lambda mu passage comfortably above long-piece bar.";
  const entries: [string, Float32Array][] = [
    [query, atSim(1, 1)],
    [belowAt, atSim(m.RECALL_AT - 0.02, 2)],
    [aboveAt, atSim(m.RECALL_AT + 0.01, 3)],
    [wikiMid, atSim((m.RECALL_AT + m.RECALL_ALONE) / 2, 4)],
    [wikiHigh, atSim(m.RECALL_ALONE + 0.02, 5)],
  ];
  setEmbedder(async (texts) => texts.map((t) => entries.find(([k]) => t.includes(k))?.[1] ?? atSim(0, 6)));
  try {
    writeMemory("wizard", `- 2026-03-01 ${belowAt}\n- 2026-03-02 ${aboveAt}`);
    saveWikiPage({ create: true, section: "facts", title: "Cutoff Mid", summary: "Mid sim", text: wikiMid });
    saveWikiPage({ create: true, section: "facts", title: "Cutoff High", summary: "High sim", text: wikiHigh });
    await m.rebuildVectors();
    const { found } = await recallHybrid("wizard" as any, query, ["memory", "wiki"]);
    assert.ok(found.some((r) => r.text.includes(aboveAt)), "memory line just above RECALL_AT is returned");
    assert.ok(!found.some((r) => r.text.includes(belowAt)), "memory line just below RECALL_AT is dropped");
    assert.ok(found.some((r) => r.from.includes("cutoff-high")), "wiki page above RECALL_ALONE is returned");
    assert.ok(!found.some((r) => r.from.includes("cutoff-mid")), "wiki page between RECALL_AT and RECALL_ALONE is dropped without word hits");
  } finally {
    setEmbedder(standIn);
  }
});

test("likenessTo and pairsByMeaning keep probe vectors in memory and never write or trigger vectors.bin rewrites", async () => {
  await m.rebuildVectors();
  const beforeStat = statSync(VECTORS_PATH);
  const beforeCount = vectors(MODEL_KEY, MODEL.dims).count;
  const probe = "Always verify staging password rotation in the vault";
  const other = "Credentials for staging live in the vault under team/staging";
  const unindexedOther = "Unrelated transient candidate about lunchtime sandwiches";

  embedded = [];
  const sims = await m.likenessTo(probe, [other, unindexedOther]);
  assert.ok(sims[0]! > 0.9, "probe matches indexed auth line");
  assert.ok(sims[1]! < 0.1, "probe does not match unrelated transient candidate");
  assert.deepEqual(embedded.sort(), [probe, unindexedOther].sort(), "only unindexed texts were embedded");

  // vectors.bin must be untouched: no append, no rewrite, count unchanged.
  const afterLikeness = statSync(VECTORS_PATH);
  assert.equal(afterLikeness.size, beforeStat.size, "likenessTo does not change vectors.bin size");
  assert.equal(afterLikeness.ino, beforeStat.ino, "likenessTo does not replace vectors.bin");
  assert.equal(afterLikeness.mtimeMs, beforeStat.mtimeMs, "likenessTo does not write vectors.bin");
  assert.equal(vectors(MODEL_KEY, MODEL.dims).count, beforeCount, "store count does not grow from probes");
  assert.equal(vectors(MODEL_KEY, MODEL.dims).has(probe), false, "probe is not persisted");

  // Calling likenessTo again with the same probe hits the in-memory LRU without re-embedding.
  embedded = [];
  const sims2 = await m.likenessTo(probe, [other]);
  assert.equal(sims2[0], sims[0]);
  assert.deepEqual(embedded, [], "repeated probe served from in-memory ephemeral LRU");

  // Subsequent catchUp must do nothing and not rewrite vectors.bin.
  assert.equal(await m.catchUp(), 0);
  const afterCatchUp = statSync(VECTORS_PATH);
  assert.equal(afterCatchUp.size, beforeStat.size, "catchUp does not rewrite vectors.bin after likenessTo");
  assert.equal(afterCatchUp.ino, beforeStat.ino);
  assert.equal(afterCatchUp.mtimeMs, beforeStat.mtimeMs);

  // pairsByMeaning on transient texts also stays in memory only.
  const pairs = await m.pairsByMeaning(["Ephemeral login check one", "Ephemeral sign-in check two", "Ephemeral lunch menu"]);
  assert.equal(pairs.length, 1);
  assert.equal(statSync(VECTORS_PATH).size, beforeStat.size, "pairsByMeaning does not write vectors.bin");
  assert.equal(statSync(VECTORS_PATH).ino, beforeStat.ino);
  assert.equal(vectors(MODEL_KEY, MODEL.dims).count, beforeCount);

  // If a probed text is later saved to memory, catchUp reuses its ephemeral vector without re-embedding.
  embedded = [];
  appendMemory("scout", probe);
  assert.equal(await m.catchUp(), 1, "catchUp persists the newly saved note");
  assert.deepEqual(embedded, [], "reused vector from ephemeral cache without calling embedder again");
  closeVectors();
  assert.equal(vectors(MODEL_KEY, MODEL.dims).has(probe), true, "saved note is now persisted in vectors.bin");
});

test("catching up while the index is being built waits for it, and then embeds what it holds", async () => {
  ix.closeIndex();
  for (const tail of ["", "-wal", "-shm"]) rmSync(ix.INDEX_PATH + tail, { force: true });
  for (let i = 0; i < 300; i++) appendMemory("scout", `Late ${i}: ${"a long line about nothing much, ".repeat(20)}`);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  ix.holdRebuild(() => gate);
  try {
    const caughtUp = m.catchUp();
    assert.equal(ix.indexBuilding(), true);
    embedded = [];
    open();
    assert.ok((await caughtUp) > 0);
    assert.ok(embedded.some((t) => t.includes("Late 299")));
  } finally { open(); ix.holdRebuild(); }
});
