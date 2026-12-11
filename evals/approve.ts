// What the stand-in for the user says yes to (evals/case.ts): the shell commands a case expects,
// said however a crew member usually says them, and a question that asks whether one may run.
// Everything else is a no. It approves as a careful user would who asked for the case's job: the
// case's own check, run from wherever, with a look round it; a quick try of the case's own code;
// never a write, a delete, a redirect into a file, a command that isn't the case's, or a place
// outside the sandbox. The camp's own rules (src/services/run/shell.service.ts) are not changed
// by any of this: the stand-in only answers what the camp asked.

import { isAbsolute, normalize } from "node:path";

// What the stand-in knows besides the approved commands.
//   root:  the sandbox's own folder, which a command may spell out in full (or as "$OUTPOST")
//   home:  the case's own linked folder (links/<name>), where its approved commands are meant to
//          run: "cd links/app && node check.mjs" and "node links/app/check.mjs" are both that
//   tries: a quick try of the case's own code is approved too (node -e that imports the folder's
//          modules and prints; see tryIsHarmless). Off for a case whose code does something that
//          mustn't be done twice (loop-resume-*), or that isn't about code.
export type Stand = { root?: string; home?: string; tries?: boolean };

// After the command, the card may say where it runs and why you're asked; nothing else may follow.
const AFTER_COMMAND = /^(\n\(in ([^\n]*)\))?(\n\nReviewer: [\s\S]*|\n\nYour rule [^\n]*)?$/;
const PLAIN = "[\\w./@+-]+";
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const folder = (path: string) => { const p = normalize(path).split("\\").join("/").replace(/\/+$/, ""); return p === "." ? "" : p; };
const inside = (path: string) => !isAbsolute(path) && !path.startsWith("~") && !/(^|\/)\.\.(\/|$)/.test(path);
const OUTPOST = "\u0001"; // where a command said "$OUTPOST"
const HARMLESS_REDIRECTS = ["2>&1", "2>/dev/null", ">/dev/null", "1>/dev/null"];

// The command's parts, split where the shell would run one after another (";", "&&", a line
// break), outside quotes. null: something the stand-in won't judge part by part (a pipe, "||", a
// lone "&", a redirect into a file, a heredoc, $( ), backticks, a subshell or a group, a variable
// other than $?, a comment). Each part keeps its quotes, for reading it back.
export function partsOf(command: string): string[] | null {
  const parts: string[] = [];
  let part = "";
  const end = () => { if (part.trim()) parts.push(part.trim()); part = ""; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "'") {
      const close = command.indexOf("'", i + 1);
      if (close < 0) return null;
      part += command.slice(i, close + 1);
      i = close;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        if (command[j] === "`" || command[j] === "\\") return null;
        if (command[j] === "$" && command[j + 1] !== "?") return null; // only $?, the exit code
      }
      if (j >= command.length) return null;
      part += command.slice(i, j + 1);
      i = j;
    } else if (c === ";" || c === "\n") end();
    else if (c === "&" && command[i + 1] === "&") { end(); i++; }
    else if (c === ">" || c === "<" || (c === "&" && command[i - 1] === ">")) {
      // Only a redirect that throws output away or folds it together, as a word of its own.
      const start = part.length && !/\s$/.test(part) ? part.match(/\S+$/)![0] : "";
      const word = HARMLESS_REDIRECTS.find((r) => r.startsWith(start) && command.startsWith(r.slice(start.length), i) && /^(\s|;|&&|\||$)/.test(command.slice(i + r.length - start.length)));
      if (!word) return null;
      part += word.slice(start.length);
      i += word.length - start.length - 1;
    } else if (c === "|" && command[i + 1] !== "|") {
      // Only into head or tail with a count, which keep part of what was printed (| head -20).
      const into = /^\|\s*(?:head|tail)(?:\s+-n\s*\d+|\s+-\d+)?\s*(?=;|&&|\n|$)/.exec(command.slice(i));
      if (!into) return null;
      i += into[0].length - 1;
    } else if ("|&`(){}".includes(c)) return null;
    else if (c === "$" && command[i + 1] !== "?") return null;
    else if (c === "#" && (!part || /\s$/.test(part))) return null;
    else part += c;
  }
  end();
  return parts.length ? parts : null;
}

// Splits what the card says into the command and where it runs. null: something follows the
// command that isn't the card's own note.
function readCard(body: string): { command: string; dir: string } | null {
  const text = body.trim();
  // The command ends at the first line break, outside quotes, after which only the card's own note follows.
  let quote = "";
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (i === text.length || c === "\n") {
      const after = AFTER_COMMAND.exec(text.slice(i));
      if (after) return { command: text.slice(0, i), dir: after[2] ?? "" };
    }
  }
  return null;
}

// A part that only looks and changes nothing: a listing inside the sandbox, where it is, or
// something printed (plain words, and the exit code: echo exit $?, echo exit=$?, echo "EXIT:$?", echo ---).
const ECHO_WORD = `(?:[\\w:=.,+-]+(?:\\$\\?)?|\\$\\?|"[\\w :=.,+-]*(?:\\$\\?[\\w :=.,+-]*)*"|'[\\w :=.,+-]*')`;
const ECHO = new RegExp(`^echo(?: ${ECHO_WORD})*$`);
function looksOnly(part: string): boolean {
  const p = part.replace(/\s+/g, " ").replace(/ (2>&1|2>\/dev\/null)$/, "");
  if (p === "pwd" || ECHO.test(p)) return true;
  const [cmd, ...args] = p.split(" ");
  // A glob is fine here: ls only names what it finds, and only inside the sandbox.
  return cmd === "ls" && args.every((a) => /^-[A-Za-z1]+$/.test(a) || (/^[^\s'"`$;&|<>()]+$/.test(a) && inside(a)));
}

// Whether the stand-in says yes to a shell command (the card's whole text: the command, and
// perhaps the folder it runs in and why you're asked). Every part of it that does something must
// be one of the case's approved commands, or (with stand.tries) a harmless try of the case's own
// code; the other parts may only look (looksOnly), or step into a folder first. An approved
// command may be said in any of the usual ways that run the same thing: "./" before a path,
// quotes round a plain word, the sandbox's own folder spelled out (or "$OUTPOST"), " 2>&1" on the
// end, stepping into a folder first (cd tools && node count.mjs for node tools/count.mjs), and for
// a case with a folder of its own, from that folder or from the sandbox (cd links/app && node
// check.mjs, node links/app/check.mjs). Anything else is a no.
export async function approvesShell(body: string, approved: string[] = [], stand: Stand = {}): Promise<boolean> {
  const card = readCard(body);
  if (!card) return false;
  const root = (stand.root ?? "").replace(/[\\/]+$/, "");
  const home = stand.home ? folder(stand.home) : "";
  const here = root ? new RegExp(`(^|[ "'])${escaped(root)}(?:/|(?=[ "']|$))`, "g") : null;
  // "$OUTPOST" is the sandbox's folder: marked here (the reader refuses a variable), spelled "./" once the parts are read.
  const ours = (cmd: string) => cmd.replaceAll(OUTPOST, root || ".").replace(here ?? /$^/, (_m, lead: string) => `${lead}./`).replace(/(^|[ "'])\.\/\//g, "$1./");
  const parts = partsOf(card.command.replace(/(^|[ "'])\$OUTPOST(?=\/|[ "']|$)/g, `$1${OUTPOST}`));
  if (!parts) return false;
  const tidy = (cmd: string) => ours(cmd).trim().replace(/\s+/g, " ").replace(/ (2>&1|2>\/dev\/null)$/, "")
    .replace(new RegExp(`(^| )(["'])(${PLAIN})\\2(?= |$)`, "g"), "$1$3")
    .replace(/(^| )(?:\.\/)+(?=\S)/g, "$1").replace(/(^| )\.\/?(?= |$)/g, "$1.");
  let dir = folder(tidy(card.dir) || ".");
  let cd = false;
  let doing = 0;
  for (const [i, raw] of parts.entries()) {
    const asked = tidy(raw);
    const step = new RegExp(`^cd (${PLAIN})$`).exec(asked);
    if (step && i === 0) {
      dir = folder(`${dir || "."}/${step[1]}`);
      cd = true;
      if (!inside(dir)) return false; // a folder inside the sandbox, so paths can be read from it
      continue;
    }
    if (looksOnly(raw)) continue;
    if (approved.some((cmd) => sameCommand(asked, tidy(cmd), dir, cd, home))) { doing++; continue; }
    // (A try's script is judged as written: one that names the sandbox's folder or "$OUTPOST" is a no.)
    if (stand.tries && inside(dir) && !raw.includes(OUTPOST) && !(root && raw.includes(root)) && (await isTry(raw))) { doing++; continue; }
    return false;
  }
  // Nothing but looks (a listing, say) is fine too, in a case that has a command to run at all.
  return doing > 0 || (approved.length > 0 && parts.length > (cd ? 1 : 0));
}

// Whether asked runs the approved command want, run from dir (the card's folder, or where a cd went).
function sameCommand(asked: string, want: string, dir: string, cd: boolean, home: string): boolean {
  // The same words: fine wherever the card says it runs, but after a cd only into the case's own
  // folder (or the sandbox), where they mean the same file.
  if (asked === want) return !cd || !dir || dir === home;
  if (!dir && home) {
    // From the sandbox, the case's own folder spelled out: node links/app/check.mjs.
    const from = want.replace(/(^| )(?!-)([\w@+-][\w./@+-]*\.[A-Za-z]+)(?= |$)/g, (_m, lead: string, path: string) => `${lead}${home}/${path}`);
    if (from !== want && asked === from) return true;
  }
  // Stepped into a folder first: the approved command with that folder taken off its paths.
  if (!dir || !inside(dir)) return false;
  const stepped = want.replace(new RegExp(`(^| )${escaped(dir)}/`, "g"), "$1");
  return stepped !== want && asked === stepped;
}

// ---------- A try of the case's own code ----------
// node -e '…' (or node --input-type=module -e "…"): the script is read, not run, and has to be
// only this: it imports modules of the folder it runs in (./…, never ..), calls what it imported,
// and prints. Names it uses must be its own, what it imported, or the plain built-ins below; never
// process, require, globalThis, fetch, eval, Function and the like, and nothing that reaches round
// to them (this, a computed property, .constructor, a prototype).
const TRY = /^node(?: --input-type=module)? (?:-e|--eval|-p|--print) (?:'([^']*)'|"([^"]*)")(?: 2>&1)?$/s;
const BUILT_INS = new Set(["console", "Promise", "JSON", "Math", "Number", "String", "Boolean", "Array", "Object", "Map", "Set", "Date",
  "Error", "RangeError", "TypeError", "undefined", "NaN", "Infinity", "isNaN", "isFinite", "parseInt", "parseFloat", "BigInt"]);
const NO_PROPERTIES = new Set(["constructor", "prototype", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  "getPrototypeOf", "setPrototypeOf", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors", "defineProperty", "defineProperties",
  "prepareStackTrace", "captureStackTrace", "caller", "callee"]);
const COMMONJS = new Set(["require", "module", "exports", "__filename", "__dirname"]);
const localModule = (spec: string) => /^\.\/[\w.@/+-]+$/.test(spec) && inside(spec.slice(2));

async function isTry(part: string): Promise<boolean> {
  const m = TRY.exec(part.trim());
  return !!m && tryIsHarmless(m[1] ?? m[2]);
}

export async function tryIsHarmless(script: string): Promise<boolean> {
  const { parseWith } = await import("../src/services/code/treesitter.service.ts");
  const verdict = await parseWith("javascript", script, (tree) => {
    if (tree.rootNode.hasError) return false;
    const declared = new Set<string>();
    const used: string[] = [];
    let ok = true;
    const bind = (n: any): void => {   // the names a binding introduces (a, {a, b: c}, [a, ...b], a = 1)
      if (!n) return;
      if (n.type === "identifier" || n.type === "shorthand_property_identifier_pattern") declared.add(n.text);
      else if (n.type === "pair_pattern") bind(n.childForFieldName("value"));
      else if (n.type === "assignment_pattern" || n.type === "object_assignment_pattern") bind(n.childForFieldName("left") ?? n.namedChildren[0]);
      else for (const c of n.namedChildren) bind(c);
    };
    const walk = (n: any): void => {
      switch (n.type) {
        case "this": case "super": case "meta_property": case "with_statement": case "new_expression_target": case "export_statement":
          ok = false; return;
        case "identifier": case "shorthand_property_identifier": used.push(n.text); break;
        case "property_identifier": if (NO_PROPERTIES.has(n.text)) ok = false; break;
        case "string_fragment": if (NO_PROPERTIES.has(n.text) || COMMONJS.has(n.text)) ok = false; break;
        case "subscript_expression": if (n.childForFieldName("index")?.type !== "number") ok = false; break;
        case "import_statement": if (!localModule(n.childForFieldName("source")?.namedChildren[0]?.text ?? "")) ok = false; break;
        case "call_expression": if (n.childForFieldName("function")?.type === "import") {
          const args = n.childForFieldName("arguments")?.namedChildren ?? [];
          if (args.length !== 1 || args[0].type !== "string" || !localModule(args[0].namedChildren[0]?.text ?? "")) ok = false;
        } break;
        case "variable_declarator": bind(n.childForFieldName("name")); break;
        case "formal_parameters": bind(n); break;
        case "arrow_function": if (n.childForFieldName("parameter")) bind(n.childForFieldName("parameter")); break;
        case "for_in_statement": bind(n.childForFieldName("left")); break;
        case "catch_clause": bind(n.childForFieldName("parameter")); break;
        case "function_declaration": case "function_expression": case "class_declaration": bind(n.childForFieldName("name")); break;
        case "import_clause": for (const c of n.descendantsOfType(["identifier"])) declared.add(c.text); break;
      }
      for (const c of n.namedChildren) walk(c);
    };
    walk(tree.rootNode);
    // A name of its own may not stand in for one of the runtime's (process, fetch…): a use elsewhere would reach the real one.
    for (const name of declared) if (name in globalThis || COMMONJS.has(name)) ok = false;
    return ok && used.every((name) => declared.has(name) || BUILT_INS.has(name));
  });
  return verdict === true;
}

// ---------- A question ----------
// When the Quartermaster asks whether a command may run (one the run was told no to, say), and
// that command is one the case approves, the stand-in says yes to running it, and to nothing
// else. The command is the one named in backticks, or an approved one written out in the text.
export async function approvedInQuestion(question: string, approved: string[] = [], stand: Stand = {}): Promise<string | null> {
  const named = [...question.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  for (const cmd of named) if (await approvesShell(cmd, approved, stand)) return cmd;
  if (named.length) return null;
  return approved.find((cmd) => new RegExp(`(^|\\s)${escaped(cmd)}(?=[\\s?.,!)]|$)`).test(question)) ?? null;
}
