// What a line of shell really runs. One reader, for every place that has to know: the rules that
// refuse or ask and the commands that run without asking (shell.service.ts), and the journal
// (oplog.service.ts). They used to read a command each in its own way, and so disagreed about
// "git -C web push", "sudo -E git push" and "npm --version false run x".
//
// readCommand() returns every simple command the line runs, at any depth:
//   - split on ; && || | |& & and newlines, with what's inside ( ), { }, $( ), ` ` and <( ) as
//     commands of their own, and quotes, backslashes, comments and redirects taken off; what a
//     function, a case, a [[ ]] test and a list (name=(…)) hold is read the same way
//   - shell keywords (if, then, do, !…) and NAME=value in front are dropped
//   - wrappers are seen through, flags and all: sudo, env, nice, time, timeout, command, exec,
//     nohup and the like; sh -c '…', a shell fed a here-document, eval, trap, xargs, find -exec,
//     git's own ways of running a command, npx and "npm exec", a word pnpm or bun runs as a program
//   - a path to the program is cut to its name (/usr/bin/git is git, git-push is git push)
//   - git's global options (-C, -c, --git-dir, --work-tree…) and a package manager's options before
//     its command (npm --silent install) are taken off, and npm's short names are written out
//     (npm i is npm install)
//   - a value in front that gets run (EDITOR='…', GIT_SSH_COMMAND='…') is read as a command too
//
// A shell's own words count only bare and where a command starts: '[[', \case and "if" in quotes are
// programs of that name, and the line after them is still read. A [[ ]], a case or a ${ } left open
// at the end, or a quote the reader can't follow inside ${ }, makes the whole line unreadable.
//
// Which shell will run the line isn't known here (/bin/sh is bash on macOS, dash on Debian and
// Ubuntu), so what bash and a POSIX sh take differently is read both ways and both readings are
// returned: "[[ x || git push ]]" is one test in bash and, in dash, a program called [[ and then
// git push; "((git push))" is arithmetic in bash and two subshells in dash; "echo hi &>f git push"
// is one echo in bash and an echo in the background, then git push, in dash. A line a POSIX sh
// refuses outright adds nothing. Text for a shell named as bash, zsh or ksh is read that way only.
//
// A name the line itself gives out is followed where it's used later: an alias or a "hash -p"
// entry to what it stands for, a function to its body (already read where it's written); a use of
// such a name has "calls" set, so nothing takes "npm test" for the check when npm is a function.
//
// What it can't know, it says: a command that is a variable or comes out of another command, text
// handed to eval or sh -c that isn't known until it runs, a shell or an interpreter that reads its
// commands from somewhere the line doesn't show (a pipe, a file on stdin, <( ); "sh -", su and
// ssh with no command are shells like that), an option of git, a wrapper or a package manager it
// doesn't know (it may take the next word, or not), git's settings handed over in the environment
// or from a file, a "git -c" setting that isn't on the list of ones known to run nothing, an alias
// whose value isn't plain words, a line it can't parse. Callers treat
// that as a reason to ask, never as safe: a confident wrong reading is the worst it can give. A
// word whose text isn't known until the line runs has HOLE where that text goes, or QHOLE when
// that text is inside double quotes: "$X" is one word whatever X holds, where a bare $X may turn
// out to be no word or several.
//
// It reads words. What a script, a program, a git alias kept in a config file or an npm script
// goes on to run is out of its sight, and so is what another program does with its arguments
// (ssh host git push, python3 -c '…'): for those the rules look for a command named in them
// (shell.service.ts) and ask.

export const HOLE = "\0";
export const QHOLE = "\x01";
export const holed = (text: string): boolean => text.includes(HOLE) || text.includes(QHOLE);

export type Ran = {
  // The program's name and its arguments, with everything above taken off: ["git", "push", "origin"].
  // Empty for a part that only adds to a file (>> log).
  words: string[];
  // The same command as it stood in the line, quotes off: the program as written (a path, if it
  // was one), its global options still in place, npm's short names as typed.
  written: string[];
  // The forms it had on the way in, outermost first: ["sudo","-E","git","push"] for sudo -E git push.
  layers: string[][];
  // What it was run through, outermost first: "sudo", "env", "sh" (any shell's -c or stdin), "xargs"…
  through: string[];
  // It is run by a command that is listed too (xargs, find -exec, eval, trap, git, npx): the
  // command that carries it says what kind of thing the line is, and this is there for the rules.
  inner?: true;
  // The program as written, when it was given as a path.
  path?: string;
  // Global options taken off, each with its value if it has one: [["-C", "web"], ["--no-pager"]].
  options: string[][];
  // NAME=value put in front of it (the shell's, env's and sudo's).
  assigns: string[];
  // It adds to a file (>> anything but /dev/null): run again, it adds again.
  appends: boolean;
  // It reads a here-document or a here-string, and the text it's fed (for a shell this is read as
  // commands; for any other program it's there for the rules, which look for a command named in it).
  fed?: true;
  feeds?: string;
  // Why it can't be told what this runs. Never safe: ask.
  unknown?: string;
  // Its name is one the line itself gives to something else (a function, an alias, hash -p): what
  // runs is that, which is listed too where it can be followed.
  calls?: true;
};
// sets: NAME=value that stands alone in the line, with no command after it.
export type Reading = { runs: Ran[]; unreadable?: true; sets?: string[] };

// ---------- The parts of a line ----------
// reads: it takes its input from a file (< file). within: it stands inside a group, a subshell or a
// loop, whose own input (a pipe, a file, a here-document) is its input too.
type Meta = { fed?: { text: string; literal: boolean }; reads?: true };
// bare: for each word, whether it was written with no quote, backslash or $ in it. Only such a word
// can be one of the shell's own (if, case, [[, {): '[[' and \case are programs of that name.
// from: the part whose output is piped into this one.
type Raw = { words: string[]; bare: boolean[]; appends: boolean; piped: boolean; within: boolean; meta: Meta; from?: Raw };
// bashOnly: the line has something that means one thing to bash and another to a POSIX sh.
// stopped: read as a POSIX sh, the line is refused part-way (a syntax error): nothing after that runs.
// defs: the functions it defines.
type Parsed = { parts: Raw[]; bashOnly: boolean; stopped: boolean; defs: string[] };
class Refused extends Error {}
// Arithmetic: numbers, names and operators only, so nothing in it is run. (No [ ]: a list's index is
// worked out as arithmetic of its own, and may hold a command.)
const ARITH = /^[\w\s+\-*/%<>=!&|^~?:,.]*$/;
const ARITH_COMMAND = /^[\w\s+\-*/%<>=!&|^~?:,.;]*$/; // (( … )) and for (( ; ; ))
// Words that open and close something that holds commands.
const OPENS = new Set(["if", "while", "until", "for", "select", "case"]);
const CLOSES = new Set(["fi", "done", "esac"]);

// null when the line can't be read with confidence: an unclosed quote or bracket, a here-document
// with no end, a case or a [[ that isn't closed, a ${ } with a command or a quote within a quote in
// it, a command in a case pattern, $'…' with \' in it (bash and sh end it at different places).
// posix: read it as a POSIX sh does (dash, which is /bin/sh on Debian and Ubuntu), where [[ is a
// command like any other, (( is two subshells and &> is "&" then ">".
function parse(src: string, posix = false): Parsed | null {
  const parts: Raw[] = [];
  const defs: string[] = [];
  let bashOnly = false;
  let i = 0;
  let level = 0; // how many ( ) and $( ) deep
  let mark = 0; // how many parts there were when the line being read began: a POSIX sh that refuses a line runs none of it
  let docs: { delim: string; strip: boolean; literal: boolean; meta: Meta }[] = []; // here-documents whose text starts on the next line
  const fail = (): never => { throw new SyntaxError("unreadable"); };
  const refuse = (): never => { throw new Refused(); };
  // i is on the newline that ends a line with << on it: the text of each here-document follows, up to its closing word.
  const bodies = (): void => {
    const waiting = docs;
    docs = [];
    for (const d of waiting) {
      const start = i + 1;
      let pos = start, end = -1;
      while (end < 0) {
        if (pos > src.length) fail();
        const nl = src.indexOf("\n", pos);
        const lineEnd = nl < 0 ? src.length : nl;
        const line = src.slice(pos, lineEnd);
        if ((d.strip ? line.replace(/^\t+/, "") : line) === d.delim) { end = pos; i = lineEnd; }
        else if (nl < 0) fail();
        else pos = nl + 1;
      }
      d.meta.fed = { text: src.slice(start, end), literal: d.literal };
      if (d.literal) continue;
      // With its closing word unquoted, the shell runs the $( ) and ` ` in the text.
      const back = i;
      for (let j = start; j < end; j++) {
        if (src[j] === "\\") { j++; continue; }
        if (src[j] === "$" && src[j + 1] === "(") { i = j + 2; level++; read(")"); level--; if (i >= end) fail(); j = i; }
        else if (src[j] === "`") { i = j; ticks(false); if (i >= end) fail(); j = i; }
      }
      i = back;
    }
  };
  // i is on a backtick: the commands up to the one that closes it are parts of their own, and i is
  // left on that one. Inside, \` \\ and \$ are the shell's way of writing ` \ and $, so a backtick
  // written \` opens another command within this one.
  const ticks = (quoted: boolean): void => {
    let text = "", j = i + 1;
    for (; j < src.length && src[j] !== "`"; j++) {
      const n = src[j + 1];
      if (src[j] === "\\" && n !== undefined && ("`\\$".includes(n) || (quoted && n === '"'))) j++;
      text += src[j];
    }
    if (j >= src.length) fail();
    const found = parse(text, posix);
    if (!found) fail();
    for (const p of found!.parts) p.within = true;
    parts.push(...found!.parts); defs.push(...found!.defs); bashOnly ||= found!.bashOnly;
    i = j;
  };
  // at is on the $ of a ${: where the } that closes it is. Quoted text inside is passed over, as
  // every shell does (${a:-"}"}); a command inside, or a quote inside one that is itself in quotes,
  // is more than this follows.
  const closing = (at: number, quoted: boolean): number => {
    for (let j = at + 2; j < src.length; j++) {
      const d = src[j];
      if (d === "}") return j;
      if (d === "\\") j++;
      else if (d === "`" || (d === "$" && (src[j + 1] === "(" || src[j + 1] === "'"))) fail();
      else if (d === "$" && src[j + 1] === "{") j = closing(j, quoted);
      else if (d === "'" || d === '"') {
        if (quoted) fail();
        if (d === "'") { j = src.indexOf("'", j + 1); if (j < 0) fail(); continue; }
        for (j++; j < src.length && src[j] !== '"'; j++) {
          if (src[j] === "\\") j++;
          else if (src[j] === "`" || (src[j] === "$" && (src[j + 1] === "(" || src[j + 1] === "{"))) fail();
        }
        if (j >= src.length) fail();
      }
    }
    return fail();
  };
  // Reads from i up to `closer` (")"; the end of the line when there's none), leaving i on it.
  // quiet: the words are a list's values (name=(a b c)), so only a command inside one of them is run.
  const read = (closer?: string, quiet = false): void => {
    let words: string[] = [], bare: boolean[] = [], word: string | null = null, appends = false, piped = false, meta: Meta = {};
    let plain = true; // the word being read has no quote, backslash or $ in it so far
    let from: Raw | undefined; // the part whose output the next one is piped
    let cond = false; // inside [[ … ]], where ( ) | & < > are part of the test
    let cases = 0, pattern = false; // case … esac that are open, and whether a pattern comes next
    let open = 0; // { }, if … fi, loops and cases that are open
    let group = false; // a ( … ) has just closed: only a redirect or one of the shell's own words may follow it
    let target: "over" | "append" | "text" | "in" | null = null; // what the word after a redirect is
    // The words in front are the shell's own (if, then, !…), so the next one stands where a command does.
    const front = (n: number) => words.slice(0, n).every((w, k) => bare[k] && BEFORE.has(w));
    const add = (text: string, written = false) => { word = (word ?? "") + text; if (!written) plain = false; };
    const endWord = () => {
      if (word === null) return;
      if (target === "append") appends ||= word !== "/dev/null";
      else if (target === "text") meta.fed = { text: word, literal: true };
      else if (target === "in") meta.reads = true;
      else if (target === null) {
        if (group && posix && !(plain && (BEFORE.has(word) || CLAUSE.has(word)))) refuse(); // ( … ) ]]
        words.push(word); bare.push(plain);
        const n = words.length;
        if (plain) {
          if (word === "[[" && !posix && front(n - 1)) { cond = true; bashOnly = true; }
          else if (word === "]]" && cond) cond = false;
          else if (word === "in" && n >= 3 && words[n - 3] === "case" && bare[n - 3] && front(n - 3)) { words = []; bare = []; cases++; pattern = true; } // case X in: patterns follow
          else if (word === "esac" && n === 1 && cases) cases--;
          if (front(n - 1)) { if (OPENS.has(word)) open++; else if (CLOSES.has(word) && open) open--; }
        }
      }
      target = null; word = null; plain = true;
    };
    const endPart = (pipe = false) => {
      endWord();
      if (cond) fail(); // a [[ that isn't closed before its command ends
      if (target === "append") appends = true; // >> with nothing after it
      let made: Raw | undefined;
      if (!quiet && (words.length || appends)) parts.push(made = { words, bare, appends, piped, within: level > 0 || open > 0, meta, ...(from ? { from } : {}) });
      from = pipe ? made : undefined;
      words = []; bare = []; appends = false; target = null; piped = pipe; meta = {}; group = false;
    };
    const inner = (skip: number, close: string, quoted = false) => { i += skip; level++; read(close); level--; add(quoted ? QHOLE : HOLE); };
    const tick = (quoted = false) => { ticks(quoted); add(quoted ? QHOLE : HOLE); };
    const dollar = (quoted: boolean) => { // at a $: a command, arithmetic, a ${ }, a $'…' or a variable
      const n = src[i + 1], hole = quoted ? QHOLE : HOLE;
      if (n === "(") {
        if (src[i + 2] === "(") {
          const end = src.indexOf("))", i);
          if (end > 0 && ARITH.test(src.slice(i + 3, end).replace(/\$\{?\w+\}?/g, "0"))) { add(hole); i = end + 1; return; }
        }
        return inner(2, ")", quoted);
      }
      if (n === "{") { const end = closing(i, quoted); add(hole); i = end; return; }
      if (!quoted && n === "'") { // $'…': text with \n and the like written out
        let j = i + 2;
        for (; j < src.length && src[j] !== "'"; j++) if (src[j] === "\\") { if (src[j + 1] === "'") fail(); j++; } // \' goes on in bash and ends it in sh
        if (j >= src.length) fail();
        add(HOLE); i = j; return;
      }
      if (!quoted && n === '"') { plain = false; return; } // $"…" is "…"
      const name = src.slice(i + 1).match(/^([A-Za-z_]\w*|[0-9?$!#@*-])/)?.[0];
      if (!name) { add("$"); return; }
      add(hole); i += name.length;
    };
    const hereDoc = (at: number): number => { // at what follows <<: its closing word, quoted or not
      let j = at, strip = false, delim = "", literal = false;
      if (src[j] === "-") { strip = true; j++; }
      while (src[j] === " " || src[j] === "\t") j++;
      for (; j < src.length && !/[\s;&|<>()]/.test(src[j]); j++) {
        const d = src[j];
        if (d === "'" || d === '"') { const e = src.indexOf(d, j + 1); if (e < 0) fail(); delim += src.slice(j + 1, e); literal = true; j = e; }
        else if (d === "\\") { literal = true; j++; if (j < src.length) delim += src[j]; }
        else delim += d;
      }
      if (!delim) fail();
      docs.push({ delim, strip, literal, meta });
      return j - 1;
    };
    for (; i < src.length; i++) {
      const c = src[i], next = src[i + 1];
      if (pattern) { // a case's pattern, up to its ")": it runs nothing
        if (c === " " || c === "\t") continue;
        if (c === "\n") { if (docs.length) bodies(); continue; }
        if (c === "#") { while (i + 1 < src.length && src[i + 1] !== "\n") i++; continue; }
        pattern = false;
        if (!/^esac(?![\w-])/.test(src.slice(i, i + 5))) {
          let j = c === "(" ? i + 1 : i;
          for (; j < src.length && src[j] !== ")"; j++) {
            const d = src[j];
            if (d === "\\") j++;
            else if (d === "'") { j = src.indexOf("'", j + 1); if (j < 0) fail(); }
            else if (d === '"') {
              for (j++; j < src.length && src[j] !== '"'; j++) {
                if (src[j] === "\\") j++;
                else if (src[j] === "`" || (src[j] === "$" && (src[j + 1] === "(" || src[j + 1] === "{"))) fail();
              }
              if (j >= src.length) fail();
            }
            else if (d === "$" && src[j + 1] === "{") j = closing(j, false);
            // a command in a pattern, no ")" on this line, or something a pattern doesn't hold
            else if (d === "`" || (d === "$" && (src[j + 1] === "(" || src[j + 1] === "'")) || "\n;(&<>".includes(d)) fail();
          }
          if (j >= src.length) fail();
          i = j;
          continue;
        }
      }
      if (cond && plain && word === "]]" && ")|&<>".includes(c)) endWord(); // ]] with what ends the command right after it
      if (closer && c === closer && !cond) { endPart(); if (cases) fail(); return; }
      if (c === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) fail();
        add(src.slice(i + 1, end)); i = end;
      } else if (c === '"') {
        add("");
        for (i++; src[i] !== '"'; i++) {
          if (i >= src.length) fail();
          const d = src[i];
          if (d === "\\") { i++; if (src[i] !== "\n") add("$`\"\\".includes(src[i]) ? src[i] : "\\" + src[i]); }
          else if (d === "$") dollar(true);
          else if (d === "`") tick(true);
          else add(d);
        }
      } else if (c === "\\") { i++; plain = false; if (i < src.length && src[i] !== "\n") add(src[i]); }
      else if (c === "$") { plain = false; dollar(false); }
      else if (c === "`") tick();
      else if (cond && "()|&<>".includes(c)) add(c);
      else if (c === "#" && word === null) { while (i + 1 < src.length && src[i + 1] !== "\n") i++; }
      else if (c === " " || c === "\t") endWord();
      else if (c === ";" && cases && (next === ";" || next === "&")) { endPart(); i++; if (src[i + 1] === "&") i++; pattern = true; } // ;; ;& ;;&: the next pattern
      else if (c === ";") endPart();
      else if (c === "\n") { endPart(); if (docs.length) bodies(); if (!level && !open && !cases) mark = parts.length; }
      // &> and &>>: to bash, both outputs into a file. (To a POSIX sh, "&" and then ">": the branch below.)
      else if (c === "&" && next === ">" && !posix) { bashOnly = true; endWord(); i += src[i + 2] === ">" ? 2 : 1; target = src[i] === ">" && src[i - 1] === ">" ? "append" : "over"; }
      else if (c === "&" || c === "|") { endPart(c === "|" && next !== "|"); if (next === c || (c === "|" && next === "&")) i++; }
      else if ((c === "<" || c === ">") && next === "(") inner(2, ")"); // <( ) and >( ) run what's inside
      else if (c === "<" || c === ">") {
        if (word !== null && plain && /^\d+$/.test(word)) { word = null; plain = true; } else endWord(); // 2>…: the descriptor
        if (c === "<" && next === "<") {
          if (src[i + 2] === "<") { i += 2; target = "text"; } // <<< word
          else i = hereDoc(i + 2);
        } else if (c === "<" && next === ">") { i++; target = "append"; } // <> writes into it without emptying it first
        else if (c === ">" && next === ">") { i++; target = "append"; }
        else if (c === "<" && next !== "&") target = "in"; // < file
        else { if (next === "&" || next === "|") i++; target = "over"; } // <&0, > file, >| file, 2>&1, >&file
      } else if (c === "(") {
        const empty = src.slice(i, i + 12).match(/^\([ \t]*\)/);
        if (empty && (word !== null ? !words.length || (words.length === 1 && words[0] === "function") : words.length === 1 || (words.length === 2 && words[0] === "function"))) {
          // name() { … }: a function being defined. What it holds is read as commands of this line.
          defs.push(word ?? words[words.length - 1]);
          word = null; plain = true; words = []; bare = []; i += empty[0].length - 1;
        } else if (word !== null && !posix && /^[A-Za-z_]\w*\+?=$/.test(word)) { i++; level++; read(")", true); level--; add(HOLE); } // name=(a b c)
        else if (word !== null) posix ? refuse() : fail(); // ( in the middle of a word: no POSIX sh takes it
        else if (next === "(" && !posix && (!words.length || words.every((w, k) => bare[k] && (w === "for" || BEFORE.has(w))))) { // (( … )): arithmetic, to bash
          const end = src.indexOf("))", i);
          if (end < 0 || !ARITH_COMMAND.test(src.slice(i + 2, end).replace(/\$\{?\w+\}?/g, "0"))) fail();
          bashOnly = true;
          i = end + 1;
        } else if (posix && words.length && words[words.length - 1] === "for" && bare[words.length - 1]) refuse(); // for ((…)): not a POSIX sh's
        else if (posix && !front(words.length)) refuse(); // ( after a command's words: no POSIX sh takes it ([[ x =~ (a|b) ]])
        else { endPart(); i++; level++; read(")", quiet); level--; group = true; }
      }
      else if (c === ")") fail(); // one that closes nothing
      else if ((c === "{" || c === "}") && word === null && !words.length && (c === "}" || /\s/.test(next ?? " "))) { if (c === "{") open++; else if (open) open--; } // { …; } groups
      // What the shell fills in from the folder's file names, or spreads out ({a,b}), isn't known here.
      else if (c === "*" || c === "?") add(HOLE);
      else if (c === "[" && !((word === null || word === "[") && (next === undefined || /[\s[]/.test(next)))) add(HOLE); // not the [ and [[ commands
      else if (c === "{" && next !== "}" && !(word === null && /\s/.test(next ?? " "))) add(HOLE); // {} is find's and xargs's own; a { alone opens a group (then { …; })
      else add(c, true);
    }
    if (closer) fail();
    endPart();
    if (cases) fail(); // a case with no esac
  };
  try { read(); if (docs.length) fail(); return { parts, bashOnly, stopped: false, defs }; }
  catch (e) { return e instanceof Refused ? { parts: parts.slice(0, mark), bashOnly, stopped: true, defs } : null; }
}

// The line as each kind of shell would take it. Commands run through /bin/sh, which is bash on a
// Mac and dash on Debian and Ubuntu, and three things mean something else to each: [[ … ]] (to dash
// a command called [[, so a || or && inside it starts a new command), (( … )) (to dash two ( ), with
// commands in them) and &> (to dash "&", then ">"). A line with one of those is read both ways, and
// what either would run is listed. bash: the text is for a shell known to be bash (bash -c '…').
function partsOf(src: string, bash = false): { parts: Raw[]; defs: string[] } | null {
  const a = parse(src);
  if (!a || bash || !a.bashOnly) return a;
  const b = parse(src, true);
  if (!b) return null;
  const seen = new Set(a.parts.map((p) => JSON.stringify(p)));
  return { parts: [...a.parts, ...b.parts.filter((p) => !seen.has(JSON.stringify(p)))], defs: [...a.defs, ...b.defs] };
}

// ---------- What each part runs ----------
// Words that stand in front of a command without being one, and clauses that run nothing themselves
// (what's inside them is read as parts of its own).
const BEFORE = new Set(["if", "then", "elif", "else", "do", "while", "until", "!", "{"]);
const CLAUSE = new Set(["for", "select", "case", "fi", "done", "esac", "}"]);
const ASSIGN = /^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/;
const DEPTH = 4;

// A wrapper's own flags, so the command after them is found: bare (letters that take nothing),
// valued (letters that take the next word, or the rest of their own), glued (letters whose value
// can only be the rest of their own word), long and longValued (names without the dashes), skip
// (words of its own before the command), assigns (NAME=value may come before the command), digits
// (-10), split (a letter whose value is itself the start of the command line: env -S).
type Spec = { bare?: string; valued?: string; glued?: string; long?: string[]; longValued?: string[]; skip?: number; assigns?: boolean; digits?: boolean; split?: string };
const WRAPPERS: Record<string, Spec> = {
  sudo: { bare: "AbEHiKklnPSsVv", valued: "CDghpRrTtUu", assigns: true,
    long: ["preserve-env", "login", "shell", "set-home", "non-interactive", "stdin", "askpass", "background", "reset-timestamp", "remove-timestamp", "validate", "list", "bell", "no-update"],
    longValued: ["user", "group", "host", "prompt", "chdir", "chroot", "role", "type", "close-from", "command-timeout", "other-user"] },
  doas: { bare: "nLs", valued: "uCa" },
  env: { bare: "i0v", valued: "uCP", split: "S", assigns: true, long: ["ignore-environment", "null", "debug", "block-signal", "default-signal", "ignore-signal", "list-signal-handling"], longValued: ["unset", "chdir", "split-string"] },
  nice: { valued: "n", digits: true, longValued: ["adjustment"] },
  ionice: { bare: "t", valued: "cnpPu", longValued: ["class", "classdata", "pid", "pgid", "uid"], long: ["ignore"] },
  nohup: {},
  time: { bare: "ahlpv", valued: "of", long: ["append", "verbose", "portability", "quiet"], longValued: ["output", "format"] },
  timeout: { bare: "v", valued: "sk", long: ["preserve-status", "foreground", "verbose"], longValued: ["signal", "kill-after"], skip: 1 },
  gtimeout: { bare: "v", valued: "sk", long: ["preserve-status", "foreground", "verbose"], longValued: ["signal", "kill-after"], skip: 1 },
  command: { bare: "p" },
  exec: { bare: "cl", valued: "a" },
  builtin: {},
  stdbuf: { valued: "ioe", longValued: ["input", "output", "error"] },
  gstdbuf: { valued: "ioe", longValued: ["input", "output", "error"] },
  setsid: { bare: "cfw", long: ["ctty", "fork", "wait"] },
  caffeinate: { bare: "dimsu", valued: "tw" },
  noglob: {}, nocorrect: {},
  unbuffer: { bare: "p" },
  busybox: {}, toybox: {},
  chronic: { bare: "ve" },
  watch: { bare: "bcdegtpxrw", valued: "nq", long: ["beep", "color", "differences", "errexit", "chgexit", "no-title", "precise", "exec", "no-rerun", "no-wrap"], longValued: ["interval", "equexit"] },
  flock: { bare: "senuxo", valued: "wE", long: ["shared", "exclusive", "nonblock", "unlock", "close", "verbose"], longValued: ["timeout", "conflict-exit-code"], skip: 1 },
  xcrun: { bare: "vlnk", long: ["verbose", "log", "no-cache", "kill-cache", "run"], longValued: ["sdk", "toolchain"] },
};
for (const gnu of ["env", "nice", "nohup", "time"]) WRAPPERS["g" + gnu] = WRAPPERS[gnu]; // GNU's, as Homebrew names them
// The command line left once a wrapper's own flags are off. null: a flag it doesn't know, so where
// the command starts can't be told.
function afterFlags(args: string[], spec: Spec): string[] | null {
  let a = args, i = 0;
  while (i < a.length) {
    const w = a[i];
    if (w === "--") { i++; break; }
    if (spec.assigns && ASSIGN.test(w)) { i++; continue; }
    if (w === "-" && spec.bare?.includes("i")) { i++; continue; } // env -
    if (!w.startsWith("-") || w === "-") break;
    if (holed(w)) return null;
    if (w.startsWith("--")) {
      const eq = w.indexOf("=");
      const name = w.slice(2, eq < 0 ? undefined : eq);
      if (eq >= 0) {
        if (!spec.long?.includes(name) && !spec.longValued?.includes(name)) return null;
        if (name === "split-string") { const text = splitString(w.slice(eq + 1)); if (!text) return null; a = [...a.slice(0, i), ...text, ...a.slice(i + 1)]; continue; }
        i++; continue;
      }
      if (spec.longValued?.includes(name)) {
        if (name === "split-string") { const text = splitString(a[i + 1] ?? ""); if (!text) return null; a = [...a.slice(0, i), ...text, ...a.slice(i + 2)]; continue; }
        i += 2; continue;
      }
      if (spec.long?.includes(name)) { i++; continue; }
      return null;
    }
    if (spec.digits && /^-\d+$/.test(w)) { i++; continue; }
    let took = 1; // words this flag used
    let again = false;
    for (let k = 1; k < w.length; k++) {
      const ch = w[k];
      if (spec.split?.includes(ch)) {
        const glued = k < w.length - 1;
        const text = splitString(glued ? w.slice(k + 1) : a[i + 1] ?? "");
        if (!text) return null;
        a = [...a.slice(0, i), ...text, ...a.slice(i + (glued ? 1 : 2))];
        again = true; break;
      }
      if (spec.valued?.includes(ch)) { if (k === w.length - 1) took = 2; break; }
      if (spec.glued?.includes(ch)) break;
      if (!spec.bare?.includes(ch)) return null;
    }
    if (again) continue;
    i += took;
  }
  return a.slice(i + (spec.skip ?? 0));
}
// env -S "git push": the text is the start of the command line. Only plain words are followed.
const splitString = (text: string): string[] | null => (/[\0\x01'"\\$#`]/.test(text) || !text.trim() ? null : text.trim().split(/\s+/));

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "csh", "tcsh", "mksh", "rbash", "yash"]);
// The ones that read [[ ]], (( )) and &> as bash does.
const BASH_LIKE = /^(bash|rbash|zsh|ksh|mksh)$/;
// git's global options: the ones that take the next word, and the ones that stand alone.
const GIT_VALUED = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source", "--shallow-file"]);
const GIT_VALUED_EQ = /^--(git-dir|work-tree|namespace|exec-path|super-prefix|config-env|attr-source|list-cmds|shallow-file)=/;
const GIT_BARE = new Set(["--no-pager", "-p", "--paginate", "-P", "--no-replace-objects", "--bare", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs",
  "--no-optional-locks", "--no-lazy-fetch", "--no-advice", "--exec-path"]);
// Options that end the line there: git prints something and runs no command.
const GIT_PRINTS = new Set(["--version", "-v", "--help", "-h", "--html-path", "--man-path", "--info-path"]);
// Settings that bring in more settings from a file, and names in the environment that do the same or
// hand git its settings outright: an alias may be among them, so what "git x" runs can't be told.
const GIT_BRINGS = /^(include|includeif)\./;
const GIT_ENV_SETTINGS = /^GIT_CONFIG(_|=)/;
// Names in the environment whose value is run as a command, by git or by whatever pages or edits.
export const ENV_RUNS = /^(GIT_(SSH_COMMAND|EDITOR|SEQUENCE_EDITOR|PAGER|EXTERNAL_DIFF|ASKPASS|SSH|PROXY_COMMAND)|EDITOR|VISUAL|PAGER|MANPAGER)=/;
// Settings whose value git runs as a command.
const GIT_RUNS = /^(core\.(editor|pager|sshcommand|fsmonitor|askpass|gitproxy|alternaterefscommand)|sequence\.editor|diff\.external|pager\..+|credential\.helper|credential\..+\.helper|gpg\.program|gpg\..+\.program|gpg\.ssh\.defaultkeycommand|(difftool|mergetool)\..+\.cmd|filter\..+\.(clean|smudge|process)|diff\..+\.(textconv|command)|merge\..+\.driver|uploadpack\.packobjectshook|sendemail\.(smtpserver|sendmailcmd|tocmd|cccmd|headercmd)|remote\..+\.(uploadpack|receivepack)|interactive\.difffilter|trailer\..+\.(cmd|command)|(browser|man)\..+\.cmd|web\.browser|submodule\..+\.update)$/;
// Settings known to only set something. Any other one given on the line may be one git runs (there
// are more of those than any list holds), so what the line runs can't be told.
const GIT_SETS = new RegExp("^(" + ["user\\.\\w+", "author\\.\\w+", "committer\\.\\w+", "color\\..+", "column\\..+", "advice\\..+", "init\\.defaultbranch", "safe\\.\\w+", "gc\\.\\w+", "pack\\.\\w+", "index\\.\\w+",
  "feature\\.\\w+", "status\\.\\w+", "log\\.\\w+", "format\\.\\w+", "blame\\.\\w+", "grep\\.\\w+", "apply\\.\\w+", "am\\.\\w+", "checkout\\.\\w+", "clean\\.\\w+", "clone\\.\\w+", "stash\\.\\w+", "tag\\.\\w+",
  "transfer\\.\\w+", "versionsort\\.\\w+", "worktree\\.\\w+", "fetch\\.\\w+", "pull\\.\\w+", "push\\.\\w+", "rebase\\.\\w+", "merge\\.\\w+", "diff\\.\\w+", "commit\\.\\w+", "branch\\..+", "rerere\\.\\w+",
  "maintenance\\.\\w+", "fsck\\.\\w+", "receive\\.\\w+", "protocol\\.[\\w.]+", "http\\..+", "i18n\\.\\w+", "interactive\\.singlekey", "credential\\.(usehttppath|username|interactive)", "gpg\\.(format|mintrustlevel)",
  "submodule\\.(recurse|fetchjobs|active)", "url\\.(https?|ssh|git):\\/\\/.*\\.(insteadof|pushinsteadof)",
  "core\\.(quotepath|autocrlf|eol|safecrlf|filemode|ignorecase|symlinks|longpaths|abbrev|precomposeunicode|untrackedcache|preloadindex|whitespace|compression|loosecompression|bare|logallrefupdates|commentchar|trustctime|checkstat|protecthfs|protectntfs|bigfilethreshold|sparsecheckout|sparsecheckoutcone|commitgraph|multipackindex|splitindex|excludesfile|attributesfile|worktree|fsync|fsyncmethod|deltabasecachelimit|packedgitlimit)",
].join("|") + ")$");

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "bunx"]);
// A package manager's options that may come before its command, each manager's own. bare: stands
// alone (npm lets true or false follow, which is how "npm --version false run x" ran x). valued:
// takes the next word. Any other flag: where the command starts can't be told.
type Pm = { bare: Set<string>; valued: Set<string>; commands?: Set<string> };
const words = (text: string) => new Set(text.split(" "));
const PM: Record<string, Pm> = {
  // npm's own list (its config definitions and shorthands).
  npm: {
    bare: words("--all -a --audit --bin-links --dev --dry-run --engine-strict --force -f --foreground-scripts --fund --global -g --if-present --ignore-scripts --include-workspace-root --iwr --install-links --json " +
      "--legacy-bundling --legacy-peer-deps --link --long -l --offline --optional --package-lock --package-lock-only --parseable -p --porcelain --prefer-dedupe --prefer-offline --prefer-online --production " +
      "--progress --save -S --save-bundle -B --save-dev -D --save-exact -E --save-optional -O --save-peer --save-prod -P --strict-peer-deps --timing --unicode --update-notifier --usage --help -h -H " +
      "--version -v --workspaces --ws -ws --yes -y --silent -s --quiet -q --verbose -d -dd -ddd --local"),
    valued: words("--prefix -C --workspace -w --loglevel --registry --reg --userconfig --globalconfig --cache --tag --otp --node-options --script-shell --depth --omit --include --viewer --git --shell --call -c " +
      "--location -L --message -m --before --access --audit-level --install-strategy --package --pack-destination --save-prefix --scope --editor --diff --which --cpu --os --libc --lockfile-version"),
  },
  pnpm: {
    bare: words("--silent -s --stream --parallel --recursive -r --aggregate-output --workspace-root -w --frozen-lockfile --offline --prefer-offline --ignore-scripts --if-present --prod -P --dev -D --global -g --force --json --long --parseable"),
    valued: words("--filter -F --dir -C --reporter --loglevel --workspace-concurrency"),
    commands: words("add install i update up upgrade remove rm uninstall un link ln unlink import rebuild rb prune fetch install-test it dedupe patch patch-commit patch-remove audit list ls la ll outdated why licenses " +
      "run run-script test t start stop restart exec dlx create env publish pack server store root bin setup init deploy doctor config c cat-file cat-index find-hash self-update approve-builds ignored-builds help " +
      "completion recursive multi m login logout whoami view info show search s se find token owner ping prefix profile pkg repo team unpublish unstar star stars access adduser bugs deprecate dist-tag docs edit " +
      "home issues version v"),
  },
  yarn: {
    bare: words("--silent -s --json --verbose --offline --frozen-lockfile --prefer-offline --ignore-scripts --production --prod --force --non-interactive --ignore-engines --ignore-platform --check-files --pure-lockfile --no-lockfile --flat"),
    valued: words("--cwd --mutex --modules-folder --cache-folder --registry --network-timeout"),
  },
  bun: {
    bare: words("--bun -b --silent --watch --hot --smol --if-present"),
    valued: words("--cwd --config --filter -F --env-file --preload --shell"),
    commands: words("run test x repl exec install i add a remove rm r update outdated link unlink publish patch pm info build init create upgrade audit why pack help"),
  },
};
const NPM_COMMANDS = ["access", "adduser", "audit", "bugs", "cache", "ci", "completion", "config", "dedupe", "deprecate", "diff", "dist-tag", "docs", "doctor", "edit", "exec", "explain", "explore",
  "find-dupes", "fund", "get", "help", "help-search", "init", "install", "install-ci-test", "install-test", "link", "login", "logout", "ls", "org", "outdated", "owner", "pack", "ping", "pkg", "prefix",
  "profile", "prune", "publish", "query", "rebuild", "repo", "restart", "root", "run", "sbom", "search", "set", "shrinkwrap", "star", "stars", "start", "stop", "team", "test", "token", "undeprecate",
  "uninstall", "unpublish", "unstar", "update", "version", "view", "whoami"];
const NPM_ALIASES: Record<string, string> = {
  "run-script": "run", rum: "run", urn: "run", i: "install", in: "install", ins: "install", inst: "install", insta: "install", instal: "install", isnt: "install", isnta: "install", isntal: "install",
  isntall: "install", add: "install", it: "install-test", cit: "install-ci-test", sit: "install-ci-test", "clean-install-test": "install-ci-test", "clean-install": "ci", ic: "ci", "install-clean": "ci",
  "isntall-clean": "ci", t: "test", tst: "test", x: "exec", un: "uninstall", unlink: "uninstall", remove: "uninstall", rm: "uninstall", r: "uninstall", up: "update", upgrade: "update", udpate: "update",
  ln: "link", c: "config", s: "search", se: "search", find: "search", v: "view", info: "view", show: "view", list: "ls", la: "ls", ll: "ls", "dist-tags": "dist-tag", author: "owner", home: "docs",
  issues: "bugs", ddp: "dedupe", create: "init", innit: "init", why: "explain", "add-user": "adduser", rb: "rebuild", verison: "version", ogr: "org",
};
const PM_ALIASES: Record<string, Record<string, string>> = {
  pnpm: { i: "install", t: "test", rm: "remove", un: "remove", uninstall: "remove", up: "update", upgrade: "update", "run-script": "run" },
  yarn: {},
  bun: { i: "install", a: "add", rm: "remove", r: "remove" },
};
// The command a package manager's word names: npm takes its short names and any start of a name
// that could only be one command (npm pub is npm publish).
function pmCommand(pm: string, sub: string): string {
  if (pm !== "npm") return Object.hasOwn(PM_ALIASES[pm] ?? {}, sub) ? PM_ALIASES[pm][sub] : sub;
  if (NPM_COMMANDS.includes(sub)) return sub;
  if (Object.hasOwn(NPM_ALIASES, sub)) return NPM_ALIASES[sub];
  const meant = new Set([...NPM_COMMANDS.filter((c) => c.startsWith(sub)), ...Object.keys(NPM_ALIASES).filter((a) => a.startsWith(sub)).map((a) => NPM_ALIASES[a])]);
  return meant.size === 1 ? [...meant][0] : sub;
}

// text: what this command is fed here (a here-document, a here-string). heard: what's piped to it
// that the line itself spells out (echo '…' | this). reads, within: its input comes from a file, or
// from whatever the group, loop or shell around it is given. bash: the text being read is for a
// shell known to be bash. bare: which of the part's words were written bare. sets, defs, aliases:
// what the whole line sets, the functions it defines and the names it gives (alias, hash -p).
type Ctx = { through: string[]; layers: string[][]; assigns: string[]; appends: boolean; piped: boolean; text?: { text: string; literal: boolean }; heard?: string; reads?: boolean; within?: boolean; bash?: boolean;
  bare?: boolean[]; inner?: true; fed?: true; depth: number; sets: string[]; defs: string[]; aliases: [string, string][] };
// A place commands are read from that isn't a file of its own: whatever this command is fed.
const STDIN = /^\/(dev\/(stdin|fd\/\d+)|proc\/self\/fd\/\d+)$/;
// A word that is nothing but text not known until the line runs: a variable, $( ), <( ).
const allHole = (word: string) => /^[\0\x01]+$/.test(word);
// Programs that run code written in their own language, and the flag that hands it to them on the line.
// The third: its flags that print something and run no code (each has its own: -v is node's version and python's "say more").
const INTERPRETERS: [RegExp, RegExp, RegExp][] = [
  [/^(python|pypy)[\d.]*$/, /^-[A-Za-z]*c$/, /^-V+$/],
  [/^(node|nodejs)$/, /^(-[A-Za-z]*[ep]|--eval|--print)$/, /^(-v|--v8-options|--completion-bash)$/],
  [/^(tsx|ts-node)$/, /^(-e|--eval|-p|--print)$/, /^-v$/],
  [/^perl[\d.]*$/, /^-[A-Za-z0-9]*[eE]$/, /^-[vV]$/],
  [/^ruby[\d.]*$/, /^-[A-Za-z]*e$/, /^-v$/],
  [/^php[\d.]*$/, /^-r$/, /^-[vim]$/],
  [/^(lua|rscript|osascript)$/, /^-e$/, /^-v$/],
  [/^(expect|tclsh)$/, /^-c$/, /^-v$/],
];
// The shell's own commands that work a word out as arithmetic, or as a name with an index: a $( )
// written into one as text ('a[$(…)]') is run when they do.
const WORKS_OUT = new Set(["[[", "[", "test", "read", "printf", "let", "unset", "mapfile", "readarray", "wait", "getopts"]);

function unwrap(words: string[], c: Ctx, out: Ran[]): void {
  let w = words, k = 0;
  // A word is the shell's own (if, {, done) only when it was written bare: 'if' and \done are programs of that name.
  const bare = c.bare;
  if (bare) c = { ...c, bare: undefined };
  const shells = () => bare?.[k] ?? true;
  const drop = (n: number) => { w = w.slice(n); k += n; };
  for (;;) {
    if (BEFORE.has(w[0]) && shells()) drop(1);
    // "function f {": what a function holds is read as commands of this line (the parser does the same for f() { … }).
    else if (w[0] === "function" && shells() && w.length > 1) { c.defs.push(w[1]); drop(w[2] === "()" ? 3 : 2); }
    else if (w[0] === "coproc" && shells()) drop(w[2] === "{" ? 3 : 1); // coproc NAME { …; }, coproc command
    else break;
  }
  if (!w.length || (CLAUSE.has(w[0]) && shells())) return;
  const assigns = [...c.assigns];
  while (w.length && ASSIGN.test(w[0])) { assigns.push(w[0]); w = w.slice(1); }
  const blank = (unknown: string): Ran => ({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns, appends: false, ...(c.inner ? { inner: true as const } : {}), unknown });
  // EDITOR='…' git commit, GIT_SSH_COMMAND='…' git fetch: the value is a command that gets run.
  // Text with $( ) or ` ` written into it ('a[$(…)]'), where the shell will work it out: what's inside those is run then.
  const worksOut = (list: string[], how: string) => {
    for (const text of list) {
      if (!/\$\(|`/.test(text)) continue;
      const found = c.depth > DEPTH ? null : partsOf(text, c.bash);
      if (!found) { out.push(blank("text the shell works out that can't be read")); continue; }
      for (const part of found.parts) if (part.within) readPart(part, { ...c, through: [...c.through, how], layers: [...c.layers, w], inner: true, depth: c.depth + 1 }, out);
    }
  };
  const valuesRun = (list: string[]) => {
    for (const a of list) {
      const value = a.slice(a.indexOf("=") + 1);
      // A value with $( ) or ` ` written into it as text (x='a[$(…)]') is a command waiting to be worked out: (( x )) and eval do that.
      if (!ENV_RUNS.test(a)) { worksOut([value], "env"); continue; }
      if (holed(value)) out.push(blank("a command put in the environment that isn't known until it runs"));
      else if (value.trim()) readInto(value, { ...c, through: [...c.through, "env"], layers: [...c.layers, w], inner: true, depth: c.depth + 1 }, out);
    }
  };
  if (!w.length) { // NAME=value alone
    if (assigns.some((a) => GIT_ENV_SETTINGS.test(a))) out.push(blank("git's settings are set here in a way that can't be read"));
    c.sets.push(...assigns.slice(c.assigns.length));
    if (c.depth <= DEPTH) valuesRun(assigns.slice(c.assigns.length));
    return;
  }
  const own = assigns.slice(c.assigns.length);
  c = { ...c, assigns };
  const feeds = [c.text?.text, c.heard].filter(Boolean).join("\n");
  const emit = (more: Partial<Ran> = {}) => {
    out.push({ words: w, written: w, layers: c.layers, through: c.through, options: [], assigns: c.assigns, appends: c.appends, ...(c.inner ? { inner: true as const } : {}), ...(c.fed ? { fed: true as const } : {}),
      ...(feeds ? { feeds } : {}), ...more });
  };
  // Its input isn't the line's own to see: a pipe, a file, or whatever the group, loop or shell around it is given.
  const fedUnseen = c.piped || c.reads || c.within;
  const cmd = w[0], args = w.slice(1);
  if (c.depth <= DEPTH) valuesRun(own);
  // "$OUTPUTS/run.sh": the folder isn't known, but in quotes the word is one path, and the program is the name it ends in.
  if (holed(cmd) && (cmd.includes(HOLE) || holed(cmd.slice(cmd.lastIndexOf("/") + 1)) || cmd.endsWith("/"))) return emit({ unknown: "the command itself isn't known until it runs" });
  const path = cmd.includes("/") ? cmd : undefined;
  const name = (path ? cmd.slice(cmd.lastIndexOf("/") + 1) || cmd : cmd).toLowerCase();
  const base: Partial<Ran> = { words: [name, ...args], ...(path ? { path } : {}) };
  if (c.depth > DEPTH) return emit({ ...base, unknown: "too many commands inside one another" });
  const under = (how: string, more: Partial<Ctx> = {}): Ctx => ({ ...c, through: [...c.through, how], layers: [...c.layers, w], depth: c.depth + 1, ...more });
  // Text that is itself a line of shell (sh -c '…', eval, a here-document fed to a shell).
  const code = (text: string, how: string, more: Partial<Ctx> = {}): void => {
    if (holed(text)) return void out.push({ words: [name], written: w, layers: c.layers, through: [...c.through, how], options: [], assigns: c.assigns, appends: c.appends, ...((more.inner ?? c.inner) ? { inner: true as const } : {}), unknown: "what it runs isn't known until it runs" });
    readInto(text, under(how, more), out);
  };

  // Wrappers: what runs is the command after their flags.
  const spec = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined; // (a program may be called "constructor")
  if (spec) {
    if (name === "command" && /^-[pvV]*[vV][pvV]*$/.test(args[0] ?? "")) return emit(base); // command -v git: looks it up, runs nothing
    const rest = afterFlags(args, spec);
    if (!rest) return emit({ ...base, unknown: `a flag of ${name} the reader doesn't know` });
    const flags = args.slice(0, args.length - rest.length); // its own flags, values and words (timeout's time)
    if (flags.some((f) => f.includes(HOLE))) return emit({ ...base, unknown: `a word in front of the command that isn't known until it runs` }); // timeout $T git status: $T may be several words
    if (spec.assigns) { const given = flags.filter((f) => ASSIGN.test(f)); c = { ...c, assigns: [...c.assigns, ...given] }; valuesRun(given); }
    // sudo -s, sudo -i, doas -s: a shell. Words after it are a line for that shell, and with none it reads its commands from stdin.
    const shell = name === "sudo" ? flags.some((f) => /^(-[AbEHKklnPSsVvi]*[si][A-Za-z]*|--shell|--login)$/.test(f)) : name === "doas" && flags.some((f) => /^-[nL]*s/.test(f));
    if (shell) return rest.length ? code(rest.join(" "), name) : emit({ ...base, unknown: "a shell that reads its commands from somewhere this can't see" });
    if (!rest.length) return emit(base);
    if (name === "watch") return code(rest.join(" "), name);
    if (name === "flock" && rest[0] === "-c") return rest[1] === undefined ? emit(base) : code(rest[1], name);
    return unwrap(rest, under(name), out);
  }
  if (name === "arch") {
    let a = args;
    while (a[0]?.startsWith("-")) a = a.slice(/^-(arch|e|d)$/.test(a[0]) ? 2 : 1);
    return a.length ? unwrap(a, under(name), out) : emit(base);
  }
  if (name === "su") {
    const k = args.findIndex((a) => a === "-c" || a === "--command" || a.startsWith("--command="));
    const text = k < 0 ? undefined : args[k].startsWith("--command=") ? args[k].slice(10) : args[k + 1];
    if (text !== undefined) return code(text, name, { bash: false });
    // No command: a shell, and what it's fed are its commands.
    if (c.text) return code(c.text.text, name, { bash: false });
    return fedUnseen ? emit({ ...base, unknown: "a shell that reads its commands from somewhere this can't see" }) : emit(base);
  }
  if (name === "ssh") {
    // ssh host, with no command: a shell on the other machine, and what it's fed are its commands.
    // (With a command, or fed a here-document, the rules look through those words.)
    const rest = afterFlags(args, { bare: "46AaCfGgKkMNnqsTtVvXxYy", valued: "BbcDEeFIiJLlmOoPpQRSWw" });
    const noShell = args.some((a) => /^-[46AaCfgKkMnqsTtvXxYy]*[NVG]/.test(a) || /^-[QOW]/.test(a));
    if (rest && rest.length <= 1 && !noShell && !c.text && fedUnseen) return emit({ ...base, unknown: "a shell on another machine that reads its commands from somewhere this can't see" });
    return emit(base);
  }
  if (SHELLS.has(name)) {
    let i = 0, runsText = false, fromStdin = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === "--" || a === "-") { i++; break; } // "sh -" ends the flags as "--" does, and reads its commands from stdin
      if (a.startsWith("-") && holed(a)) return emit({ ...base, unknown: "a flag of the shell that isn't known until it runs" });
      if (/^--(rcfile|init-file)$/.test(a)) { i++; continue; }
      if (a.startsWith("--")) continue;
      if (!/^[-+][A-Za-z]+$/.test(a)) break;
      if (a[0] === "-" && a.includes("c")) runsText = true;
      if (a[0] === "-" && a.includes("s")) fromStdin = true; // -s: its commands come from stdin, and the words after are theirs
      if (/[oO]$/.test(a)) i++; // -o pipefail, -O extglob
    }
    const bash = BASH_LIKE.test(name);
    if (runsText) return args[i] === undefined ? emit(base) : code(args[i], "sh", { bash });
    const script = fromStdin ? undefined : args[i];
    if (script !== undefined && allHole(script)) return emit({ ...base, unknown: "a shell run on something that isn't known until it runs" }); // bash <(…), bash $X
    if (script !== undefined && !STDIN.test(script)) return emit(base); // a script: what's in it is out of sight
    if (c.text) return code(c.text.text, "sh", { bash }); // sh <<'EOF' … EOF
    // No script and nothing fed to it here: its commands come down a pipe, from a file put on its
    // stdin, or from whatever the group or shell around it was fed.
    return emit({ ...base, unknown: "a shell that reads its commands from somewhere this can't see" });
  }
  if (name === "source" || name === ".") {
    const script = args[0] === "--" ? args[1] : args[0];
    if (script !== undefined && allHole(script)) return emit({ ...base, unknown: "it reads commands from something that isn't known until it runs" }); // source <(…)
    if (script !== undefined && STDIN.test(script)) return c.text ? code(c.text.text, "sh") : emit({ ...base, unknown: "it reads commands from somewhere this can't see" });
    return emit(base); // a script
  }
  // deno run -: its code comes from stdin.
  if (name === "deno" && args.includes("-") && !c.text) return emit({ ...base, unknown: "it reads its code from somewhere this can't see" });
  const interpreter = INTERPRETERS.find(([who]) => who.test(name));
  if (interpreter) {
    if (args.some((a) => a.startsWith("-") && holed(a))) return emit({ ...base, unknown: "a flag that isn't known until it runs" });
    const k = args.findIndex((a) => interpreter[1].test(a));
    const first = args.findIndex((a) => !a.startsWith("-") || a === "-");
    // Code on the line: all of it a variable, none of it can be read. (With only part of it one, the rules look through the rest.)
    if (k >= 0 && (first < 0 || k < first)) return args[k + 1] !== undefined && allHole(args[k + 1]) ? emit({ ...base, unknown: "code that isn't known until it runs" }) : emit(base);
    // No file to run: its code comes from stdin. Fed here, the rules look through that text; otherwise it's out of sight.
    if ((first < 0 || args[first] === "-" || STDIN.test(args[first]) || allHole(args[first])) && !c.text && !args.some((a) => /^(--version|--help|-h)$/.test(a) || interpreter[2].test(a) || /^-[A-Za-z]*m$/.test(a) || /^--(test|check|run)\b/.test(a))) {
      return emit({ ...base, unknown: "it reads its code from somewhere this can't see" });
    }
    return emit(base);
  }

  // Commands that run another one as part of their own work: they are listed, and so is what they run.
  if (name === "eval") {
    const text = (args[0] === "--" ? args.slice(1) : args).join(" ");
    if (holed(text)) return emit({ ...base, unknown: "what eval runs isn't known until it runs" });
    emit(base);
    return readInto(text, under(name, { inner: true }), out);
  }
  if (name === "alias") { // alias gp='git push': a later line may run it under that name
    emit(base);
    for (const a of args) { const eq = a.indexOf("="); if (eq > 0 && !a.startsWith("-")) { c.aliases.push([a.slice(0, eq), a.slice(eq + 1)]); code(a.slice(eq + 1), name, { inner: true }); } }
    return;
  }
  if (name === "hash") { // hash -p /usr/bin/git g: g is that program from here on
    const p = args.findIndex((a) => /^-[lrdt]*p$/.test(a));
    if (p >= 0 && args[p + 1] !== undefined) for (const given of args.slice(p + 2)) if (!given.startsWith("-")) c.aliases.push([given, holed(args[p + 1]) ? HOLE : args[p + 1].replace(/[^\w@%+=:,./-]/g, "\\$&")]);
    return emit(base);
  }
  if (name === "trap") {
    const a = args[0] === "--" ? args.slice(1) : args;
    if (a.length < 2 || a[0].startsWith("-") || a[0] === "" || /^\d+$/.test(a[0])) return emit(base);
    if (holed(a[0])) return emit({ ...base, unknown: "what trap runs isn't known until it runs" });
    emit(base);
    return readInto(a[0], under(name, { inner: true }), out);
  }
  if (name === "xargs" || name === "gxargs") {
    const XARGS: Spec = { bare: "0oprtx", valued: "EIJLnPRsSad", glued: "iel", long: ["null", "no-run-if-empty", "verbose", "interactive", "exit", "open-tty", "show-limits", "eof", "replace", "max-lines"],
      longValued: ["arg-file", "delimiter", "max-args", "max-procs", "max-chars", "process-slot-var"] };
    const rest = afterFlags(args, XARGS);
    if (!rest) return emit({ ...base, unknown: "a flag of xargs the reader doesn't know" });
    emit(base);
    if (!rest.length) return;
    // What it's handed fills in the rest: at the end, or wherever -I's word stands.
    const flags = args.slice(0, args.length - rest.length);
    const at = flags.findIndex((f) => /^-[0oprtx]*[IJ]/.test(f));
    const loose = flags.find((f) => /^(-[0oprtx]*i|--replace)/.test(f)); // GNU's -i and --replace: {} unless they name another
    const mark = at >= 0 ? (flags[at].replace(/^-[0oprtx]*[IJ]/, "") || flags[at + 1]) : loose ? (loose.replace(/^(-[0oprtx]*i|--replace=?)/, "") || "{}") : null;
    const filled = mark ? rest.map((r) => r.split(mark).join(HOLE)) : [...rest, HOLE];
    return unwrap(filled, under("xargs", { inner: true }), out);
  }
  if (name === "find" || name === "gfind") {
    emit(base);
    for (let i = 0; i < args.length; i++) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[i])) continue;
      let end = i + 1;
      while (end < args.length && args[end] !== ";" && args[end] !== "+") end++;
      const run = args.slice(i + 1, end).map((a) => a.split("{}").join(HOLE));
      if (run.length) unwrap(run, under("find", { inner: true }), out);
      i = end;
    }
    return;
  }
  // git's commands under their own names, as its exec path has them: git-push is git push.
  if (/^git-[a-z]/.test(name) && !name.startsWith("git-lfs")) return unwrap(["git", name.slice(4), ...args], under("git"), out);
  if (name === "git") {
    const options: string[][] = [];
    const settings: { text: string; env: boolean }[] = [];
    let i = 0;
    let lost = "";
    for (; i < args.length; i++) {
      const a = args[i];
      if (GIT_VALUED.has(a)) { options.push([a, args[i + 1] ?? ""]); if (a === "-c" || a === "--config-env") settings.push({ text: args[i + 1] ?? "", env: a !== "-c" }); i++; }
      else if (GIT_VALUED_EQ.test(a)) { options.push([a]); if (a.startsWith("--config-env=")) settings.push({ text: a.slice(13), env: true }); }
      else if (/^-[cC]./.test(a)) { options.push([a.slice(0, 2), a.slice(2)]); if (a[1] === "c") settings.push({ text: a.slice(2), env: false }); } // -cname=value, -Cdir
      else if (GIT_BARE.has(a)) options.push([a]);
      else if (GIT_PRINTS.has(a) || !a.startsWith("-")) break;
      else { lost = "an option of git the reader doesn't know, before its command"; break; } // it may take the next word, or not
    }
    const rest = args.slice(i);
    if (rest[0] && /^[A-Za-z][\w-]*$/.test(rest[0])) rest[0] = rest[0].toLowerCase(); // a file system that ignores case finds git-Push too
    const git: Partial<Ran> = { ...base, words: ["git", ...rest], options };
    if (lost) return emit({ ...git, unknown: lost });
    if (rest.some((a) => /^ext::/.test(a))) return emit({ ...git, unknown: "git is given a command to run as the other end" });
    if (c.assigns.some((a) => GIT_ENV_SETTINGS.test(a))) return emit({ ...git, unknown: "git's settings are set here in a way that can't be read" });
    // -c name=value: an alias, or a setting whose value git runs.
    const runs: (() => void)[] = [];
    for (const { text: s, env } of settings) {
      const eq = s.indexOf("=");
      const key = (eq < 0 ? s : s.slice(0, eq)).toLowerCase(), value = eq < 0 ? "" : s.slice(eq + 1);
      if (holed(key) && !GIT_SETS.test(key)) return emit({ ...git, unknown: "git is given a setting that isn't known until it runs" });
      if (GIT_BRINGS.test(key)) return emit({ ...git, unknown: "git is given settings from a file, which may name what this runs" });
      const alias = key.startsWith("alias.");
      if (!alias && !GIT_RUNS.test(key)) {
        // help.autocorrect: git runs the command it takes a mistyped one for ("git psuh"), so the word after git isn't what runs.
        if (key === "help.autocorrect" ? env || eq < 0 || !/^(0|false|off|no|never|show)$/i.test(value) : !GIT_SETS.test(key)) {
          return emit({ ...git, unknown: key === "help.autocorrect" ? "git is told to run what it takes a mistyped command for" : "git is given a setting the reader doesn't know, which may be one it runs" });
        }
        continue;
      }
      if (env || holed(value)) return emit({ ...git, unknown: "git is given a command to run that isn't known until it runs" });
      if (alias && !value.startsWith("!")) runs.push(() => unwrap(["git", ...value.trim().split(/\s+/)], under("git", { inner: true }), out));
      else runs.push(() => readInto(value.replace(/^!/, ""), under("git", { inner: true }), out));
    }
    // git's own ways of running a command for each of something.
    const sub = rest[0], after = rest.slice(1);
    const text = (t: string | undefined) => { if (t !== undefined) runs.push(() => code(t, "git", { inner: true })); };
    if (sub === "submodule") {
      const k = after.indexOf("foreach");
      if (k >= 0) { const run = after.slice(k + 1).filter((a, n) => n > 0 || !a.startsWith("-")).filter((a) => a !== "--recursive" && a !== "-q" && a !== "--quiet"); if (run.length === 1) text(run[0]); else if (run.length) runs.push(() => unwrap(run, under("git", { inner: true }), out)); }
    } else if (sub === "rebase") {
      after.forEach((a, k) => { if (a === "-x" || a === "--exec") text(after[k + 1]); else if (a.startsWith("--exec=")) text(a.slice(7)); else if (/^-x./.test(a)) text(a.slice(2)); });
    } else if (sub === "bisect" && after[0] === "run" && after.length > 1) runs.push(() => unwrap(after.slice(1), under("git", { inner: true }), out));
    emit(git);
    for (const run of runs) run();
    return;
  }
  if (PACKAGE_MANAGERS.has(name)) {
    const pmSpec = PM[name], npm = name === "npm";
    const options: string[][] = [];
    let i = 0, lost = false;
    for (; i < args.length; i++) {
      const a = args[i], after = args[i + 1] ?? "";
      if (!a.startsWith("-") || a === "--" || a === "-") break;
      if (holed(a)) { lost = true; options.push([a]); continue; }
      if (a.includes("=")) { options.push([a]); continue; }
      if (pmSpec.valued.has(a)) { options.push([a, after]); i++; continue; }
      // --color takes "always" as well as true or false; npm's --browser takes any word.
      if (a === "--color" && (npm || name === "pnpm")) { if (/^(always|auto|never|true|false)$/.test(after)) { options.push([a, after]); i++; } else options.push([a]); continue; }
      if (a === "--browser" && npm) { options.push([a, after]); i++; continue; }
      if (pmSpec.bare.has(a) || a.startsWith("--no-")) {
        if (/^(true|false)$/.test(after)) { if (npm) { options.push([a, after]); i++; } else { lost = true; options.push([a]); } } else options.push([a]);
        continue;
      }
      lost = true; options.push([a]); // a flag it doesn't know may or may not take the next word
    }
    // "--" ends the options, and npm takes the word after it as its command (npm -- install x). What the others make of it isn't known.
    if (args[i] === "--") { i++; if (!npm) lost = true; }
    const sub = args[i];
    if (sub === undefined) return emit(base); // npm --version: nothing was in front of anything
    const real = pmCommand(name, sub), after = args.slice(i + 1);
    const pm: Partial<Ran> = { ...base, words: [name, real, ...after], options };
    if (lost) return emit({ ...pm, unknown: `a flag of ${name} the reader doesn't know, before its command` });
    if (name === "bun" && real === "run" && after.includes("-") && !c.text) return emit({ ...pm, unknown: "it reads its code from somewhere this can't see" });
    emit(pm);
    // npm exec, pnpm exec, yarn exec, pnpm dlx, bun x: the next words are a command, or -c's text is.
    if (["exec", "x", "dlx"].includes(real)) return runner(after);
    // pnpm and bun run a word that isn't a command of theirs as a script of that name, or else as a
    // program ("pnpm git push" runs git push), and "bun run" does the same. pnpm reads its options
    // another way on that path (pnpm -C . git push runs "." there), so a word taken above as an
    // option's value may be the program too.
    if (pmSpec.commands && !holed(sub)) {
      const named = after.slice(after.findIndex((a) => !a.startsWith("-")) >>> 0); // bun run --bun git push
      const falls = !pmSpec.commands.has(sub) ? [sub, ...after] : name === "bun" && real === "run" ? named : null;
      if (falls?.length) {
        unwrap(falls, under(name, { inner: true }), out);
        for (const [flag, value] of options) if (value !== undefined && pmSpec.valued.has(flag) && value && !holed(value)) unwrap([value, ...falls], under(name, { inner: true }), out);
      }
    }
    return;
  }
  if (PACKAGE_RUNNERS.has(name)) { emit(base); return runner(args); }
  if (/^(export|declare|typeset|readonly|local)$/.test(name)) {
    const given = args.filter((a) => ASSIGN.test(a));
    if (given.some((a) => GIT_ENV_SETTINGS.test(a))) return emit({ ...base, unknown: "git's settings are set here in a way that can't be read" });
    emit(base);
    valuesRun(given);
    return worksOut(args.filter((a) => !ASSIGN.test(a)), name);
  }
  emit(base);
  if (WORKS_OUT.has(name)) worksOut(args, name);

  function runner(a: string[]): void {
    let i = 0;
    for (; i < a.length; i++) {
      const x = a[i];
      if (x === "--") { i++; break; }
      if (!x.startsWith("-")) break;
      if (x === "-c" || x === "--call") { if (a[i + 1] !== undefined) code(a[i + 1], name, { inner: true }); return; }
      if (x.startsWith("--call=")) return code(x.slice(7), name, { inner: true });
      if (/^(-p|--package|--node-options|--shell|--script-shell|-w|--workspace|--prefix|-C|--dir|--filter|-F)$/.test(x)) i++;
    }
    // npx npm@10 install x: the package at that version, run under its own name.
    if (i < a.length) unwrap([a[i].replace(/^([^@/\0\x01]+)@[^/]*$/, "$1"), ...a.slice(i + 1)], under(name, { inner: true }), out);
  }
}

function readInto(text: string, c: Ctx, out: Ran[]): void {
  const found = c.depth > DEPTH ? null : partsOf(text, c.bash);
  if (!found) return void out.push({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns: [], appends: false, ...(c.inner ? { inner: true as const } : {}), unknown: "text it runs that can't be read" });
  c.defs.push(...found.defs);
  for (const part of found.parts) readPart(part, c, out);
}
// What a part is piped that the line itself spells out: the words of an echo or printf earlier in
// the pipe, and any here-document fed in on the way (cat <<EOF | ssh host). The rules look through it
// for a command, as they do a here-document; it is never taken for exactly what arrives.
function heard(part: Raw): string {
  const texts: string[] = [];
  for (let p = part.from, n = 0; p && n < 20; p = p.from, n++) {
    if (p.meta.fed) texts.unshift(p.meta.fed.text);
    if (p.words[0] === "echo" || p.words[0] === "printf") texts.unshift(p.words.slice(1).join(" ").replace(/\\[abfnrtv0]/g, " "));
  }
  return texts.join("\n");
}
function readPart(part: Raw, c: Ctx, out: Ran[]): void {
  const before = out.length;
  const fed = part.meta.fed;
  unwrap(part.words, { ...c, appends: part.appends, piped: part.piped, text: fed, heard: heard(part) || undefined, reads: !!part.meta.reads, within: part.within || c.depth > 0, bare: part.bare, assigns: [],
    ...(fed || c.fed ? { fed: true as const } : {}) }, out);
  // A part that runs nothing but adds to a file (>> log, X=1 >> log) is still there for the journal.
  if (part.appends && out.length === before) out.push({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns: [], appends: true, ...(c.inner ? { inner: true as const } : {}) });
}

// A name the line gives to something else and then uses (alias g=git, then "g push"; hash -p
// /usr/bin/git g; f() { … }, then "f"): what runs under it is that, not a program of that name. A
// function's body is read where it's defined. An alias or a hashed name is followed to what it
// stands for when that is plain words, and otherwise what it runs can't be told.
function followNames(runs: Ran[], c: Ctx): void {
  if (!c.defs.length && !c.aliases.length) return;
  const fns = new Set(c.defs), given = new Set(c.aliases.map(([name]) => name));
  // Every reading of the words once the names in front are filled in; null when one can't be followed.
  const follow = (words: string[], used: Set<string>, depth: number): string[][] | null => {
    const name = words[0];
    if (name === undefined || !given.has(name) || used.has(name)) return [words];
    if (depth > 4) return null;
    const out: string[][] = [];
    for (const [, value] of c.aliases.filter(([n]) => n === name)) {
      if (holed(value)) return null;
      const found = parse(value);
      if (!found || found.stopped || found.bashOnly || found.parts.length > 1) return null;
      const part = found.parts[0];
      if (part && (part.appends || part.meta.fed || part.from)) return null;
      // A value that ends in a space has the next word looked up as a name too.
      const rests = /[ \t]$/.test(value) && words.length > 1 ? follow(words.slice(1), new Set(), depth + 1) : [words.slice(1)];
      if (!rests) return null;
      for (const rest of rests) { const more = follow([...(part?.words ?? []), ...rest], new Set([...used, name]), depth + 1); if (!more) return null; out.push(...more); }
    }
    return out;
  };
  for (const run of runs.slice()) {
    const name = run.written[0];
    if (name === undefined || run.calls) continue;
    if (fns.has(name)) run.calls = true;
    if (!given.has(name)) continue;
    run.calls = true;
    const at = { ...c, through: run.through, layers: run.layers, assigns: [], appends: run.appends, piped: false, depth: Math.max(1, run.through.length), ...(run.inner ? { inner: true as const } : {}) };
    const meant = follow(run.written, new Set(), 0);
    if (!meant) runs.push({ words: [], written: run.written, layers: run.layers, through: run.through, options: [], assigns: run.assigns, appends: false, ...(run.inner ? { inner: true as const } : {}), calls: true,
      unknown: "it runs a name the line gives to something else, which can't be followed" });
    else for (const words of meant) { const from = runs.length; unwrap(words, at, runs); for (const made of runs.slice(from)) made.calls = true; }
  }
}
const start = (sets: string[] = []): Ctx => ({ through: [], layers: [], assigns: [], appends: false, piped: false, depth: 0, sets, defs: [], aliases: [] });

// What a list of words runs when they stand as a command: for words found inside another program's
// arguments or code (ssh host git push), which may or may not be run as one.
export function readWords(words: string[]): Ran[] {
  const out: Ran[] = [];
  try { unwrap(words, { ...start(), depth: 1 }, out); } catch { return []; }
  return out;
}

let last: { command: string; reading: Reading } | null = null; // the rules, the approval and the journal each ask about the same command in turn
export function readCommand(command: string): Reading {
  if (last?.command === command) return last.reading;
  let reading: Reading;
  try {
    const found = partsOf(command);
    const runs: Ran[] = [];
    const sets: string[] = [];
    if (found) {
      const c = start(sets);
      c.defs.push(...found.defs);
      for (const part of found.parts) readPart(part, c, runs);
      followNames(runs, c);
    }
    reading = found ? { runs, ...(sets.length ? { sets } : {}) } : { runs, unreadable: true };
  } catch { reading = { runs: [], unreadable: true }; } // a line that breaks the reader is one it can't read
  last = { command, reading };
  return reading;
}

// ---------- Checks ----------
// A command that puts the work to the test (tests, a linter, a build, a type check) or looks at
// git: what it says is the point, so it is run afresh and never answered from a record. This is
// decided on the command as read, word for word, so a name that only starts like a check isn't one:
// build:deploy, lint:fix, test-and-publish and db:migrate change something.
const CHECK_NAMES = new Set(["test", "lint", "typecheck", "check", "build"]);
// What may follow a check's name in a script's (test:unit, build:ui, lint:css): which part of the
// project, or which kind of run. Anything else in a name is taken for something the script does.
const CHECK_PARTS = new Set(["unit", "integration", "int", "e2e", "node", "ui", "web", "server", "client", "api", "app", "lib", "core", "all", "ts", "js", "css", "types", "type", "ci", "quick", "fast",
  "full", "smoke", "browser", "backend", "frontend", "desktop", "extension", "coverage", "cov", "only", "once", "strict", "prod", "dev"]);
export function checkName(name: string | undefined): boolean {
  if (!name || holed(name)) return false;
  const [first, ...rest] = name.toLowerCase().split(/[:_.-]/);
  return CHECK_NAMES.has(first) && rest.every((p) => CHECK_PARTS.has(p));
}
// A flag that has a check change something: --fix, --write, -u (snapshots), --init, a project's own --deploy.
const ACTS = /deploy|publish|release|push|migrat|upload|send|notify|email|install|write|fix|update|delete|remove|drop|seed|commit|init|clean/i;
// A flag that hands a check a program to run, whatever its value (go test -exec, cargo's rustc-wrapper).
const RUNS_GIVEN = /^--?(exec|toolexec|vettool|[\w-]*wrapper|[\w-]*(command|cmd|shell|hook))$/i;
// Flags that have a check load something first or instead: a file to require, a reporter, a setup
// file, a config. With a module's or a built-in's name they're part of the check (--require
// ts-node/register, --reporter dot); with a path they run a file of the caller's choosing.
const LOADS = /^--?(require|import|loader|experimental-loader|reporter|reporters|test-reporter|global-?setup|global-?teardown|setup-?files|setup-?files-?after-?env|file|config|config-file|format|rulesdir|plugin|resolve-plugins-relative-to|parser|transform|resolver|runner|test-?runner|preset|env|environment|test-?environment|makefile|overlay|modfile)$/i;
const loads = (flag: string) => /^-[rRcf]$/.test(flag) || LOADS.test(flag);
// Flags whose value is a place to look or to write, not something to load.
const WHERE_FLAG = /^--?(project|cwd|dir|root|root-?dir|out-?dir|out-?file|output|output-?file|prefix|workspace|filter|coverage-?directory|cache-?location|cache-?dir|manifest-path|target-dir|base-?url|tsconfig|ts-?build-?info-?file|junitxml|coverprofile|test-?path-?pattern|test-?name-?pattern|ignore-?path|ext)$/i;
const where = (flag: string) => /^-[pCwFo]$/.test(flag) || WHERE_FLAG.test(flag);
// A value that names a file by where it is, or isn't known until the line runs.
const PATH_LIKE = /^(\.{0,2}\/|~)|[\0\x01]|\.([cm]?[jt]sx?|sh|bash|py|rb|pl|mk)$/;
// A file that is a test by where it is or what it's called, whole names only: tests/run.mjs,
// check.mjs, x.test.ts. Not publish-latest.mjs, checkout-order.js or inspect.js, and not a path
// that climbs out of where it started (tests/../deploy.js).
const TEST_FILE = /(^|\/)(tests?|specs?|__tests__|checks?)(\/|\.[cm]?[jt]sx?$)|\.(test|spec)\.[cm]?[jt]sx?$/;
const testFile = (f: string) => TEST_FILE.test(f) && !/(^|\/)\.\.(\/|$)/.test(f);
// Nothing among a check's own arguments has it do something else: change files, print its version
// instead of checking (that isn't the work put to the test), run a program it's handed, or load a
// file from outside the tests.
function calm(args: string[]): boolean {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (!a.startsWith("-") || a === "-" || a === "--") continue;
    if (ACTS.test(a) || a === "-u" || a === "--version" || a === "--help") return false;
    const eq = a.indexOf("=");
    const flag = eq < 0 ? a : a.slice(0, eq);
    if (RUNS_GIVEN.test(flag)) return false;
    const next = args[k + 1];
    const value = eq >= 0 ? a.slice(eq + 1) : loads(flag) && next !== undefined && !next.startsWith("-") ? next : undefined;
    if (value === undefined || where(flag)) continue;
    if (value.split("=").some((v) => PATH_LIKE.test(v) && !testFile(v))) return false;
  }
  return true;
}
// Values put in front of a check that have it load or run something else: another PATH, node's or
// python's own options, a compiler or a shell to use.
const SPOILS = /^(PATH|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|SHELL|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_\w+|PYTHONSTARTUP|PYTHONPATH|PYTEST_ADDOPTS|PYTEST_PLUGINS|RUSTC|RUSTC_WRAPPER|RUSTFLAGS|CARGO_\w+|GOFLAGS|MAKEFLAGS|MAKEFILES|CC|CXX|PERL5OPT|RUBYOPT|JAVA_TOOL_OPTIONS|TS_NODE_\w+|npm_config_\w+)=/i;
// node with these arguments: a check? node's own flags come before the file it runs; what follows
// the file is that script's business, and doesn't make it a check (node deploy.js --test). --check
// only parses the file. --test runs the files it's given, so they must be tests. Code on the line
// (-e), a file of this folder loaded first (-r ./x.js, --test-reporter ./r.js) or another
// environment read in (--env-file) is something that isn't the check.
const NODE_VALUED = /^(-r|--require|--import|--loader|--experimental-loader|--conditions|-C|--env-file|--test-reporter|--test-reporter-destination|--test-name-pattern|--test-concurrency|--test-shard|--test-timeout|--watch-path)$/;
function nodeChecks(a: string[], needsTest = false): boolean {
  const at = a.findIndex((x, n) => !x.startsWith("-") && !NODE_VALUED.test(a[n - 1] ?? ""));
  const own = at < 0 ? a : a.slice(0, at), files = (at < 0 ? [] : a.slice(at)).filter((x) => !x.startsWith("-"));
  if (!calm(own) || !calm(files.length ? a.slice(at) : [])) return false;
  if (own.some((x, n) => /^(-[A-Za-z]*[ep]|--eval|--print|--run)$/.test(x) || /^--env-file/.test(x) || /^--(require|import|loader|experimental-loader|test-reporter)=/.test(x) && PATH_LIKE.test(x.slice(x.indexOf("=") + 1))
    || (/^(-r|--require|--import|--loader|--experimental-loader|--test-reporter)$/.test(own[n - 1] ?? "") && PATH_LIKE.test(x)))) return false;
  const test = own.some((x) => x === "--test" || x.startsWith("--test="));
  if (!needsTest && (own.includes("--check") || own.includes("-c"))) return true;
  if (test) return files.every((f) => testFile(f) || holed(f) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || /(^|\/)(tests?|specs?|__tests__)\/?$/.test(f));
  return !needsTest && files.length > 0 && testFile(files[0]);
}
// make's own flags that only change how much it does at once or says.
const MAKE_FLAG = /^(-j\d*|--jobs(=\d+)?|-k|--keep-going|-s|--silent|--quiet|-B|--always-make|-w|--print-directory|--no-print-directory|-i|--ignore-errors|-O\w*|--output-sync(=\w+)?)$/;
// "verifying" leaves git's reads out: looking at git isn't putting the work to the test.
export function checks(run: Ran, o: { git?: boolean } = {}): boolean {
  const [cmd, ...a] = run.path ? [run.path, ...run.words.slice(1)] : run.words; // a program given as a path is whatever is at that path
  if (!cmd || run.calls || run.assigns.some((x) => SPOILS.test(x) || ENV_RUNS.test(x))) return false;
  if (PACKAGE_MANAGERS.has(cmd)) {
    const named = a[0] === "run" ? 1 : 0;
    return checkName(a[named]) && calm(a.slice(named + 1));
  }
  if (cmd === "npx") {
    if (a[0] === "tsx") return nodeChecks(a.slice(1), true); // npx tsx --test …: node's flags, node's rules
    return /^(tsc|eslint|jest|vitest|mocha)$/.test(a[0] ?? "") && calm(a.slice(1)) && !a.slice(1).some((x) => /^-[vV]$/.test(x));
  }
  if (/^(tsc|eslint|jest|vitest|mocha)$/.test(cmd)) return calm(a) && !a.some((x) => /^-[vV]$/.test(x));
  if (cmd === "pytest") return calm(a) && !a.some((x) => /^(-p|-V|-c|--pyargs|--rootdir|--confcutdir)/.test(x)); // -p loads a plugin by name
  if (cmd === "go") return /^(test|vet|build)$/.test(a[0] ?? "") && calm(a.slice(1));
  if (cmd === "cargo") return /^(test|check|build|clippy)$/.test(a[0] ?? "") && calm(a.slice(1).filter((x) => x !== "--release")) && !a.some((x) => x === "--config" || x.startsWith("--config=")); // --config can name a program to build with
  // make's checks are test, check and lint, as they always were: "make build" makes things, and is
  // journaled. A variable set on the line (SHELL=./x.sh, DEPLOY=1) or another makefile changes what
  // the target does, so only its plain flags and -C keep it a check.
  if (cmd === "make") {
    const targets: string[] = [];
    for (let k = 0; k < a.length; k++) {
      if (a[k] === "-C" || a[k] === "--directory") { k++; continue; }
      if (a[k] === "-j" && /^\d+$/.test(a[k + 1] ?? "")) { k++; continue; }
      if (a[k].startsWith("--directory=") || MAKE_FLAG.test(a[k])) continue;
      if (a[k].startsWith("-") || a[k].includes("=")) return false;
      targets.push(a[k]);
    }
    return targets.length > 0 && targets.every((t) => checkName(t) && /^(test|check|lint)([:_.-]|$)/i.test(t));
  }
  if (cmd === "node") return nodeChecks(a);
  if (cmd === "git") return o.git !== false && /^(status|diff|log|show)$/.test(a[0] ?? "");
  return false;
}
// Wrappers that don't change what a command does to the world: a check under them is still a check.
// (sudo is not one: the same command as another user is another matter.)
export const PLAIN_THROUGH = new Set(["env", "time", "command", "exec", "builtin", "nice", "nohup", "timeout", "gtimeout", "sh"]);
