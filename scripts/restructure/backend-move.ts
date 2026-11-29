// Moves the backend out of one flat src/ (and one flat tests/) into role folders, and rewrites
// every path that pointed at a file it moved. Where each file goes is in backend-map.json, beside
// this script; nothing is decided here.
//
//   npx tsx scripts/restructure/backend-move.ts --dry-run     what it would do, touching nothing
//   npx tsx scripts/restructure/backend-move.ts               do it (git mv, then the rewrites)
//   … --list      also print every rewrite, one per line
//   … --report    also print who imports what (to check the map against: layers, the page's imports)
//
// What it rewrites, all found by parsing each file with the TypeScript compiler (never by regex):
//   - import and export specifiers, `import type`, dynamic import("…"), import("…") in a type,
//     require("…"), import.meta.resolve("…") and mock calls (mock.module, vi.mock…);
//   - new URL("…", import.meta.url), and join/resolve(import.meta.dirname, "..", …): a path worked
//     out from where the file sits, in a file that moves or pointing at one that does.
// And, found as text: `src/<file>.ts` and `tests/<file>.test.ts` written out in comments, docs and
// strings, plus the few whole-line edits the map lists (the test script, CLAUDE.md).
//
// It stops, having changed nothing, when: a file sits flat in src/ or tests/ that the map doesn't
// place; the map names a file that isn't there (and isn't already at its new address); two files
// would land on one path; or the tree has uncommitted changes in the folders it rewrites.
// A file already in a subfolder is left where it is, with its imports brought up to date.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { API } from "typescript/unstable/sync";
import { SyntaxKind, type Node } from "typescript/unstable/ast";

const ROOT = resolve(import.meta.dirname, "..", "..");
const MAP_FILE = resolve(import.meta.dirname, "backend-map.json");
const DRY = process.argv.includes("--dry-run");
const LIST = process.argv.includes("--list");
const REPORT = process.argv.includes("--report");
const FORCE = process.argv.includes("--force");

// ---------------------------------------------------------------------------------------------
// The map

interface BackendMap {
  src: {
    stay: string[];
    config: string[]; shared: string[]; utils: string[];
    stores: string[]; providers: string[]; tools: string[];
    /** Area folder → the modules in it. "" is services/ itself. */
    services: Record<string, string[]>;
  };
  tests: {
    /** tests/<name>.test.ts goes beside the module <name>, taking its suffix. */
    beside: string[];
    integration: string[];
    server: string[];
    /** A test placed by hand, where its name alone doesn't say which module it tests: name → new path. */
    place: Record<string, string>;
    /** Tests that may not exist yet (other branches add them): placed if there, no error if not. */
    optional: { integration: string[]; server: string[] };
    /** A flat test nothing above names, whose name starts with one of these, goes to tests/server/. */
    serverPrefixes: string[];
  };
  /** Files where a moved file's path inside a string is rewritten too. Anywhere else such a string is
   *  left as it is and listed: most are sample text in a test, not a path anything opens. */
  rewriteStringsIn: string[];
  /** Files whose own use of import.meta has been read and holds after the move. */
  reviewedMetaUses: string[];
  /** Whole lines replaced: the first line of `file` starting with `startsWith` becomes `line`. */
  lineEdits: { file: string; startsWith: string; line: string }[];
  /** Text replaced in a file: `find` must be there exactly once (or `replace` already is). */
  textEdits: { file: string; find: string; replace: string; optional?: boolean }[];
}

const map = JSON.parse(readFileSync(MAP_FILE, "utf8")) as BackendMap;
const SUFFIX = { stores: ".store", providers: ".provider", tools: ".tool", services: ".service" } as const;

function die(title: string, lines: string[] = []): never {
  console.error(`\n✖ ${title}`);
  for (const l of lines) console.error(`    ${l}`);
  console.error("\nNothing was changed.");
  process.exit(1);
}

const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// ---------------------------------------------------------------------------------------------
// What's in the repository

const tracked = new Set(git("ls-files", "-z").split("\0").filter(Boolean));
const dirs = new Set<string>(["."]);
for (const f of tracked) for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) dirs.add(d);
const flat = (dir: string) => [...tracked].filter((f) => posix.dirname(f) === dir).sort();

// ---------------------------------------------------------------------------------------------
// The plan: old path → new path

const moves = new Map<string, string>();
const already: string[] = [];
const problems: string[] = [];

function plan(from: string, to: string, optional = false): void {
  if (!tracked.has(from)) {
    if (tracked.has(to)) already.push(`${from} → ${to}`);
    else if (!optional) problems.push(`the map names ${from}, which isn't there`);
    return;
  }
  if (moves.has(from)) problems.push(`the map places ${from} twice`);
  moves.set(from, to);
}

const stay = new Set(map.src.stay.map((n) => `src/${n}.ts`));
for (const f of stay) if (!tracked.has(f)) problems.push(`the map says ${f} stays, and it isn't there`);
for (const kind of ["config", "shared", "utils"] as const) for (const n of map.src[kind]) plan(`src/${n}.ts`, `src/${kind}/${n}.ts`);
for (const kind of ["stores", "providers", "tools"] as const) for (const n of map.src[kind]) plan(`src/${n}.ts`, `src/${kind}/${n}${SUFFIX[kind]}.ts`);
for (const [area, names] of Object.entries(map.src.services)) {
  for (const n of names) plan(`src/${n}.ts`, posix.join("src/services", area, `${n}.service.ts`));
}

/** Every module by the name it had when src/ was flat: the ones this run moves, and the ones already in a folder. */
function moduleHomes(): Map<string, string[]> {
  const homes = new Map<string, string[]>();
  const add = (name: string, path: string) => homes.set(name, [...(homes.get(name) ?? []), path]);
  for (const [from, to] of moves) if (from.startsWith("src/")) add(posix.basename(from, ".ts"), to);
  for (const f of tracked) {
    if (!f.startsWith("src/") || posix.dirname(f) === "src" || !f.endsWith(".ts") || f.endsWith(".test.ts")) continue;
    add(posix.basename(f, ".ts").replace(/\.(service|store|provider|tool)$/, ""), f);
  }
  return homes;
}
const homes = moduleHomes();

function beside(test: string, name: string, optional = false): void {
  const at = homes.get(name) ?? [];
  if (at.length !== 1) { if (!optional) problems.push(`${test} is to sit beside "${name}", which is ${at.length ? `more than one module: ${at.join(", ")}` : "no module"}`); return; }
  plan(test, at[0].replace(/\.ts$/, ".test.ts"), optional);
}
for (const n of map.tests.beside) beside(`tests/${n}.test.ts`, n);
for (const [n, to] of Object.entries(map.tests.place)) plan(`tests/${n}.test.ts`, to);
for (const n of map.tests.integration) plan(`tests/${n}.test.ts`, `tests/integration/${n}.test.ts`);
for (const n of map.tests.server) plan(`tests/${n}.test.ts`, `tests/server/${n}.test.ts`);
for (const n of map.tests.optional.integration) plan(`tests/${n}.test.ts`, `tests/integration/${n}.test.ts`, true);
for (const n of map.tests.optional.server) plan(`tests/${n}.test.ts`, `tests/server/${n}.test.ts`, true);

// Whatever is still flat and unplaced: a rule places it, or it's an error.
const ruled: string[] = [];
for (const f of flat("src")) {
  if (stay.has(f) || moves.has(f)) continue;
  problems.push(`${f} is flat in src/ and the map doesn't place it`);
}
for (const f of flat("tests")) {
  if (moves.has(f)) continue;
  const name = posix.basename(f).replace(/\.test\.ts$/, "");
  if (!f.endsWith(".test.ts")) { problems.push(`${f} is flat in tests/ and isn't a test: the map doesn't place it`); continue; }
  if (map.tests.serverPrefixes.some((p) => name.startsWith(p))) { plan(f, `tests/server/${name}.test.ts`); ruled.push(`${f} (starts with one of: ${map.tests.serverPrefixes.join(", ")})`); continue; }
  // Named after exactly one module that already lives in a folder (src/utils/x.ts, src/config/paths.ts,
  // src/providers/models.provider.ts): it goes beside it. A module this run moves is never guessed at.
  const settled = (homes.get(name) ?? []).filter((p) => tracked.has(p));
  if (settled.length === 1 && (homes.get(name) ?? []).length === 1) { plan(f, settled[0].replace(/\.ts$/, ".test.ts")); ruled.push(`${f} (named after ${settled[0]})`); continue; }
  problems.push(`${f} is flat in tests/ and the map doesn't place it`);
}

const landing = new Map<string, string>();
for (const [from, to] of moves) {
  if (landing.has(to)) problems.push(`${from} and ${landing.get(to)} would both land on ${to}`);
  else if (tracked.has(to) && !moves.has(to)) problems.push(`${from} would land on ${to}, which is already there`);
  landing.set(to, from);
}
if (problems.length) die("The map and the tree don't agree:", problems);

const moved = (path: string) => moves.get(path) ?? path;

// ---------------------------------------------------------------------------------------------
// Reading every source file

interface Edit { start: number; end: number; text: string; kind: string; was: string }
interface FileWork { path: string; text: string; edits: Edit[] }
const works = new Map<string, FileWork>();
const review: string[] = [];        // things a person should look at
const kept: string[] = [];          // strings that name a moved file and were left as they are
const imports: { from: string; to: string; typeOnly: boolean }[] = [];
const counts: Record<string, number> = {};
const count = (kind: string) => { counts[kind] = (counts[kind] ?? 0) + 1; };

const CODE = /\.(ts|tsx|mts|cts)$/;
const RESOLVE_FROM = new Set(["require", "resolve", "module", "mock", "doMock", "unmock", "importActual", "importOriginal"]);

/** The tracked file a relative path means, trying the endings TypeScript would. */
function resolveFile(base: string): string | undefined {
  const tries = [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), base.replace(/\.jsx$/, ".tsx"), base.replace(/\.mjs$/, ".mts"), `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  return tries.find((t) => tracked.has(t));
}

/** `from`'s way of writing a path to `to`, keeping how the old one was written (its ending, its "./"). */
function relativeSpec(fromFile: string, toFile: string, old: string, oldTarget: string): string {
  let rel = posix.relative(posix.dirname(fromFile), toFile) || ".";
  const oldExt = posix.extname(old), targetExt = posix.extname(oldTarget);
  if (posix.basename(oldTarget).startsWith(posix.basename(old) + ".")) rel = rel.slice(0, -targetExt.length);       // written with no ending
  else if (oldExt && oldExt !== targetExt) rel = rel.slice(0, -targetExt.length) + oldExt;                            // "./x.js" for x.ts
  return rel.startsWith(".") ? rel : `./${rel}`;
}

function skipTrivia(text: string, pos: number): number {
  for (;;) {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
    if (text.startsWith("//", pos)) { const nl = text.indexOf("\n", pos); pos = nl < 0 ? text.length : nl; }
    else if (text.startsWith("/*", pos)) { const close = text.indexOf("*/", pos); pos = close < 0 ? text.length : close + 2; }
    else return pos;
  }
}

type Any = Node & Record<string, any>;
const isString = (n: Any | undefined): n is Any => !!n && (n.kind === SyntaxKind.StringLiteral || n.kind === SyntaxKind.NoSubstitutionTemplateLiteral);
const isImportMeta = (n: Any | undefined, prop: string) =>
  !!n && n.kind === SyntaxKind.PropertyAccessExpression && n.name?.text === prop && n.expression?.kind === SyntaxKind.MetaProperty;
const calleeName = (call: Any): string | undefined =>
  call.expression?.kind === SyntaxKind.Identifier ? call.expression.text : call.expression?.kind === SyntaxKind.PropertyAccessExpression ? call.expression.name?.text : undefined;
/** `import.meta.dirname`, `__dirname`, or dirname(fileURLToPath(import.meta.url)): the folder this file is in. */
function isOwnDir(n: Any | undefined): boolean {
  if (!n) return false;
  if (isImportMeta(n, "dirname") || (n.kind === SyntaxKind.Identifier && n.text === "__dirname")) return true;
  if (n.kind !== SyntaxKind.CallExpression || calleeName(n) !== "dirname") return false;
  const inner = n.arguments?.[0] as Any | undefined;
  return !!inner && inner.kind === SyntaxKind.CallExpression && calleeName(inner) === "fileURLToPath" && isImportMeta(inner.arguments?.[0], "url");
}

function readSource(path: string, text: string, root: Any): void {
  const work: FileWork = { path, text, edits: [] };
  works.set(path, work);
  const here = posix.dirname(path), there = posix.dirname(moved(path));
  const strings: [number, number][] = [];
  const metaSeen = new Set<Any>(), metaExplained = new Set<Any>();

  /** The literal's own span and quote, or nothing if it's written with escapes (no path is). */
  const span = (lit: Any): { start: number; end: number; quote: string } | undefined => {
    const start = lit.end - lit.text.length - 2;
    const quote = text[start];
    return text.slice(start + 1, lit.end - 1) === lit.text && `"'\``.includes(quote) ? { start, end: lit.end, quote } : undefined;
  };
  const edit = (lit: Any, next: string, kind: string): void => {
    const at = span(lit);
    if (!at) { review.push(`${path}: couldn't rewrite ${JSON.stringify(lit.text)} (${kind}): it's written with escapes`); return; }
    if (next === lit.text) return;
    work.edits.push({ start: at.start + 1, end: at.end - 1, text: next, kind, was: lit.text });
    count(kind);
  };

  /** Where a relative specifier should point after the move, or nothing if it names no tracked file.
   *  A `?query` or `#part` after the path (a test importing a module afresh) is carried over as it is. */
  const respecify = (whole: string, kind: string, typeOnly: boolean): string | undefined => {
    const cut = whole.search(/[?#]/);
    const spec = cut < 0 ? whole : whole.slice(0, cut), tail = cut < 0 ? "" : whole.slice(cut);
    const target = resolveFile(posix.join(here, spec));
    if (!target) { if (kind !== "resolve call") review.push(`${path}: ${kind} ${JSON.stringify(whole)} matches no tracked file (left as it is)`); return undefined; }
    if (CODE.test(target)) imports.push({ from: path, to: target, typeOnly });
    return relativeSpec(moved(path), moved(target), spec, target) + tail;
  };
  const specifier = (lit: Any, kind: string, typeOnly: boolean): void => {
    const spec: string = lit.text;
    if (!spec.startsWith("./") && !spec.startsWith("../")) return;
    const next = respecify(spec, kind, typeOnly);
    if (next !== undefined) edit(lit, next, kind);
  };
  /** import(`../x.ts?again=${n}`): the path is the template's fixed opening, up to a `?` or `#`. */
  const templateSpecifier = (tpl: Any, kind: string): void => {
    const head: string = tpl.head?.text ?? "";
    if (!head.startsWith("./") && !head.startsWith("../")) return;
    const at = skipTrivia(text, tpl.pos) + 1;
    if (!/[?#]/.test(head) || text.slice(at, at + head.length) !== head) { review.push(`${path}: ${kind} builds its path as it runs (\`${head}\${…}\`): check it by hand`); return; }
    const next = respecify(head, kind, false);
    if (next === undefined || next === head) return;
    work.edits.push({ start: at, end: at + head.length, text: next, kind, was: head });
    count(kind);
  };

  /** A path from this file's own folder, as literal pieces: where it pointed, re-aimed from the new folder. */
  const reaim = (pieces: Any[], kind: string, asUrl: boolean): void => {
    const old = pieces.map((p) => p.text as string);
    const target = posix.normalize(posix.join(here, ...old));
    const file = resolveFile(target);
    const next = posix.relative(there, file ? moved(file) : target) || ".";
    if (asUrl) {
      // new URL("..", import.meta.url) is the folder above this file's folder, with or without a closing slash.
      const lit = pieces[0], was: string = lit.text;
      const shaped = (was.endsWith("/") && !next.endsWith("/") ? `${next}/` : next);
      edit(lit, was.startsWith("./") && !shaped.startsWith(".") ? `./${shaped}` : shaped, kind);
      return;
    }
    const parts = next.split("/");
    if (parts.join("/") === posix.normalize(old.join("/"))) return;
    const first = span(pieces[0]), last = span(pieces[pieces.length - 1]);
    if (!first || !last) { review.push(`${path}: couldn't rewrite ${kind} ${JSON.stringify(old)}`); return; }
    const q = first.quote;
    work.edits.push({ start: first.start, end: last.end, text: parts.map((p) => `${q}${p}${q}`).join(", "), kind, was: old.join("/") });
    count(kind);
  };

  const visit = (node: Any): void => {
    const start = skipTrivia(text, node.pos);
    switch (node.kind) {
      case SyntaxKind.ImportDeclaration:
      case SyntaxKind.ExportDeclaration: {
        const head = text.slice(start, start + 40);
        if (isString(node.moduleSpecifier)) specifier(node.moduleSpecifier, node.kind === SyntaxKind.ImportDeclaration ? "import" : "re-export", /^(import|export)\s+type\b/.test(head));
        break;
      }
      case SyntaxKind.ImportType:
        if (isString(node.argument?.literal)) specifier(node.argument.literal, "import() type", true);
        break;
      case SyntaxKind.CallExpression: {
        const args = (node.arguments ?? []) as Any[];
        const name = calleeName(node);
        if (node.expression?.kind === SyntaxKind.ImportKeyword) { if (isString(args[0])) specifier(args[0], "dynamic import", false); else if ((args[0] as Any | undefined)?.kind === SyntaxKind.TemplateExpression) templateSpecifier(args[0] as Any, "dynamic import"); }
        else if (name && RESOLVE_FROM.has(name) && isString(args[0]) && !isOwnDir(args[0]) && /^\.\.?\//.test(args[0].text) && (name !== "resolve" || node.expression?.expression?.kind === SyntaxKind.MetaProperty)) specifier(args[0], name === "require" ? "require" : name === "resolve" ? "import.meta.resolve" : "resolve call", false);
        else if ((name === "join" || name === "resolve") && isOwnDir(args[0])) {
          const pieces: Any[] = [];
          for (const a of args.slice(1)) { if (isString(a)) pieces.push(a); else break; }
          markMeta(args[0]);
          if (pieces.length) reaim(pieces, "path from this file's folder", false);
          else if (moves.has(path)) review.push(`${path}: ${name}(<this file's folder>, …) with no fixed path after it: check it still points where it should`);
        }
        else if (name === "createRequire" && isImportMeta(args[0], "url")) metaExplained.add(args[0].expression);
        break;
      }
      case SyntaxKind.NewExpression: {
        const args = (node.arguments ?? []) as Any[];
        if (node.expression?.kind === SyntaxKind.Identifier && node.expression.text === "URL" && isString(args[0]) && isImportMeta(args[1], "url")) {
          metaExplained.add(args[1].expression);
          reaim([args[0]], "URL from this file", true);
        }
        break;
      }
      case SyntaxKind.MetaProperty: metaSeen.add(node); break;
      case SyntaxKind.StringLiteral:
      case SyntaxKind.NoSubstitutionTemplateLiteral:
      case SyntaxKind.TemplateExpression:
        strings.push([start, node.end]);
        break;
    }
    node.forEachChild((child) => visit(child as Any));
  };
  /** Mark every import.meta under `n` as accounted for. */
  const markMeta = (n: Any): void => { if (n.kind === SyntaxKind.MetaProperty) metaExplained.add(n); n.forEachChild((c) => markMeta(c as Any)); };
  visit(root);

  if (moves.has(path) && !map.reviewedMetaUses.includes(path)) {
    const loose = [...metaSeen].filter((m) => !metaExplained.has(m));
    if (loose.length) review.push(`${path}: uses import.meta ${loose.length} time(s) in a way this script doesn't follow (line ${loose.map((m) => text.slice(0, m.end).split("\n").length).join(", ")}): read it, then add the file to reviewedMetaUses`);
  }
  mentions(work, strings);
}

// ---------------------------------------------------------------------------------------------
// Paths written out as text: a backend file named in a comment, a doc, a string

const MENTION = /(?<![\w./@-])(src|tests)\/[\w./-]*?[\w-]+\.(?:test\.)?(?:ts|js)\b(?![\w/-])/g;

function mentions(work: FileWork, strings: [number, number][] | null): void {
  const { path, text } = work;
  if (path.startsWith("scripts/restructure/")) return; // this script and its map name old paths on purpose
  // In the page's and the extension's own folders, "src/x.ts" is their src/, not the backend's.
  const own = path.startsWith("ui/") ? "ui/" : path.startsWith("extension/") ? "extension/" : "";
  for (const m of text.matchAll(MENTION)) {
    const at = m.index, token = m[0];
    // Only a path written as it is on disk counts. `src/access.js` in a doc or a film is somebody
    // else's file (a made-up project the Tour shows), not ours with another ending.
    const file = token;
    if (!moves.has(file)) continue;
    if (own && (tracked.has(own + file) || tracked.has(own + file + "x"))) continue;
    if (work.edits.some((e) => at < e.end && at + token.length > e.start)) continue;
    const next = moved(file);
    const inString = strings?.some(([s, e]) => at >= s && at < e) ?? false;
    const kind = strings === null ? "mention in a doc" : inString ? "path in a string" : "mention in a comment";
    if (inString && !map.rewriteStringsIn.includes(path)) { kept.push(`${path}:${text.slice(0, at).split("\n").length}: ${token}`); continue; }
    work.edits.push({ start: at, end: at + token.length, text: next, kind, was: token });
    count(kind);
  }
}

if (!FORCE) {
  const dirty = git("status", "--porcelain", "--untracked-files=no").split("\n").filter(Boolean);
  if (dirty.length && !DRY) die("There are uncommitted changes: commit them first (or pass --force).", dirty.slice(0, 20));
}

const api = new API({ cwd: ROOT });
try {
  const configs = ["tsconfig.json", "ui/tsconfig.json", "extension/tsconfig.json"].filter((c) => tracked.has(c)).map((c) => resolve(ROOT, c));
  const snapshot = api.updateSnapshot({ openProjects: configs });
  for (const project of snapshot.getProjects()) {
    for (const name of project.program.getSourceFileNames()) {
      const path = posix.relative(ROOT.replaceAll("\\", "/"), name.replaceAll("\\", "/"));
      if (path.startsWith("..") || !tracked.has(path) || works.has(path)) continue;
      const source = project.program.getSourceFile(name);
      if (source) readSource(path, source.text, source as Any);
    }
  }
} finally {
  api.close();
}

// Everything else that's text: docs, config, shell scripts, and source no tsconfig takes in.
const TEXT = /\.(md|json|ya?ml|sh|mjs|cjs|js|jsx|ts|tsx|html|txt|css)$/;
const SKIP = /^(camp\/|package-lock\.json$|scripts\/restructure\/)/;
const unparsed: string[] = [];
for (const path of [...tracked].sort()) {
  if (works.has(path) || !TEXT.test(path) || SKIP.test(path) || !existsSync(resolve(ROOT, path))) continue;
  const work: FileWork = { path, text: readFileSync(resolve(ROOT, path), "utf8"), edits: [] };
  works.set(path, work);
  if (/\.(mjs|cjs|js|jsx|ts|tsx)$/.test(path)) {
    unparsed.push(path);
    if (moves.has(path)) review.push(`${path} moves, and no tsconfig takes it in, so its imports weren't read: check them by hand`);
  }
  mentions(work, null);
}

for (const e of map.lineEdits) {
  const work = works.get(e.file);
  if (!work) die(`The map edits ${e.file}, which isn't a tracked text file.`);
  const lines = work.text.split("\n");
  const i = lines.findIndex((l) => l.startsWith(e.startsWith));
  if (i < 0) die(`The map replaces the line of ${e.file} starting ${JSON.stringify(e.startsWith)}, and no line does.`);
  if (lines[i] === e.line) continue;
  const start = lines.slice(0, i).join("\n").length + (i ? 1 : 0);
  work.edits = work.edits.filter((x) => x.end <= start || x.start >= start + lines[i].length);
  work.edits.push({ start, end: start + lines[i].length, text: e.line, kind: "line the map replaces", was: lines[i].slice(0, 60) + "…" });
  count("line the map replaces");
}
for (const e of map.textEdits) {
  const work = works.get(e.file);
  if (!work && e.optional) continue; // a file another branch adds: edited once it's there
  if (!work) die(`The map edits ${e.file}, which isn't a tracked text file.`);
  const at = work.text.indexOf(e.find);
  if (at < 0 && work.text.includes(e.replace)) continue;
  if (at < 0 || work.text.indexOf(e.find, at + 1) >= 0) die(`The map replaces ${JSON.stringify(e.find)} in ${e.file}: it has to be there exactly once.`);
  work.edits.push({ start: at, end: at + e.find.length, text: e.replace, kind: "text the map replaces", was: e.find });
  count("text the map replaces");
}

// ---------------------------------------------------------------------------------------------
// Say what will happen

const pad = Math.max(...[...moves.keys()].map((k) => k.length), 10);
console.log(`${DRY ? "Would move" : "Moving"} ${moves.size} files:\n`);
for (const [from, to] of [...moves].sort((a, b) => a[1].localeCompare(b[1]))) console.log(`  ${from.padEnd(pad)}  →  ${to}`);
if (ruled.length) console.log(`\nPlaced by rule, not by name:\n${ruled.map((r) => `  ${r}`).join("\n")}`);
if (already.length) console.log(`\nAlready moved (left alone): ${already.length}`);

const changed = [...works.values()].filter((w) => w.edits.length);
const rewritten = (w: { text: string; edits: { start: number; end: number; text: string }[] }): string => {
  let text = w.text;
  for (const e of [...w.edits].sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
  return text;
};
// A JSON file has to still be JSON afterwards (package.json: a quote in the map has to arrive escaped).
for (const w of changed) if (w.path.endsWith(".json")) {
  try { JSON.parse(rewritten(w)); } catch (e) { die(`${w.path} would no longer parse as JSON after its edits: ${(e as Error).message}`); }
}
const total = changed.reduce((n, w) => n + w.edits.length, 0);
const SPEC_KINDS = ["import", "re-export", "import() type", "dynamic import", "require", "import.meta.resolve", "resolve call"];
console.log(`\n${DRY ? "Would rewrite" : "Rewriting"} ${total} paths in ${changed.length} files:`);
console.log(`  ${SPEC_KINDS.reduce((n, k) => n + (counts[k] ?? 0), 0)} import specifiers`);
for (const [kind, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(5)}  ${kind}`);
if (LIST) for (const w of changed) for (const e of w.edits.sort((a, b) => a.start - b.start)) console.log(`  ${w.path}: [${e.kind}] ${e.was} → ${e.text.length > 100 ? e.text.slice(0, 100) + "…" : e.text}`);
if (unparsed.length) console.log(`\nSource no tsconfig takes in (searched as text only): ${unparsed.join(", ")}`);
if (kept.length) console.log(`\nStrings that name a moved file, left as they are (add the file to rewriteStringsIn to rewrite them):\n${kept.map((r) => `  ${r}`).join("\n")}`);
if (review.length) console.log(`\nTo look at (${review.length}):\n${review.map((r) => `  ${r}`).join("\n")}`);

if (REPORT) {
  const layer = (p: string) => { const m = /^src\/(config|shared|utils|stores|providers|tools|services)\//.exec(moved(p)); return m ? m[1] : p.startsWith("src/") ? "entry" : p.split("/")[0]; };
  const fanIn = new Map<string, Set<string>>();
  for (const i of imports) fanIn.set(i.to, (fanIn.get(i.to) ?? new Set()).add(i.from));
  console.log("\n— Backend modules the page or the extension imports as values —");
  for (const i of imports) if (/^(ui|extension)\//.test(i.from) && i.to.startsWith("src/") && !i.typeOnly) console.log(`  ${i.from} → ${i.to} (${layer(i.to)})`);
  console.log("\n— Imports that go up a layer (utils and shared import nothing above them; stores import no services, tools or providers) —");
  const allowed: Record<string, string[]> = { utils: ["utils"], shared: ["shared", "utils"], config: ["config", "shared", "utils", "stores", "services", "tools", "providers"], stores: ["stores", "utils", "shared", "config"] };
  for (const i of imports) { const a = layer(i.from), b = layer(i.to); if (allowed[a] && i.to.startsWith("src/") && !allowed[a].includes(b)) console.log(`  ${moved(i.from)} → ${moved(i.to)}${i.typeOnly ? " (type only)" : ""}`); }
  console.log("\n— Each test, and the backend modules it imports —");
  for (const f of [...works.keys()].filter((p) => p.startsWith("tests/") && p.endsWith(".test.ts")).sort()) {
    const uses = [...new Set(imports.filter((i) => i.from === f && i.to.startsWith("src/")).map((i) => posix.basename(i.to, ".ts")))];
    console.log(`  ${posix.basename(f, ".test.ts")} → ${moved(f)} :: ${uses.join(" ")}`);
  }
  console.log("\n— Importers of each backend module —");
  for (const f of [...tracked].filter((p) => p.startsWith("src/") && CODE.test(p)).sort()) console.log(`  ${String(fanIn.get(f)?.size ?? 0).padStart(3)}  ${f} → ${moved(f)}`);
}

if (DRY) { console.log("\nDry run: nothing was changed."); process.exit(0); }

// ---------------------------------------------------------------------------------------------
// Do it: move with git (so history follows), then write each rewritten file at its new address

for (const [from, to] of moves) {
  mkdirSync(resolve(ROOT, posix.dirname(to)), { recursive: true });
  git("mv", from, to);
}
for (const w of changed) writeFileSync(resolve(ROOT, moved(w.path)), rewritten(w));
console.log(`\nDone: ${moves.size} files moved, ${total} paths rewritten in ${changed.length} files. Now: npm run typecheck && npm test && npx tsx scripts/server-build.ts`);
