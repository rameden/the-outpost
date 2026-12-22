// The runtime import graph of a source folder, and the cycles in it.
//
//   npx tsx scripts/import-cycles.ts              cycles in src/
//   npx tsx scripts/import-cycles.ts --edges      also every edge inside each cycle
//   npx tsx scripts/import-cycles.ts --dynamic    also list the dynamic import() calls
//   npx tsx scripts/import-cycles.ts --lazy       count a dynamic import() as an edge too
//   npx tsx scripts/import-cycles.ts <folder>     another folder
//
// An edge is a static `import` or `export … from` of a relative file that still exists once
// the types are stripped. `import type …`, `export type … from` and a braces-only import
// whose every binding is `type`-prefixed load nothing at runtime, so they are not edges. A
// dynamic `import()` is not a static edge either; those are collected separately.
//
// tests/integration/import-cycles.test.ts uses the same code to keep src/ free of cycles. It reads the
// source itself (a small tokeniser, no parser dependency) so it has nothing to install.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// --- reading one file ---------------------------------------------------------------

type Token = { kind: "word" | "string" | "punct" | "other"; text: string; template?: string };

/** After one of these words a `/` starts a regular expression, not a division. */
const REGEX_AFTER_WORD = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await",
]);

/** Split source into the tokens that matter here: words, string literals and punctuation.
 *  Comments, template text and regular expressions are skipped, so an `import` written
 *  inside one of them is never mistaken for a real one. */
const BEFORE_STRING = new Set(["from", "import", "return", "case", "typeof", "in", "of", "else", "default", "throw", "void", "delete", "await", "yield", "instanceof", "extends", "keyof", "do", "as", "is"]);

export function tokenise(text: string): Token[] {
  const out: Token[] = [];
  // One entry per open template literal: the depth of `{` inside its current `${ … }`.
  const templates: number[] = [];
  let i = 0;
  const n = text.length;

  const skipTemplateText = (): void => {
    // `i` is just past a backtick or the `}` closing a substitution.
    while (i < n) {
      const c = text[i];
      if (c === "\\") i += 2;
      else if (c === "`") { i++; return; }
      else if (c === "$" && text[i + 1] === "{") { i += 2; templates.push(0); return; }
      else i++;
    }
  };

  const regexAllowed = (): boolean => {
    const prev = out[out.length - 1];
    if (!prev) return true;
    if (prev.kind === "word") return REGEX_AFTER_WORD.has(prev.text);
    if (prev.kind === "string" || prev.kind === "other") return false;
    return prev.text !== ")" && prev.text !== "]" && prev.text !== "}";
  };

  while (i < n) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
    if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      i = end < 0 ? n : end;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    // An apostrophe right after a name or a `}` is in JSX text ("don't", "{name}'s"): only a keyword
    // can have a string straight after it. (`case'a'`)
    if (c === "'" && i > 0 && /[\w$}]/.test(text[i - 1]) && !BEFORE_STRING.has(out[out.length - 1]?.text ?? "")) { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let value = "";
      while (j < n && text[j] !== c && text[j] !== "\n") {
        if (text[j] === "\\") { value += text[j + 1] ?? ""; j += 2; } else value += text[j++];
      }
      out.push({ kind: "string", text: value });
      i = j + 1;
      continue;
    }
    if (c === "`") {
      const from = ++i, open = templates.length;
      skipTemplateText();
      // With nothing to fill in, what it says is known: carried beside the kind, since it's no import by itself.
      out.push({ kind: "other", text: "`", ...(templates.length === open ? { template: text.slice(from, i - 1).replace(/\\(.)/g, "$1") } : {}) });
      continue;
    }
    if (c === "/" && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && text[j] !== "\n") {
        const d = text[j];
        if (d === "\\") { j += 2; continue; }
        if (d === "[") inClass = true;
        else if (d === "]") inClass = false;
        else if (d === "/" && !inClass) { closed = true; break; }
        j++;
      }
      if (closed) {
        j++;
        while (j < n && /[a-z]/i.test(text[j])) j++;
        out.push({ kind: "other", text: "/regex/" });
        i = j;
        continue;
      }
    }
    if (/[A-Za-z_$]/.test(c) || c.charCodeAt(0) > 127) {
      let j = i + 1;
      while (j < n && (/[\w$]/.test(text[j]) || text.charCodeAt(j) > 127)) j++;
      out.push({ kind: "word", text: text.slice(i, j) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(text[j])) j++;
      out.push({ kind: "other", text: text.slice(i, j) });
      i = j;
      continue;
    }
    if (templates.length) {
      if (c === "{") templates[templates.length - 1]++;
      else if (c === "}") {
        if (templates[templates.length - 1] === 0) {
          templates.pop();
          i++;
          skipTemplateText();
          continue;
        }
        templates[templates.length - 1]--;
      }
    }
    out.push({ kind: "punct", text: c });
    i++;
  }
  return out;
}

export type ImportRef = { specifier: string; kind: "runtime" | "type" | "dynamic" };

/** True when the tokens between `{` and `}` name at least one binding and every one of
 *  them is `type`-prefixed (`{ type A, type B as C }`). */
function allTypeBindings(inner: Token[]): boolean {
  const parts: Token[][] = [[]];
  for (const t of inner) {
    if (t.kind === "punct" && t.text === ",") parts.push([]);
    else parts[parts.length - 1].push(t);
  }
  const bindings = parts.filter((p) => p.length > 0);
  if (!bindings.length) return false;
  // `type` alone, or `type as x`, is a value binding that happens to be called "type".
  return bindings.every((p) => p.length >= 2 && p[0].text === "type" && !(p[1].text === "as" && p.length === 3));
}

/** Every import and re-export in a source file, each marked runtime, type-only or dynamic. */
export function scanImports(text: string): ImportRef[] {
  const tokens = tokenise(text);
  const refs: ImportRef[] = [];
  const is = (t: Token | undefined, text: string): boolean => !!t && t.kind !== "string" && t.text === text;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== "word" || (t.text !== "import" && t.text !== "export")) continue;
    if (is(tokens[i - 1], ".")) continue;
    const next = tokens[i + 1];
    if (!next) continue;

    if (t.text === "import") {
      if (is(next, ".")) continue; // import.meta
      if (is(next, "(")) {
        const arg = tokens[i + 2];
        if (arg?.kind === "string") refs.push({ specifier: arg.text, kind: "dynamic" });
        continue;
      }
      if (next.kind === "string") {
        refs.push({ specifier: next.text, kind: "runtime" });
        continue;
      }
    } else if (!is(next, "*") && !is(next, "{") && !(is(next, "type") && (is(tokens[i + 2], "*") || is(tokens[i + 2], "{")))) {
      continue; // an ordinary export of something declared here
    }

    // The clause runs up to `from "<specifier>"`; a `;` first means there is no `from`.
    let j = i + 1;
    while (j < tokens.length && !is(tokens[j], ";") && !(is(tokens[j], "from") && tokens[j + 1]?.kind === "string" && !is(tokens[j - 1], ",") && j > i + 1 && !isBindingNamedFrom(tokens, i, j))) j++;
    if (j >= tokens.length || is(tokens[j], ";")) continue;
    const clause = tokens.slice(i + 1, j);
    const specifier = tokens[j + 1].text;

    let typeOnly = false;
    if (is(clause[0], "type") && clause.length > 1 && !is(clause[1], ",")) typeOnly = true;
    else if (is(clause[0], "{") && is(clause[clause.length - 1], "}")) typeOnly = allTypeBindings(clause.slice(1, -1));
    refs.push({ specifier, kind: typeOnly ? "type" : "runtime" });
    i = j + 1;
  }
  return refs;
}

/** `import { from } from "x"`: the first `from` sits inside the braces and is a binding. */
function isBindingNamedFrom(tokens: Token[], start: number, at: number): boolean {
  let depth = 0;
  for (let k = start + 1; k < at; k++) {
    if (tokens[k].kind !== "punct") continue;
    if (tokens[k].text === "{") depth++;
    else if (tokens[k].text === "}") depth--;
  }
  return depth > 0;
}

// --- the graph ----------------------------------------------------------------------

export type ImportGraph = {
  /** Every source file, as a path relative to the root with forward slashes. */
  files: string[];
  /** file → the files it loads at runtime through a static import or re-export. */
  edges: Map<string, string[]>;
  /** Dynamic import() calls of files inside the root. They are not edges. */
  dynamic: { from: string; to: string }[];
};

const SOURCE = /\.(ts|tsx|mts)$/;

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    // A test beside its module is not part of what runs: nothing imports it, so it can't be in a cycle.
    else if (SOURCE.test(name) && !name.endsWith(".d.ts") && !/\.test\.(ts|tsx|mts)$/.test(name)) out.push(full);
  }
}

/** The file a relative specifier names, or null. Source imports say `.js` for a `.ts` file. */
function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(/\.js$/, ".ts"),
    base.replace(/\.jsx$/, ".tsx"),
    base.replace(/\.js$/, ".tsx"),
    base.replace(/\.mjs$/, ".mts"),
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
  ];
  for (const c of candidates) if (SOURCE.test(c) && existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

/** Build the runtime import graph of every source file under `root`, however deep. */
export function buildImportGraph(root: string): ImportGraph {
  const abs: string[] = [];
  walk(root, abs);
  const name = (file: string): string => relative(root, file).split(sep).join("/");
  const inside = new Set(abs);
  const edges = new Map<string, string[]>();
  const dynamic: ImportGraph["dynamic"] = [];
  for (const file of abs) {
    const targets = new Set<string>();
    for (const ref of scanImports(readFileSync(file, "utf8"))) {
      if (ref.kind === "type") continue;
      const target = resolveSpecifier(file, ref.specifier);
      if (!target || !inside.has(target)) continue;
      if (ref.kind === "dynamic") dynamic.push({ from: name(file), to: name(target) });
      else targets.add(name(target));
    }
    edges.set(name(file), [...targets].sort());
  }
  return { files: abs.map(name), edges, dynamic };
}

/** The cycles: every group of files that can each reach the others (a strongly connected
 *  component of more than one file), plus any file that imports itself. Sorted, so the
 *  answer is the same on every run. */
export function findCycles(graph: ImportGraph): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;

  // Tarjan's algorithm, with its own stack so a deep graph cannot overflow the call stack.
  for (const start of graph.files) {
    if (index.has(start)) continue;
    const work: { node: string; next: number }[] = [{ node: start, next: 0 }];
    index.set(start, counter);
    low.set(start, counter++);
    stack.push(start);
    onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const targets = graph.edges.get(frame.node) ?? [];
      if (frame.next < targets.length) {
        const to = targets[frame.next++];
        if (!index.has(to)) {
          index.set(to, counter);
          low.set(to, counter++);
          stack.push(to);
          onStack.add(to);
          work.push({ node: to, next: 0 });
        } else if (onStack.has(to)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(to)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        for (;;) {
          const member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
          if (member === frame.node) break;
        }
        if (component.length > 1 || (graph.edges.get(frame.node) ?? []).includes(frame.node)) out.push(component.sort());
      }
    }
  }
  return out.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

/** The edges that run between two files of the same cycle: the ones holding it together. */
export function edgesInside(graph: ImportGraph, cycle: string[]): { from: string; to: string }[] {
  const members = new Set(cycle);
  const out: { from: string; to: string }[] = [];
  for (const from of cycle) for (const to of graph.edges.get(from) ?? []) if (members.has(to)) out.push({ from, to });
  return out;
}

/** The same graph with every dynamic import() counted as an edge: what would be a cycle if
 *  the lazy imports were ordinary ones. */
export function withDynamicEdges(graph: ImportGraph): ImportGraph {
  const edges = new Map([...graph.edges].map(([from, to]): [string, string[]] => [from, [...to]]));
  for (const d of graph.dynamic) edges.set(d.from, [...new Set([...(edges.get(d.from) ?? []), d.to])].sort());
  return { ...graph, edges };
}

// --- the command --------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const root = resolve(args.find((a) => !a.startsWith("--")) ?? join(dirname(fileURLToPath(import.meta.url)), "..", "src"));
  const graph = args.includes("--lazy") ? withDynamicEdges(buildImportGraph(root)) : buildImportGraph(root);
  const cycles = findCycles(graph);
  const edgeCount = [...graph.edges.values()].reduce((sum, to) => sum + to.length, 0);
  console.log(`${graph.files.length} files, ${edgeCount} runtime edges, ${graph.dynamic.length} dynamic import() calls, ${cycles.length} cycle${cycles.length === 1 ? "" : "s"}`);
  for (const cycle of cycles) {
    console.log(`\nCycle of ${cycle.length}: ${cycle.join(", ")}`);
    if (args.includes("--edges")) for (const e of edgesInside(graph, cycle)) console.log(`  ${e.from} -> ${e.to}`);
  }
  if (args.includes("--dynamic")) {
    console.log("\nDynamic import() calls (not edges):");
    for (const d of graph.dynamic) console.log(`  ${d.from} -> ${d.to}`);
  }
  process.exitCode = cycles.length ? 1 : 0;
}
