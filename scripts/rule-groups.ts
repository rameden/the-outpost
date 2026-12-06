// Prints the rule engine's groups over outposts' memory, with each pair's scores, to read by hand
// for groups that shouldn't be one (rules.service.ts's bars were set this way). Read-only: it reads
// each camp's notes and evidence log and writes nothing, not even vectors.
//
//   npx tsx scripts/rule-groups.ts [outpost folder…] [--notes] [--near]
//
// With no folder: this checkout and every outpost in ~/Outposts. --notes: notes only, no evidence.
// --near: also the pairs just under the bars, to see what they leave apart. The output has the
// memory's own words in it: it's for your terminal, not for a file in the repo.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { outpostsHome } from "../src/config/outpost.ts";
import { campOf } from "../src/config/paths.ts";

const { parseEntry } = await import("../src/services/memory/memfit.service.ts");
const { embedTexts, cosine } = await import("../src/services/memory/embedder.service.ts");
const { norm } = await import("../src/stores/memlog.store.ts");
const E = await import("../src/services/memory/rules.service.ts");

const args = process.argv.slice(2);
const notesOnly = args.includes("--notes"), showNear = args.includes("--near");
const here = resolve(fileURLToPath(import.meta.url), "../..");
const home = outpostsHome();
const folders = args.filter((a) => !a.startsWith("--")).map((a) => resolve(a));
if (!folders.length) {
  folders.push(here);
  if (existsSync(home)) for (const d of readdirSync(home)) if (existsSync(campOf(join(home, d)))) folders.push(join(home, d));
}

const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const jsonl = (f: string) => read(f).split("\n").flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
const dirs = (f: string) => { try { return readdirSync(f); } catch { return []; } };

const totals = { pieces: 0, groups: 0, candidates: 0 };
for (const dir of folders) {
  const camp = campOf(dir);
  const name = (() => { try { return JSON.parse(read(join(camp, "outpost.json"))).name ?? basename(dir); } catch { return basename(dir); } })();
  const how = new Map<string, string>();
  for (const k of jsonl(join(camp, "memory-log.jsonl"))) if (k?.where && k?.text) how.set(`${k.where}|${norm(k.text)}`, k.how);
  const files: [string, string][] = [["about", join(camp, "about-you.md")],
    ...dirs(join(camp, "agents")).map((id): [string, string] => [`agent:${id}`, join(camp, "agents", id, "memory.md")]),
    ...dirs(join(camp, "projects")).map((id): [string, string] => [`project:${id}`, join(camp, "projects", id, "notes.md")])];
  const notes = files.flatMap(([where, f]) => read(f).split("\n").flatMap((l) => {
    const e = parseEntry(l);
    return e?.text ? [{ where, text: e.text, date: e.date, how: how.get(`${where}|${norm(e.text)}`) }] : [];
  }));
  const evidence = notesOnly ? [] : jsonl(join(camp, "rule-evidence.jsonl"));
  const pieces = E.piecesFrom(notes, evidence);
  console.log(`\n=== ${name} (${dir}): ${notes.length} notes, ${pieces.length - notes.length} pieces of evidence`);
  if (pieces.length < 2) continue;

  // Meaning from the embedder itself (the camp's vector store belongs to the outpost: left alone).
  const vs = await embedTexts(pieces.map((p) => p.text));
  if (!vs) console.log("  (no embedder: words alone)");
  const likeness: import("../src/services/memory/rules.service.ts").Likeness = async (texts, at) => {
    if (!vs) return null;
    const out = [];
    for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) { const sim = cosine(vs[a], vs[b]); if (sim >= at) out.push({ a, b, sim }); }
    return out;
  };
  const { pairs } = await E.pairsOf(pieces.map((p) => p.text), likeness, 0.4);
  const groups = E.groupsOf(pieces.length, pairs);
  const pairOf = new Map(pairs.map((p) => [`${p.a}|${p.b}`, p]));
  const fmt = (p?: { meaning?: number; words: number }) => (p ? `m ${p.meaning?.toFixed(2) ?? " -  "} w ${p.words.toFixed(2)}` : "m  -   w  -  ");
  const label = (i: number) => { const p = pieces[i]; return `[${i}] ${p.kind === "note" ? p.where : p.kind}${p.how ? `/${p.how}` : ""} ${p.day}`; };
  totals.pieces += pieces.length; totals.groups += groups.length;
  groups.sort((x, y) => y.length - x.length).forEach((g, n) => {
    const w = E.weigh(g.map((i) => pieces[i]));
    if (w.candidate) totals.candidates++;
    console.log(`\n-- group ${n + 1}: ${g.length} pieces, ${w.days} days${w.sharp ? ", sharp" : ""}${w.candidate ? ", CANDIDATE" : ""}${w.strong ? ", STRONG" : ""} → ${E.placeFor(g.map((i) => pieces[i]))}`);
    for (const i of g) console.log(`   ${label(i)}: ${pieces[i].text.slice(0, 160)}`);
    for (let x = 0; x < g.length; x++) for (let y = x + 1; y < g.length; y++) {
      const [a, b] = g[x] < g[y] ? [g[x], g[y]] : [g[y], g[x]];
      const p = pairOf.get(`${a}|${b}`);
      console.log(`     ${a}–${b}: ${fmt(p)}${p && E.joins(p) ? "  joins" : ""}`);
    }
  });
  if (showNear) {
    const near = pairs.filter((p) => !E.joins(p) && ((p.meaning ?? 0) >= 0.5 || p.words >= 0.4)).sort((x, y) => E.pairScore(y) - E.pairScore(x)).slice(0, 25);
    console.log(`\n-- just under the bars (${near.length}):`);
    for (const p of near) console.log(`   ${fmt(p)}\n     ${label(p.a)}: ${pieces[p.a].text.slice(0, 120)}\n     ${label(p.b)}: ${pieces[p.b].text.slice(0, 120)}`);
  }
}
console.log(`\n${totals.pieces} pieces, ${totals.groups} groups, ${totals.candidates} candidates`);
process.exit(0);
