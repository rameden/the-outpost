// Memory: what the crew keeps (its graph, why a line is there, keeping and tidying it), the wiki and learning.

import { readFileSync, existsSync } from "node:fs";
import { normalize, resolve, sep } from "node:path";
import { emit } from "../services/run/events.service.js";
import { memoryCare, setMemoryCare } from "../services/outposts/settings.service.js";
import { CAMP_ROOT } from "../tools/tools.tool.js";
import { CREW, type CrewId } from "../services/crew/crew.service.js";
import { noSuch } from "../services/crew/words.service.js";
import { writeMemory } from "../services/memory/memory.service.js";
import { WIKI_DIR, saveWikiPage, removeWikiPage } from "../services/memory/wiki.service.js";
import { setLearning } from "../services/outposts/settings.service.js";
import { forgetLine, pinLine, proposeMerge, proposeTidy, settleProposal } from "../services/memory/keeping.service.js";
import { memoryGraph, memoryWhy } from "../services/memory/memgraph.service.js";
import { logKept, writeAbout } from "../stores/memlog.store.js";
import { send } from "../utils/http.js";
import { get, post, type Handler, type Route } from "./router.js";

// Your own wiki pages: add one ({ create: true, section, title, summary, text }), change one ({ path, summary, text }), or take one away ({ path }).
const wikiSave: Handler = ({ res, url, body }) => {
  try { return send(res, 200, url.pathname === "/api/wiki/save" ? { ok: true, page: saveWikiPage(body) } : { ok: removeWikiPage(String(body.path ?? "")) }); }
  catch (e: any) { return send(res, e.fixable ? 400 : 500, { error: e.message }); }
};

// Looking after memory (keeping.service.ts). about: your own edit of the note the whole crew shares.
// forget: take one line out. tidy: draft a merged version, to approve. proposal: your answer to
// one that's waiting ({ id, action: "approve" | "dismiss", text? }). care: the two switches.
const memory: Handler = async ({ res, url, body }) => {
  try {
    if (url.pathname === "/api/memory/about") {
      if (typeof body.text !== "string" || body.text.length > 20_000) return send(res, 400, { error: "That's too long for a note about you." });
      writeAbout(body.text);
      logKept("about", "Edited by you.", "you");
      emit({ type: "changed", what: "memory" });
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/memory/forget") return send(res, 200, { ok: forgetLine(String(body.where ?? ""), String(body.line ?? "")) });
    // { where, line, on }: keep this line in every prompt (or stop keeping it there).
    if (url.pathname === "/api/memory/pin") return send(res, 200, { ok: pinLine(String(body.where ?? ""), String(body.line ?? ""), body.on !== false) });
    if (url.pathname === "/api/memory/tidy") return send(res, 200, { ok: true, proposal: await proposeTidy(String(body.where ?? "")) });
    // { where, a, b }: draft one line in place of two of the same place, to approve.
    if (url.pathname === "/api/memory/merge") return send(res, 200, { ok: true, proposal: await proposeMerge(String(body.where ?? ""), String(body.a ?? ""), String(body.b ?? "")) });
    if (url.pathname === "/api/memory/proposal") return send(res, 200, settleProposal(String(body.id ?? ""), body.action === "approve" ? "approve" : "dismiss", typeof body.text === "string" ? body.text : undefined));
    if (url.pathname === "/api/memory/care") { setMemoryCare({ tidy: body.tidy, suggest: body.suggest }); return send(res, 200, { ok: true, memoryCare: memoryCare() }); }
  } catch (e: any) { return send(res, e.fixable || /no such memory/i.test(e.message) ? 400 : 500, { error: e.message }); }
  return send(res, 404, { error: "Not found" });
};

export const memoryRoutes: Route[] = [
  get("/api/wiki", ({ res, url }) => {
    const rel = normalize(url.searchParams.get("path") ?? "");
    const abs = resolve(CAMP_ROOT, rel);
    const wikiRoot = resolve(CAMP_ROOT, WIKI_DIR) + sep;
    if (!abs.startsWith(wikiRoot) || !abs.endsWith(".md") || !existsSync(abs)) return send(res, 404, { error: "No such page" });
    return send(res, 200, { path: rel, text: readFileSync(abs, "utf8") });
  }),

  // The memory as a map (memgraph.service.ts): every line, what it's like and what it's used with. why: one line's recalls, newest first.
  get("/api/memory/graph", ({ res }) => send(res, 200, memoryGraph())),

  get("/api/memory/why", ({ res, url }) => {
    try { return send(res, 200, { history: memoryWhy(String(url.searchParams.get("where") ?? ""), String(url.searchParams.get("line") ?? "")) }); }
    catch (e: any) { return send(res, /no such memory/i.test(e.message) ? 400 : 500, { error: e.message }); }
  }),

  post("/api/wiki/save", wikiSave),
  post("/api/wiki/remove", wikiSave),

  // { review, every, curator, staleDays, archiveDays, everyDays }: any of them.
  post("/api/learning", ({ res, body }) => {
    const c: Parameters<typeof setLearning>[0] = {};
    for (const k of ["review", "every", "curator", "staleDays", "archiveDays", "everyDays"] as const) if (k in body) c[k] = body[k];
    return send(res, 200, { ok: true, learning: setLearning(c) });
  }),

  post("/api/memory/", memory, { match: "prefix" }),
  post("/api/memory/about", memory),
  post("/api/memory/forget", memory),
  post("/api/memory/pin", memory),
  post("/api/memory/tidy", memory),
  post("/api/memory/merge", memory),
  post("/api/memory/proposal", memory),
  post("/api/memory/care", memory),

  // Edit a crew member's memory by hand ({ id, text }).
  post("/api/agent/memory", ({ res, body }) => {
    const id = String(body.id) as CrewId;
    if (!CREW[id]) return send(res, 404, { error: noSuch() });
    if (typeof body.text !== "string" || body.text.length > 50_000) return send(res, 400, { error: "Memory must be text under 50,000 characters" });
    writeMemory(id, body.text);
    return send(res, 200, { ok: true });
  }),
];
