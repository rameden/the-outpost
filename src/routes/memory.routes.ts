// Memory: what the crew keeps (its graph, why a line is there, keeping and tidying it), the wiki and learning.

import { existsSync, readFileSync } from "node:fs";
import { normalize, resolve } from "node:path";
import { realUnder } from "../utils/paths.js";
import { readJsonl } from "../utils/atomic.js";
import { emit } from "../services/run/events.service.js";
import { fromHere, notFromHere } from "../services/outposts/here.service.js";
import { memoryCare, setMemoryCare, setSemanticRecall } from "../services/outposts/settings.service.js";
import { catchUp, meaningStatus, rebuildVectors } from "../services/memory/meaning.service.js";
import { indexAvailable, indexStats, rebuildIndex } from "../services/memory/searchindex.service.js";
import { MISS_LOG } from "../services/memory/recall.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { CREW, type CrewId } from "../services/crew/crew.service.js";
import { noSuch } from "../services/crew/words.service.js";
import { writeMemory } from "../services/memory/memory.service.js";
import { WIKI_DIR, saveWikiPage, removeWikiPage } from "../services/memory/wiki.service.js";
import { setLearning } from "../services/outposts/settings.service.js";
import { editLine, forgetLine, markShown, proposeMerge, proposeTidy, raiseBreaker, settleProposal, undoChange } from "../services/memory/keeping.service.js";
import { installSkill, withdrawSkill } from "../services/skills/forge.service.js";
import { memoryGraph, memoryWhy } from "../services/memory/memgraph.service.js";
import { archivedNotes, restoreNote } from "../services/memory/notearchive.service.js";
import { logKept, writeAbout } from "../stores/memlog.store.js";
import { placeHealth, ruleHealth } from "../stores/rulehealth.store.js";
import { kindOf, type RulePlace } from "../stores/rules.store.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { isTrue, optionalText, sent, strings, text, whole } from "../utils/body.js";
import { get, notFound, post, type Route } from "./router.js";

// One logged recall search that found nothing (recall.service.ts, MISS_LOG).
export type RecallMiss = { time: string; who: string; query: string; terms: string[]; where: string[]; project: string; run?: string };

// What the memory services throw: an error you can put right, or a place in memory that isn't there, is a 400.
const memoryFault = (e: any) => (e?.fixable || /no such memory/i.test(e?.message) ? 400 : 500);
const noSuchMemory = (e: any) => (/no such memory/i.test(e?.message) ? 400 : 500);

export const memoryRoutes: Route[] = [
  get("/api/wiki", ({ res, url }) => {
    const rel = normalize(url.searchParams.get("path") ?? "");
    // (Where it really is: a symlink in the wiki isn't followed out of it, or to a file that's no page.)
    const abs = rel.endsWith(".md") ? realUnder(resolve(CAMP_ROOT, rel), resolve(CAMP_ROOT, WIKI_DIR)) : null;
    if (!abs?.endsWith(".md")) throw refuse(404, "No such page");
    return send(res, 200, { path: rel, text: readFileSync(abs, "utf8") });
  }),

  // The memory as a map (memgraph.service.ts): every line, what it's like and what it's used with. why: one line's recalls, newest first.
  get("/api/memory/graph", ({ res }) => send(res, 200, memoryGraph())),

  // A rule's health (rulehealth.store.ts): ?id=<rule> for one, ?place=camp|project:<id>|agent:<id> for every rule there.
  get("/api/memory/rule-health", ({ res, url }) => {
    const id = url.searchParams.get("id"), place = url.searchParams.get("place");
    if (id) {
      const health = ruleHealth(id);
      if (!health) throw refuse(404, "No such rule");
      return send(res, 200, health);
    }
    if (place && kindOf(place)) return send(res, 200, { place, rules: placeHealth(place as RulePlace) });
    throw refuse(400, "Ask with ?id=<rule id>, or ?place=<a place rules are kept>.");
  }),

  // The note archive (notearchive.service.ts): ?where=<place> → { where, lines: { text, date?, archived, why }[] }, the newest archived first.
  get("/api/memory/archived", ({ res, url }) => send(res, 200, archivedNotes(String(url.searchParams.get("where") ?? ""))), { fails: memoryFault }),

  get("/api/memory/why", ({ res, url }) => send(res, 200, { history: memoryWhy(String(url.searchParams.get("where") ?? ""), String(url.searchParams.get("line") ?? "")) }), { fails: noSuchMemory }),

  // Recent recall searches that found nothing (recall-misses.jsonl), newest first. Local machine only.
  get("/api/memory/misses", ({ res, url }) => {
    const rawLimit = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50;
    const all = existsSync(MISS_LOG) ? readJsonl<RecallMiss>(MISS_LOG) : [];
    return send(res, 200, { total: all.length, misses: all.slice(-limit).reverse() });
  }, { localOnly: true }),

  // Your own wiki pages: add one ({ create: true, section, title, summary, text }), change one ({ path, summary, text }), or take one away ({ path }).
  post("/api/wiki/save", whole, ({ res, body }) => send(res, 200, { ok: true, page: saveWikiPage(body) }), { fails: fixableOr(500) }),
  post("/api/wiki/remove", { path: text }, ({ res, body }) => send(res, 200, { ok: removeWikiPage(body.path) }), { fails: fixableOr(500) }),

  // { review, every, curator, staleDays, archiveDays, everyDays }: any of them.
  post("/api/learning", whole, ({ res, body }) => {
    const c: Parameters<typeof setLearning>[0] = {};
    for (const k of ["review", "every", "curator", "staleDays", "archiveDays", "everyDays"] as const) if (k in body) c[k] = body[k];
    return send(res, 200, { ok: true, learning: setLearning(c) });
  }),

  // Looking after memory (keeping.service.ts). about: your own edit of the note the whole crew shares.
  // forget: take one line out (rules have their own routes: rules.routes.ts). tidy: draft a merged version, to approve. proposal: your answer to
  // one that's waiting ({ id, action: "approve" | "dismiss", text? }). care: the two switches.
  // meaning: { on }, finding memory by meaning as well as by words (meaning.service.ts).
  post("/api/memory/", notFound, { match: "prefix" }),
  post("/api/memory/about", { text: sent }, ({ res, body }) => {
    if (typeof body.text !== "string" || body.text.length > 20_000) throw refuse(400, "That's too long for a note about you.");
    writeAbout(body.text);
    logKept("about", "Edited by you.", "you");
    emit({ type: "changed", what: "memory" });
    return send(res, 200, { ok: true });
  }, { fails: memoryFault }),
  // { where, text }: an archived note back among its place's notes, with its own date, and out of the archive → { ok, restored }.
  post("/api/memory/restore", { where: text, text }, ({ res, body }) => send(res, 200, restoreNote(body.where, body.text)), { fails: memoryFault }),
  post("/api/memory/forget", { where: text, line: text }, ({ res, body }) => send(res, 200, { ok: forgetLine(body.where, body.line) }), { fails: memoryFault }),
  // { where, line, text }: edit one note's words in place (keeping its date).
  post("/api/memory/edit", { where: text, line: text, text }, ({ res, body }) => send(res, 200, { ok: true, text: editLine(body.where, body.line, body.text) }), { fails: memoryFault }),
  post("/api/memory/tidy", { where: text }, async ({ res, body }) => send(res, 200, { ok: true, proposal: await proposeTidy(body.where) }), { fails: memoryFault }),
  // { where, lines } (2 to 6 lines of one place; or { where, a, b }, two): draft fewer lines in their place, to approve.
  post("/api/memory/merge", { where: text, lines: strings, a: optionalText, b: optionalText }, async ({ res, body }) => {
    const lines = body.lines ?? [body.a, body.b].filter((l): l is string => typeof l === "string");
    return send(res, 200, { ok: true, proposal: await proposeMerge(body.where, lines) });
  }, { fails: memoryFault }),
  // The levels (levels.service.ts): undo an automatic change ({ id }), within its 7 days; raise a kind
  // or source the breaker took down a level ({ key }), so it acts on its own again.
  post("/api/memory/auto/undo", { id: text }, ({ res, body }) => send(res, 200, { ok: true, change: undoChange(body.id, { withdrawSkill }) }), { fails: memoryFault }),
  post("/api/memory/auto/raise", { key: text }, ({ res, body }) => { raiseBreaker(body.key); return send(res, 200, { ok: true }); }, { fails: memoryFault }),
  // { ids }: held changes the page has just drawn in front of you. The 24 hours each waits for your no
  // run from the first time.
  post("/api/memory/shown", { ids: strings }, ({ res, body }) => send(res, 200, { ok: true, begun: markShown(body.ids ?? [], "page") }), { fails: memoryFault }),
  // A rule change takes why (your edit of it) and reason (why you turned it down) too; an archive proposal, note (one note's words, to answer it alone).
  // bulk (true only): answered as one of several at one click ("Keep all", "Dismiss all"), so it doesn't count toward trust.
  post("/api/memory/proposal", { id: text, action: sent, text: optionalText, why: optionalText, reason: optionalText, note: optionalText, bulk: isTrue }, ({ res, body }) =>
    send(res, 200, settleProposal(body.id, body.action === "approve" ? "approve" : "dismiss", body.text, { why: body.why, reason: body.reason, note: body.note, installSkill, bulk: body.bulk })), { fails: memoryFault }),
  post("/api/memory/care", { tidy: sent, suggest: sent, auto: sent, generalFeedback: sent }, ({ res, body }) => { setMemoryCare({ tidy: body.tidy, suggest: body.suggest, auto: body.auto, generalFeedback: body.generalFeedback }); return send(res, 200, { ok: true, memoryCare: memoryCare() }); }, { fails: memoryFault }),

  post("/api/memory/meaning", { on: sent }, ({ res, body }) => {
    setSemanticRecall(body.on !== false);
    if (body.on !== false) void catchUp(); // embeds what has no vector, in its own time (fetching the model first if there's something to embed and it isn't here yet)
    emit({ type: "changed", what: "memory" });
    return send(res, 200, { ok: true, meaning: meaningStatus() });
  }, { fails: memoryFault }),

  // Maintenance: rebuild the local SQLite search index or semantic vectors from disk. Local machine only.
  post("/api/memory/rebuild-index", async ({ req, res }) => {
    if (!fromHere(req)) throw refuse(403, notFromHere());
    if (!indexAvailable()) throw refuse(400, "The search index isn't available on this version of Node.");
    const docs = await rebuildIndex();
    emit({ type: "changed", what: "memory" });
    return send(res, 200, { ok: true, docs, stats: indexStats() });
  }, { fails: memoryFault }),
  post("/api/memory/rebuild-vectors", async ({ req, res }) => {
    if (!fromHere(req)) throw refuse(403, notFromHere());
    if (!indexAvailable()) throw refuse(400, "The search index isn't available on this version of Node.");
    const status = meaningStatus();
    if (!status.on || status.state === "off") throw refuse(400, "Finding memory by meaning is switched off.");
    const embedded = await rebuildVectors();
    emit({ type: "changed", what: "memory" });
    return send(res, 200, { ok: true, embedded, meaning: meaningStatus() });
  }, { fails: memoryFault }),

  // Edit a crew member's memory by hand ({ id, text }).
  post("/api/agent/memory", { id: sent, text: sent }, ({ res, body }) => {
    const id = String(body.id) as CrewId;
    if (!CREW[id]) throw refuse(404, noSuch());
    if (typeof body.text !== "string" || body.text.length > 50_000) throw refuse(400, "Memory must be text under 50,000 characters");
    writeMemory(id, body.text);
    return send(res, 200, { ok: true });
  }),
];
