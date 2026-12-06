// Tree-sitter: parsing source files into syntax trees, in this process, as WebAssembly. It never
// runs the project's code, needs no sandbox and no native build, and works the same on every
// platform and runtime.
//
// The engine (web-tree-sitter) and each language's grammar are loaded the first time they're
// needed, then kept. The grammars are prebuilt WASMs from @repomix/tree-sitter-wasms; both
// packages are pinned to exact versions, since a grammar only loads into the engine it was built
// for. What a parse is asked for is a tags query (queries/<lang>-tags.scm, vendored beside this
// file; tags.service.ts reads the answers).
//
// When something can't load (the engine, or one grammar) it says so by returning null, once and
// for good, and the callers fall back to what they did before: the outline goes back to reading
// patterns in the text (codetools.tool.ts), and symbols and find_references say tree-sitter isn't
// there. CAMP_TREESITTER=off turns it off, for trying that fallback.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import type { Language, Parser, Query, Tree } from "web-tree-sitter";

export type Lang = "typescript" | "tsx" | "javascript" | "python" | "go" | "rust" | "java" | "c_sharp" | "ruby" | "php" | "c" | "cpp";

// Each language: its grammar's WASM (out/tree-sitter-<wasm>.wasm), the tags queries put together
// for it (TypeScript is JavaScript's plus its own, as upstream has it), and the file extensions.
export const LANGS: Record<Lang, { label: string; wasm: string; queries: string[]; ext: string[] }> = {
  typescript: { label: "TypeScript", wasm: "typescript", queries: ["javascript", "typescript"], ext: [".ts", ".mts", ".cts"] },
  tsx: { label: "TSX", wasm: "tsx", queries: ["javascript", "jsx", "typescript"], ext: [".tsx"] },
  javascript: { label: "JavaScript", wasm: "javascript", queries: ["javascript", "jsx"], ext: [".js", ".jsx", ".mjs", ".cjs"] },
  python: { label: "Python", wasm: "python", queries: ["python"], ext: [".py", ".pyi"] },
  go: { label: "Go", wasm: "go", queries: ["go"], ext: [".go"] },
  rust: { label: "Rust", wasm: "rust", queries: ["rust"], ext: [".rs"] },
  java: { label: "Java", wasm: "java", queries: ["java"], ext: [".java"] },
  c_sharp: { label: "C#", wasm: "c_sharp", queries: ["c_sharp"], ext: [".cs"] },
  ruby: { label: "Ruby", wasm: "ruby", queries: ["ruby"], ext: [".rb", ".rake", ".gemspec"] },
  php: { label: "PHP", wasm: "php", queries: ["php"], ext: [".php"] },
  c: { label: "C", wasm: "c", queries: ["c"], ext: [".c", ".h"] },
  cpp: { label: "C++", wasm: "cpp", queries: ["cpp"], ext: [".cc", ".cpp", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".h++"] },
};
const BY_EXT = new Map<string, Lang>(Object.entries(LANGS).flatMap(([lang, l]) => l.ext.map((e) => [e, lang as Lang] as const)));

export const langOf = (file: string): Lang | null => BY_EXT.get(extname(file).toLowerCase()) ?? null;
export const languagesCovered = (): string => Object.values(LANGS).map((l) => l.label).join(", ");

// The queries sit beside this file: in src/services/code/queries, or beside the built server in
// dist/queries (scripts/server-build.ts copies them there).
export const QUERIES_DIR = join(import.meta.dirname, "queries");
const req = createRequire(import.meta.url);
const GRAMMARS = "@repomix/tree-sitter-wasms";

export function querySource(lang: Lang): string {
  return LANGS[lang].queries.map((q) => readFileSync(join(QUERIES_DIR, `${q}-tags.scm`), "utf8")).join("\n");
}

// What made the tags: the engine's and grammars' versions and the queries' text. Tags made by
// another engine are thrown away (codetags.store.ts).
let stamp: string | undefined;
export function engineStamp(): string {
  if (stamp) return stamp;
  const version = (pkg: string) => { try { return JSON.parse(readFileSync(req.resolve(`${pkg}/package.json`), "utf8")).version; } catch { return "?"; } };
  const queries = (Object.keys(LANGS) as Lang[]).map((l) => { try { return querySource(l); } catch { return ""; } }).join("\0");
  const hash = createHash("sha1").update(queries).digest("hex").slice(0, 12);
  return (stamp = `web-tree-sitter@${version("web-tree-sitter")} ${GRAMMARS}@${version(GRAMMARS)} queries:${hash}`);
}

// ---------- Loading ----------
type Engine = typeof import("web-tree-sitter");
let engine: Promise<Engine | null> | undefined;
type Loaded = { parser: Parser; query: Query; language: Language };
const loaded = new Map<Lang, Promise<Loaded | null>>();
const failures: string[] = [];

function loadEngine(): Promise<Engine | null> {
  if (process.env.CAMP_TREESITTER === "off") return Promise.resolve(null);
  return (engine ??= (async () => {
    try {
      const mod = await import("web-tree-sitter");
      await mod.Parser.init();
      return mod;
    } catch (err: any) {
      failures.push(`the tree-sitter engine didn't load: ${err?.message ?? err}`);
      return null;
    }
  })());
}

function load(lang: Lang): Promise<Loaded | null> {
  if (process.env.CAMP_TREESITTER === "off") return Promise.resolve(null);
  let p = loaded.get(lang);
  if (!p) {
    p = (async () => {
      const mod = await loadEngine();
      if (!mod) return null;
      try {
        const language = await mod.Language.load(readFileSync(req.resolve(`${GRAMMARS}/out/tree-sitter-${LANGS[lang].wasm}.wasm`)));
        const parser = new mod.Parser();
        parser.setLanguage(language);
        return { parser, language, query: new mod.Query(language, querySource(lang)) };
      } catch (err: any) {
        failures.push(`${LANGS[lang].label} didn't load: ${err?.message ?? err}`);
        return null;
      }
    })();
    loaded.set(lang, p);
  }
  return p;
}

// Whether tree-sitter is there at all (the engine loads). For messages, what went wrong if not.
export async function treeSitterReady(): Promise<boolean> { return !!(await loadEngine()); }
export const treeSitterProblems = (): string[] => [...failures];

const PARSE_MS = 3000; // a file that takes longer than this to parse is left out

// Parse text as lang and hand the tree and the language's tags query to fn. The tree is freed
// when fn returns, so fn must copy out what it keeps. null: no grammar for it, it didn't load,
// or the parse was given up.
export async function parseWith<T>(lang: Lang, text: string, fn: (tree: Tree, query: Query) => T): Promise<T | null> {
  const l = await load(lang);
  if (!l) return null;
  const deadline = Date.now() + PARSE_MS;
  let tree: Tree | null = null;
  try {
    // (The progress callback stops the parse when it returns true; the types say void.)
    tree = l.parser.parse(text, null, { progressCallback: (() => Date.now() > deadline) as any });
    if (!tree) return null;
    return fn(tree, l.query);
  } finally {
    tree?.delete();
    l.parser.reset();
  }
}
