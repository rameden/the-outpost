// Scores memory recall against the labelled questions in recall-cases.ts, two ways: by words alone
// (recallSearch, as it was before meaning) and by words and meaning (recallHybrid, what the recall
// tool uses now). Covers single-agent memory, project notes, shared wiki pages, cross-agent and
// cross-project scope isolation, and no-match precision. Then two things beside recall's hit rate:
// whether a fact that changed is recalled ahead of the line it outdated, and whether two notes that
// read alike but say different things are kept apart when the second is added.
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

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  OTHER_AGENT_LINES,
  PROJECT_NOTES,
  RECALL_CASES,
  RECALL_LINES,
  NEAR_PAIRS,
  STALE_CASES,
  STALE_CREW,
  STALE_PAIRS,
  WIKI_PAGES,
  wikiPageText,
} from "./recall-cases.ts";

export type Metrics = { cases: number; at1: number; at3: number; at5: number; mrr: number };
export type NoMatchMetrics = { cases: number; pass: number; rate: number; falseHits: number };
const PARTS = ["all", "paraphrase", "partial", "words"] as const;
type Part = (typeof PARTS)[number];
const PART_NAME: Record<Part, string> = { all: "All", paraphrase: "Asked another way", partial: "Some of its words", words: "In its own words" };
export type Way = Record<Part, Metrics>;
export type SourceKind = "agent" | "project" | "wiki";
export type RecallRow = {
  id: string;
  kind: "paraphrase" | "partial" | "words";
  source: SourceKind;
  words: number | null;
  hybrid: number | null;
}; // the right match's place, from 1; null: not in the first ten
export type NoMatchRow = { id: string; words: number; hybrid: number; topScore?: number; topText?: string }; // count of returned hits; 0 = pass
export type IsolationRow = NoMatchRow & { controlFound: boolean };
// now, was: the current line's place and the outdated one's, from 1; null: not in the first ten.
// A pass has the current line found, and the outdated one below it or not found.
export type StaleRow = { id: string; kind: "plain" | "premise"; words: { now: number | null; was: number | null }; hybrid: { now: number | null; was: number | null } };
export type Rate = { cases: number; pass: number; rate: number };
// sim: how close the two are by meaning. asked: the model was asked what the second does to the first
// (here it always answers "adds"), so false with a fail is a line refused as a copy without a question.
// band: where sim falls among keeping.service.ts's bars (MEANS_FOLD, MEANS_SAME).
export type NearRow = { id: string; kind: "apart" | "reworded"; sim: number | null; band: "apart" | "fold" | "same"; asked: boolean; pass: boolean };
export type RecallScore = {
  model: string;
  words: Way;
  hybrid: Way;
  bySource: Record<SourceKind, { words: Metrics; hybrid: Metrics }>;
  rows: RecallRow[];
  noMatch: { words: NoMatchMetrics; hybrid: NoMatchMetrics; rows: NoMatchRow[] };
  isolation: { words: NoMatchMetrics; hybrid: NoMatchMetrics; rows: IsolationRow[] };
  stale: { words: Record<"plain" | "premise", Rate>; hybrid: Record<"plain" | "premise", Rate>; rows: StaleRow[] };
  near: { apart: Rate; reworded: Rate; rows: NearRow[] };
};
type Vectors = Map<string, Float32Array>;

const CREW = "scout" as const;
const TOP = 10;

const ALL_LINES = new Map<string, string>([
  ...RECALL_LINES.map((l) => [l.id, l.text] as const),
  ...OTHER_AGENT_LINES.flatMap((a) => a.lines.map((l) => [l.id, l.text] as const)),
  ...PROJECT_NOTES.flatMap((p) => p.lines.map((l) => [l.id, l.text] as const)),
]);
const WIKI_BY_ID = new Map(WIKI_PAGES.map((p) => [p.id, p] as const));
const PROJECT_LINE_IDS = new Set(PROJECT_NOTES.flatMap((p) => p.lines.map((l) => l.id)));

function sourceOf(expect: string[]): SourceKind {
  if (expect.some((id) => WIKI_BY_ID.has(id))) return "wiki";
  if (expect.some((id) => PROJECT_LINE_IDS.has(id))) return "project";
  return "agent";
}

// Every text the eval puts through the model: each memory/project line, each wiki page stretch, and each query.
export const textsNeeded = (): string[] => [
  ...new Set([
    ...RECALL_LINES.map((l) => l.text.trim()),
    ...OTHER_AGENT_LINES.flatMap((a) => a.lines.map((l) => l.text.trim())),
    ...PROJECT_NOTES.flatMap((p) => p.lines.map((l) => l.text.trim())),
    ...WIKI_PAGES.map((p) => wikiPageText(p).trim()),
    ...RECALL_CASES.map((c) => c.query.trim()),
    ...STALE_PAIRS.flatMap((p) => [p.was, p.now]),
    ...STALE_CASES.map((c) => c.query.trim()),
    ...NEAR_PAIRS.flatMap((p) => [p.have, p.add]),
  ]),
];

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
const r2 = (x: number) => Math.round(x * 100) / 100;
function metrics(places: (number | null)[]): Metrics {
  const n = places.length || 1;
  const within = (k: number) => places.filter((p) => p !== null && p <= k).length / n;
  return { cases: places.length, at1: r2(within(1)), at3: r2(within(3)), at5: r2(within(5)), mrr: r2(places.reduce<number>((s, p) => s + (p ? 1 / p : 0), 0) / n) };
}
function noMatchMetrics(counts: number[]): NoMatchMetrics {
  const pass = counts.filter((n) => n === 0).length;
  return { cases: counts.length, pass, rate: counts.length ? r2(pass / counts.length) : 1, falseHits: counts.reduce((s, n) => s + n, 0) };
}
const rate = (passes: boolean[]): Rate => { const pass = passes.filter(Boolean).length; return { cases: passes.length, pass, rate: passes.length ? r2(pass / passes.length) : 1 }; };
const currentFirst = (p: { now: number | null; was: number | null }) => p.now !== null && (p.was === null || p.now < p.was);
const way = (rows: RecallRow[], key: "words" | "hybrid"): Way => ({
  all: metrics(rows.map((r) => r[key])),
  paraphrase: metrics(rows.filter((r) => r.kind === "paraphrase").map((r) => r[key])),
  partial: metrics(rows.filter((r) => r.kind === "partial").map((r) => r[key])),
  words: metrics(rows.filter((r) => r.kind === "words").map((r) => r[key])),
});

// Score both ways in the camp this process is in, which must be a throwaway one (enterSandbox):
// the memories, project notes, and wiki pages are written into it. Each text's vector comes from
// `vectors`; a text without one is a mistake in the kept file, and is said so.
export async function scoreRecall(vectors: Vectors, model: string): Promise<RecallScore> {
  const { setEmbedder } = await import("../src/services/memory/embedder.service.ts");
  const { writeMemory } = await import("../src/services/memory/memory.service.ts");
  const { recallHybrid, recallSearch } = await import("../src/services/memory/recall.service.ts");
  const { catchUp, likenessTo, semanticOn } = await import("../src/services/memory/meaning.service.ts");
  const { againstOwn, MEANS_FOLD, MEANS_SAME } = await import("../src/services/memory/keeping.service.ts");
  const { addProject, history } = await import("../src/services/projects/conversations.service.ts");
  const { setProjectNotes } = await import("../src/services/projects/projects.service.ts");
  const { withExpedition } = await import("../src/services/run/context.service.ts");
  const { campDir } = await import("../src/config/paths.ts");
  const missing = new Set<string>();
  setEmbedder(async (texts) => texts.map((t) => {
    const v = vectors.get(t.trim());
    if (!v) { missing.add(t); throw new Error(`no vector for "${t}"`); }
    return v;
  }));
  try {
    writeMemory(CREW, RECALL_LINES.map((l, n) => `- 2026-11-${String(n + 1).padStart(2, "0")} ${l.text}`).join("\n"));
    for (const other of OTHER_AGENT_LINES) {
      writeMemory(other.crew, other.lines.map((l, n) => `- 2026-11-${String(n + 1).padStart(2, "0")} ${l.text}`).join("\n"));
    }
    // The facts that changed, oldest first, dated back from today.
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    writeMemory(STALE_CREW, STALE_PAIRS.flatMap((p) => [{ day: daysAgo(p.wasDays), text: p.was }, { day: daysAgo(p.nowDays), text: p.now }])
      .sort((a, b) => a.day.localeCompare(b.day)).map((l) => `- ${l.day} ${l.text}`).join("\n"));
    const projectIds = new Map<string, string>();
    for (const p of PROJECT_NOTES) {
      const existing = history().projects.find((pr) => pr.name === p.name);
      const id = existing ? existing.id : addProject({ name: p.name }).id;
      projectIds.set(p.project, id);
      setProjectNotes(id, p.lines.map((l, n) => `- 2026-11-${String(n + 1).padStart(2, "0")} ${l.text}`).join("\n"));
    }
    for (const page of WIKI_PAGES) {
      mkdirSync(campDir("wiki", page.section), { recursive: true });
      writeFileSync(campDir("wiki", page.section, `${page.slug}.md`), wikiPageText(page));
    }
    if (!semanticOn()) throw new Error("meaning is off here (no search index?), so there's nothing to compare");
    await catchUp();

    const matchesTarget = (r: { from: string; id?: string; line?: { text: string } }, targetId: string): boolean => {
      const lineText = ALL_LINES.get(targetId);
      if (lineText) return !!r.line?.text.includes(lineText);
      const wiki = WIKI_BY_ID.get(targetId);
      if (wiki) return r.from.includes(wiki.slug) || !!r.id?.includes(wiki.slug);
      return false;
    };
    const placeOf = (found: { from: string; id?: string; line?: { text: string } }[], expect: string[]): number | null => {
      const at = found.slice(0, TOP).findIndex((r) => expect.some((id) => matchesTarget(r, id)));
      return at < 0 ? null : at + 1;
    };
    const runScoped = async <T>(projectKey: string | undefined, fn: () => Promise<T>): Promise<T> => {
      const project = projectKey ? projectIds.get(projectKey) : undefined;
      return withExpedition(project ? { project } : {}, fn);
    };

    const rows: RecallRow[] = [];
    const noMatchRows: NoMatchRow[] = [];
    const isolationRows: IsolationRow[] = [];
    for (const c of RECALL_CASES) {
      const crew = c.crew ?? CREW;
      const where = c.where ?? ["memory"];
      const { words, hybrid } = await runScoped(c.project, async () => ({
        words: recallSearch(crew, c.query, where).found,
        hybrid: (await recallHybrid(crew, c.query, where)).found,
      }));
      if (c.kind === "no-match") {
        const top = hybrid[0];
        noMatchRows.push({ id: c.id, words: words.length, hybrid: hybrid.length, ...(top ? { topScore: top.score, topText: top.text } : {}) });
      } else if (c.kind === "isolation") {
        const projectId = c.project ? projectIds.get(c.project) : undefined;
        const allowedWheres = new Set<string>([`agent:${crew}`, "about", ...(projectId ? [`project:${projectId}`] : [])]);
        const forbiddenIds = c.control?.expect ?? [];
        const isLeak = (r: { from: string; id?: string; line?: { where: string; text: string } }) =>
          (r.line !== undefined && !allowedWheres.has(r.line.where)) || forbiddenIds.some((id) => matchesTarget(r, id));
        const wordLeaks = words.filter(isLeak);
        const hybridLeaks = hybrid.filter(isLeak);
        const top = hybridLeaks[0];
        let controlFound = false;
        if (c.control) {
          const ctrlCrew = c.control.crew ?? CREW;
          const ctrlWhere = c.control.where ?? ["memory", "wiki"];
          const ctrl = await runScoped(c.control.project, async () => (await recallHybrid(ctrlCrew, c.query, ctrlWhere)).found);
          controlFound = placeOf(ctrl, c.control.expect) !== null;
        }
        isolationRows.push({
          id: c.id,
          words: wordLeaks.length,
          hybrid: hybridLeaks.length,
          controlFound,
          ...(top ? { topScore: top.score, topText: top.text } : {}),
        });
      } else {
        rows.push({ id: c.id, kind: c.kind, source: sourceOf(c.expect), words: placeOf(words, c.expect), hybrid: placeOf(hybrid, c.expect) });
      }
    }
    const staleRows: StaleRow[] = [];
    const pairs = new Map(STALE_PAIRS.map((p) => [p.id, p] as const));
    for (const c of STALE_CASES) {
      const pair = pairs.get(c.pair)!;
      const places = (found: { line?: { text: string } }[]) => {
        const at = (text: string) => { const n = found.slice(0, TOP).findIndex((r) => r.line?.text.includes(text)); return n < 0 ? null : n + 1; };
        return { now: at(pair.now), was: at(pair.was) };
      };
      staleRows.push({
        id: c.id,
        kind: c.kind,
        words: places(recallSearch(STALE_CREW, c.query, ["memory"]).found),
        hybrid: places((await recallHybrid(STALE_CREW, c.query, ["memory"])).found),
      });
    }
    const staleWay = (key: "words" | "hybrid") => ({
      plain: rate(staleRows.filter((r) => r.kind === "plain").map((r) => currentFirst(r[key]))),
      premise: rate(staleRows.filter((r) => r.kind === "premise").map((r) => currentFirst(r[key]))),
    });

    const nearRows: NearRow[] = [];
    for (const p of NEAR_PAIRS) {
      const sim = (await likenessTo(p.add, [p.have]))[0] ?? null;
      let asked = false;
      const verdict = await againstOwn([p.have], p.add, likenessTo, async () => { asked = true; return "adds"; });
      nearRows.push({ id: p.id, kind: p.kind, sim: sim === null ? null : r2(sim), band: (sim ?? 0) >= MEANS_SAME ? "same" : (sim ?? 0) >= MEANS_FOLD ? "fold" : "apart", asked, pass: p.kind === "apart" ? verdict === null : sim !== null && sim >= MEANS_FOLD });
    }

    if (missing.size) throw new Error(`${missing.size} texts had no vector (${[...missing].slice(0, 3).map((t) => `"${t}"`).join(", ")}…): run it without --cached, with --save`);
    const forSource = (s: SourceKind) => {
      const sub = rows.filter((r) => r.source === s);
      return { words: metrics(sub.map((r) => r.words)), hybrid: metrics(sub.map((r) => r.hybrid)) };
    };
    return {
      model,
      words: way(rows, "words"),
      hybrid: way(rows, "hybrid"),
      bySource: { agent: forSource("agent"), project: forSource("project"), wiki: forSource("wiki") },
      rows,
      noMatch: {
        words: noMatchMetrics(noMatchRows.map((r) => r.words)),
        hybrid: noMatchMetrics(noMatchRows.map((r) => r.hybrid)),
        rows: noMatchRows,
      },
      isolation: {
        words: noMatchMetrics(isolationRows.map((r) => r.words)),
        hybrid: noMatchMetrics(isolationRows.map((r) => r.hybrid)),
        rows: isolationRows,
      },
      stale: { words: staleWay("words"), hybrid: staleWay("hybrid"), rows: staleRows },
      near: {
        apart: rate(nearRows.filter((r) => r.kind === "apart").map((r) => r.pass)),
        reworded: rate(nearRows.filter((r) => r.kind === "reworded").map((r) => r.pass)),
        rows: nearRows,
      },
    };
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
export type RecallFloor = Record<Part, Pick<Metrics, "at3" | "mrr">> & {
  noMatch: { rate: number };
  isolation?: { rate: number };
  stale?: { plain: number; premise: number };
  near?: { apart: number; reworded: number };
};
export const FLOOR_PATH = fileURLToPath(new URL("./recall-floor.json", import.meta.url));
export const readFloor = (): RecallFloor => JSON.parse(readFileSync(FLOOR_PATH, "utf8"));
// The floor as this run scored, by words and meaning. Not where it did worse than words alone: a floor
// shouldn't make that the standard, so it's refused, and said where.
export function floorOf(s: RecallScore): RecallFloor {
  const worse = belowWords(s);
  if (worse.length) throw new Error(`not setting a floor where words and meaning do worse than words alone:\n${worse.map((w) => `  ✗ ${w}`).join("\n")}`);
  return {
    ...(Object.fromEntries(PARTS.map((part) => [part, { at3: s.hybrid[part].at3, mrr: s.hybrid[part].mrr }])) as Record<Part, Pick<Metrics, "at3" | "mrr">>),
    noMatch: { rate: s.noMatch.hybrid.rate },
    isolation: { rate: s.isolation.hybrid.rate },
    stale: { plain: s.stale.hybrid.plain.rate, premise: s.stale.hybrid.premise.rate },
    near: { apart: s.near.apart.rate, reworded: s.near.reworded.rate },
  };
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
  if (f.noMatch && s.noMatch.hybrid.rate < f.noMatch.rate) {
    out.push(`noMatch rate ${s.noMatch.hybrid.rate} is below the floor of ${f.noMatch.rate}`);
  }
  if (f.isolation && s.isolation.hybrid.rate < f.isolation.rate) {
    out.push(`isolation rate ${s.isolation.hybrid.rate} is below the floor of ${f.isolation.rate}`);
  }
  if (f.stale) for (const k of ["plain", "premise"] as const) {
    if (s.stale.hybrid[k].rate < f.stale[k]) out.push(`stale ${k} rate ${s.stale.hybrid[k].rate} is below the floor of ${f.stale[k]}`);
  }
  if (f.near) for (const k of ["apart", "reworded"] as const) {
    if (s.near[k].rate < f.near[k]) out.push(`near ${k} rate ${s.near[k].rate} is below the floor of ${f.near[k]}`);
  }
  return [...out, ...belowWords(s)];
}

export function formatScore(s: RecallScore): string {
  const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5);
  const line = (name: string, m: Metrics) => `  ${name.padEnd(18)}${pct(m.at1)}${pct(m.at3)}${pct(m.at5)}   ${m.mrr.toFixed(2)}`;
  const nmLine = (name: string, m: NoMatchMetrics) => `  ${name.padEnd(18)}${`${m.pass}/${m.cases}`.padStart(6)} (${Math.round(m.rate * 100)}%)  ${m.falseHits} false hits`;
  const out = [
    `Memory recall over ${s.rows.length} questions (${s.hybrid.paraphrase.cases} asked another way, ${s.hybrid.partial.cases} with some of the line's words, ${s.hybrid.words.cases} in its own words) + ${s.noMatch.hybrid.cases} no-match + ${s.isolation.hybrid.cases} isolation, ${s.model}`,
    "",
    `  ${"".padEnd(18)}   @1   @3   @5    MRR`,
  ];
  for (const part of PARTS) {
    out.push(PART_NAME[part]);
    out.push(line("words alone", s.words[part]), line("words and meaning", s.hybrid[part]));
  }
  out.push("", "By source (words and meaning)");
  for (const [label, key] of [["agent memory", "agent"], ["project notes", "project"], ["wiki pages", "wiki"]] as const) {
    out.push(line(`${label} (${s.bySource[key].hybrid.cases})`, s.bySource[key].hybrid));
  }
  if (s.noMatch.hybrid.cases) {
    out.push("", "Nothing relevant (no-match)");
    out.push(nmLine("words alone", s.noMatch.words), nmLine("words and meaning", s.noMatch.hybrid));
  }
  if (s.isolation.hybrid.cases) {
    out.push("", "Scope isolation (cross-agent & cross-project)");
    out.push(nmLine("words alone", s.isolation.words), nmLine("words and meaning", s.isolation.hybrid));
  }
  const off = s.rows.filter((r) => r.hybrid === null || (r.hybrid > 3) || (r.words !== null && r.hybrid > r.words));
  if (off.length) {
    out.push("", "Not in the first three by words and meaning, or lower than by words");
    const at = (p: number | null) => (p === null ? "—" : `#${p}`);
    for (const r of off) out.push(`  ${r.id} (${r.kind}/${r.source}): words ${at(r.words)}, words and meaning ${at(r.hybrid)}`);
  }
  const badNm = s.noMatch.rows.filter((r) => r.hybrid > 0);
  if (badNm.length) {
    out.push("", "No-match queries that returned false hits by words and meaning");
    for (const r of badNm) out.push(`  ${r.id}: ${r.hybrid} hit(s) (top ${r.topScore?.toFixed(2) ?? "?"}: ${r.topText ?? ""})`);
  }
  const badIso = s.isolation.rows.filter((r) => r.hybrid > 0 || !r.controlFound);
  if (badIso.length) {
    out.push("", "Isolation issues (leaks or missing control match)");
    for (const r of badIso) out.push(`  ${r.id}: ${r.hybrid} leak(s), control=${r.controlFound ? "ok" : "MISS"}`);
  }
  const rateLine = (name: string, m: Rate) => `  ${name.padEnd(18)}${`${m.pass}/${m.cases}`.padStart(6)} (${Math.round(m.rate * 100)}%)`;
  const at = (p: number | null) => (p === null ? "—" : `#${p}`);
  out.push("", "A fact that changed: the current line ahead of the one it outdated");
  for (const [label, k] of [["Asked plainly", "plain"], ["Asked with the old answer in the question", "premise"]] as const) {
    out.push(label, rateLine("words alone", s.stale.words[k]), rateLine("words and meaning", s.stale.hybrid[k]));
  }
  const badStale = s.stale.rows.filter((r) => !currentFirst(r.hybrid));
  if (badStale.length) {
    out.push("", "The outdated line first, or the current one not found, by words and meaning");
    for (const r of badStale) out.push(`  ${r.id} (${r.kind}): current ${at(r.hybrid.now)}, outdated ${at(r.hybrid.was)}`);
  }
  out.push("", "Two notes that read alike (the remember tool's check)");
  out.push(rateLine("different, kept", s.near.apart), rateLine("reworded, noticed", s.near.reworded));
  // Not a fail, but worth seeing: a suggested note this close to a kept one is put to you as an update to it.
  const folded = s.near.rows.filter((r) => r.kind === "apart" && r.band === "fold");
  if (folded.length) out.push(`  ${folded.length} of the ${s.near.apart.cases} different pairs are close enough by meaning to be offered as an update to the other: ${folded.map((r) => `${r.id} ${r.sim}`).join(", ")}`);
  const badNear = s.near.rows.filter((r) => !r.pass);
  if (badNear.length) {
    out.push("", "Different notes refused as a copy, or a rewording that went unnoticed");
    for (const r of badNear) out.push(`  ${r.id} (${r.kind}): ${r.sim ?? "?"} by meaning${r.kind === "apart" ? (r.asked ? "" : ", refused without asking") : ""}`);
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
