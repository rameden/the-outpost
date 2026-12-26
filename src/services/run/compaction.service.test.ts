// Compaction budget enforcement (R2): even when oversized tool results sit inside the recent
// keep window or in a short transcript with no splittable middle, compaction spills them into
// retrievable references (camp/spill/…) so the result fits the requested token limit.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("compaction-budget");
const { capInline, compact, tokensOf, MAX_INLINE_CHARS, SECTIONS } = await import("./compaction.service.ts");
const { spillOutput } = await import("../../stores/spill.store.ts");
const { campPath, rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const use = (id: string, name: string, input: any = {}) => ({ type: "tool_use" as const, id, name, input });
const res = (id: string, content: any, more: any = {}) => ({ type: "tool_result" as const, tool_use_id: id, content, ...more });
const SUMMARY = SECTIONS.map((h) => `## ${h}\n${h === "Progress" ? "### Done\n- step\n### In progress\n- next\n### Blocked\nNone." : "notes"}`).join("\n\n");

function assertWellFormed(messages: any[], what = "transcript") {
  assert.equal(messages[0].role, "user", `${what}: starts with user`);
  for (let i = 1; i < messages.length; i++) assert.notEqual(messages[i].role, messages[i - 1].role, `${what}: alternating roles at ${i}`);
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!Array.isArray(m.content)) continue;
    if (m.role === "assistant") {
      const ids = m.content.filter((b: any) => b.type === "tool_use").map((b: any) => b.id);
      if (!ids.length) continue;
      const answers = new Set((messages[i + 1]?.content ?? []).filter?.((b: any) => b.type === "tool_result").map((b: any) => b.tool_use_id));
      for (const id of ids) assert.ok(answers.has(id), `${what}: tool_use ${id} has matching tool_result`);
    } else {
      const called = new Set((Array.isArray(messages[i - 1]?.content) ? messages[i - 1].content : []).filter((b: any) => b.type === "tool_use").map((b: any) => b.id));
      for (const b of m.content) if (b.type === "tool_result") assert.ok(called.has(b.tool_use_id), `${what}: tool_result ${b.tool_use_id} matches tool_use`);
    }
  }
}

function parallelBatch(n: number, payload: (i: number) => any = (i) => `FILE-${i}\n` + "x".repeat(49_990)): any[] {
  const uses = Array.from({ length: n }, (_, i) => use(`id${i}`, "read_file", { path: `src/f${i}.ts` }));
  const results = uses.map((u, i) => res(u.id, payload(i)));
  return [
    { role: "user", content: "Review these files." },
    { role: "assistant", content: uses },
    { role: "user", content: results },
  ];
}

test("short transcript with 3, 8, or 12 oversized parallel tool results always fits a 22,400-token budget via retrievable spills", async () => {
  const limit = 22_400;
  for (const n of [3, 8, 12]) {
    const messages = parallelBatch(n);
    const before = tokensOf(messages);
    assert.ok(before > limit, `${n} results start over limit (${before} > ${limit})`);
    const done = await compact(messages, { limit, summarise: async () => SUMMARY, spillAs: "artificer" });
    assert.ok(done, `${n} results must be compacted (not null)`);
    assert.ok(done.after <= limit, `${n} results fit budget: ${done.after} <= ${limit}`);
    assert.equal(done.after, tokensOf(done.messages));
    assertWellFormed(done.messages, `${n} parallel results`);

    // Every spilled tool_result has a retrievable path owned by artificer holding the exact payload.
    const resultBlocks = (done.messages[2].content as any[]).filter((b) => b.type === "tool_result");
    assert.equal(resultBlocks.length, n, "all tool_use/tool_result pairings preserved");
    let spilledRefs = 0;
    for (let i = 0; i < n; i++) {
      const content = String(resultBlocks[i].content);
      const match = content.match(/saved at (camp\/spill\/artificer__[\w-]+\.txt)/);
      if (match) {
        spilledRefs++;
        assert.ok(content.includes(`\nPreview:\nFILE-${i}`), "spilled stub keeps a short head preview of the unseen result");
        assert.ok(campPath(match[1], "read", "artificer"), "owning agent can read spill file");
        assert.throws(() => campPath(match[1], "read", "scout"), /another .* tool output/);
        assert.equal(readFileSync(match[1], "utf8"), `FILE-${i}\n` + "x".repeat(49_990), "full original output is on disk");
      }
    }
    assert.ok(spilledRefs >= 1, `${n} results spilled at least one recent payload`);
  }
});

test("oversized tool results with multiple text blocks are spilled into one retrievable reference and fit the budget", async () => {
  const limit = 10_000;
  const messages = parallelBatch(4, (i) => [
    { type: "text", text: `PART-A-${i}-` + "a".repeat(24_000) },
    { type: "text", text: `PART-B-${i}-` + "b".repeat(24_000) },
  ]);
  const done = await compact(messages, { limit, summarise: async () => SUMMARY, spillAs: "scribe" });
  assert.ok(done);
  assert.ok(done.after <= limit, `multi-block results fit budget: ${done.after} <= ${limit}`);
  assertWellFormed(done.messages, "multi-block");
  const blocks = done.messages[2].content as any[];
  const spilled = blocks.filter((b) => typeof b.content === "string" && /saved at camp\/spill\/scribe__/.test(b.content));
  assert.ok(spilled.length >= 3, `expected >= 3 spilled results, got ${spilled.length}`);
  const firstPath = String(spilled[0].content).match(/saved at (camp\/spill\/scribe__[\w-]+\.txt)/)![1];
  const saved = readFileSync(firstPath, "utf8");
  assert.ok(saved.includes("PART-A-0-") && saved.includes("PART-B-0-"), "both text blocks preserved in spill file");
});

test("already-spilled tool results shrink their preview while keeping the original full spill file path", async () => {
  const limit = 4_000;
  const original = "ORIG-HEAD\n" + "z".repeat(60_000) + "\nORIG-TAIL";
  const already = spillOutput(original, "artificer");
  const origPath = already.match(/saved at (camp\/spill\/artificer__[\w-]+\.txt)/)![1];
  const messages = parallelBatch(6, () => already);
  assert.ok(tokensOf(messages) > limit);
  const done = await compact(messages, { limit, summarise: async () => SUMMARY, spillAs: "artificer" });
  assert.ok(done);
  assert.ok(done.after <= limit, `shrunk already-spilled results fit budget: ${done.after} <= ${limit}`);
  const firstStub = String((done.messages[2].content as any[])[0].content);
  assert.ok(firstStub.includes(origPath), `stub keeps original full path ${origPath}, got: ${firstStub}`);
  assert.equal(readFileSync(origPath, "utf8"), original, "original full file untouched");
});

test("multi-turn transcript with oversized recent tail results fits budget even after summarization", async () => {
  const limit = 16_000;
  const messages: any[] = [{ role: "user", content: "Audit the whole repo." }];
  for (let i = 1; i <= 8; i++) {
    messages.push({ role: "assistant", content: [{ type: "text", text: `Turn ${i}` }, use(`t${i}`, "read_file", { path: `f${i}.ts` })] });
    messages.push({ role: "user", content: [res(`t${i}`, `small-${i}-` + "y".repeat(2_000))] });
  }
  // Final turn: 6 huge parallel tool results (75k tokens).
  const bigUses = Array.from({ length: 6 }, (_, i) => use(`big${i}`, "read_file", { path: `big${i}.ts` }));
  messages.push({ role: "assistant", content: bigUses });
  messages.push({ role: "user", content: bigUses.map((u, i) => res(u.id, `BIG-${i}-` + "w".repeat(49_000))) });

  const done = await compact(messages, { limit, summarise: async () => SUMMARY, spillAs: "artificer" });
  assert.ok(done);
  assert.ok(done.after <= limit, `after summary + spill fits budget: ${done.after} <= ${limit}`);
  assertWellFormed(done.messages, "multi-turn with big tail");
  // Original messages are never mutated.
  assert.equal((messages.at(-1).content[0].content as string).length, "BIG-0-".length + 49_000);
});

test("a second compaction pass does not re-spill already-spilled stubs", async () => {
  const limit = 8_000;
  const calls: string[] = [];
  const messages = parallelBatch(4);
  const first = await compact(messages, {
    limit,
    summarise: async () => SUMMARY,
    spill: (_text, info) => { calls.push(info.toolUseId); return `camp/spill/test__${info.toolUseId}.txt`; },
  });
  assert.ok(first && first.after <= limit);
  const countAfterFirst = calls.length;
  assert.ok(countAfterFirst > 0);
  const second = await compact(first.messages, {
    limit,
    summarise: async () => SUMMARY,
    spill: (_text, info) => { calls.push(info.toolUseId); return `camp/spill/test__${info.toolUseId}.txt`; },
  });
  assert.equal(second, null, "already within budget: no second compaction");
  assert.equal(calls.length, countAfterFirst, "no re-spilling of existing stubs");
});

test("spilling prioritizes non-kept tools before submit_plan/remember, omits media only if still over budget, and degrades cleanly if spill fails", async () => {
  // submit_plan stays intact while large read_file results are spilled first.
  const uses = [use("p1", "submit_plan", { plan: "steps" }), use("r1", "read_file", { path: "a.ts" }), use("r2", "read_file", { path: "b.ts" })];
  const msgs: any[] = [
    { role: "user", content: "Do the work." },
    { role: "assistant", content: uses },
    { role: "user", content: [res("p1", "PLAN-BODY-" + "p".repeat(4_000)), res("r1", "A-" + "a".repeat(30_000)), res("r2", "B-" + "b".repeat(30_000))] },
  ];
  const done = await compact(msgs, { limit: 4_000, summarise: async () => SUMMARY, spillAs: "artificer" });
  assert.ok(done && done.after <= 4_000);
  const blocks = done.messages[2].content as any[];
  assert.match(blocks[0].content, /^PLAN-BODY-/, "submit_plan kept intact when spilling read_file is enough");
  assert.match(blocks[1].content, /saved at camp\/spill\/artificer__/);
  assert.match(blocks[2].content, /saved at camp\/spill\/artificer__/);

  // Media blocks inside tool_result are omitted if still over budget after text spilling.
  const mediaMsgs: any[] = [
    { role: "user", content: "Inspect screenshots." },
    { role: "assistant", content: [use("m1", "view_file", { path: "1.png" }), use("m2", "view_file", { path: "2.png" })] },
    { role: "user", content: [
      res("m1", [{ type: "image", source: { type: "base64", data: "x" } }, { type: "text", text: "ok" }]),
      res("m2", [{ type: "image", source: { type: "base64", data: "y" } }, { type: "text", text: "ok" }]),
    ] },
  ];
  const mediaDone = await compact(mediaMsgs, { limit: 2_000, summarise: async () => SUMMARY, spillAs: "artificer" });
  assert.ok(mediaDone && mediaDone.after <= 2_000, `media omitted to fit budget: ${mediaDone?.after}`);
  assertWellFormed(mediaDone.messages, "media omitted");

  // If saving to disk fails (spill returns null), compaction still shrinks to fit the budget.
  const noDisk = await compact(parallelBatch(4), { limit: 8_000, summarise: async () => SUMMARY, spill: () => null });
  assert.ok(noDisk && noDisk.after <= 8_000);
  assert.match(String((noDisk.messages[2].content as any[])[0].content), /couldn't be saved to a file/);

  // Under a very tight budget where even 400-char previews across many results won't fit,
  // previews are stripped while keeping the retrievable spill paths.
  const tight = await compact(parallelBatch(12), { limit: 1_200, summarise: async () => SUMMARY, spillAs: "artificer" });
  assert.ok(tight && tight.after <= 1_200, `tight budget fits after stripping previews: ${tight?.after}`);
  const tightBlocks = tight.messages[2].content as any[];
  assert.ok(tightBlocks.some((b) => /saved at camp\/spill\/artificer__/.test(String(b.content)) && !String(b.content).includes("\nPreview:\n")));
});

// ---------- Stop while the summary is being written ----------
// A transcript whose middle has to be summarised: the replies are long, and nothing of them can be cleared.
const longTalk = () => {
  const messages: any[] = [{ role: "user", content: "Audit the whole repo." }];
  for (let i = 1; i <= 8; i++) {
    messages.push({ role: "assistant", content: [{ type: "text", text: `Turn ${i}: ` + "n".repeat(4_000) }, use(`s${i}`, "read_file", { path: `f${i}.ts` })] });
    messages.push({ role: "user", content: [res(`s${i}`, `small-${i}`)] });
  }
  return messages;
};

test("Stop while the summary is being written ends the wait at once and ends the summariser's request", async () => {
  const messages = longTalk(), was = structuredClone(messages);
  const c = new AbortController();
  let asking: AbortSignal | undefined;
  const started = Date.now();
  const going = compact(messages, { limit: 4_000, signal: c.signal, summarise: (_system, _prompt, signal) => { asking = signal; setTimeout(() => c.abort(), 30); return new Promise<string>(() => {}); } });
  const outcome = await Promise.race([going.then(() => "compacted", () => "stopped"), new Promise<string>((ok) => setTimeout(() => ok("still waiting"), 2_000))]);
  assert.equal(outcome, "stopped", "not the notes put together without a model: the transcript is left alone");
  assert.ok(Date.now() - started < 1_000);
  assert.ok(asking, "the summariser is handed a signal");
  assert.equal(asking!.aborted, true, "and it fired");
  assert.deepEqual(messages, was);
});

test("Stop already pressed: nothing is asked and nothing is made smaller", async () => {
  let asked = 0;
  await assert.rejects(compact(longTalk(), { limit: 4_000, signal: AbortSignal.abort(), summarise: async () => { asked++; return SUMMARY; } }));
  assert.equal(asked, 0);
});

test("a summariser that stalls has its request ended too, and the notes are put together without it", async () => {
  let asking: AbortSignal | undefined;
  const done = await compact(longTalk(), { limit: 4_000, timeoutMs: 30, summarise: (_system, _prompt, signal) => { asking = signal; return new Promise<string>(() => {}); } });
  assert.ok(done?.fallback);
  assert.equal(asking?.aborted, true);
});

test("a summary that arrives is used, with no signal given at all", async () => {
  const done = await compact(longTalk(), { limit: 4_000, summarise: async () => SUMMARY });
  assert.ok(done && done.summarised > 0 && !done.fallback);
});

// ---------- Pictures and PDFs, by their weight ----------
const image = (chars: number, fill: string) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: fill.repeat(chars) } });
const pdf = (chars: number, fill: string) => ({ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: fill.repeat(chars) }, title: "report.pdf" });
const inlineOf = (v: any): string[] => (Array.isArray(v) ? v.flatMap(inlineOf) : v && typeof v === "object"
  ? ((v.type === "image" || v.type === "document") && typeof v.source?.data === "string" ? [v.source.data] : Object.values(v).flatMap(inlineOf)) : []);
// Attached pictures and a PDF, then screenshots a tool took, oldest first: A B P (message 0), S T (message 2), U (message 4), V (message 5).
const heavy = (each: number): any[] => [
  { role: "user", content: [image(each, "A"), image(each, "B"), pdf(each, "P"), { type: "text", text: "What changed between these?" }] },
  { role: "assistant", content: [{ type: "text", text: "Two looks at the page." }, use("s1", "browser"), use("s2", "browser")] },
  { role: "user", content: [res("s1", [{ type: "text", text: "the page" }, image(each, "S")]), res("s2", [image(each, "T")])] },
  { role: "assistant", content: [use("s3", "view_file", { path: "u.png" })] },
  { role: "user", content: [res("s3", [image(each, "U")])] },
  { role: "assistant", content: [{ type: "text", text: "The header moved." }] },
  { role: "user", content: [image(each, "V"), { type: "text", text: "And in this one?" }] },
];

test("more bytes of pictures and PDFs than a request can carry: the oldest become a line each, the newest stay", () => {
  const before = heavy(1_000);
  const copy = JSON.stringify(before);
  const { messages, dropped } = capInline(before, 3_500);
  const inline = inlineOf(messages);
  assert.ok(inline.reduce((n, d) => n + d.length, 0) <= 3_500);
  assert.deepEqual(inline.map((d) => d[0]), ["T", "U", "V"], "the newest three, as many as fit");
  assert.equal(dropped, 4);
  assertWellFormed(messages, "after the cap");
  assert.equal(messages.length, before.length);
  // Each one left out is a line where it stood, of the kind an attachment too big to show gets.
  const first = messages[0].content as any[];
  assert.deepEqual(first.map((b) => b.type), ["text", "text", "text", "text"]);
  assert.match(first[0].text, /^\[An image that was here .*too large to show inline.*view_file/);
  assert.match(first[2].text, /^\[A PDF that was here .*too large to show inline/);
  assert.equal(first[3].text, "What changed between these?");
  // In a tool's result too, which is still the answer to its call, with what it said beside the picture.
  const results = messages[2].content as any[];
  assert.deepEqual(results.map((b) => [b.type, b.tool_use_id]), [["tool_result", "s1"], ["tool_result", "s2"]]);
  assert.equal(results[0].content[0].text, "the page");
  assert.match(results[0].content[1].text, /too large to show inline/);
  assert.equal(results[1].content[0].type, "image");
  // What didn't change is the same message, and the list given is as it was.
  for (const i of [1, 3, 4, 5, 6]) assert.equal(messages[i], before[i]);
  assert.equal(JSON.stringify(before), copy);
  // Done once: what it left fits, and is left alone the next time.
  assert.equal(capInline(messages, 3_500).messages, messages);
});

test("under the cap a transcript is left exactly as it is", () => {
  const before = heavy(1_000);
  const copy = JSON.stringify(before);
  const { messages, dropped } = capInline(before, 7_000);
  assert.equal(dropped, 0);
  assert.equal(messages, before);
  assert.equal(JSON.stringify(messages), copy);
  // (And at its real size: seven of 2 MB each are 14 MB of the 96.)
  const real = heavy(2 * 1024 * 1024);
  assert.ok(MAX_INLINE_CHARS === 96 * 1024 * 1024 && capInline(real).messages === real);
});

test("the newest picture or PDF stays even when it alone is over the cap, and everything older goes", () => {
  const { messages, dropped } = capInline(heavy(1_000), 500);
  assert.deepEqual(inlineOf(messages).map((d) => d[0]), ["V"]);
  assert.equal(dropped, 6);
  assertWellFormed(messages, "one left");
});

test("a picture given as a link, and one inside a string result, weigh nothing and are left alone", () => {
  const before: any[] = [
    { role: "user", content: [{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }, image(1_000, "A"), { type: "text", text: "Look" }] },
    { role: "assistant", content: [use("r1", "read_file")] },
    { role: "user", content: [res("r1", "x".repeat(5_000)), image(1_000, "B")] },
  ];
  const { messages, dropped } = capInline(before, 1_500);
  assert.equal(dropped, 1);
  assert.equal((messages[0].content as any[])[0].source.url, "https://example.com/a.png");
  assert.equal((messages[0].content as any[])[1].type, "text");
  assert.equal(messages[2], before[2]);
});
