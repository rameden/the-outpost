// Which shell commands run without asking. The rule is narrow on purpose: a command is
// auto-approved only if it's on the list below AND it's a single, simple command:
//   - no chaining, pipes, redirects, or substitutions (; & | < > ` $ ( ) { } and newlines)
//   - no paths outside the camp (absolute paths, ~, ..) and nothing touching .env
//   - no URLs and no flags that point it at another server or config (--registry, --prefix…)
// Anything else still asks you. Add your own in camp/settings.json:
//   "shell": { "allow": ["npm run build", "npm run test:*"] }      or  "shell": { "autoApprove": false }
// "Always allow" on an approval adds that exact command to "shell": { "exact": [...] }, or a
// pattern you agreed to ("pnpm exec jest *") to "allow".
//
// One wider case, for the wrapper the crew puts round a command (cd X && … 2>&1 | tail -30; echo …):
// a command made of several parts runs without asking only when splitWrapped() below can read all
// of it, and every part is either a simple command that would have run on its own or one of a few
// harmless wrappers (see wrapperPart). Anything the splitter doesn't understand asks.
//
// Rules come first, and win over everything above:
//   "shell": { "deny": ["git push*", "rm -rf *"], "ask": ["npm install*"] }
// A command that matches a deny rule never runs (not with "always allow", not in the sandbox, not
// with your OK). One that matches an ask rule always waits for you, even where the sandbox would
// have run it. Each part of a chained command (a && b; c | d) is checked on its own, so
// "cd web && git push" is caught by "git push*". * matches anything; the rest matches as written.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { shellSettings, approvalLevel, skillCommands, type ApprovalLevel } from "../outposts/settings.service.js";
import { currentProjectId } from "./context.service.js";
import { getProject } from "../projects/conversations.service.js";
import { refusedGitArgs, type GitSub } from "./gitflags.service.js";

// How shell commands are approved for the run that's asking: its project's own level if it set
// one, else the camp's. ("ask": everything waits for you. "safe": simple read-only commands
// run. "sandbox": the rest run in the sandbox without asking. "god": the rest run as they are.)
export function approvalNow(): ApprovalLevel {
  return getProject(currentProjectId())?.settings?.approval ?? approvalLevel();
}

// Each entry: a command prefix. "git status" allows "git status -s", not "git push".
// ("git branch" is narrower: only its listing forms. See gitBranchOnlyLists.)
// Deliberately NOT here by default:
//  - test runners and build scripts (npm test, pytest, cargo test…): they run project code, and
//    the Artificer can edit that code, so "npm test" could run anything. Add them to "allow" if
//    you're comfortable with that.
//  - cat, grep -r, find: they'd read .env and other agents' private memory. Agents have their own
//    read_file, grep, and glob tools for that, which respect the camp's boundaries.
export const DEFAULT_ALLOW = [
  "ls", "pwd", "wc", "which", "echo", "date",
  "git status", "git diff", "git log", "git show", "git branch", "git blame", "git ls-files", "git rev-parse",
  "node --version", "node -v", "npm --version", "npm -v", "npm ls", "npm outdated", "npm view",
  "python3 --version", "python --version",
];

// Commands you approved for an imported skill (skillpacks.service.ts) that still stand. One of the
// skill's own scripts counts only while its file is as it was when you approved it: change the
// file and the command asks again.
export function approvedSkillPrefixes(): string[] {
  const out: string[] = [];
  for (const list of Object.values(skillCommands())) for (const c of list) {
    if (!c.file) { out.push(c.prefix); continue; }
    try { if (createHash("sha256").update(readFileSync(c.file)).digest("hex") === c.sha256) out.push(c.prefix); } catch { /* the file is gone: it asks */ }
  }
  return out;
}

const UNSAFE_CHARS = /[;&|<>`$(){}\n\r\\]/;
// find can delete or run commands; git can be told to run a pager or editor.
const UNSAFE_ARGS = /(^|\s)(-exec|-execdir|-delete|-ok|-okdir|-fprint\S*|-fls|--output|-o\s|--exec|-c\s|--config|--ext-diff|--textconv)(\s|=|$)/;

// "git push*" → matches "git push" and "git push origin main" (spaces collapsed, whole command).
export function globToRegex(pattern: string): RegExp {
  const p = pattern.trim().replace(/\s+/g, " ");
  return new RegExp("^" + p.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
}
// The parts a chained command runs: split on ; && || | & and newlines, and what's inside $( ) or backticks.
// This is for the rules that refuse or ask, so it errs towards more parts and more spellings: each
// part is also tried without a leading "sudo" or "env X=1" or "X=1", and without its quotes and
// backslashes (git "push", git pu\sh), so none of those hides the command it runs.
export function commandParts(command: string): string[] {
  const flat = command.replace(/\$\(|`|\)/g, ";");
  const parts = flat.split(/;|&&|\|\||\||&|\n/).map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
  const bare = (p: string) => p.replace(/^[({\s]+/, "").replace(/^((sudo|exec|command|nohup|time|env)\s+|\w+=\S*\s+)+/, "");
  const plain = (p: string) => p.replace(/["'\\]/g, "");
  return [...new Set([command.trim().replace(/\s+/g, " "), ...parts.flatMap((p) => [p, p.replace(/^(sudo|exec|command|nohup|time|env(\s+\w+=\S+)*)\s+/, ""), bare(p), plain(p), bare(plain(p))])])].filter(Boolean);
}
// The first of your rules this command meets: deny before ask.
export function shellRule(command: string, also: string[] = []): { verdict: "deny" | "ask"; rule: string } | null {
  const s = shellSettings();
  const parts = [...commandParts(String(command)), ...also.flatMap(commandParts)];
  for (const verdict of ["deny", "ask"] as const) {
    for (const rule of s[verdict] ?? []) {
      const re = globToRegex(rule);
      if (parts.some((p) => re.test(p))) return { verdict, rule };
    }
  }
  return null;
}

// Flags that send a command somewhere else: another registry (npm view x --registry=https://…
// makes a request to whoever is named), another config file, another folder. npm takes any
// unambiguous start of a flag's name (--reg for --registry) and any number of dashes.
// (--global is a flag of its own, "npm ls --global", not the start of --globalconfig.)
const REDIRECTS = ["registry", "userconfig", "globalconfig", "prefix"];
function redirects(cmd: string): boolean {
  if (cmd.includes("://")) return true;
  return cmd.split(" ").some((w) => {
    const flag = w.match(/^-+([^=]+)/)?.[1].toLowerCase();
    if (!flag || flag === "global") return false;
    return /registry|proxy/.test(flag) || (flag.length >= 3 && REDIRECTS.some((r) => r.startsWith(flag)));
  });
}

// "git branch" lists branches, and with other arguments deletes, renames, moves or makes them
// (-D, -m, -f, a bare name…). Only the listing forms run without asking.
function gitBranchOnlyLists(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^(--list|-l|-a|--all|-r|--remotes|-v|-vv|--verbose|--show-current)$/.test(a)) continue;
    if (/^--(sort|format|contains|no-contains|merged|no-merged)=./.test(a)) continue;
    if (/^--(contains|no-contains|merged|no-merged)$/.test(a)) { if (args[i + 1] && !args[i + 1].startsWith("-")) i++; continue; } // takes a commit
    return false;
  }
  return true;
}

// git status, diff, log, show and blame run without asking only with the flags the crew's git tool
// takes, written out in full (gitflags.service.ts): git reads "--conte=<file>" as blame's
// --contents, and "diff --no-index" compares any two files. The paths are checked word by word above.
const READ_GIT = new Set<string>(["status", "diff", "log", "show", "blame"]);
function gitFlagsOk(words: string[]): boolean {
  if (words[0] !== "git" || !READ_GIT.has(words[1])) return true;
  const args = words.slice(2).map((w) => w.replace(/^['"]|['"]$/g, ""));
  return refusedGitArgs(words[1] as GitSub, args, () => null) === null;
}

// ---------- Commands made of several parts ----------
// A reader for the plain shell the crew's commands go to (sh). It is deliberately small: it returns the parts of a command only when
// it is sure what the shell would run, and null for anything else, which then asks as before.
//   separators   && || ; |   (a lone & and |& are refused)
//   quotes       '…' is literal; "…" is literal too, since $ ` and \ inside it are refused
//   redirects    only 2>&1, 2>/dev/null, >/dev/null and 1>/dev/null, as words of their own
//   refused      $( ) ` \ ( ) { } < > # newlines, and every $ except $? and, where the caller
//                says so (a PATH being set), $PATH and $HOME
// Each part comes back as its words with the quotes taken off, and the redirects above dropped.
// vars: it uses one of the variables the reader lets through. literal$: a $ that was inside '…', so it is text, not a variable.
export type ShellPart = { words: string[]; vars: boolean; literal$: boolean };
const HARMLESS_REDIRECTS = ["2>&1", "2>/dev/null", ">/dev/null", "1>/dev/null"];
export function splitWrapped(command: string): ShellPart[] | null {
  const src = command.trim();
  if (!src || /[\n\r\0]/.test(src)) return null;
  const parts: ShellPart[] = [];
  let words: string[] = [], vars = false, literal$ = false;
  let word: string | null = null; // the word being read (null between words)
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endPart = () => { endWord(); if (!words.length) return false; parts.push({ words, vars, literal$ }); words = []; vars = false; literal$ = false; return true; };
  // A $ the reader lets through, kept as written: $? and $NAME / ${NAME} for PATH and HOME.
  const variable = (at: number): string | null => src.slice(at).match(/^\$(\?|PATH\b|HOME\b|\{PATH\}|\{HOME\})/)?.[0] ?? null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + src.slice(i + 1, end);
      if (src.slice(i + 1, end).includes("$")) literal$ = true;
      i = end;
    } else if (c === '"') {
      word ??= "";
      for (i++; ; i++) {
        if (i >= src.length) return null;
        const d = src[i];
        if (d === '"') break;
        if (d === "`" || d === "\\") return null;
        if (d === "$") { const v = variable(i); if (!v) return null; word += v; vars = true; i += v.length - 1; continue; }
        word += d;
      }
    } else if (c === " " || c === "\t") endWord();
    else if (c === "$") { const v = variable(i); if (!v) return null; word = (word ?? "") + v; vars = true; i += v.length - 1; }
    else if (c === ";") { if (!endPart()) return null; }
    else if (c === "&" || c === "|") {
      if (src[i + 1] !== c && c === "&") return null;          // a lone &: something left running behind
      if (c === "|" && src[i + 1] === "&") return null;        // |&
      if (!endPart()) return null;
      if (src[i + 1] === c) i++;
    } else if (word === null && HARMLESS_REDIRECTS.some((r) => src.startsWith(r, i) && /^([\s;|]|&&|$)/.test(src.slice(i + r.length)))) {
      i += HARMLESS_REDIRECTS.find((r) => src.startsWith(r, i) && /^([\s;|]|&&|$)/.test(src.slice(i + r.length)))!.length - 1;
    } else if ("`\\(){}<>".includes(c) || (c === "#" && word === null)) return null;
    else word = (word ?? "") + c;
  }
  endPart(); // a trailing ; is fine
  // An operator with nothing after it (a && at the end, a | into nothing) isn't something to guess at.
  if (/(&&|\|\||\|)\s*$/.test(src)) return null;
  return parts.length ? parts : null;
}

// Variables a command may be given in front (TZ=UTC pnpm test) without changing which program runs
// or what it loads. PATH, NODE_OPTIONS, LD_PRELOAD and the like are not here on purpose.
const HARMLESS_ENV = /^(TZ|CI|NODE_ENV|FORCE_COLOR|NO_COLOR|LANG|LC_ALL|TERM|COLUMNS|LINES)=[\w./:+-]*$/;
function withoutEnv(words: string[]): string[] {
  let i = 0;
  while (i < words.length - 1 && HARMLESS_ENV.test(words[i])) i++;
  return words.slice(i);
}

// Folders a PATH may be given: where the system and the usual tool managers keep programs. Not
// the camp, a linked folder or a temp folder: somewhere the crew can write a file would let
// "export PATH=there:$PATH" swap the program an allowed command runs.
const TOOL_DIRS = /^(\/usr\/(local\/)?s?bin|\/s?bin|\/opt\/(homebrew|local)\/(s?bin|opt\/[\w@.+-]+\/bin)|\/usr\/local\/opt\/[\w@.+-]+\/bin|\/nix\/[\w./+-]+\/bin|~\/(\.local\/bin|\.cargo\/bin|\.bun\/bin|\.deno\/bin|\.yarn\/bin|go\/bin|Library\/pnpm|\.local\/share\/pnpm|\.volta\/bin|\.(nvm|fnm|asdf|pyenv|rbenv|nodenv|local\/share\/fnm|local\/share\/mise)\/[\w./+-]+))\/?$/;
function pathValueOk(value: string): boolean {
  const home = homedir();
  return value.split(":").every((seg) => {
    if (seg === "$PATH" || seg === "${PATH}") return true;
    const dir = seg.replace(/^(\$HOME|\$\{HOME\})(?=\/)/, "~").replace(new RegExp("^" + home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=/)"), "~");
    return !/(^|\/)\.\.?(\/|$)/.test(dir) && !dir.includes("$") && TOOL_DIRS.test(dir);
  });
}

// The harmless wrappers: parts that may sit round an allowed command. Each is matched in full,
// arguments and all, so nothing else rides along.
//   cd <folder>            first part only, and only into a folder the caller says the run may work in
//   export PATH=<folders>  only folders from TOOL_DIRS, and $PATH
//   set -e / -u / -o pipefail
//   echo <text>            prints its words (the reader has already refused redirects and $( )); no * ? [ or ~
//   tail / head            with a line or byte count and no file: they read what's piped to them
//   true
export type AutoOpts = { cdOk?: (folder: string) => boolean };
function wrapperPart(part: ShellPart, first: boolean, o: AutoOpts): boolean {
  const [cmd, ...args] = part.words;
  // echo prints its words. A * ? [ or ~ would have the shell fill in file names first, so those ask.
  if (cmd === "echo") return args.every((a) => !/[*?[$]/.test(a.replace(/\$\?/g, "")) && !a.startsWith("~")); // of the variables, only $?
  if (part.vars && cmd !== "export") return false; // $? is for echo; $PATH and $HOME for a PATH
  if (cmd === "true") return args.length === 0;
  // A plain path only: the shell would fill in ~ * ? [ itself, and the caller is asked about the text as written.
  if (cmd === "cd") return first && args.length === 1 && !/^-|[~*?[]/.test(args[0]) && !!o.cdOk?.(args[0]);
  if (cmd === "export") return !part.literal$ && args.length === 1 && args[0].startsWith("PATH=") && pathValueOk(args[0].slice(5));
  if (cmd === "set") return args.length > 0 && /^( (-[eu]+|-[eu]*o pipefail))+$/.test(" " + args.join(" "));
  if (cmd === "tail" || cmd === "head") return /^( (-\d+|-[nc] ?[+-]?\d+|-[nc][+-]?\d+))*$/.test(args.length ? " " + args.join(" ") : "");
  return false;
}

const matcher = (cmd: string) => (prefix: string) => (prefix.includes("*") ? globToRegex(prefix).test(cmd) : cmd === prefix || cmd.startsWith(prefix + " "));

// One simple command (no operators), as its text with spaces collapsed: would it run without asking?
function simpleApproval(cmd: string, yours: string[]): "builtin" | "yours" | null {
  if (!cmd || UNSAFE_CHARS.test(cmd) || UNSAFE_ARGS.test(` ${cmd} `) || redirects(cmd)) return null;
  const words = cmd.split(" ");
  // Arguments must stay inside the camp and away from secrets.
  for (const w of words.slice(1)) {
    const bare = w.replace(/^['"]|['"]$/g, "").replace(/^-[^=]*=/, "");
    if (/['"]/.test(bare)) return null; // quotes inside a word (".""env") hide what it names: the reader below takes them off first
    // ":" covers git's rev:path form (git show HEAD:.env).
    if (bare.startsWith("/") || bare.startsWith("~") || /^[a-zA-Z]:/.test(bare) || /(^|[/:])\.\.(\/|$)/.test(bare) || /(^|[/:])\.env/.test(bare)) return null; // (C:/… is a full path too)
    if (/(^|[/:])camp\/agents(\/|$)/.test(bare) || /[*?[]/.test(bare)) return null; // private workspaces; globs
  }
  const matches = matcher(cmd);
  if (DEFAULT_ALLOW.some(matches) && (!matches("git branch") || gitBranchOnlyLists(words.slice(2))) && gitFlagsOk(words)) return "builtin";
  return yours.some(matches) ? "yours" : null;
}

// A command of several parts (or one with a variable in front, or quotes): every part must be a
// harmless wrapper or a simple command that would run on its own. Parts you allowed and built-in
// read-only ones are not mixed in one command: they run differently (as approved, or in a
// read-only sandbox), so a mix asks.
function wrappedApproval(command: string, yours: string[], o: AutoOpts): "builtin" | "yours" | null {
  const parts = splitWrapped(command);
  if (!parts) return null;
  const run: string[] = []; // the parts that aren't wrappers, as text
  for (const [i, part] of parts.entries()) {
    if (wrapperPart(part, i === 0, o)) continue;
    if (part.vars) return null;
    run.push(withoutEnv(part.words).join(" ").replace(/\s+/g, " ").trim());
  }
  // Your rules again, on each part as the shell will see it (quotes off, variables in front gone).
  if (shellRule(command, [...parts.map((p) => p.words.join(" ")), ...run])) return null;
  if (!run.length) return null; // wrappers go round a command; on their own they ask as they always did
  const verdicts = run.map((cmd) => simpleApproval(cmd, yours));
  if (verdicts.some((v) => v === null)) return null;
  if (verdicts.includes("yours")) return verdicts.every((v) => v === "yours") ? "yours" : null;
  return "builtin";
}

// Whether a command runs without asking, and on whose say-so:
//   "builtin"  it's one of the simple read-only commands above. Where the sandbox is available
//              these run inside it with nothing writable (see bashFor in tools.tool.ts).
//   "yours"    you allowed it: "Always allow" on that exact command, your "allow" list, or a
//              command you approved for an imported skill. These run as you approved them.
// o.cdOk: says whether a leading "cd <folder>" goes somewhere this run may work (tools.tool.ts knows;
// without it, a command that starts with cd asks).
export function autoApproval(command: string, o: AutoOpts = {}): "builtin" | "yours" | null {
  const s = shellSettings();
  if (approvalNow() === "ask") return null;
  if (shellRule(command)) return null; // your deny and ask rules win over every allow
  // Commands you chose "Always allow" for run as-is, but only that exact command.
  if (s.exact?.includes(command.trim())) return "yours";
  const yours = [...(s.allow ?? []), ...approvedSkillPrefixes()];
  // A second line is a second command: it is never folded into the first one's arguments.
  if (/[\n\r\0]/.test(command.trim())) return null;
  return simpleApproval(command.trim().replace(/\s+/g, " "), yours) ?? wrappedApproval(command, yours, o);
}
export const isAutoApproved = (command: string): boolean => autoApproval(command) !== null;

// ---------- "Always allow commands like this" ----------
// Commands no pattern is offered for, or kept from an approval card: sudo, deleting, pushing,
// installs, anything that reaches the network, and anything that runs text it's handed as code.
// (You can still write any line you like in the allow-list yourself, in Settings.)
const NEVER_FIRST = new Set(["sudo", "doas", "su", "rm", "rmdir", "unlink", "shred", "dd", "mkfs", "chmod", "chown", "kill", "pkill", "killall", "truncate",
  "curl", "wget", "ssh", "scp", "sftp", "rsync", "nc", "ncat", "telnet", "ftp", "gh", "glab", "hub", "aws", "gcloud", "az", "kubectl", "helm", "terraform", "heroku", "vercel", "netlify", "fly", "flyctl", "docker", "podman",
  "brew", "apt", "apt-get", "yum", "dnf", "pacman", "pip", "pip3", "pipx", "gem", "npx", "bunx", "uvx", "open", "osascript", "launchctl", "crontab", "defaults",
  "ping", "dig", "nslookup", "host", "http", "https", "psql", "mysql", "mongosh", "redis-cli",
  "cat", "less", "more", "grep", "rg", "awk", "sed", "tee", "cp", "mv", "ln", "tar", "zip", "unzip", "touch", "mkdir",
  "eval", "exec", "source", ".", "sh", "bash", "zsh", "fish", "env", "xargs", "find", "command", "nohup", "time", "cd", "export", "set", "echo", "tail", "head", "true"]);
// Tools whose first word says too little: the pattern has to name what they do (pnpm exec jest *, never pnpm *).
const NEEDS_SUB = new Set(["git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "make", "just", "dotnet", "gradle", "./gradlew", "mvn", "uv", "poetry", "deno", "rake", "bundle", "composer", "nx", "turbo"]);
const RUNS_NEXT = new Set(["exec", "run", "run-script", "x"]); // pnpm exec <tool>, npm run <script>: the next word is what runs
const INTERPRETERS = new Set(["node", "python", "python3", "ruby", "perl", "php", "tsx", "ts-node"]);
const PY_MODULE_NO = /^(pip|ensurepip|venv|http\.server|smtpd|ftplib|webbrowser|urllib.*)$/;
const pyModule = (cmd: string, sub?: string) => /^python3?$/.test(cmd) && sub === "-m";
const GIT_OK = new Set(["add", "commit", "switch", "checkout", "merge", "rebase", "cherry-pick", "mv", "apply"]);
const RISKY_WORD = /^(install|i|ci|add|remove|rm|uninstall|un|update|up|upgrade|publish|dlx|create|init|link|login|logout|adduser|push|pull|fetch|clone|deploy|release|get|download|pip|pip3|sync|require|tool|self-update|audit|clean|prune|purge|reset|destroy|drop)$/;
const WORD = /^[\w./@:+=-]+$/;

// Why a pattern can't be kept from a card, or null if it can. A pattern is literal words, then
// (optionally) * for the rest: the words say which program and what it does.
export function patternProblem(pattern: string): string | null {
  const p = pattern.trim().replace(/\s+/g, " ");
  if (!p) return "it's empty";
  if (p.length > 200) return "it's too long";
  if (UNSAFE_CHARS.test(p) || /["'#~]/.test(p) || p.includes("://")) return "a pattern is plain words and *, with no quotes, pipes or other shell characters";
  const words = p.split(" ");
  const literal: string[] = [];
  for (const w of words) { if (w.includes("*")) break; literal.push(w); }
  if (!literal.length) return "it has to start with the command's name";
  if (literal.some((w) => !WORD.test(w))) return "a pattern is plain words and *";
  const [cmd, sub] = literal;
  if (cmd.includes("=")) return "it has to start with the command's name";
  if (cmd.startsWith("/") || cmd.includes("..")) return "the command is named, not given as a path outside the project";
  if (NEVER_FIRST.has(cmd)) return `patterns aren't kept for ${cmd}`;
  if (pyModule(cmd, sub)) { if (!literal[2] || literal[2].startsWith("-") || PY_MODULE_NO.test(literal[2])) return `name the module ${cmd} -m runs (and not pip)`; }
  else if (INTERPRETERS.has(cmd) && (!sub || sub.startsWith("-"))) return `name the script ${cmd} runs`;
  if (NEEDS_SUB.has(cmd)) {
    if (!sub || sub.startsWith("-")) return `say what ${cmd} does (its next word), not just ${cmd}`;
    if (cmd === "git" ? !GIT_OK.has(sub) : RISKY_WORD.test(sub)) return `patterns aren't kept for ${cmd} ${sub}`;
    if (RUNS_NEXT.has(sub) && cmd !== "cargo") {
      const tool = literal[2];
      if (!tool || tool.startsWith("-")) return `name what ${cmd} ${sub} runs`;
      if (cmd === "go" && !tool.startsWith(".")) return "go run can fetch what it's given: name a folder of this project (./cmd/x)"; // go run example.com/x@latest downloads it
      if (NEVER_FIRST.has(tool) || RISKY_WORD.test(tool)) return `patterns aren't kept for ${tool}`;
    }
  }
  if (literal.some((w, i) => i > 0 && /^(--?(global|g|force|registry|unsafe-perm)|-rf|-fr)$/.test(w))) return "patterns aren't kept with flags like that";
  return null;
}

// The pattern an approval card offers for a command: the words that say which program and what it
// does, then *. Null when there's nothing safe to offer (see patternProblem), when the command has
// more than one part that isn't a wrapper, or when the reader can't follow it.
export function proposePattern(command: string): string | null {
  const parts = splitWrapped(command);
  if (!parts) return null;
  const run = parts.filter((p) => !wrapperPart(p, false, { cdOk: () => true }) && p.words[0] !== "cd");
  if (run.length !== 1 || run[0].vars) return null;
  const words = withoutEnv(run[0].words);
  const cmd = words[0];
  // How many words are the command itself: the tool, what it does, and for "exec"/"run" what that runs.
  let keep = 1;
  const plain = (w?: string) => !!w && /^[\w:@+-]+$/.test(w) && !w.startsWith("-");
  if (NEEDS_SUB.has(cmd)) {
    if (!plain(words[1])) return null;
    keep = 2;
    if (RUNS_NEXT.has(words[1]) && cmd !== "cargo") { if (!words[2] || words[2].startsWith("-")) return null; keep = 3; }
  } else if (pyModule(cmd, words[1])) keep = 3;
  else if (INTERPRETERS.has(cmd)) keep = 2;
  const pattern = words.slice(0, keep).join(" ") + (words.length > keep ? " *" : "");
  if (patternProblem(pattern)) return null;
  // Not worth offering if it wouldn't cover the very command it came from.
  return patternCovers(pattern, command) ? pattern : null;
}

// Does this pattern, were it on your allow-list, cover the command's one real part?
export function patternCovers(pattern: string, command: string): boolean {
  const parts = splitWrapped(command);
  if (!parts) return false;
  const run = parts.filter((p) => !wrapperPart(p, false, { cdOk: () => true }) && p.words[0] !== "cd").map((p) => withoutEnv(p.words).join(" "));
  return run.length === 1 && matcher(run[0])(pattern.trim().replace(/\s+/g, " "));
}
