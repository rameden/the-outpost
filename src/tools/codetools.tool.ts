// Coding tools: targeted edits and fast search, so agents change one function instead of
// rewriting a whole file, and find things without shelling out. Every path goes through
// campPath, so the same boundaries apply (no secrets, no other agent's memory, no writes to skills/).

import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { listFiles, searchText, SKIP_DIRS as SKIP } from "../services/projects/search.service.js";
import { campPath, CAMP_ROOT, displayPath, type Tool } from "./tools.tool.js";
import { afterWrite, beforeWrite } from "../services/run/checkpoints.service.js";
import { codeIndex, definitions, gitBlobSha, readTags, references, refresh, type RefreshStats, type Scope } from "../services/code/tags.service.js";
import { langOf, languagesCovered, TOO_SLOW, treeSitterProblems, treeSitterReady } from "../services/code/treesitter.service.js";
import { RETRY_GIVEN_UP_MS, type TagRow } from "../stores/codetags.store.js";
import { importersOf, LANGS, langOf as serverLangOf, lspDiagnostics, lspNav, lspOn, NAMES, type Diag, type Lang, type Nav, type Place } from "../services/code/lsp.service.js";
import { findLink, type Link } from "../services/projects/links.service.js";
import { gitFilterOverrides, gitSafeEnv } from "../services/run/sandbox.service.js";
import { campCheck } from "../services/code/filelist.service.js";
import { answered, runGitSync } from "../utils/gitrun.js";

const SKIP_DIRS = new Set(SKIP);
// Paths as agents see them: relative in the camp, links/<name>/… in a linked folder.
const rel = (abs: string) => displayPath(abs);

// The camp's read boundaries for search results, remembered per path within one search.
function boundary(self: string) {
  const known = new Map<string, boolean>();
  return (shown: string) => {
    let ok = known.get(shown);
    if (ok === undefined) {
      try { campPath(shown, "read", self); ok = true; } catch { ok = false; }
      known.set(shown, ok);
    }
    return ok;
  };
}
// A search folder as agents name it ("." for the camp, links/<name>/… for a linked folder), and how to name files under it.
const shownUnder = (root: string) => {
  const base = rel(root);
  return (file: string) => (base === "." ? file : `${base}/${file}`);
};

// "src/**/*.ts" → regex. Supports **, *, ?, and {a,b}. The regex is in composed form (é as one
// character), however the pattern was typed: test it against p.normalize("NFC").
export function globToRegex(typed: string): RegExp {
  const pattern = typed.normalize("NFC");
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") {
      re += pattern[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += pattern[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = pattern.indexOf("}", i);
      if (end < 0) { re += "\\{"; continue; }
      re += "(?:" + pattern.slice(i + 1, end).split(",").map((s) => s.replace(/[.+^$()|[\]\\]/g, "\\$&")).join("|") + ")";
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "s");
}

export function editFileFor(self: string): Tool {
  return {
    def: {
      name: "edit_file",
      description:
        "Change part of a file by replacing exact text. old_string must match the file exactly " +
        "(whitespace included) and appear once, unless replace_all is true. Read the file first. " +
        "Prefer this over write_file for changes to existing files.",
      input_schema: {
        type: "object",
        properties: {
          path: { type: "string" },
          old_string: { type: "string", description: "Exact text to replace (include enough surrounding lines to be unique)." },
          new_string: { type: "string" },
          replace_all: { type: "boolean", description: "Replace every occurrence (default false)." },
        },
        required: ["path", "old_string", "new_string"],
      },
    },
    run: async ({ path, old_string, new_string, replace_all = false }) => {
      const abs = campPath(path, "write", self);
      if (!existsSync(abs)) return `No file at ${path}. Use write_file to create it.`;
      if (old_string === new_string) return "old_string and new_string are the same; nothing to change.";
      const text = readFileSync(abs, "utf8");
      const count = old_string ? text.split(old_string).length - 1 : 0;
      if (count === 0) return `old_string wasn't found in ${path}. Read the file again and copy the text exactly.`;
      if (count > 1 && !replace_all) return `old_string appears ${count} times in ${path}. Add surrounding lines to make it unique, or set replace_all.`;
      const next = replace_all ? text.split(old_string).join(new_string) : text.replace(old_string, () => new_string);
      beforeWrite(abs, displayPath(abs));
      writeFileSync(abs, next);
      afterWrite(abs);
      return `Edited ${path} (${replace_all ? count : 1} replacement${(replace_all ? count : 1) === 1 ? "" : "s"}).`;
    },
  };
}

export function listDirFor(self: string): Tool {
  return {
    def: {
      name: "list_dir",
      description: "List what's in a folder (folders end with /), including linked folders like links/<name>. depth 1 by default, up to 4.",
      input_schema: {
        type: "object",
        properties: { path: { type: "string", description: "Folder, default the outpost's folder." }, depth: { type: "number" } },
      },
    },
    run: async ({ path = ".", depth = 1 }) => {
      const root = campPath(path, "read", self);
      if (!statSync(root).isDirectory()) return `${path} is a file, not a folder.`;
      const lines: string[] = [];
      const visit = (dir: string, level: number) => {
        let entries;
        try { entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
        for (const e of entries) {
          if (lines.length >= 400) return;
          if (SKIP_DIRS.has(e.name) || e.name.startsWith(".env") || e.name === ".DS_Store") continue;
          const abs = join(dir, e.name);
          try { campPath(rel(abs), "read", self); } catch { continue; }
          const pad = "  ".repeat(level);
          if (e.isDirectory()) {
            lines.push(`${pad}${e.name}/`);
            if (level + 1 < Math.min(4, Math.max(1, depth))) visit(abs, level + 1);
          } else {
            lines.push(`${pad}${e.name} (${Math.max(1, Math.round(statSync(abs).size / 1024))} KB)`);
          }
        }
      };
      visit(root, 0);
      return lines.length ? lines.join("\n") + (lines.length >= 400 ? "\n…(more not shown)" : "") : "(empty)";
    },
  };
}

export function globFor(self: string): Tool {
  return {
    def: {
      name: "glob",
      description:
        "Find files by pattern, e.g. 'src/**/*.ts', '**/*.{md,txt}', or inside a linked folder 'links/<name>/**/*.ts'. " +
        "Returns paths, newest first. In a linked project, files its .gitignore skips (build output, dependencies) are left out.",
      input_schema: { type: "object", properties: { pattern: { type: "string" } }, required: ["pattern"] },
    },
    run: async ({ pattern }) => {
      const pat = String(pattern).replace(/^\.\//, "");
      const re = globToRegex(pat);
      // A pattern inside a linked folder searches that folder: links/site/**/*.ts
      const link = pat.match(/^links\/([^/*?{]+)/);
      const root = link ? campPath(`links/${link[1]}`, "read", self) : CAMP_ROOT;
      const shown = shownUnder(root);
      const allowed = boundary(self);
      const list = await listFiles(root);
      const hits: { path: string; mtime: number }[] = [];
      let total = 0;
      for (const f of list.files) {
        const p = shown(f);
        if (!re.test(p.normalize("NFC")) || !allowed(p)) continue;
        total++;
        if (hits.length < 2000) { try { hits.push({ path: p, mtime: statSync(join(root, f)).mtimeMs }); } catch { /* gone */ } }
      }
      hits.sort((a, b) => b.mtime - a.mtime);
      if (!hits.length) return `No files match ${pattern}.` + (list.truncated ? " (The folder is very large and the search stopped early; narrow the pattern to a subfolder.)" : "");
      return hits.slice(0, 200).map((h) => h.path).join("\n") +
        (total > 200 ? `\n…(${total - 200} more match; narrow the pattern)` : "") +
        (list.truncated ? "\n…(the folder is very large and the search stopped early; narrow the pattern to a subfolder)" : "");
    },
  };
}

export function grepFor(self: string): Tool {
  return {
    def: {
      name: "grep",
      description:
        "Search file contents with a regular expression. Returns path:line: text. Narrow it with path (a folder or file, " +
        "e.g. links/<name> or links/<name>/src) and glob (e.g. '*.ts', or 'src/**/*.tsx' relative to path). " +
        "context adds surrounding lines; files_only lists just the files that match. In a linked project, files its " +
        ".gitignore skips are not searched.",
      input_schema: {
        type: "object",
        properties: {
          pattern: { type: "string" },
          path: { type: "string", description: "Folder or file to search, default the outpost's folder." },
          glob: { type: "string", description: "Only files whose name or path (relative to path) matches, e.g. '*.ts' or 'src/**/*.ts'." },
          ignore_case: { type: "boolean" },
          context: { type: "number", description: "Lines to show before and after each match (0–5)." },
          files_only: { type: "boolean", description: "Return only the paths of files that contain a match." },
        },
        required: ["pattern"],
      },
    },
    run: async ({ pattern, path = ".", glob, ignore_case = false, context = 0, files_only = false }) => {
      const target = campPath(path, "read", self);
      const isFile = statSync(target).isFile();
      const root = isFile ? dirname(target) : target;
      const shown = shownUnder(root);
      const allowed = boundary(self);
      const r = await searchText(root, {
        pattern: String(pattern), ignoreCase: !!ignore_case, glob: glob ? String(glob) : undefined,
        only: isFile ? basename(target) : undefined,
        context: files_only ? 0 : Math.min(5, Math.max(0, Math.floor(Number(context) || 0))),
        limit: files_only ? 5000 : 200,
        accept: (file) => allowed(shown(file)),
        globToRegex,
      });
      if (r.error) return `Bad regular expression: ${r.error}`;
      const early = r.truncated ? "\n…(the folder is very large and the search stopped early; narrow it with path)" : "";
      if (!r.matches.length) return `No matches for /${pattern}/.` + early;
      if (files_only) {
        const files = [...new Set(r.matches.map((m) => shown(m.file)))];
        return files.slice(0, 300).join("\n") + (files.length > 300 || r.more ? "\n…(more files match; narrow the search)" : "") + early;
      }
      const out: string[] = [];
      let last: { file: string; line: number } | null = null;
      for (const m of r.matches) {
        // A gap between groups of context lines, the way grep prints it.
        if (context && last && (last.file !== m.file || m.line > last.line + 1)) out.push("--");
        out.push(m.context ? `${shown(m.file)}-${m.line}- ${m.text.slice(0, 200)}` : `${shown(m.file)}:${m.line}: ${m.text.trim().slice(0, 200)}`);
        last = m;
      }
      return out.join("\n") + (r.more ? "\n…(stopped at 200 matches; narrow the search)" : "") + early;
    },
  };
}

// ---------- outline ----------
// A file's shape without reading it: its declarations, each with its line number. Where there's
// a tree-sitter grammar for the file (services/code/treesitter.service.ts) it's parsed, and the
// outline is its definitions, nested as they are in the code. Otherwise, or when the parse finds
// nothing, it works from patterns in the text (no compiler), so it's quick on any file and
// occasionally misses an unusual declaration; read_file is always the final word.
const WORDS = "if|for|while|switch|catch|return|else|do|try|function|new|await|typeof|throw|case|delete|void|yield|super|constructor";
const SCRIPT: RegExp[] = [
  /^\s*(export\s+)?(default\s+)?(declare\s+)?(abstract\s+)?(async\s+)?(function\*?|class|interface|type|enum|namespace|module)\s+[\w$]+/,
  /^(export\s+)?(declare\s+)?(const|let|var)\s+[\w$]+/,                                   // top-level values, including components and hooks
  /^\s+(export\s+)?(const|let|var)\s+[\w$]+\s*(:[^=]+)?=\s*(async\s+)?(function\b|\([^)]*\)\s*(:[^=]+)?=>|[\w$]+\s*=>)/, // nested functions
  /^export\s+(default\b|\{|\*)/,
  /^module\.exports\b|^exports\.[\w$]+\s*=/,
  new RegExp(`^\\s{2,6}(?!(?:${WORDS})\\b)((public|private|protected|static|readonly|override|abstract|async|get|set)\\s+)*#?[\\w$]+\\s*(<[^>(]*>)?\\([^=]*\\)\\s*(:\\s*[^{=]+)?\\{\\s*$`), // methods
  /^\s*(describe|it|test|suite|context)(\.\w+)*\(\s*(['"`]).+?\3/,                         // tests, by name
];
const OUTLINES: { ext: RegExp; rules: RegExp[] }[] = [
  { ext: /^\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|vue|svelte)$/, rules: SCRIPT },
  { ext: /^\.py$/, rules: [/^\s*(async\s+)?(def|class)\s+\w+/, /^[A-Z_][A-Z0-9_]*\s*(:[^=]+)?=/] },
  { ext: /^\.go$/, rules: [/^(func|type|var|const)\s+[\w(]/] },
  { ext: /^\.rs$/, rules: [/^\s*(pub(\([^)]*\))?\s+)?(async\s+|unsafe\s+|const\s+)*(fn|struct|enum|trait|impl|mod|type|macro_rules!)\b/] },
  { ext: /^\.(java|kt|kts|cs|swift|scala|dart|php)$/, rules: [/^\s*((public|private|protected|internal|static|final|abstract|override|open|sealed|data|suspend|async|export)\s+)*(class|interface|struct|enum|protocol|extension|object|trait|func|fun|function|record|namespace)\s+[\w<]+/, /^\s{2,8}((public|private|protected|internal|static|final|override|virtual|async)\s+)+[\w<>\[\],.? ]+\s+\w+\s*\([^;]*$/] },
  { ext: /^\.rb$/, rules: [/^\s*(def|class|module)\s+[\w.:]+/] },
  { ext: /^\.(c|h|cc|cpp|hpp|m|mm)$/, rules: [/^[A-Za-z_][\w\s*&:<>,~]*\s+\**[\w:~]+\s*\([^;]*\)?\s*(const\s*)?\{?\s*$/, /^\s*(class|struct|enum|namespace|typedef|#define)\s+\w+/] },
  { ext: /^\.(sh|bash|zsh)$/, rules: [/^\s*(function\s+[\w-]+|[\w-]+\s*\(\)\s*\{)/] },
  { ext: /^\.(md|mdx)$/, rules: [/^#{1,4}\s+\S/] },
  { ext: /^\.(css|scss|less)$/, rules: [/^[^\s@/][^{};]*\{\s*$/, /^@(media|mixin|keyframes|layer|supports|function)\b/] },
  { ext: /^\.(ya?ml)$/, rules: [/^[\w.-]+:/] },
  { ext: /^\.json$/, rules: [/^ {2}"[^"]+":/, /^\t"[^"]+":/] },
  { ext: /^\.(sql)$/, rules: [/^\s*(create|alter|drop)\s+(or\s+replace\s+)?(table|view|function|procedure|index|trigger|type)\b/i] },
];
const MAX_OUTLINE = 300;

export function outlineOf(name: string, text: string): string {
  const kind = OUTLINES.find((o) => o.ext.test(extname(name).toLowerCase()));
  const lines = text.split("\n");
  if (!kind) return `${name} (${lines.length} lines): no outline for this kind of file. Use grep to find what you need, or read_file with offset and limit.`;
  const out: string[] = [];
  let found = 0, inFence = false;
  const markdown = kind.ext.test(".md");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (markdown && /^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; } // "# comment" in a code block isn't a heading
    if (inFence || line.length > 2000 || !kind.rules.some((r) => r.test(line))) continue;
    if (++found > MAX_OUTLINE) continue;
    const indent = Math.min(3, Math.floor(line.replace(/\t/g, "  ").match(/^ */)![0].length / 2));
    const sig = line.trim().replace(/\s*\{\s*$/, "").replace(/\s+/g, " ");
    out.push(`${String(i + 1).padStart(5)}  ${"  ".repeat(indent)}${sig.length > 160 ? sig.slice(0, 160) + "…" : sig}`);
  }
  if (!found) return `${name} (${lines.length} lines): no declarations found. Use read_file.`;
  return `${name} (${lines.length} lines)\n${out.join("\n")}` + (found > MAX_OUTLINE ? `\n…(${found - MAX_OUTLINE} more not shown; use grep for a specific name)` : "");
}

export function outlineFor(self: string): Tool {
  return {
    def: {
      name: "outline",
      description:
        "See a file's structure without reading it: its functions, classes, components, types, exports, and tests " +
        "(or a document's headings), each with its line number. Use it on a large or unfamiliar file, then read_file " +
        "with offset and limit for just the part you need. Source files in the languages symbols covers are parsed; " +
        "for other files it reads patterns in the text, so treat it as a map, not a guarantee.",
      input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
    run: async ({ path }) => {
      const abs = campPath(path, "read", self);
      const st = statSync(abs);
      if (st.isDirectory()) return `${path} is a folder. Use list_dir or glob to see what's in it.`;
      if (st.size > 3_000_000) return `${path} is ${Math.round(st.size / 1_000_000)} MB: too large to outline. Use grep.`;
      const text = readFileSync(abs, "utf8");
      if (text.includes("\u0000")) return `${path} is a binary file.`;
      const tree = await treeOutlineOf(rel(abs), text);
      if (tree === TOO_SLOW) return outlineOf(rel(abs), text) + "\n(Read by patterns in the text: parsing this file took too long, so this may miss definitions.)";
      return tree ?? outlineOf(rel(abs), text);
    },
  };
}

// A source line as a signature: on one line, without the brace that opens its body.
const signature = (line: string) => {
  const sig = line.trim().replace(/\s*\{\s*$/, "").replace(/\s+/g, " ");
  return sig.length > 160 ? sig.slice(0, 160) + "…" : sig;
};

// The outline from a parse: each definition at its name's line, indented by how deep it sits.
// null when there's no grammar for the file, tree-sitter isn't there, or it found no definitions;
// TOO_SLOW when parsing it was given up, which is remembered while the server runs (as the index
// does on disk), so asking again doesn't hold everything up again.
const gaveUp = new Map<string, number>(); // the content's hash, and when
const MAX_GAVE_UP = 200;
export async function treeOutlineOf(name: string, text: string): Promise<string | null | typeof TOO_SLOW> {
  const lang = langOf(name);
  if (!lang) return null;
  const key = `${lang} ${gitBlobSha(Buffer.from(text))}`;
  if (Date.now() - (gaveUp.get(key) ?? -Infinity) < RETRY_GIVEN_UP_MS) return TOO_SLOW;
  const tags = await readTags(name, text);
  if (tags === TOO_SLOW) {
    gaveUp.delete(key);
    gaveUp.set(key, Date.now());
    if (gaveUp.size > MAX_GAVE_UP) gaveUp.delete(gaveUp.keys().next().value!);
    return tags;
  }
  const defs = tags?.filter((t) => t.def);
  if (!defs?.length) return null;
  const lines = text.split("\n");
  const out: string[] = [];
  let last = 0;
  for (const d of defs) {
    if (d.line === last) continue; // two on one line (const a = 1, b = 2): the line once
    last = d.line;
    out.push(`${String(d.line).padStart(5)}  ${"  ".repeat(Math.min(3, d.depth))}${signature(lines[d.line - 1] ?? d.name)}`);
  }
  const shown = out.slice(0, MAX_OUTLINE);
  return `${name} (${lines.length} lines)\n${shown.join("\n")}` +
    (out.length > MAX_OUTLINE ? `\n…(${out.length - MAX_OUTLINE} more not shown; use symbols or grep for a specific name)` : "");
}

// ---------- symbols and find_references ----------
// Definitions and uses by name across a folder, from the tags index (services/code/tags.service.ts):
// each linked folder's files are parsed once with tree-sitter, and again only when they change.
// The index is shared by the whole crew, so what it answers is checked against this agent's
// read boundaries before it's shown, as grep's results are.
const MAX_HITS = 200;

// What a path names for the index: the file or folder, and the linked folder it's in.
function scopeOf(path: string, self: string): { scope: Scope; link: string; root: string } {
  const abs = campPath(path, "read", self);
  const scope = { abs, isFile: statSync(abs).isFile() };
  const link = rel(abs).match(/^links\/([^/]+)/)?.[1];
  return link ? { scope, link, root: campPath(`links/${link}`, "read", self) } : { scope, link: "outpost", root: CAMP_ROOT };
}

async function notReady(): Promise<string | null> {
  if (await treeSitterReady()) return null;
  const why = treeSitterProblems()[0];
  return `Tree-sitter isn't available here${why ? ` (${why})` : ""}. Use grep to find names, and outline for a file's shape.`;
}

// A hit as one line: where it is, what kind, and the line of code itself (and its type, when a
// language server said).
type Hit = { path: string; line: number; kind: string; name: string; type?: string | null };
function hitLines(rows: Hit[]): string[] {
  const files = new Map<string, string[]>();
  const lineOf = (abs: string, n: number) => {
    let lines = files.get(abs);
    if (!lines) { try { lines = readFileSync(abs, "utf8").split("\n"); } catch { lines = []; } files.set(abs, lines); }
    return lines[n - 1] ?? "";
  };
  return rows.map((r) => `${rel(r.path)}:${r.line} [${r.kind}] ${signature(lineOf(r.path, r.line)) || r.name}${r.type ? `  — ${r.type}` : ""}`);
}

function indexNotes(stats: RefreshStats): string {
  const notes: string[] = [];
  if (stats.pending) notes.push(`…(still indexing: ${stats.pending} file${stats.pending === 1 ? "" : "s"} not looked at yet, so this may be incomplete; ask again to finish)`);
  if (stats.truncated) notes.push("…(the folder has more files than are indexed; narrow it with path)");
  if (stats.slow.length) {
    const [one, many] = [stats.slow.length === 1, stats.slow.length > 5];
    notes.push(`…(not searched, since parsing took too long: ${stats.slow.slice(0, 5).map(rel).join(", ")}${many ? ` and ${stats.slow.length - 5} more` : ""}; grep works on ${one ? "it, and it's" : "them, and each is"} tried again when it changes, or in a week)`);
  }
  return notes.length ? "\n" + notes.join("\n") : "";
}

const placeName = (scope: Scope) => (rel(scope.abs) === "." ? "the outpost's folder" : rel(scope.abs));

// ---------- With the folder's language servers (services/code/lsp.service.ts) ----------
// When a linked folder has its language servers on, symbols adds the types they give, and
// find_references follows the definitions by type rather than by name. Their answers are real
// paths under the server's root; here they're put back under links/<name>/ and go through the
// same read boundaries and caps as the index's.

const lspLinkOf = (link: string): Link | null => {
  if (link === "outpost") return null;
  const l = findLink(link);
  return l && lspOn(l) ? l : null;
};
const toServer = (abs: string, root: string, nav: Nav) => join(nav.root, relative(root, abs));
const fromServer = (p: string, root: string, serverRoot: string): string | null => {
  const r = relative(serverRoot, p);
  return r === ".." || r.startsWith(".." + sep) || isAbsolute(r) ? null : join(root, r);
};
const inScope = (abs: string, scope: Scope) => (scope.isFile ? abs === scope.abs : abs === scope.abs || abs.startsWith(scope.abs.endsWith(sep) ? scope.abs : scope.abs + sep));
// A tag's column (bytes, from tree-sitter) as the protocol counts it (UTF-16, 1-based), at the name.
function nameCol(abs: string, line: number, byteCol: number, name: string): number {
  let text = "";
  try { text = readFileSync(abs, "utf8").split("\n")[line - 1] ?? ""; } catch { /* gone */ }
  const at = Buffer.from(text, "utf8").subarray(0, byteCol).toString("utf8").length;
  const i = text.startsWith(name, at) ? at : text.indexOf(name, at) >= 0 ? text.indexOf(name, at) : text.indexOf(name);
  return (i >= 0 ? i : at) + 1;
}
// One server per language the files are in, up and ready; and why not, for the first that isn't.
async function navsFor(link: Link, files: string[], waitMs?: number): Promise<{ navs: Map<Lang, Nav>; why: string }> {
  const langs = [...new Set(files.map(serverLangOf).filter((l): l is Lang => !!l))];
  const navs = new Map<Lang, Nav>();
  let why = "";
  for (const lang of langs) {
    const got = await lspNav(link, lang, waitMs);
    if ("nav" in got) navs.set(lang, got.nav); else why ||= got.why;
  }
  return { navs, why: why || (langs.length ? "" : "none of these files is in a language the servers cover") };
}
const raceBy = <T>(p: Promise<T>, ms: number, none: T) => Promise.race([p, new Promise<T>((done) => { const t = setTimeout(() => done(none), ms); t.unref?.(); })]);

// symbols: the types of the first definitions found, from hover. Changes rows in place; says which server.
async function addTypes(link: Link, root: string, rows: Hit[], col: (r: Hit) => number): Promise<string> {
  const some = rows.slice(0, 30);
  const { navs } = await navsFor(link, some.map((r) => r.path), 2_000);
  if (!navs.size) return "";
  const asked = some.map(async (r) => {
    const nav = navs.get(serverLangOf(r.path)!);
    if (nav?.can.hover) r.type = await nav.hover(toServer(r.path, root, nav), r.line, col(r));
  });
  await raceBy(Promise.all(asked), 6_000, undefined);
  const said = [...navs.values()].filter((n) => n.can.hover).map((n) => n.name);
  return some.some((r) => r.type) ? `\n(types from the ${said.join(" and ")} language server${said.length > 1 ? "s" : ""})` : "";
}

type ByType = { text: string } | { why: string };
// find_references by type: the uses of each definition the index found (or, when it found none in
// scope, of what the first use refers to), as the folder's servers see them.
async function referencesByType(link: Link, root: string, scope: Scope, bare: string, head: string, defs: TagRow[], uses: TagRow[], allowed: (shown: string) => boolean): Promise<ByType> {
  const anchors: { path: string; line: number; col: number; def?: TagRow }[] =
    defs.filter((d) => serverLangOf(d.path)).slice(0, 8).map((d) => ({ path: d.path, line: d.line, col: nameCol(d.path, d.line, d.col, bare), def: d }));
  if (!anchors.length) {
    const use = uses.find((u) => serverLangOf(u.path));
    if (use) anchors.push({ path: use.path, line: use.line, col: nameCol(use.path, use.line, use.col, bare) });
  }
  if (!anchors.length) return { why: "the index found nothing by this name in a language the servers cover" };
  const { navs, why } = await navsFor(link, anchors.map((a) => a.path));
  if (!navs.size) return { why };
  const usable = anchors.filter((a) => navs.get(serverLangOf(a.path)!)?.can.references);
  if (!usable.length) return { why: `the ${[...navs.values()].map((n) => n.name).join(" and ")} language server doesn't answer references` };

  const seen = new Set<string>();
  const out: Hit[] = [];
  let outside = 0, hidden = 0;
  const take = (places: Place[], serverRoot: string) => {
    for (const p of places) {
      const abs = fromServer(p.path, root, serverRoot);
      if (!abs) { outside++; continue; }
      const key = `${abs}:${p.line}:${p.col}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!inScope(abs, scope)) continue;
      if (!allowed(rel(abs))) { hidden++; continue; }
      out.push({ path: abs, line: p.line, kind: "use", name: bare });
    }
  };
  const shownDefs: Hit[] = [];
  let externalDef = false;
  let answered = 0;
  await raceBy(Promise.all(usable.map(async (a) => {
    const nav = navs.get(serverLangOf(a.path)!)!;
    const at = toServer(a.path, root, nav);
    if (a.def) {
      const hit: Hit = { path: a.def.path, line: a.def.line, kind: a.def.kind, name: a.def.name };
      if (nav.can.hover) hit.type = await nav.hover(at, a.line, a.col);
      seen.add(`${a.def.path}:${a.line}:${a.col}`);
      shownDefs.push(hit);
    } else if (nav.can.definition) {
      // No definition in scope: where the server says this use's name is defined.
      for (const d of (await nav.definition(at, a.line, a.col)) ?? []) {
        const abs = fromServer(d.path, root, nav.root);
        if (!abs) { externalDef = true; continue; }
        if (!allowed(rel(abs))) continue;
        const key = `${abs}:${d.line}:${d.col}`;
        if (seen.has(key)) continue;
        seen.add(key);
        shownDefs.push({ path: abs, line: d.line, kind: "definition", name: bare, type: nav.can.hover ? await nav.hover(d.path, d.line, d.col) : null });
      }
    }
    const refs = await nav.references(at, a.line, a.col);
    if (refs) { answered++; take(refs, nav.root); }
  })), 20_000, undefined);
  if (!answered) return { why: `the ${[...navs.values()].map((n) => n.name).join(" and ")} language server didn't answer in time` };

  const names = [...new Set(usable.map((a) => navs.get(serverLangOf(a.path)!)!.name))].join(" and ");
  const byPlace = (a: Hit, b: Hit) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
  shownDefs.sort(byPlace);
  out.sort(byPlace);
  const lines = [head.replace("{how}", `found by type, by the ${names} language server${names.includes(" and ") ? "s" : ""}: uses of the definitions below, through aliases and re-exports too; other symbols with this name don't count.`)];
  lines.push(shownDefs.length ? `Defined (${shownDefs.length}):` : externalDef ? `Defined outside links/${link.name} (a package, or the language's standard library).` : "Defined: nowhere the server could say.");
  const defsShown = shownDefs.slice(0, 20);
  lines.push(...hitLines(defsShown));
  if (shownDefs.length > defsShown.length) lines.push(`…(${shownDefs.length - defsShown.length} more definitions)`);
  const refsShown = out.slice(0, MAX_HITS - defsShown.length);
  const files = new Set(out.map((h) => h.path)).size;
  lines.push(out.length ? `Used (${out.length} in ${files} file${files === 1 ? "" : "s"}):` : "Used: nowhere.");
  lines.push(...hitLines(refsShown));
  if (out.length > refsShown.length) lines.push(`…(${out.length - refsShown.length} more uses; narrow it with path)`);
  if (outside) lines.push(`…(and ${outside} outside links/${link.name})`);
  if (hidden) lines.push(`…(${hidden} in files you can't read)`);
  return { text: lines.join("\n") };
}

export function symbolsFor(self: string): Tool {
  return {
    def: {
      name: "symbols",
      description:
        "Find where things are defined, by name: functions, classes, methods, types, interfaces, constants, tests. " +
        "query is a name or part of one (case doesn't matter; exact matches come first). path narrows it to a folder " +
        "or a file (e.g. links/<name>/src); a file with no query lists everything it defines. Returns path:line [kind] " +
        `and the line itself, at most ${MAX_HITS}. Parses ${languagesCovered()} with tree-sitter; for other files use grep. ` +
        "find_references shows where a name is used. Where a linked folder's language servers are on, each " +
        "definition also shows its type.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "A name, or part of one. Leave it out to list a file's definitions." },
          path: { type: "string", description: "Folder or file to look in, default the outpost's folder." },
          kind: { type: "string", description: "Only this kind: function, method, class, interface, type, enum, constant, module, test…" },
        },
      },
    },
    run: async ({ query, path = ".", kind }) => {
      const missing = await notReady();
      if (missing) return missing;
      const { scope, link, root } = scopeOf(String(path), self);
      if (scope.isFile && !langOf(scope.abs)) return `${path}: symbols covers ${languagesCovered()}. Use outline for this file.`;
      const q = query ? String(query).trim() : "";
      if (!q && !scope.isFile) return "Give a query (a name or part of one), or a file as path to list what it defines.";
      const allowed = boundary(self);
      const ix = codeIndex(link, root);
      const stats = await refresh(ix, scope, { accept: (abs) => allowed(rel(abs)) });
      const found = definitions(ix, scope, { like: q || undefined, kind: kind ? String(kind) : undefined, limit: MAX_HITS * 2 });
      const rows = found.rows.filter((r) => allowed(rel(r.path))).slice(0, MAX_HITS);
      if (!rows.length) {
        return (q ? `No definitions match "${q}"${kind ? ` (kind ${kind})` : ""} in ${placeName(scope)}.` : `No definitions found in ${placeName(scope)}.`) +
          " grep finds a name defined in a way the parser doesn't tag, or in another kind of file." + indexNotes(stats);
      }
      const more = found.total - rows.length;
      const hits: (Hit & { col: number })[] = rows.map((r) => ({ path: r.path, line: r.line, kind: r.kind, name: r.name, col: r.col }));
      const lsp = lspLinkOf(link);
      const typed = lsp ? await addTypes(lsp, root, hits, (h) => nameCol(h.path, h.line, (h as Hit & { col: number }).col, h.name)) : "";
      return hitLines(hits).join("\n") + (more > 0 ? `\n…(${more} more; narrow it with path, kind or a longer query)` : "") + typed + indexNotes(stats);
    },
  };
}

export function findReferencesFor(self: string): Tool {
  return {
    def: {
      name: "find_references",
      description:
        "Find where a name is used (calls, type uses, imports, and in JavaScript/TypeScript names passed as values), " +
        "and where it's defined. Where a linked folder's language servers are on, references are found by type: the " +
        "uses of those definitions, through aliases too. Otherwise by name: every symbol with that name counts, and " +
        "a use through an alias or under another name doesn't. The answer says which. path narrows it to a folder or a file. " +
        `At most ${MAX_HITS} lines. Same languages as symbols; grep finds uses in other files, comments and strings.`,
      input_schema: {
        type: "object",
        properties: {
          name: { type: "string", description: "The name, as the code writes it: greet, UserStore, save." },
          path: { type: "string", description: "Folder or file to look in, default the outpost's folder." },
        },
        required: ["name"],
      },
    },
    run: async ({ name, path = "." }) => {
      const missing = await notReady();
      if (missing) return missing;
      const asked = String(name ?? "").trim();
      // Foo.bar, Foo::bar, Foo#bar: names are matched one part at a time, so the last part.
      const bare = asked.split(/::|\.|#|\\/).pop()!.replace(/\(.*$/, "").trim();
      if (!bare || /\s/.test(bare)) return "Give one name, as the code writes it (e.g. greet or UserStore).";
      const { scope, link, root } = scopeOf(String(path), self);
      if (scope.isFile && !langOf(scope.abs)) return `${path}: find_references covers ${languagesCovered()}. Use grep for this file.`;
      const allowed = boundary(self);
      const ix = codeIndex(link, root);
      const stats = await refresh(ix, scope, { accept: (abs) => allowed(rel(abs)) });
      const defs = definitions(ix, scope, { name: bare, limit: MAX_HITS });
      const shownDefs = defs.rows.filter((r) => allowed(rel(r.path))).slice(0, 20);
      const refs = references(ix, scope, bare, MAX_HITS * 2);
      const shownRefs = refs.rows.filter((r) => allowed(rel(r.path))).slice(0, MAX_HITS - shownDefs.length);
      const headOf = `"${bare}"${bare !== asked ? ` (the last part of ${asked})` : ""} in ${placeName(scope)}, {how}`;
      // By type, when the folder's language servers are on and up.
      const lsp = lspLinkOf(link);
      let notByType = "";
      if (lsp) {
        const typed = await referencesByType(lsp, root, scope, bare, headOf, shownDefs, refs.rows.filter((r) => allowed(rel(r.path))), allowed);
        if ("text" in typed) return typed.text + indexNotes(stats);
        notByType = `\n(Not by type: ${typed.why}.)`;
      }
      const head = headOf.replace("{how}", "found by name, not by type: every symbol called this counts, and a use through an alias or under another name is missed.") + notByType;
      if (!shownDefs.length && !shownRefs.length) return `${head}\nNo definitions or uses found. grep finds it in comments, strings and other kinds of files.` + indexNotes(stats);
      const out = [head];
      out.push(shownDefs.length ? `Defined (${defs.total}):` : "Defined: nowhere the parser tags (it may come from a package, or be defined another way).");
      out.push(...hitLines(shownDefs));
      if (defs.total > shownDefs.length) out.push(`…(${defs.total - shownDefs.length} more definitions)`);
      const files = new Set(refs.rows.map((r) => r.path)).size;
      out.push(shownRefs.length ? `Used (${refs.total}${refs.total <= refs.rows.length ? ` in ${files} file${files === 1 ? "" : "s"}` : ""}):` : "Used: nowhere found.");
      out.push(...hitLines(shownRefs));
      if (refs.total > shownRefs.length) out.push(`…(${refs.total - shownRefs.length} more uses; narrow it with path)`);
      return out.join("\n") + indexNotes(stats);
    },
  };
}

// ---------- diagnostics ----------
// The errors a linked folder's language servers report now: for the Warden, who has no shell to run
// the project's checks, and for anyone who wants them without running a build. Read-only: it only
// opens files on the folder's servers, which run in the sandbox (lsp.service.ts).
const MAX_DIAG_FILES = 40;
const SHOW_LANGS = LANGS.map((l) => NAMES[l]).join(", ").replace("TypeScript", "TypeScript/JavaScript");

// What git says in `dir`, or null when it says no (no such commit, no repository). A git that never
// answered throws: that isn't "nothing has changed".
const gitIn = (dir: string, args: string[], env: NodeJS.ProcessEnv = gitSafeEnv()): string | null => {
  const r = answered(args, runGitSync(args, { cwd: dir, env, maxBuffer: 16 * 1024 * 1024 }));
  return r.ok ? r.out : null;
};

// Where a branch's changes start: the commit `base` and HEAD share, for `base` a branch, tag or sha that
// git knows in `dir`. Null otherwise; a ref that starts with "-" never reaches git, so it can't be read as an option.
export function forkPoint(dir: string, base: string): string | null {
  if (!base || base.startsWith("-") || /[\s\0]/.test(base)) return null;
  const sha = (gitIn(dir, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`]) ?? "").trim();
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return null;
  const at = (gitIn(dir, ["merge-base", sha, "HEAD"]) ?? "").trim();
  return /^[0-9a-f]{40,64}$/.test(at) ? at : null;
}

// The files under `dir` changed since `since` (the last commit, or where a branch left its base), committed
// or not, and new ones git doesn't ignore. A diff against the working tree runs the repository's clean
// filters, so those are switched off (gitFilterOverrides), as for the Warden's changed files in repomap.
export async function changedUnder(dir: string, since = "HEAD"): Promise<string[]> {
  const env = gitSafeEnv(await gitFilterOverrides(dir)); // (settings that couldn't be read throw: git isn't run, and what changed isn't known)
  const git = (args: string[]) => (gitIn(dir, args, env) ?? "").split("\0").filter(Boolean);
  const diff = since === "HEAD" ? ["diff", "--name-only", "-z", "--relative", "HEAD"] : ["diff", "--name-only", "-z", "--relative", "--diff-filter=ACMR", since];
  const files = [...git([...diff, "--", "."]), ...git(["ls-files", "-z", "--others", "--exclude-standard", "--", "."])];
  const inCamp = campCheck(); // (where a symlink leads as well: the errors in a file quote it)
  return [...new Set(files.map((f) => join(dir, f)))].filter((f) => { try { return !inCamp(f) && !inCamp(realpathSync.native(f)) && statSync(f).isFile(); } catch { return false; } });
}

const diagLine = (shown: string, d: Diag, lang: Lang) => `${shown}:${d.line}:${d.col}: ${d.message}${d.code ? ` (${lang === "typescript" && /^\d+$/.test(d.code) ? `TS${d.code}` : d.code})` : ""}`;

export function diagnosticsFor(self: string): Tool {
  return {
    def: {
      name: "diagnostics",
      description:
        "The errors a linked folder's language server reports now (type errors, unknown names, wrong arguments…), " +
        "without running a build. path is a file, or a folder: then the files in it changed since the last commit " +
        "(or, with base, every change on this branch since it left base, committed or not) " +
        `and the files that import them (at most ${MAX_DIAG_FILES}). Only in linked folders whose language servers are ` +
        `turned on; it says so when they aren't. ${SHOW_LANGS}. Errors only, at most ${MAX_HITS} lines.`,
      input_schema: {
        type: "object",
        properties: {
          path: { type: "string", description: "A file or folder under links/<name>/, e.g. links/app/src/user.ts or links/app." },
          base: { type: "string", description: "With a folder: the branch, tag or sha the work started from (e.g. main or origin/main), to check a whole branch or pull request that's been committed. Leave it out to check only what's uncommitted." },
        },
        required: ["path"],
      },
    },
    run: async ({ path, base }) => {
      const asked = String(path ?? "").trim();
      if (!asked) return "Give a file or folder under links/<name>/ as path.";
      const abs = campPath(asked, "read", self);
      const isFile = statSync(abs).isFile();
      const from = String(base ?? "").trim();
      let since = "HEAD";
      if (from && !isFile) {
        const at = forkPoint(abs, from);
        if (!at) return `base: ${JSON.stringify(from)} isn't a branch, tag or commit in ${rel(abs)} that shares history with HEAD.`;
        since = at;
      }
      const sinceWhat = since === "HEAD" ? "since the last commit" : `since ${from} (${since.slice(0, 8)})`;
      const name = rel(abs).match(/^links\/([^/]+)/)?.[1];
      if (!name) return "diagnostics works in a linked folder (links/<name>/…), with its language servers turned on.";
      const link = findLink(name);
      if (!link || !lspOn(link)) return `Language servers are off for links/${name}, so there are no diagnostics from them. They're turned on in the folder's settings; until then, the project's own checks run when the quest ends.`;
      const root = campPath(`links/${name}`, "read", self);
      const allowed = boundary(self);
      let files: string[];
      let what: string;
      if (isFile) {
        if (!serverLangOf(abs)) return `${asked}: diagnostics covers ${SHOW_LANGS}.`;
        files = [abs];
        what = rel(abs);
      } else {
        const changed = (await changedUnder(abs, since)).filter((f) => serverLangOf(f) && allowed(rel(f)));
        if (!changed.length) return `Nothing in ${rel(abs)} in ${SHOW_LANGS} has changed ${sinceWhat}. Give a file as path to check it${from ? "" : ", or a base branch to check a committed branch"}.`;
        const importers: string[] = [];
        const realRoot = (() => { try { return realpathSync.native(root); } catch { return root; } })();
        for (const f of changed.slice(0, MAX_DIAG_FILES)) {
          for (const imp of await importersOf(join(realRoot, relative(root, f)), realRoot, 200)) {
            const back = fromServer(imp, root, realRoot);
            if (back && allowed(rel(back)) && !changed.includes(back) && !importers.includes(back)) importers.push(back);
          }
          if (changed.length + importers.length >= MAX_DIAG_FILES) break;
        }
        files = [...changed, ...importers].slice(0, MAX_DIAG_FILES);
        const cut = changed.length + importers.length - files.length;
        what = `${changed.length} file${changed.length === 1 ? "" : "s"} changed ${sinceWhat} in ${rel(abs)}` +
          (importers.length ? ` and ${importers.length} that import${importers.length === 1 ? "s" : ""} them` : "") + (cut > 0 ? ` (${cut} left out)` : "");
      }
      const reports = await lspDiagnostics(link, files);
      const out: string[] = [];
      const notes: string[] = [];
      let errors = 0, clean = 0;
      for (const r of reports) {
        if ("why" in r) { notes.push(`(${NAMES[r.lang]}: no diagnostics, since ${r.why}.)`); continue; }
        for (const [f, ds] of r.errors) {
          const back = fromServer(f, root, r.root);
          if (!back || !allowed(rel(back))) continue;
          if (!ds.length) clean++;
          errors += ds.length;
          for (const d of ds) out.push(diagLine(rel(back), d, r.lang));
        }
        if (r.late.length) notes.push(`(No word yet from the ${r.name} language server on ${r.late.map((f) => { const b = fromServer(f, root, r.root); return b ? rel(b) : basename(f); }).join(", ")}; ask again in a moment.)`);
      }
      const shown = out.slice(0, MAX_HITS);
      const servers = [...new Set(reports.filter((r) => !("why" in r)).map((r) => ("name" in r ? r.name : "")))].join(" and ");
      const headline = !servers ? `No language server answered for ${what}.`
        : errors ? `${errors} error${errors === 1 ? "" : "s"} from the ${servers} language server in ${what}:`
        : `No errors from the ${servers} language server in ${what}${clean > 1 ? ` (${clean} files)` : ""}.`;
      return [headline, ...shown, ...(out.length > shown.length ? [`…(${out.length - shown.length} more; give a file as path)`] : []), ...notes].join("\n");
    },
  };
}
