// One source file, read for a walkthrough's facts (facts.service.ts): what each of its lines
// belongs to, and the names it uses.
//
// Units: the definitions a change is counted by. A line belongs to the outermost definition it's
// in (a function, a constant, a type), or inside a class or module to the member it's in, and in a
// test file to the innermost `test(...)` or `it(...)`, and what's outside every test there (its
// helpers, its mocks) is loose. The comment directly above a definition is that definition's. One line that declares several names (`const a = 1, b = 2`) is each one's.
// A line in no definition is loose: an import, a comment, or other code.
//
// Names: for JavaScript and TypeScript, every name the file uses (calls, values read, types, JSX),
// what each import brings in and from where, and the names bound inside functions, which hide an
// import of the same name. That's what lets a use be followed through the file's imports, and
// never by the name alone. For other languages only the code index's references are known, and a
// use can be followed no further than the file itself.
//
// Definitions come from the code index's tags (code/tags.service.ts); comments, imports and names
// from the same tree-sitter parse.

import type { Tree, TreeCursor } from "web-tree-sitter";
import type { PieceKind } from "../../shared/walkthrough.js";
import { extractTags } from "../code/tags.service.js";
import { langOf, parseWith, TOO_SLOW, type Lang } from "../code/treesitter.service.js";

// ---------- Units ----------

export type Unit = {
  name: string;       // as a piece is named: `Class.method` for a member, `suite › test` for a test in a suite
  own: string;        // its own name, as the code writes it
  kind: PieceKind;
  line: number;       // the definition itself
  endLine: number;
  from: number;       // the first line of the comment above it (its own first line when there's none)
  col: number;        // where its name starts on its line
  top: boolean;       // defined at the top of the file, so other files can import it by name
};
export type Loose = "imports" | "comment" | "code";
export type Units = {
  lines: string[];
  /** A test file whose tests are its units: its other definitions are loose lines. */
  testy: boolean;
  all: Unit[];
  /** The unit a line is in. Several only where one line declares several names and `col` doesn't say which. */
  at(line: number, col?: number): Unit[];
  /** What a line in no unit is; null for a blank one. */
  loose(line: number): Loose | null;
  /** A name defined at the top of the file. */
  top(name: string): Unit | undefined;
};

const KINDS: Record<string, PieceKind> = {
  function: "function", macro: "function", method: "method", class: "class", module: "module", test: "test",
  interface: "type", type: "type", enum: "type", constant: "constant", var: "constant", field: "constant", property: "constant",
};
const kindOf = (tag: string): PieceKind => KINDS[tag] ?? "constant";
// What holds members that are pieces of their own, and what counts as one.
const HOLDS = new Set<PieceKind>(["class", "module"]);
const MEMBER = new Set<PieceKind>(["method", "function", "constant", "class", "type"]);

// Top-level statements that bring names in, in the grammars the code index has.
const IMPORTS = /^(import_statement|import_declaration|import_from_statement|future_import_statement|use_declaration|using_directive|namespace_use_declaration|preproc_include|package_clause|package_declaration|extern_crate_declaration)$/;
const isComment = (type: string) => type === "comment" || type.endsWith("_comment");

type Def = { name: string; kind: PieceKind; line: number; endLine: number; from: number; col: number; depth: number; up: Def | null; in: Def[] };

/** A file's units; null when there's no grammar for it or it couldn't be parsed. */
export async function readUnits(file: string, text: string, o: { tests?: boolean } = {}): Promise<Units | null> {
  const lang = langOf(file);
  if (!lang) return null;
  const tags = await extractTags(file, text);
  if (!tags) return null;
  const lines = text.split("\n");
  const marks = await parseWith(lang, text, (tree) => marksOf(tree, lines));
  if (!marks || marks === TOO_SLOW) return null;

  // Each definition under the one it's inside, by the depth the tags give.
  const tops: Def[] = [];
  const open: Def[] = [];
  for (const t of tags) {
    if (!t.def) continue;
    open.length = Math.min(open.length, t.depth);
    const up = open[t.depth - 1] ?? null;
    let from = t.line;
    while (from > 1 && marks.comments.has(from - 1)) from--;
    const d: Def = { name: t.name, kind: kindOf(t.kind), line: t.line, endLine: t.endLine, from, col: t.col, depth: t.depth, up, in: [] };
    (up ? up.in : tops).push(d);
    open[t.depth] = d;
  }

  const units = new Map<Def, Unit>();
  const unitOf = (d: Def, name: string): Unit => {
    let u = units.get(d);
    if (!u) units.set(d, (u = { name, own: d.name, kind: d.kind, line: d.line, endLine: d.endLine, from: d.from, col: d.col, top: d.depth === 0 }));
    return u;
  };
  const holds = (d: Def, line: number) => d.from <= line && line <= d.endLine;
  // Of the definitions that hold a line, the one `col` is in: the last whose name starts at or before it.
  const pick = (found: Def[], line: number, col?: number): Def[] => {
    if (found.length < 2 || col === undefined) return found;
    const before = found.filter((d) => d.line < line || d.col <= col);
    return [before[before.length - 1] ?? found[0]];
  };
  // From a definition at the top of the file down to the unit the line is in.
  const down = (top: Def, line: number, col?: number): Unit => {
    const chain = [top];
    for (let next; (next = pick(chain[chain.length - 1].in.filter((d) => holds(d, line)), line, col)[0]); ) chain.push(next);
    const tests = chain.filter((d) => d.kind === "test");
    if (tests.length) return unitOf(tests[tests.length - 1], tests.map((d) => d.name).join(" › "));
    let i = 0;
    while (HOLDS.has(chain[i].kind) && chain[i + 1] && MEMBER.has(chain[i + 1].kind)) i++;
    return unitOf(chain[i], chain.slice(0, i + 1).map((d) => d.name).join("."));
  };
  const testy = !!o.tests && tags.some((t) => t.def && t.kind === "test");
  const at = (line: number, col?: number): Unit[] => pick(tops.filter((d) => holds(d, line)), line, col).map((d) => down(d, line, col)).filter((u) => !testy || u.kind === "test");

  // Every unit there is, for a file that's all new or all gone: each line asked once.
  const all: Unit[] = [];
  const seen = new Set<Unit>();
  for (let n = 1; n <= lines.length; n++) for (const u of at(n)) if (!seen.has(u)) { seen.add(u); all.push(u); }

  const topNames = new Map<string, Unit>();
  for (const u of all) if (u.top && !topNames.has(u.name)) topNames.set(u.name, u);
  return {
    lines, testy, all, at,
    loose: (line) => (!(lines[line - 1] ?? "").trim() ? null : marks.comments.has(line) ? "comment" : marks.imports.has(line) ? "imports" : "code"),
    top: (name) => topNames.get(name),
  };
}

// The lines that are nothing but comment, and the lines of top-level imports.
function marksOf(tree: Tree, lines: string[]): { comments: Set<number>; imports: Set<number> } {
  const comments = new Set<number>(), imports = new Set<number>();
  const cursor = tree.walk();
  try {
    // (Comments anywhere: one above a method or a test is that member's.)
    for (let more = cursor.gotoFirstChild(), depth = 1; more && depth > 0; ) {
      const type = cursor.nodeType;
      if (isComment(type)) {
        const a = cursor.startPosition, b = cursor.endPosition;
        const alone = !(lines[a.row] ?? "").slice(0, a.column).trim() && !(lines[b.row] ?? "").slice(b.column).trim();
        if (alone) for (let r = a.row; r <= b.row; r++) comments.add(r + 1);
      } else if (depth === 1 && (IMPORTS.test(type) || (type === "export_statement" && cursor.currentNode.childForFieldName("source")))) {
        for (let r = cursor.startPosition.row; r <= cursor.endPosition.row; r++) imports.add(r + 1);
      }
      if (!isComment(type) && cursor.gotoFirstChild()) { depth++; continue; }
      while (!(more = cursor.gotoNextSibling())) { if (!cursor.gotoParent() || --depth === 0) break; }
    }
  } finally { cursor.delete(); }
  return { comments, imports };
}

// ---------- Names ----------

export type Ref = { name: string; line: number; col: number; via?: string };  // via: `ns.name`, for a namespace import
export type Import = { local: string; name: string; from: string };           // name: as the other file exports it, "default" or "*"
export type Names = {
  /** The file's imports were read: its uses can be followed into other files. */
  followed: boolean;
  refs: Ref[];
  imports: Map<string, Import>;                                  // by the name used here
  bound: Map<string, number[]>;                                  // names declared or taken as parameters, and on which lines
  reexports: { name: string; orig: string; from: string }[];     // export { orig as name } from "…"
  stars: string[];                                               // export * from "…"
  renamed: Map<string, string>;                                  // export { local as name }
  defaultName: string | null;                                    // what `export default` names
};

const JS = new Set<Lang>(["typescript", "tsx", "javascript"]);
export const followsImports = (file: string): boolean => { const l = langOf(file); return !!l && JS.has(l); };

/** The names a file uses; null when there's no grammar for it or it couldn't be parsed. */
export async function readNames(file: string, text: string): Promise<Names | null> {
  const lang = langOf(file);
  if (!lang) return null;
  if (!JS.has(lang)) {
    const tags = await extractTags(file, text);
    if (!tags) return null;
    return { ...noNames(), refs: tags.filter((t) => !t.def && t.kind !== "import").map((t) => ({ name: t.name, line: t.line, col: t.col })) };
  }
  const names = await parseWith(lang, text, (tree) => namesOf(tree));
  return !names || names === TOO_SLOW ? null : names;
}
const noNames = (): Names => ({ followed: false, refs: [], imports: new Map(), bound: new Map(), reexports: [], stars: [], renamed: new Map(), defaultName: null });

// Where a name is declared, not used: the `name` of these.
const DECLARES = new Set(["variable_declarator", "function_declaration", "function_expression", "generator_function", "generator_function_declaration", "function_signature", "class_declaration", "abstract_class_declaration", "class", "enum_declaration", "internal_module", "module", "type_alias_declaration", "interface_declaration", "type_parameter"]);
// And the parameters of these.
const TAKES = new Set(["function_declaration", "function_expression", "arrow_function", "method_definition", "generator_function", "generator_function_declaration", "function_signature", "method_signature", "abstract_method_signature", "call_signature", "construct_signature", "function_type", "constructor_type"]);
const unquote = (s: string) => s.replace(/^['"`]|['"`]$/g, "");

function namesOf(tree: Tree): Names {
  const out: Names = { ...noNames(), followed: true };
  const bind = (name: string, line: number) => { const had = out.bound.get(name); if (had) had.push(line); else out.bound.set(name, [line]); };
  const cursor = tree.walk();
  // One frame per node the walk is inside: whether names there are being declared, and for `a.b` what `a` is.
  type Frame = { type: string; binding: boolean; object?: string };
  const frames: Frame[] = [{ type: cursor.nodeType, binding: false }];
  try {
    for (let more = cursor.gotoFirstChild(); more && frames.length; ) {
      const type = cursor.nodeType, field = cursor.currentFieldName, up = frames[frames.length - 1];
      let skip = false;
      if (frames.length === 1 && type === "import_statement") { readImport(cursor, out); skip = true; }
      else if (frames.length === 1 && type === "export_statement") skip = readExport(cursor, out);
      let binding = up.binding;
      if (field === "name" && DECLARES.has(up.type)) binding = true;
      else if ((field === "parameters" || field === "parameter") && TAKES.has(up.type)) binding = true;
      else if (field === "parameter" && up.type === "catch_clause") binding = true;
      else if (field === "left" && up.type === "for_in_statement") binding = true;
      else if (field === "body" || field === "value" || field === "right" || type === "type_annotation" || type === "decorator" || type === "computed_property_name") binding = false;
      // (`{ a: b }` in a pattern: `b` is declared, though it's the pair's value.)
      if (field === "value" && up.type === "pair_pattern") binding = up.binding;

      if (!skip) {
        const at = () => { const p = cursor.startPosition; return { line: p.row + 1, col: p.column }; };
        if (type === "identifier") {
          if (binding) bind(cursor.nodeText, at().line);
          else {
            out.refs.push({ name: cursor.nodeText, ...at() });
            if (field === "object" || field === "module") up.object = cursor.nodeText;
          }
        } else if (type === "shorthand_property_identifier_pattern") bind(cursor.nodeText, at().line);
        else if (type === "shorthand_property_identifier") out.refs.push({ name: cursor.nodeText, ...at() });
        else if (type === "type_identifier") {
          if (field === "name" && DECLARES.has(up.type)) bind(cursor.nodeText, at().line);
          else if (up.type === "nested_type_identifier" && up.object) out.refs.push({ name: cursor.nodeText, ...at(), via: up.object });
          else out.refs.push({ name: cursor.nodeText, ...at() });
        } else if (type === "property_identifier" && field === "property" && up.type === "member_expression" && up.object) {
          out.refs.push({ name: cursor.nodeText, ...at(), via: up.object });
        }
      }
      if (!skip && cursor.gotoFirstChild()) { frames.push({ type, binding }); continue; }
      while (!(more = cursor.gotoNextSibling())) { if (!cursor.gotoParent()) break; frames.pop(); if (frames.length === 0) break; }
    }
  } finally { cursor.delete(); }
  return out;
}

// import a, { b, c as d }, * as e from "…"
function readImport(cursor: TreeCursor, out: Names): void {
  const node = cursor.currentNode;
  const source = node.childForFieldName("source");
  if (!source) return;
  const from = unquote(source.text);
  for (const clause of node.namedChildren) {
    if (clause?.type !== "import_clause") continue;
    for (const part of clause.namedChildren) {
      if (!part) continue;
      if (part.type === "identifier") out.imports.set(part.text, { local: part.text, name: "default", from });
      else if (part.type === "namespace_import") { const n = part.namedChildren.find((c) => c?.type === "identifier"); if (n) out.imports.set(n.text, { local: n.text, name: "*", from }); }
      else if (part.type === "named_imports") {
        for (const spec of part.namedChildren) {
          if (spec?.type !== "import_specifier") continue;
          const name = spec.childForFieldName("name"), alias = spec.childForFieldName("alias");
          if (name) out.imports.set((alias ?? name).text, { local: (alias ?? name).text, name: unquote(name.text), from });
        }
      }
    }
  }
}

// What an export statement says of other files and other names. True when there's nothing in it to walk.
function readExport(cursor: TreeCursor, out: Names): boolean {
  const node = cursor.currentNode;
  const source = node.childForFieldName("source");
  const clause = node.namedChildren.find((c) => c?.type === "export_clause");
  const specs = (clause?.namedChildren ?? []).filter((s) => s?.type === "export_specifier").map((s) => {
    const name = s!.childForFieldName("name"), alias = s!.childForFieldName("alias");
    return name ? { orig: unquote(name.text), name: unquote((alias ?? name).text) } : null;
  }).filter((s): s is { orig: string; name: string } => !!s);
  if (source) {
    const from = unquote(source.text);
    if (clause) for (const s of specs) out.reexports.push({ ...s, from });
    else if (!node.namedChildren.some((c) => c?.type === "namespace_export")) out.stars.push(from);
    return true;
  }
  if (clause) { for (const s of specs) out.renamed.set(s.name, s.orig); return true; }
  if (node.children.some((c) => c?.type === "default")) {
    const named = node.childForFieldName("declaration")?.childForFieldName("name") ?? node.childForFieldName("value");
    if (named && (named.type === "identifier" || named.type === "type_identifier")) out.defaultName = named.text;
  }
  return false;
}
