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
// What it can't know, it says: a command that is a variable or comes out of another command, text
// handed to eval or sh -c that isn't known until it runs, a shell or an interpreter that reads its
// commands from somewhere the line doesn't show (a pipe, a file on stdin, <( )), an option of git,
// a wrapper or a package manager it doesn't know (it may take the next word, or not), git's
// settings handed over in the environment or from a file, a line it can't parse. Callers treat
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
};
// sets: NAME=value that stands alone in the line, with no command after it.
export type Reading = { runs: Ran[]; unreadable?: true; sets?: string[] };

// ---------- The parts of a line ----------
type Meta = { fed?: { text: string; literal: boolean } };
type Raw = { words: string[]; appends: boolean; piped: boolean; meta: Meta };
// Arithmetic: numbers, names and operators only, so nothing in it is run. (No [ ]: a list's index is
// worked out as arithmetic of its own, and may hold a command.)
const ARITH = /^[\w\s+\-*/%<>=!&|^~?:,.]*$/;
const ARITH_COMMAND = /^[\w\s+\-*/%<>=!&|^~?:,.;]*$/; // (( … )) and for (( ; ; ))

// null when the line can't be read with confidence: an unclosed quote or bracket, a here-document
// with no end, a ${ } with a command in it, ( in the middle of a word, a command in a case pattern.
function parse(src: string): Raw[] | null {
  const parts: Raw[] = [];
  let i = 0;
  let docs: { delim: string; strip: boolean; literal: boolean; meta: Meta }[] = []; // here-documents whose text starts on the next line
  const fail = (): never => { throw new SyntaxError("unreadable"); };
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
        if (src[j] === "$" && src[j + 1] === "(") { i = j + 2; read(")"); if (i >= end) fail(); j = i; }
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
    const found = parse(text);
    if (!found) fail();
    parts.push(...found!);
    i = j;
  };
  // Reads from i up to `closer` (")"; the end of the line when there's none), leaving i on it.
  // quiet: the words are a list's values (name=(a b c)), so only a command inside one of them is run.
  const read = (closer?: string, quiet = false): void => {
    let words: string[] = [], word: string | null = null, appends = false, piped = false, meta: Meta = {};
    let cond = false; // inside [[ … ]], where ( ) | & < > are part of the test
    let cases = 0, pattern = false; // case … esac that are open, and whether a pattern comes next
    let target: "over" | "append" | "text" | null = null; // what the word after a redirect is
    const endWord = () => {
      if (word === null) return;
      if (target === "append") appends ||= word !== "/dev/null";
      else if (target === "text") meta.fed = { text: word, literal: true };
      else if (target === null) {
        words.push(word);
        const front = (n: number) => words.slice(0, n).every((w) => BEFORE.has(w));
        if (word === "[[" && front(words.length - 1)) cond = true;
        else if (word === "]]") cond = false;
        else if (word === "in" && words.length >= 3 && words[words.length - 3] === "case" && front(words.length - 3)) { words = []; cases++; pattern = true; } // case X in: patterns follow
        else if (word === "esac" && words.length === 1 && cases) cases--;
      }
      target = null; word = null;
    };
    const endPart = (pipe = false) => {
      endWord();
      if (target === "append") appends = true; // >> with nothing after it
      if (!quiet && (words.length || appends)) parts.push({ words, appends, piped, meta });
      words = []; appends = false; target = null; piped = pipe; meta = {};
    };
    const inner = (skip: number, close: string, quoted = false) => { i += skip; read(close); word = (word ?? "") + (quoted ? QHOLE : HOLE); };
    const tick = (quoted = false) => { ticks(quoted); word = (word ?? "") + (quoted ? QHOLE : HOLE); };
    const dollar = (quoted: boolean) => { // at a $: a command, arithmetic, a ${ }, a $'…' or a variable
      const n = src[i + 1], hole = quoted ? QHOLE : HOLE;
      if (n === "(") {
        if (src[i + 2] === "(") {
          const end = src.indexOf("))", i);
          if (end > 0 && ARITH.test(src.slice(i + 3, end).replace(/\$\{?\w+\}?/g, "0"))) { word = (word ?? "") + hole; i = end + 1; return; }
        }
        return inner(2, ")", quoted);
      }
      if (n === "{") {
        const end = src.indexOf("}", i);
        if (end < 0 || /\$\(|`/.test(src.slice(i, end))) fail();
        word = (word ?? "") + hole; i = end; return;
      }
      if (!quoted && n === "'") { // $'…': text with \n and the like written out
        let j = i + 2;
        for (; j < src.length && src[j] !== "'"; j++) if (src[j] === "\\") j++;
        if (j >= src.length) fail();
        word = (word ?? "") + HOLE; i = j; return;
      }
      if (!quoted && n === '"') return; // $"…" is "…"
      const name = src.slice(i + 1).match(/^([A-Za-z_]\w*|[0-9?$!#@*-])/)?.[0];
      if (!name) { word = (word ?? "") + "$"; return; }
      word = (word ?? "") + hole; i += name.length;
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
            else if (d === "`" || (d === "$" && src[j + 1] === "(") || d === "\n" || d === ";") fail(); // a command in a pattern, or no ")" on this line
          }
          if (j >= src.length) fail();
          i = j;
          continue;
        }
      }
      if (closer && c === closer && !cond) { endPart(); return; }
      if (c === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) fail();
        word = (word ?? "") + src.slice(i + 1, end); i = end;
      } else if (c === '"') {
        word ??= "";
        for (i++; src[i] !== '"'; i++) {
          if (i >= src.length) fail();
          const d = src[i];
          if (d === "\\") { i++; if (src[i] !== "\n") word += "$`\"\\".includes(src[i]) ? src[i] : "\\" + src[i]; }
          else if (d === "$") dollar(true);
          else if (d === "`") tick(true);
          else word += d;
        }
      } else if (c === "\\") { i++; if (i < src.length && src[i] !== "\n") word = (word ?? "") + src[i]; }
      else if (c === "$") dollar(false);
      else if (c === "`") tick();
      else if (cond && "()|&<>".includes(c)) word = (word ?? "") + c;
      else if (c === "#" && word === null) { while (i + 1 < src.length && src[i + 1] !== "\n") i++; }
      else if (c === " " || c === "\t") endWord();
      else if (c === ";" && cases && (next === ";" || next === "&")) { endPart(); i++; if (src[i + 1] === "&") i++; pattern = true; } // ;; ;& ;;&: the next pattern
      else if (c === ";") endPart();
      else if (c === "\n") { endPart(); if (docs.length) bodies(); }
      else if (c === "&" && next === ">") { endWord(); i += src[i + 2] === ">" ? 2 : 1; target = src[i] === ">" && src[i - 1] === ">" ? "append" : "over"; } // &> and &>>
      else if (c === "&" || c === "|") { endPart(c === "|" && next !== "|"); if (next === c || (c === "|" && next === "&")) i++; }
      else if ((c === "<" || c === ">") && next === "(") inner(2, ")"); // <( ) and >( ) run what's inside
      else if (c === "<" || c === ">") {
        if (word !== null && /^\d+$/.test(word)) word = null; else endWord(); // 2>…: the descriptor
        if (c === "<" && next === "<") {
          if (src[i + 2] === "<") { i += 2; target = "text"; } // <<< word
          else i = hereDoc(i + 2);
        } else if (c === "<" && next === ">") { i++; target = "append"; } // <> writes into it without emptying it first
        else if (c === ">" && next === ">") { i++; target = "append"; }
        else { if (next === "&" || next === "|") i++; target = "over"; } // < file, <&0, > file, >| file, 2>&1, >&file
      } else if (c === "(") {
        const empty = src.slice(i, i + 12).match(/^\([ \t]*\)/);
        if (empty && (word !== null ? !words.length || (words.length === 1 && words[0] === "function") : words.length === 1 || (words.length === 2 && words[0] === "function"))) {
          // name() { … }: a function being defined. What it holds is read as commands of this line.
          word = null; words = []; i += empty[0].length - 1;
        } else if (word !== null && /^[A-Za-z_]\w*\+?=$/.test(word)) { i++; read(")", true); word += HOLE; } // name=(a b c)
        else if (word !== null) fail();
        else if (next === "(" && (!words.length || words.every((w) => w === "for" || BEFORE.has(w)))) { // (( … )): arithmetic
          const end = src.indexOf("))", i);
          if (end < 0 || !ARITH_COMMAND.test(src.slice(i + 2, end).replace(/\$\{?\w+\}?/g, "0"))) fail();
          i = end + 1;
        } else { endPart(); i++; read(")", quiet); }
      }
      else if (c === ")") fail(); // one that closes nothing
      else if ((c === "{" || c === "}") && word === null && !words.length && (c === "}" || /\s/.test(next ?? " "))) { /* { …; } groups */ }
      // What the shell fills in from the folder's file names, or spreads out ({a,b}), isn't known here.
      else if (c === "*" || c === "?") word = (word ?? "") + HOLE;
      else if (c === "[" && !((word === null || word === "[") && (next === undefined || /[\s[]/.test(next)))) word = (word ?? "") + HOLE; // not the [ and [[ commands
      else if (c === "{" && next !== "}" && !(word === null && /\s/.test(next ?? " "))) word = (word ?? "") + HOLE; // {} is find's and xargs's own; a { alone opens a group (then { …; })
      else word = (word ?? "") + c;
    }
    if (closer) fail();
    endPart();
  };
  try { read(); if (docs.length) fail(); return parts; } catch { return null; }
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
};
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

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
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
const GIT_RUNS = /^(core\.(editor|pager|sshcommand|fsmonitor|askpass|gitproxy)|sequence\.editor|diff\.external|pager\..+|credential\.helper|credential\..+\.helper|gpg\.program|gpg\..+\.program|(difftool|mergetool)\..+\.cmd|filter\..+\.(clean|smudge|process)|diff\..+\.(textconv|command)|merge\..+\.driver|uploadpack\.packobjectshook|sendemail\.(smtpserver|sendmailcmd)|remote\..+\.(uploadpack|receivepack))$/;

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

type Ctx = { through: string[]; layers: string[][]; assigns: string[]; appends: boolean; piped: boolean; text?: { text: string; literal: boolean }; inner?: true; fed?: true; depth: number; sets: string[] };
// A place commands are read from that isn't a file of its own: whatever this command is fed.
const STDIN = /^\/(dev\/(stdin|fd\/\d+)|proc\/self\/fd\/\d+)$/;
// A word that is nothing but text not known until the line runs: a variable, $( ), <( ).
const allHole = (word: string) => /^[\0\x01]+$/.test(word);
// Programs that run code written in their own language, and the flag that hands it to them on the line.
const INTERPRETERS: [RegExp, RegExp][] = [
  [/^python[\d.]*$/, /^-[A-Za-z]*c$/],
  [/^(node|nodejs)$/, /^(-[A-Za-z]*[ep]|--eval|--print)$/],
  [/^perl[\d.]*$/, /^-[A-Za-z0-9]*[eE]$/],
  [/^ruby[\d.]*$/, /^-[A-Za-z]*e$/],
  [/^php[\d.]*$/, /^-r$/],
  [/^(lua|rscript|osascript)$/, /^-e$/],
  [/^(expect|tclsh)$/, /^-c$/],
];

function unwrap(words: string[], c: Ctx, out: Ran[]): void {
  let w = words;
  for (;;) {
    if (BEFORE.has(w[0])) w = w.slice(1);
    // "function f {": what a function holds is read as commands of this line (the parser does the same for f() { … }).
    else if (w[0] === "function" && w.length > 1) w = w.slice(w[2] === "()" ? 3 : 2);
    else if (w[0] === "coproc") w = w.slice(w[2] === "{" ? 3 : 1); // coproc NAME { …; }, coproc command
    else break;
  }
  if (!w.length || CLAUSE.has(w[0])) return;
  const assigns = [...c.assigns];
  while (w.length && ASSIGN.test(w[0])) { assigns.push(w[0]); w = w.slice(1); }
  const blank = (unknown: string): Ran => ({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns, appends: false, ...(c.inner ? { inner: true as const } : {}), unknown });
  // EDITOR='…' git commit, GIT_SSH_COMMAND='…' git fetch: the value is a command that gets run.
  const valuesRun = (list: string[]) => {
    for (const a of list) {
      const value = a.slice(a.indexOf("=") + 1);
      // A value with $( ) or ` ` written into it as text (x='a[$(…)]') is a command waiting to be worked out: (( x )) and eval do that.
      if (!ENV_RUNS.test(a) && !/\$\(|`/.test(value)) continue;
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
  const emit = (more: Partial<Ran> = {}) => {
    out.push({ words: w, written: w, layers: c.layers, through: c.through, options: [], assigns: c.assigns, appends: c.appends, ...(c.inner ? { inner: true as const } : {}), ...(c.fed ? { fed: true as const } : {}),
      ...(c.text ? { feeds: c.text.text } : {}), ...more });
  };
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
    if (k < 0) return emit(base);
    const text = args[k].startsWith("--command=") ? args[k].slice(10) : args[k + 1];
    return text === undefined ? emit(base) : code(text, name);
  }
  if (SHELLS.has(name)) {
    let i = 0, runsText = false, fromStdin = false;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === "--") { i++; break; }
      if (a.startsWith("-") && holed(a)) return emit({ ...base, unknown: "a flag of the shell that isn't known until it runs" });
      if (/^--(rcfile|init-file)$/.test(a)) { i++; continue; }
      if (a.startsWith("--")) continue;
      if (!/^[-+][A-Za-z]+$/.test(a)) break;
      if (a[0] === "-" && a.includes("c")) runsText = true;
      if (a[0] === "-" && a.includes("s")) fromStdin = true; // -s: its commands come from stdin, and the words after are theirs
      if (/[oO]$/.test(a)) i++; // -o pipefail, -O extglob
    }
    if (runsText) return args[i] === undefined ? emit(base) : code(args[i], "sh");
    const script = fromStdin ? undefined : args[i];
    if (script !== undefined && allHole(script)) return emit({ ...base, unknown: "a shell run on something that isn't known until it runs" }); // bash <(…), bash $X
    if (script !== undefined && !STDIN.test(script)) return emit(base); // a script: what's in it is out of sight
    if (c.text) return code(c.text.text, "sh"); // sh <<'EOF' … EOF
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
  const interpreter = INTERPRETERS.find(([who]) => who.test(name));
  if (interpreter) {
    if (args.some((a) => a.startsWith("-") && holed(a))) return emit({ ...base, unknown: "a flag that isn't known until it runs" });
    const k = args.findIndex((a) => interpreter[1].test(a));
    const first = args.findIndex((a) => !a.startsWith("-"));
    // Code on the line: all of it a variable, none of it can be read. (With only part of it one, the rules look through the rest.)
    if (k >= 0 && (first < 0 || k < first)) return args[k + 1] !== undefined && allHole(args[k + 1]) ? emit({ ...base, unknown: "code that isn't known until it runs" }) : emit(base);
    // No file to run: its code comes from stdin. Fed here, the rules look through that text; otherwise it's out of sight.
    if ((first < 0 || STDIN.test(args[first]) || allHole(args[first])) && !c.text && !args.some((a) => /^(--version|-V|--help|-h|-v)$/.test(a) || /^-[A-Za-z]*m$/.test(a) || /^--(test|check|run)\b/.test(a))) {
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
    for (const a of args) { const eq = a.indexOf("="); if (eq > 0 && !a.startsWith("-")) code(a.slice(eq + 1), name, { inner: true }); }
    return;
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
      if (holed(key)) return emit({ ...git, unknown: "git is given a setting that isn't known until it runs" });
      if (GIT_BRINGS.test(key)) return emit({ ...git, unknown: "git is given settings from a file, which may name what this runs" });
      const alias = key.startsWith("alias.");
      if (!alias && !GIT_RUNS.test(key)) continue;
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
    const sub = args[i];
    if (sub === undefined || sub === "--") return emit(base); // npm --version: nothing was in front of anything
    const real = pmCommand(name, sub), after = args.slice(i + 1);
    const pm: Partial<Ran> = { ...base, words: [name, real, ...after], options };
    if (lost) return emit({ ...pm, unknown: `a flag of ${name} the reader doesn't know, before its command` });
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
    return valuesRun(given);
  }
  emit(base);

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
    if (i < a.length) unwrap(a.slice(i), under(name, { inner: true }), out);
  }
}

function readInto(text: string, c: Ctx, out: Ran[]): void {
  const parts = c.depth > DEPTH ? null : parse(text);
  if (!parts) return void out.push({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns: [], appends: false, ...(c.inner ? { inner: true as const } : {}), unknown: "text it runs that can't be read" });
  for (const part of parts) readPart(part, c, out);
}
function readPart(part: Raw, c: Ctx, out: Ran[]): void {
  const before = out.length;
  const fed = part.meta.fed;
  unwrap(part.words, { ...c, appends: part.appends, piped: part.piped, text: fed, assigns: [], ...(fed || c.fed ? { fed: true as const } : {}) }, out);
  // A part that runs nothing but adds to a file (>> log, X=1 >> log) is still there for the journal.
  if (part.appends && out.length === before) out.push({ words: [], written: [], layers: c.layers, through: c.through, options: [], assigns: [], appends: true, ...(c.inner ? { inner: true as const } : {}) });
}

// What a list of words runs when they stand as a command: for words found inside another program's
// arguments or code (ssh host git push), which may or may not be run as one.
export function readWords(words: string[]): Ran[] {
  const out: Ran[] = [];
  try { unwrap(words, { through: [], layers: [], assigns: [], appends: false, piped: false, depth: 1, sets: [] }, out); } catch { return []; }
  return out;
}

let last: { command: string; reading: Reading } | null = null; // the rules, the approval and the journal each ask about the same command in turn
export function readCommand(command: string): Reading {
  if (last?.command === command) return last.reading;
  let reading: Reading;
  try {
    const parts = parse(command);
    const runs: Ran[] = [];
    const sets: string[] = [];
    if (parts) for (const part of parts) readPart(part, { through: [], layers: [], assigns: [], appends: false, piped: false, depth: 0, sets }, runs);
    reading = parts ? { runs, ...(sets.length ? { sets } : {}) } : { runs, unreadable: true };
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
// A flag that has a check change something: --fix, --write, -u (snapshots), a project's own --deploy.
const ACTS = /deploy|publish|release|push|migrat|upload|send|notify|email|install|write|fix|update|delete|remove|drop|seed|commit/i;
const calm = (args: string[]) => !args.some((a) => a.startsWith("-") && (ACTS.test(a) || a === "-u"));
// A file node is handed that is a test by where it is or what it's called, whole names only:
// tests/run.mjs, check.mjs, x.test.ts. Not publish-latest.mjs, checkout-order.js or inspect.js.
const TEST_FILE = /(^|\/)(tests?|specs?|__tests__|checks?|typecheck|lint)(\/|\.[cm]?[jt]sx?$)|\.(test|spec)\.[cm]?[jt]sx?$/;
// "verifying" leaves git's reads out: looking at git isn't putting the work to the test.
export function checks(run: Ran, o: { git?: boolean } = {}): boolean {
  const [cmd, ...a] = run.path ? [run.path, ...run.words.slice(1)] : run.words; // a program given as a path is whatever is at that path
  if (!cmd) return false;
  if (PACKAGE_MANAGERS.has(cmd)) {
    const named = a[0] === "run" ? 1 : 0;
    return checkName(a[named]) && calm(a.slice(named + 1));
  }
  if (cmd === "npx") return /^(tsc|eslint|jest|vitest|mocha)$/.test(a[0] ?? "") ? calm(a.slice(1)) : a[0] === "tsx" && a[1] === "--test" && calm(a.slice(2));
  if (/^(tsc|eslint|pytest|jest|vitest|mocha)$/.test(cmd)) return calm(a);
  if (cmd === "go") return /^(test|vet|build)$/.test(a[0] ?? "") && calm(a.slice(1));
  if (cmd === "cargo") return /^(test|check|build|clippy)$/.test(a[0] ?? "") && calm(a.slice(1).filter((x) => x !== "--release"));
  // make's checks are test, check and lint, as they always were: "make build" makes things, and is journaled.
  if (cmd === "make") { const targets = a.filter((x) => !x.startsWith("-") && !x.includes("=")); return targets.length > 0 && targets.every((t) => checkName(t) && /^(test|check|lint)([:_.-]|$)/i.test(t)) && calm(a); }
  if (cmd === "node") {
    // node's own flags come before the file it runs; what follows the file is that script's business,
    // and doesn't make it a check (node deploy.js --test). --check only parses the file. --test runs
    // the files it's given, so they must be tests. Code on the line (-e) or a file of this folder
    // loaded first (-r ./x.js) is something run that isn't the check.
    const at = a.findIndex((x, n) => !x.startsWith("-") && !/^(-r|--require|--import|--loader|--experimental-loader|--conditions|-C|--env-file|--test-reporter|--test-reporter-destination|--test-name-pattern|--test-concurrency|--test-shard|--test-timeout|--watch-path)$/.test(a[n - 1] ?? ""));
    const own = at < 0 ? a : a.slice(0, at), files = (at < 0 ? [] : a.slice(at)).filter((x) => !x.startsWith("-"));
    if (!calm(a) || own.some((x, n) => /^(-[A-Za-z]*[ep]|--eval|--print)$/.test(x) || (/^(-r|--require|--import|--loader|--experimental-loader)$/.test(own[n - 1] ?? "") && /^[./~]|[\0\x01]/.test(x)) || /^--(require|import|loader|experimental-loader)=[./~]/.test(x))) return false;
    if (own.includes("--check") || own.includes("-c")) return true;
    if (own.some((x) => x === "--test" || x.startsWith("--test="))) return files.every((f) => TEST_FILE.test(f) || holed(f) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || /(^|\/)(tests?|specs?|__tests__)\/?$/.test(f));
    return files.length > 0 && TEST_FILE.test(files[0]);
  }
  if (cmd === "git") return o.git !== false && /^(status|diff|log|show)$/.test(a[0] ?? "");
  return false;
}
// Wrappers that don't change what a command does to the world: a check under them is still a check.
// (sudo is not one: the same command as another user is another matter.)
export const PLAIN_THROUGH = new Set(["env", "time", "command", "exec", "builtin", "nice", "nohup", "timeout", "gtimeout", "sh"]);
