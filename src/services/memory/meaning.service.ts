// Meaning: the second way memory is found. Words (memfit.service.ts, searchindex.service.ts) find
// what shares the request's words; this finds what means the same in other words, so "the login
// broke" reaches a note about "auth token expiry".
//
// Nothing changes about where memory lives. The files stay the record (each agent's memory.md, the
// project notes, the note about you, the wiki, the conversations and sessions), and the search
// index stays the list of their pieces. This adds one number-list per piece (a vector, from the
// small model in embedder.service.ts, on this machine), kept in camp/vectors.bin under a hash of
// the piece's text (vectors.store.ts). catchUp() brings the vectors in step with the index: only
// texts that have none are embedded, so after the first time it's the handful that changed.
//
// It's used in four places, and in each the words are still asked first:
//   - a prompt's memory (fitMemory): the lines that bear on the request, by words and by meaning,
//     blended by place (fuseRanks). The agent run calls prepareMeaning(task) before it builds the
//     prompt, since fitting is not something that can wait: what's ready by then is used.
//   - the recall tool (recall.service.ts): the same blend over everything an agent may look through.
//   - a tidy (keeping.service.ts): the lines that say nearly the same are pointed out to the model.
//   - the Constellation (memgraph.service.ts): two lines are also joined when they mean the same.
//
// Everything here answers "nothing" rather than failing: switched off in Settings, no search index
// (an older Node), the model not fetched yet or not loadable. The callers then go by words alone,
// exactly as before any of this.
//
// The thresholds were set against a real camp's memory (66 lines in 11 places, 29 wiki stretches,
// 200 runs, 348 sessions: 970 pieces), and each says beside it what was seen there.

import { cosine, embedTexts, embedderEpoch, embedderResting, embedderState, modelFetched, modelsDir, MODEL, MODEL_BYTES, MODEL_KEY } from "./embedder.service.js";
import { parseEntry, type Meaning } from "./memfit.service.js";
import { indexAvailable, indexBuilding, indexBuilt, indexStamp, meantDocs, turnParts, type Doc, type Scope } from "./searchindex.service.js";
import { semanticRecall } from "../outposts/settings.service.js";
import { dropVectors, keepOnly, putVectors, vectorKey, vectorStats, vectors } from "../../stores/vectors.store.js";

const PIECE = 1200;       // characters of a piece that are embedded: about what the model reads (256 tokens)
const CHUNK = 900, CHUNKS = 4; // a long request is read in up to this many stretches, and a line is as close as its closest
const FIT_WAIT = 250;     // how long a prompt waits for its request to be embedded (it's a few milliseconds once the model is loaded)

// On: switched on in Settings (it is unless turned off), a search index to list the pieces, and an
// embedder that isn't barred. Not while the model is resting after a failure (offline, not
// installed): there'd be nothing to put texts through, so listing and hashing every piece of the
// camp on each prompt would be for nothing. It's tried again once the pause is over (embedder.service.ts).
export const semanticOn = (): boolean => {
  try { return semanticRecall() && embedderState().state !== "off" && !embedderResting() && indexAvailable(); } catch { return false; }
};

// What of a piece is embedded. A memory line without its date and pin (so pinning a line, or the
// same line in two places, is one vector); a run as what was asked and how the answer began.
export function meantText(d: Pick<Doc, "kind" | "text" | "extra">): string {
  if (d.kind === "memory") return parseEntry(d.extra)?.text ?? d.text;
  if (d.kind === "turn") { const { task, reply } = turnParts(d); return `${task.slice(0, PIECE / 3)}\n${reply.slice(0, (PIECE * 2) / 3)}`.trim(); }
  return d.text.slice(0, PIECE);
}

const store = () => vectors(MODEL_KEY, MODEL.dims);
const sleep = (ms: number) => new Promise<null>((done) => { const t = setTimeout(() => done(null), ms); t.unref?.(); });

// ---------- The request ----------
// A request's vectors, kept for a while: a run fits several memories to the same request, and a recall often follows.
let cacheEpoch = -1;
const asked = new Map<string, Float32Array[]>();
const ASKED_MOST = 64;
// Ephemeral vectors for transient probes (likenessTo, pairsByMeaning): kept in RAM only so probe
// texts never pollute camp/vectors.bin or force a full-file rewrite at the next catchUp().
const ephemeral = new Map<string, Float32Array>();
const EPHEMERAL_MOST = 512;
const SCOPED_MOST = 8;
const scopedCache = new Map<string, { doc: Doc; vector: Float32Array }[]>();

function syncCaches() {
  const e = embedderEpoch();
  if (e !== cacheEpoch) {
    cacheEpoch = e;
    asked.clear();
    ephemeral.clear();
    scopedCache.clear();
  }
}
function ephemeralOf(text: string): Float32Array | undefined {
  syncCaches();
  const key = vectorKey(text);
  const v = ephemeral.get(key);
  if (!v) return undefined;
  ephemeral.delete(key);
  ephemeral.set(key, v);
  return v;
}
function rememberEphemeral(text: string, vector: Float32Array) {
  syncCaches();
  const key = vectorKey(text);
  ephemeral.delete(key);
  ephemeral.set(key, vector);
  while (ephemeral.size > EPHEMERAL_MOST) ephemeral.delete(ephemeral.keys().next().value!);
}

function chunks(text: string): string[] {
  const t = text.trim();
  const out: string[] = [];
  for (let at = 0; at < t.length && out.length < CHUNKS; at += CHUNK) out.push(t.slice(at, at + CHUNK));
  return out;
}
// The vectors of a request, or null when they can't be had within `wait` ms (embedding carries on, for next time).
export async function queryVectors(text: string, wait = FIT_WAIT): Promise<Float32Array[] | null> {
  syncCaches();
  const key = text.trim();
  if (!key || !semanticOn()) return null;
  const had = asked.get(key);
  if (had) return had;
  const epoch = cacheEpoch;
  const made = embedTexts(chunks(key)).then((v) => {
    if (!v?.length) return null;
    if (embedderEpoch() === epoch) {
      asked.set(key, v);
      while (asked.size > ASKED_MOST) asked.delete(asked.keys().next().value!);
    }
    return v;
  });
  return Promise.race([made, sleep(wait)]);
}
const closest = (q: Float32Array[], v: Float32Array) => { let best = -1; for (const c of q) { const s = cosine(c, v); if (s > best) best = s; } return best; };

// ---------- Keeping the vectors in step ----------
const PERSIST_BATCH = 256; // batch vector appends instead of flushing every 32-text inference chunk
let catching: Promise<number> | undefined;
const caught = new Map<string, string>(); // by camp folder: what the index and the vectors were when they were last in step
const stampNow = () => `${indexStamp()}\n${store().count}`;
// Embed every piece of this camp that has no vector yet. How many were embedded. One at a time;
// never throws. While no file of the camp has changed since the last time, it does nothing at all.
export function catchUp(): Promise<number> {
  if (catching) return catching;
  const camp = process.cwd();
  try { if (!semanticOn() || caught.get(camp) === stampNow()) return Promise.resolve(0); }
  catch {
    if (!indexBuilding()) return Promise.resolve(0);
    // The index is still being built, and it's what says which pieces there are: once it's there.
    catching = indexBuilt().then((built) => { catching = undefined; return built && process.cwd() === camp ? catchUp() : 0; });
    return catching;
  }
  catching = (async () => {
    syncCaches();
    const epoch = cacheEpoch;
    const stamp = indexStamp();
    const texts = [...new Set(meantDocs().map(meantText).filter((t) => t.trim()))];
    // What was forgotten or changed since leaves a vector no piece has: dropped now, while the list is at hand.
    keepOnly(MODEL_KEY, MODEL.dims, texts);
    const have = store();
    const pending: { text: string; vector: Float32Array }[] = [];
    const toEmbed: string[] = [];
    const flush = () => {
      if (!pending.length || process.cwd() !== camp || embedderEpoch() !== epoch) return;
      putVectors(MODEL_KEY, MODEL.dims, pending.splice(0, pending.length));
    };
    for (const t of texts) {
      if (have.has(t)) continue;
      const cached = ephemeralOf(t);
      if (cached) pending.push({ text: t, vector: cached });
      else toEmbed.push(t);
    }
    // (Shortest first: texts of a length go through the model together, with less padding between them.)
    toEmbed.sort((a, b) => a.length - b.length);
    let done = pending.length;
    try {
      for (let i = 0; i < toEmbed.length; i += 32) {
        const part = toEmbed.slice(i, i + 32);
        const got = await embedTexts(part);
        if (!got || process.cwd() !== camp || embedderEpoch() !== epoch) return done; // no model to be had (or the camp changed under a test): what's done is kept
        for (let n = 0; n < part.length; n++) pending.push({ text: part[n], vector: got[n] });
        done += part.length;
        if (pending.length >= PERSIST_BATCH) flush();
      }
    } finally {
      flush();
    }
    if (process.cwd() === camp && embedderEpoch() === epoch) caught.set(camp, `${stamp}\n${store().count}`);
    return done;
  })().catch(() => 0).finally(() => { catching = undefined; });
  return catching;
}

// A request's vectors with the camp's own in step, as far as both can be had within `wait` ms.
export async function meaningOf(text: string, wait = FIT_WAIT): Promise<Float32Array[] | null> {
  const [q] = await Promise.all([queryVectors(text, wait), Promise.race([catchUp(), sleep(wait)])]);
  return q;
}

// Before a prompt is built for a request: have the request's meaning ready, and the vectors in
// step, if that can be done within `wait` ms. What isn't ready by then is simply not used this time.
export async function prepareMeaning(task: string, wait = FIT_WAIT): Promise<void> {
  try {
    if (!task.trim() || !semanticOn()) return;
    await meaningOf(task, wait);
  } catch { /* by words alone, then */ }
}

// How close a line is to this request, for fitMemory and bearing: there only when the request's
// meaning is ready (prepareMeaning). A line with no vector yet has no answer, and goes by its words.
export function meaningFor(task: string): Meaning | undefined {
  try {
    syncCaches();
    if (!semanticOn()) return undefined;
    const q = asked.get(task.trim());
    if (!q) return undefined;
    const have = store();
    return (line) => { const v = have.of(line); return v ? closest(q, v) : undefined; };
  } catch { return undefined; }
}

// ---------- Recall ----------
// How close a piece must be to a search to count by meaning. By meaning everything is a little
// like everything, so there are two bars. RECALL_AT: close enough to count beside a match by
// words, and for a memory line to be found by meaning alone (a line is one sentence, which is what
// the model compares best: the right line for a paraphrase came in at 0.34 to 0.45 on a real camp,
// and unrelated ones under 0.3). RECALL_ALONE: what a longer piece (a page, an answer, a session)
// needs when no word of the query is in it; between the two they were mostly the same subject and
// not the answer. Only the closest few are offered: a search should come back with matches.
export const RECALL_AT = 0.35, RECALL_ALONE = 0.45;
const RECALL_MOST = 8;
// The pieces within a scope that are closest to a request, the closest first.
export function nearestDocs(q: Float32Array[], scope: Scope, most = RECALL_MOST * 4): { doc: Doc; sim: number }[] {
  const out: { doc: Doc; sim: number }[] = [];
  for (const { doc, vector } of scoped(scope)) {
    const sim = closest(q, vector);
    if (sim >= RECALL_AT) out.push({ doc, sim });
  }
  return out.sort((a, b) => b.sim - a.sim || b.doc.id - a.doc.id).slice(0, most);
}
// A scope's pieces with their vectors, kept from one search to the next while nothing has changed
// (an agent often searches a few times in a row, and parallel agents use different scopes): reading
// the pieces is most of what a search by meaning costs.
function scoped(scope: Scope): { doc: Doc; vector: Float32Array }[] {
  syncCaches();
  const key = `${process.cwd()}\n${JSON.stringify(scope)}\n${stampNow()}`;
  const hit = scopedCache.get(key);
  if (hit) {
    scopedCache.delete(key);
    scopedCache.set(key, hit);
    return hit;
  }
  const have = store();
  const list = meantDocs(scope).flatMap((doc) => { const vector = have.of(meantText(doc)); return vector ? [{ doc, vector }] : []; });
  scopedCache.set(key, list);
  while (scopedCache.size > SCOPED_MOST) scopedCache.delete(scopedCache.keys().next().value!);
  return list;
}
export const recallMost = RECALL_MOST;

// ---------- One line against another ----------
// Two notes say nearly the same from here up (for a tidy), and are on one subject from here up (for the map).
// On a real camp's 66 lines: every pair from 0.72 up was one a person would merge or weigh merging
// (the same rule kept twice, in two wordings); from 0.6 up, 22 pairs, nearly all one subject (five
// notes on signing commits, four on one repository), where shared words at 0.3 joined 13.
export const SAME_AT = 0.72, AKIN_AT = 0.6;

// Look up vectors from the persistent store first, then the in-memory ephemeral LRU, embedding only
// what's missing and keeping newly embedded vectors in memory so transient probes never touch vectors.bin.
async function resolveVectors(texts: string[]): Promise<(Float32Array | undefined)[]> {
  syncCaches();
  const epoch = cacheEpoch;
  const have = store();
  const lookup = (t: string): Float32Array | undefined => {
    if (!t.trim()) return undefined;
    return have.of(t) ?? ephemeralOf(t);
  };
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const t of texts) {
    if (!t.trim()) continue;
    const k = vectorKey(t);
    if (seen.has(k) || lookup(t)) continue;
    seen.add(k);
    missing.push(t);
  }
  if (missing.length) {
    const got = await embedTexts(missing);
    if (got && embedderEpoch() === epoch) {
      for (let n = 0; n < missing.length; n++) rememberEphemeral(missing[n], got[n]);
    }
  }
  return texts.map(lookup);
}

// The pairs among these texts that are at least this close, the closest first. Texts with no
// vector yet are embedded first when the model's there (kept in memory only); without it, no pairs.
export async function pairsByMeaning(texts: string[], at = SAME_AT): Promise<{ a: number; b: number; sim: number }[]> {
  try {
    if (!semanticOn() || texts.length < 2) return [];
    const vs = await resolveVectors(texts);
    const out: { a: number; b: number; sim: number }[] = [];
    for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) {
      if (!vs[a] || !vs[b]) continue;
      const sim = cosine(vs[a]!, vs[b]!);
      if (sim >= at) out.push({ a, b, sim });
    }
    return out.sort((x, y) => y.sim - x.sim);
  } catch { return []; }
}

// How close one text is to each of some others by meaning (a cosine, 0 to 1), embedding any that
// have no vector yet (in memory only, never persisted to vectors.bin). undefined for one that can't
// be had; all undefined when meaning is off.
// For the keep-time checks (keeping.service.ts: is a suggestion a note already kept, or close enough to fold in?).
// On a real camp's memory, the same lesson reworded scored 0.59 to 0.70 and unrelated lines in one file 0.52 or below.
export async function likenessTo(text: string, others: string[]): Promise<(number | undefined)[]> {
  try {
    if (!semanticOn() || !text.trim() || !others.length) return others.map(() => undefined);
    const [v, ...us] = await resolveVectors([text, ...others]);
    return us.map((u) => (v && u ? cosine(v, u) : undefined));
  } catch { return others.map(() => undefined); }
}

// A text's vector as it's kept now, for whoever compares many at once (the map). Undefined when meaning is off.
export function vectorOf(): ((text: string) => Float32Array | undefined) | undefined {
  try {
    if (!semanticOn()) return undefined;
    const have = store();
    return have.count ? have.of : undefined;
  } catch { return undefined; }
}

// ---------- For Settings ----------
export type MeaningStatus = {
  on: boolean;                 // the switch
  state: "ready" | "loading" | "fetching" | "idle" | "missing" | "failed" | "off" | "unavailable"; // unavailable: no search index here to list the pieces
  reason?: string;             // why it failed, when it did
  model: string; megabytes: number; fetched: boolean; kept: string; // the model, its size, whether it's on this machine, and where
  vectors: number; bytes: number; // what's embedded so far in this outpost, and the file's size
};
export function meaningStatus(): MeaningStatus {
  const on = semanticRecall();
  const e = embedderState();
  let kept = { count: 0, bytes: 0 };
  try { kept = vectorStats(MODEL_KEY, MODEL.dims); } catch { /* none yet */ }
  return {
    on, state: !indexAvailable() ? "unavailable" : e.state, ...(e.reason ? { reason: e.reason } : {}),
    model: MODEL.id.split("/").pop()!, megabytes: Math.round(MODEL_BYTES / 1e6), fetched: modelFetched(), kept: modelsDir(),
    vectors: kept.count, bytes: kept.bytes,
  };
}

// Throw this outpost's vectors away and make them again from its files. How many were embedded.
export async function rebuildVectors(): Promise<number> {
  dropVectors();
  caught.delete(process.cwd());
  asked.clear();
  ephemeral.clear();
  scopedCache.clear();
  return catchUp();
}
