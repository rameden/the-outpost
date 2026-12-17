// A guard: no sentence in the code says "quest", "crew", "camp" or "expedition" outright. Those are
// the theme pack's words, so they're written with w() / a() (or as a {token} in text that's kept and
// filled when it's shown). A sentence with one baked in reads wrong on the starship, and if it's
// stored, it reads wrong forever. Words inside a ${…} or {…} are fine, and so are comments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const WORD = /\b(quests?|expeditions?|adventurers?|crew|camps?|quest log|mission control)\b/i;

// Whole files that are about the words themselves: the packs, the page's own copy of the Guild's
// words, and the dialog where you write a pack.
const ABOUT_WORDS = new Set(["src/shared/packs.ts", "ui/src/utils/words.ts", "ui/src/components/PackDialog.tsx"]);
// Sentences that mean what they say whatever the pack: file, and the text as the scan sees it.
const ALLOWED = new Set([
  "src/services/reports/briefnews.service.ts: Outpost is a multi-agent harness built on Claude: a planner (the Quartermaster) plans and dispatches a crew of agents (research, writing, coding, revi", // describes the app to a news search
  "src/services/run/events.service.ts: returns to camp", // the default before a pack is known (the Guild's own words)
  "src/services/projects/links.service.ts: the camp folder", // the working folder, to the model
  "src/services/run/reviewer.service.ts: the camp folder",
  "src/routes/router.ts: Missing or wrong camp token", // the x-camp-token header, by name
  "src/routes/crew.routes.ts: The Quartermaster already sends the crew.", // an answer the scan never saw while it sat in src/server.ts; kept word for word by the move to a route table, to be written with w() after it
  "src/services/outposts/ui-files.service.ts: Mission control", // a default; its caller passes word("Hq")
  // The Parts Catalog's parts that say the Guild's words themselves (CrewBar, StatusStack, FindingsDock,
  // CutOff, AskCard). The page draws CrewBar and gives it the pack's own (its label, and each member's line,
  // so "At camp" is never the part's); Drawer takes the pack's words now, as Composer and SendButton do with
  // `words`. The others take them in the catalog before they're wired in, and their lines here go then
  // (notes/parts-catalog-plan.md).
  "ui/src/parts/parts.tsx: At camp",
  "ui/src/parts/parts.tsx: Say it to the crew now: they read it on their next step, without waiting for the expedition to finish",
  "ui/src/parts/parts.tsx: Quests out",
  "ui/src/parts/parts.tsx: the crew",
  "ui/src/parts/parts.tsx: Expedition cut off",
  "ui/src/parts/parts.tsx: The camp was restarted while this was running. It can carry on from what it had done.",
  "ui/src/parts/parts.tsx: Cut off again within minutes of being picked up, so it's left for you. Pick it up when whatever keeps restarting the camp is sorted out.",
  "ui/src/parts/parts.tsx: This connector tool makes changes outside the camp.",
  "ui/src/parts/parts.tsx: It carries on this conversation. Nobody has left camp yet.",
]);

function* files(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* files(p);
    // Tests and what tests share (<name>.fixtures.ts) hold sample data, not words the app says.
    else if (/\.tsx?$/.test(f) && !/\.(test|fixtures)\./.test(f)) yield p;
  }
}

// Each string literal and each run of JSX text with a pack word in it, as "file: text".
function scan(dir: string): string[] {
  const hits: string[] = [];
  for (const path of files(join(ROOT, dir))) {
    const file = relative(ROOT, path).split(sep).join("/");
    if (ABOUT_WORDS.has(file)) continue;
    // Comments blanked out (a "//" inside a string, as in a URL, is kept).
    const src = readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
      .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p) => p + " ".repeat(m.length - p.length));
    const literal = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|(?<![=-])>([^<>{}=;()|&]*[A-Za-z][^<>{}=;()|&]*)</g;
    for (const m of src.matchAll(literal)) {
      const s = m[1] ?? m[2] ?? m[3] ?? m[4];
      const plain = s.replace(/\$\{[^}]*\}/g, " ").replace(/\{[^}]*\}/g, " ").replace(/camp\/[\w./-]*/g, " ");
      if (!/\s/.test(plain.trim())) continue; // one word: an id, a key, a class
      if (/^[\w\s-]+$/.test(plain) && /-/.test(plain)) continue; // class names
      if (/[;=]|=>|\?\.|\)\s*\{/.test(plain)) continue; // code
      if (WORD.test(plain)) hits.push(`${file}: ${plain.replace(/\s+/g, " ").trim().slice(0, 150)}`);
    }
  }
  return hits;
}

test("no sentence in the code bakes in a theme pack's word", () => {
  const found = [...scan("src"), ...scan("ui/src")].filter((h) => !ALLOWED.has(h));
  assert.deepEqual(found, [], "Write these with w() / a() from words.ts, or as a {token} in text that's kept (shown() fills it on the page)");
});

test("every allow-list entry is still found (so it can be dropped when it goes)", () => {
  const all = [...scan("src"), ...scan("ui/src")];
  for (const allowed of ALLOWED) assert.ok(all.includes(allowed), `stale allow-list entry: ${allowed}`);
});
