// Scores memory recall against the labelled questions in recall-cases.ts, two ways: by words alone
// (recallSearch, as it was before meaning) and by words and meaning (recallHybrid, what the recall
// tool uses now). For each question, where does the first right line come in? From that: recall@1,
// @3 and @5 (the share of questions with a right line that high) and MRR (one over its place,
// averaged; 0 when it isn't in the first ten).
//
// The model is the real one (src/services/memory/embedder.service.ts, fetched once, 23 MB, if it
// isn't on this machine yet), run once over every text the eval needs. --cached uses the vectors
// kept in evals/recall-vectors.json instead, so the score can be checked without the model (`npm
// test` does that); --save writes that file from a real run, for when the cases or the model change.
// Nothing is sent to a paid model either way.
//
//   npm run eval:recall               the scores, and the questions either way got wrong
//   npm run eval:recall -- --save     the same, and keep the vectors in evals/recall-vectors.json
//   npm run eval:recall -- --cached   from the kept vectors, without the model
//   npm run eval:recall -- --check    exit 1 if below evals/recall-floor.json, or if meaning made it worse
//   npm run eval:recall -- --set-floor   write evals/recall-floor.json from this run (refused where meaning made it worse)
//   npm run eval:recall -- --json     the scores as JSON

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RECALL_CASES, RECALL_LINES, type RecallCase } from "./recall-cases.ts";

export type Metrics = { cases: number; at1: number; at3: number; at5: number; mrr: number };
const PARTS = ["all", "paraphrase", "partial", "words"] as const;
type Part = (typeof PARTS)[number];
const PART_NAME: Record<Part, string> = { all: "All", paraphrase: "Asked another way", partial: "Some of its words", words: "In its own words" };
export type Way = Record<Part, Metrics>;
export type RecallRow = { id: string; kind: RecallCase["kind"]; words: number | null; hybrid: number | null }; // the right line's place, from 1; null: not in the first ten
export type RecallScore = { model: string; words: Way; hybrid: Way; rows: RecallRow[] };
type Vectors = Map<string, Float32Array>;

const CREW = "scout";
const TOP = 10;

// Every text the eval puts through the model: each line as it's embedded, each question as it's asked.
export const textsNeeded = (): string[] => [...RECALL_LINES.map((l) => l.text), ...RECALL_CASES.map((c) => c.query)];

// ---------- The kept vectors ----------
export const VECTORS_PATH = fileURLToPath(new URL("./recall-vectors.json", import.meta.url));
type Kept = { model: string; dims: number; vectors: Record<string, string> }; // text → base64 of its float32s
export function readKept(): { model: string; vectors: Vectors } {
  const k: Kept = JSON.parse(readFileSync(VECTORS_PATH, "utf8"));
  const vectors: Vectors = new Map();
  for (const [text, b64] of Object.entries(k.vectors)) {
    const buf = Buffer.from(b64, "base64");
    vectors.set(text, new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)));
  }
  return { model: k.model, vectors };
}
function writeKept(model: string, vectors: Vectors) {
  const out: Kept = { model, dims: vectors.values().next().value!.length, vectors: {} };
  for (const t of textsNeeded()) out.vectors[t] = Buffer.from(vectors.get(t)!.buffer).toString("base64");
  writeFileSync(VECTORS_PATH, JSON.stringify(out, null, 1) + "\n");
}

// ---------- Scoring ----------
function metrics(places: (number | null)[]): Metrics {
  const n = places.length || 1, r2 = (x: number) => Math.round(x * 100) / 100;
  const within = (k: number) => places.filter((p) => p !== null && p <= k).length / n;
  return { cases: places.length, at1: r2(within(1)), at3: r2(within(3)), at5: r2(within(5)), mrr: r2(places.reduce<number>((s, p) => s + (p ? 1 / p : 0), 0) / n) };
}
const way = (rows: RecallRow[], key: "words" | "hybrid"): Way => ({
  all: metrics(rows.map((r) => r[key])),
  paraphrase: metrics(rows.filter((r) => r.kind === "paraphrase").map((r) => r[key])),
  partial: metrics(rows.filter((r) => r.kind === "partial").map((r) => r[key])),
  words: metrics(rows.filter((r) => r.kind === "words").map((r) => r[key])),
});

// Score both ways in the camp this process is in, which must be a throwaway one (enterSandbox):
// the memory is written into it. Each text's vector comes from `vectors`; a text without one is a
// mistake in the kept file, and is said so.
export async function scoreRecall(vectors: Vectors, model: string): Promise<RecallScore> {
  const { setEmbedder } = await import("../src/services/memory/embedder.service.ts");
  const { writeMemory } = await import("../src/services/memory/memory.service.ts");
  const { recallHybrid, recallSearch } = await import("../src/services/memory/recall.service.ts");
  const { catchUp, semanticOn } = await import("../src/services/memory/meaning.service.ts");
  const missing = new Set<string>();
  setEmbedder(async (texts) => texts.map((t) => {
    const v = vectors.get(t.trim());
    if (!v) { missing.add(t); throw new Error(`no vector for "${t}"`); }
    return v;
  }));
  try {
    writeMemory(CREW, RECALL_LINES.map((l, n) => `- 2026-11-${String(n + 1).padStart(2, "0")} ${l.text}`).join("\n"));
    if (!semanticOn()) throw new Error("meaning is off here (no search index?), so there's nothing to compare");
    await catchUp();
    const placeOf = (found: { line?: { text: string } }[], c: RecallCase): number | null => {
      const want = c.expect.map((id) => RECALL_LINES.find((l) => l.id === id)!.text);
      const at = found.slice(0, TOP).findIndex((r) => want.some((w) => r.line?.text.includes(w)));
      return at < 0 ? null : at + 1;
    };
    const rows: RecallRow[] = [];
    for (const c of RECALL_CASES) {
      const words = recallSearch(CREW, c.query, ["memory"]).found;
      const hybrid = (await recallHybrid(CREW, c.query, ["memory"])).found;
      rows.push({ id: c.id, kind: c.kind, words: placeOf(words, c), hybrid: placeOf(hybrid, c) });
    }
    if (missing.size) throw new Error(`${missing.size} texts had no vector (${[...missing].slice(0, 3).map((t) => `"${t}"`).join(", ")}…): run it without --cached, with --save`);
    return { model, words: way(rows, "words"), hybrid: way(rows, "hybrid"), rows };
  } finally { setEmbedder(undefined); }
}

// The real model's vectors for every text the eval needs.
export async function realVectors(): Promise<{ model: string; vectors: Vectors }> {
  const { embedTexts, embedderState, MODEL_KEY } = await import("../src/services/memory/embedder.service.ts");
  const texts = textsNeeded();
  const got = await embedTexts(texts);
  if (!got) throw new Error(`the model couldn't be had: ${embedderState().reason ?? embedderState().state}`);
  return { model: MODEL_KEY, vectors: new Map(texts.map((t, n) => [t, got[n]])) };
}

// ---------- The committed floor ----------
// evals/recall-floor.json: the least words and meaning together may score, from the kept vectors.
// `npm test` fails below it, and wherever it does worse than words alone.
export type RecallFloor = Record<Part, Pick<Metrics, "at3" | "mrr">>;
export const FLOOR_PATH = fileURLToPath(new URL("./recall-floor.json", import.meta.url));
export const readFloor = (): RecallFloor => JSON.parse(readFileSync(FLOOR_PATH, "utf8"));
// The floor as this run scored, by words and meaning. Not where it did worse than words alone: a floor
// shouldn't make that the standard, so it's refused, and said where.
export function floorOf(s: RecallScore): RecallFloor {
  const worse = belowWords(s);
  if (worse.length) throw new Error(`not setting a floor where words and meaning do worse than words alone:\n${worse.map((w) => `  ✗ ${w}`).join("\n")}`);
  return Object.fromEntries(PARTS.map((part) => [part, { at3: s.hybrid[part].at3, mrr: s.hybrid[part].mrr }])) as RecallFloor;
}
function belowWords(s: RecallScore): string[] {
  const out: string[] = [];
  for (const part of PARTS) for (const k of ["at1", "at3", "at5", "mrr"] as const) {
    if (s.hybrid[part][k] < s.words[part][k]) out.push(`${part} ${k}: words and meaning ${s.hybrid[part][k]} is below words alone ${s.words[part][k]}`);
  }
  return out;
}
export function belowFloor(s: RecallScore, f: RecallFloor): string[] {
  const out: string[] = [];
  for (const part of PARTS) for (const k of ["at3", "mrr"] as const) {
    if (s.hybrid[part][k] < f[part][k]) out.push(`${part} ${k} ${s.hybrid[part][k]} is below the floor of ${f[part][k]}`);
  }
  return [...out, ...belowWords(s)];
}

export function formatScore(s: RecallScore): string {
  const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5);
  const line = (name: string, m: Metrics) => `  ${name.padEnd(18)}${pct(m.at1)}${pct(m.at3)}${pct(m.at5)}   ${m.mrr.toFixed(2)}`;
  const out = [`Memory recall over ${s.rows.length} questions (${s.hybrid.paraphrase.cases} asked another way, ${s.hybrid.partial.cases} with some of the line's words, ${s.hybrid.words.cases} in its own words), ${s.model}`, "", `  ${"".padEnd(18)}   @1   @3   @5    MRR`];
  for (const part of PARTS) {
    out.push(PART_NAME[part]);
    out.push(line("words alone", s.words[part]), line("words and meaning", s.hybrid[part]));
  }
  const off = s.rows.filter((r) => r.hybrid === null || (r.hybrid > 3) || (r.words !== null && r.hybrid > r.words));
  if (off.length) {
    out.push("", "Not in the first three by words and meaning, or lower than by words");
    const at = (p: number | null) => (p === null ? "—" : `#${p}`);
    for (const r of off) out.push(`  ${r.id} (${r.kind}): words ${at(r.words)}, words and meaning ${at(r.hybrid)}`);
  }
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const { enterSandbox } = await import("../tests/helpers/sandbox.ts");
  enterSandbox("recall-eval", { keepRuntime: true });
  const { model, vectors } = args.includes("--cached") ? readKept() : await realVectors();
  if (args.includes("--save") && !args.includes("--cached")) writeKept(model, vectors);
  const score = await scoreRecall(vectors, model);
  if (args.includes("--json")) console.log(JSON.stringify(score, null, 2));
  else console.log(formatScore(score));
  if (args.includes("--set-floor")) {
    writeFileSync(FLOOR_PATH, JSON.stringify(floorOf(score), null, 2) + "\n");
    console.log(`\nThe floor is now this run's score (evals/recall-floor.json).`);
  }
  if (args.includes("--check")) {
    const problems = belowFloor(score, readFloor());
    if (problems.length) { console.error(`\nBelow the committed floor (evals/recall-floor.json), or worse than words alone:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`); process.exit(1); }
    if (!args.includes("--json")) console.log(`\nAt or above the committed floor, and nowhere below words alone.`);
  }
  process.exit(0);
}
