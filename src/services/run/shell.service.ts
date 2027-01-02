// Which shell commands run without asking. The rule is narrow on purpose: a command is
// auto-approved only if it's on the list below AND it's a single, simple command:
//   - no chaining, pipes, redirects, or substitutions (; & | < > ` $ ( ) { } and newlines)
//   - no paths outside the camp (absolute paths, ~, ..) and nothing touching .env
//   - no URLs and no flags that point it at another server or config (--registry, --prefix…)
// Anything else still asks you. Add your own in camp/settings.json:
//   "shell": { "allow": ["npm run build", "npm run test:*"] }      or  "shell": { "autoApprove": false }
// "Always allow" on an approval keeps that exact command, or a pattern you agreed to ("pnpm exec
// jest *"), for the folder the command ran in: "shell": { "folders": { "<folder>": { "exact": [...],
// "allow": [...] } } }. It then runs unasked there and nowhere else. The lines of "allow" and "exact"
// themselves have no folder: the ones you write in Settings, and the ones kept before folders were
// saved. Those hold in every folder. In a run nobody is watching (a job, a trigger), whatever you
// allowed runs inside the sandbox, and not at all on a machine that has none (see approvalOf).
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
// have run it. * matches anything; the rest matches as written.
//
// What a rule is matched against: every command the line runs, as command.service.ts reads it (the
// one reader of what a command really is, which the journal uses too), and the line's own text as
// before. So "git push*" meets "cd web && git -C web push", "sudo -E git push", "/usr/bin/git push",
// "if true; then git push; fi" and sh -c "git push"; "rm -rf *" meets "rm -fr x"; "npm install*"
// meets "npm i x". Where the reader can't tell what will run (the command is a variable, text
// handed to eval isn't known yet) and a rule could be about it, the command asks: see shellRule.
// It asks too when a rule's command is named where the reader can't follow it: in another
// program's arguments (ssh host git push), in code handed to an interpreter (python3 -c '…git
// push…'), in a value put in a variable, in what the line itself pipes into a program that isn't
// only showing or filtering it (echo 'git push' | at now), or beside a word that isn't known yet
// (g=push; ssh host git $g). It asks as well when a rule's command is named in a script the line
// runs, where the caller says which folders the line runs in (the crew's shell tool does): a
// program given as a path, a file handed to a shell or an interpreter, and the package.json
// script an "npm run" names are read, and the rules tried on their text (see scriptsOn).
// What stays out of sight is a command such code builds from pieces, one that reaches another
// program whole from a variable (ssh host "$CMD") or from a file piped in, and whatever a script
// goes on to run by a name of its own: another script, a git alias, a make target.
// The other way round, a command runs without asking only as it is written: an allow rule for
// "npm test" doesn't cover "sudo npm test", and the built-in read-only list is matched on the
// reader's words, exactly ("npm --version" is those two words and nothing after).

import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { shellSettings, approvalLevel, skillCommands, type ApprovalLevel } from "../outposts/settings.service.js";
import { currentProjectId, maybeUnattended } from "./context.service.js";
import { sandboxAvailable } from "./sandbox.service.js";
import { getProject } from "../projects/conversations.service.js";
import { refusedGitArgs, type GitSub } from "./gitflags.service.js";
import { readCommand, readWords, HOLE, QHOLE, holed, type Ran } from "./command.service.js";

// How shell commands are approved for the run that's asking: its project's own level if it set
// one, else the camp's. ("ask": everything waits for you. "safe": simple read-only commands
// run. "sandbox": the rest run in the sandbox without asking. "god": the rest run as they are.)
export function approvalNow(): ApprovalLevel {
  return getProject(currentProjectId())?.settings?.approval ?? approvalLevel();
}

// Each entry: the words a command starts with. "git status" allows "git status -s", not "git push".
// ("git branch" is narrower: only its listing forms, see gitBranchOnlyLists. The ones that print a
// version are the whole command, and npm's take only the flags in npmReads: see builtinWords.)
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
// wc --files0-from reads the files a list names, wherever they are.
// (-o and -c here only ever match as a line's last word, since each wants a space after it and
// the pattern wants one more: "git ls-files -o" asks and "git ls-files -o --exclude-standard"
// doesn't. They are left as they were, so nothing that asks today stops asking. They can't be
// made to match anywhere: wc -c counts bytes, git switch -c makes a branch, a test runner's -c
// names its config. What they were there for is asked about by name instead, in staysAsked:
// git's own -c, and the git commands that write the file -o names.)
const UNSAFE_ARGS = /(^|\s)(-exec|-execdir|-delete|-ok|-okdir|-fprint\S*|-fls|--output|-o\s|--exec|-c\s|--config|--ext-diff|--textconv|--files0-from)(\s|=|$)/;
// GNU's tools and git take any start of a long option that could only be that one: wc --files0=list
// is --files0-from, date --se=… sets the clock. So a start of one of these counts as it.
const UNSAFE_LONG: Record<string, string[]> = { wc: ["files0-from"], date: ["set"], git: ["output", "exec", "config", "ext-diff", "textconv", "open-files-in-pager", "upload-pack", "receive-pack"] };
const shortened = (words: string[]): boolean => (UNSAFE_LONG[words[0]] ?? []).some((full) => words.slice(1).some((w) => { const m = /^--([\w-]+)/.exec(w.replace(/^['"]/, "")); return !!m && full.startsWith(m[1]); }));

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

// A command's flags in one order, so "rm -fr x", "rm -r -f x" and "rm x -rf" are one spelling: the
// program (and for a tool whose next word is what it does, that word), then the one-letter flags
// as one sorted group, then the other flags, then the rest. rm's long flags are its short ones.
const TWO_WORDS = new Set(["git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "make", "docker", "gh", "kubectl", "brew", "apt", "apt-get", "pip", "pip3"]);
// keep: a rule's own one-letter flags. A command that has them all is shown with just those, so
// "rm -rf *" also meets "rm -rfv x".
function flagsFirst(words: string[], keep?: Set<string>): string {
  const [cmd, ...rest] = words;
  const head = [cmd], letters = new Set<string>(), long: string[] = [], others: string[] = [];
  let done = false, named = !TWO_WORDS.has(cmd);
  for (const w of rest) {
    if (done) others.push(w);
    else if (w === "--") { done = true; others.push(w); }
    else if (/^-[A-Za-z]+$/.test(w)) for (const ch of w.slice(1)) letters.add(cmd === "rm" && ch === "R" ? "r" : ch);
    // rm's long flags, and any start of one that could only be that flag (GNU takes --r and --f).
    else if (cmd === "rm" && w.length > 2 && ("--recursive".startsWith(w) || "--force".startsWith(w))) letters.add(w[2]);
    else if (cmd === "rm" && w === "--interactive=never") letters.add("f");
    else if (w.startsWith("-")) long.push(w);
    else if (!named) { head.push(w); named = true; }
    else others.push(w);
  }
  const shown = keep?.size && [...keep].every((k) => letters.has(k)) ? keep : letters;
  return [...head, ...(shown.size ? ["-" + [...shown].sort().join("")] : []), ...long, ...others].join(" ");
}
// The one-letter flags a rule names ("rm -rf *": r and f).
const ruleLetters = (form: string): Set<string> => new Set(form.split(" ").slice(1).filter((w) => /^-[A-Za-z]+\*?$/.test(w)).flatMap((w) => [...w.replace(/[-*]/g, "")]));
// The same for a rule, when its only * is at its end ("rm -rf *", "git push*"); null for any other.
function flagsFirstRule(rule: string): string | null {
  const words = rule.trim().split(/\s+/);
  const last = words[words.length - 1];
  if (words.slice(0, -1).some((w) => w.includes("*")) || last.slice(0, -1).includes("*")) return null;
  if (last === "*") return words.length > 1 ? flagsFirst(words.slice(0, -1)) + " *" : null;
  if (last.endsWith("*")) return flagsFirst([...words.slice(0, -1), last.slice(0, -1)]) + "*";
  return flagsFirst(words);
}
// Could the rule match once the command's unknown stretches are filled in? Both sides have a
// wildcard: the rule's *, and the command's HOLE (any text) and QHOLE (a quoted variable: text
// that stays inside its one word, so it can't stand for a space between two of the rule's words).
// written: only where one of the rule's own characters is met by one the command has written out,
// so a rule that the unknown stretches would have to spell all by themselves doesn't match.
function mayMatch(rule: string, text: string, written = false): boolean {
  if (text.length > 4000) return true;
  const n = rule.length, m = text.length;
  const seen = new Int8Array((n + 1) * (m + 1) * 2); // 0 not tried, 1 yes, 2 no
  const go = (i: number, j: number, met: boolean): boolean => {
    const at = (i * (m + 1) + j) * 2 + (met ? 1 : 0);
    if (seen[at]) return seen[at] === 1;
    let ok: boolean;
    if (i === n && j === m) ok = met || !written;
    else if (i < n && rule[i] === "*") ok = go(i + 1, j, met) || (j < m && go(i, j + 1, met));
    else if (j < m && text[j] === HOLE) ok = go(i, j + 1, met) || (i < n && go(i + 1, j, met));
    else if (j < m && text[j] === QHOLE) ok = go(i, j + 1, met) || (i < n && rule[i] !== " " && go(i + 1, j, met));
    else ok = i < n && j < m && rule[i] === text[j] && go(i + 1, j + 1, true);
    seen[at] = ok ? 1 : 2;
    return ok;
  };
  return go(0, 0, false);
}
// export NAME=$(…), local dir="$x": every stretch that isn't known is a value put in a variable.
// A value isn't run by being kept (what's inside its $( ) is a command of its own to the reader,
// which also says so where the variable is one a program runs, like GIT_SSH_COMMAND), so such a
// line is tried on a rule with "written" above: "export AWS_PROFILE=prod*" could be about
// export AWS_PROFILE=$P, and "*:production*" isn't about export TOKEN=$(…). With a flag
// (declare -i works its value out, -n makes it another variable's name) it's read like any other.
const KEEPS = /^(export|readonly|declare|typeset|local)$/;
const KEPT = /^[A-Za-z_]\w*\+?=/;
const onlyKeeps = (words: string[]): boolean => KEEPS.test(words[0] ?? "") && words.length > 1 && words.slice(1).every((w) => !w.startsWith("-") && (!holed(w) || (KEPT.test(w) && !holed(w.slice(0, w.indexOf("="))))));
// What a rule is tried on. sure: the line's own spellings (commandParts) and every command the
// reader finds in it, at each layer (sudo -E git push, then git push), as written and with its
// flags in one order. starts and maybe are the commands with a stretch that isn't known until the
// line runs: starts is each one's text up to that stretch, maybe the whole of it with HOLE where
// the stretch is (a word that is all HOLE may turn out to be no word, or several). kept is the
// same as maybe for a line that only puts what isn't known into variables (onlyKeeps).
// said: commands named inside another program's arguments, in code handed to it on the line or fed
// to it, or in a value put in a variable (ssh host git push, python3 -c '…"git push"…', a here-document
// fed to python3). The reader can't tell whether they run, so a rule they match asks. saidMaybe is
// the same with a word that isn't known yet beside the program's name (ssh host git $g).
function ruleTexts(command: string, also: string[], keep?: Set<string>): { sure: string[]; starts: string[]; maybe: string[]; kept: string[]; said: string[]; saidMaybe: string[] } {
  const sure = new Set<string>(), starts = new Set<string>(), maybe = new Set<string>(), kept = new Set<string>(), said = new Set<string>(), saidMaybe = new Set<string>();
  // A text with stretches that aren't known, for mayMatch: a word that is all HOLE may be no word, or several.
  const loose = (t: string): string => {
    let m = t.replace(/\0+/g, HOLE);
    for (let was = ""; was !== m;) { was = m; m = m.replace(/(^| )\0( |$)/g, HOLE).replace(/\0+/g, HOLE); }
    return m;
  };
  for (const text of [command, ...also]) for (const p of commandParts(text)) sure.add(p);
  // flags: also with its flags in one order. Only for a command as the reader left it: in a form
  // with git's or npm's own options still in place, the word after the program is an option's
  // value (git -C "$DIR" status), and putting flags first would take it for what git is told to do.
  const add = (words: string[], flags = false) => {
    if (!words.length) return;
    for (const t of flags ? [words.join(" "), flagsFirst(words, keep)] : [words.join(" ")]) {
      if (!holed(t)) { sure.add(t); continue; }
      starts.add(t.slice(0, t.search(/[\0\x01]/)));
      (onlyKeeps(words) ? kept : maybe).add(loose(t));
    }
  };
  const reading = readCommand(command);
  if (reading.unreadable) maybe.add(HOLE);
  let tries = 0;
  const name = (seq: string[]) => {
    for (let i = 0; i < seq.length && tries < 400; i++) {
      const eq = seq[i].lastIndexOf("=");
      for (const first of eq >= 0 && eq < seq[i].length - 1 ? [seq[i], seq[i].slice(eq + 1)] : [seq[i]]) { // --upload-pack=git push, SHELL=git push
        if (holed(first)) continue;
        tries++;
        for (const run of readWords([first, ...seq.slice(i + 1, i + 12)])) for (const t of [run.words.join(" "), flagsFirst(run.words, keep)]) {
          if (!t) continue;
          if (!holed(t)) said.add(t);
          // The program is named and a word beside it isn't known until the line runs (g=push; ssh host git $g).
          else if (run.words[0] && !holed(run.words[0])) saidMaybe.add(loose(t));
        }
      }
    }
  };
  for (const run of reading.runs) {
    if (run.unknown) maybe.add(HOLE); // what runs here can't be told, so any rule could be about it
    for (const form of [...run.layers, run.written]) add(form);
    add(run.words, true);
    // An option's value that is a bare variable may be several words, the command among them (D='. push'; git -C $D status).
    if (run.words.length && run.options.some((o) => o.some((w) => w.includes(HOLE)))) add([run.words[0], HOLE, ...run.words.slice(1)]);
    for (const seq of namedIn(run)) name(seq);
  }
  for (const set of reading.sets ?? []) for (const seq of wordsIn(set.slice(set.indexOf("=") + 1))) name(seq);
  return { sure: [...sure], starts: [...starts], maybe: [...maybe], kept: [...kept], said: [...said], saidMaybe: [...saidMaybe] };
}
// Programs whose words are only shown, searched for or taken as file names: a command named in
// them isn't run. (rg --pre runs a program, so it isn't one of these then. [[, [, test and read can
// work a word out, and what they run then is the reader's to find: command.service.ts.)
const ONLY_SAYS = new Set(["echo", "printf", "grep", "egrep", "fgrep", "rg", "cat", "head", "tail", "wc", "ls", "cd", "pwd", "mkdir", "touch", "true", "false", "test", "[", "[[", "read", "which", "basename",
  "dirname", "tee", "cp", "mv", "rm", ":"]);
// Programs that take what they're fed as text to pass on, change, count or search: a command named in it isn't run.
// (Not awk -f - or sed -f -, where what they're fed is their own program.)
const FED_AS_TEXT = new Set([...ONLY_SAYS, "sed", "gsed", "awk", "gawk", "mawk", "tr", "sort", "uniq", "cut", "jq", "yq", "pbcopy", "xclip", "xsel", "base64", "gzip", "gunzip", "less", "more", "column", "fold", "fmt",
  "nl", "rev", "tac", "paste", "xxd", "hexdump", "od", "shasum", "sha256sum", "md5", "md5sum", "cksum", "diff", "cmp", "comm", "expand", "iconv", "strings"]);
// Commands the reader sees through: what they run is listed as a command of its own, so their words aren't looked through again.
const SEEN_THROUGH = new Set(["xargs", "gxargs", "find", "gfind", "eval", "trap"]);
// Options whose value is a message or something to search for.
const SAID_OPTION: Record<string, RegExp> = { git: /^(-[A-Za-z]*m|--message|--grep|-S|-G|--author|--pretty|--format)$/, gh: /^(-t|--title|-b|--body|-n|--notes|-m|--message)$/ };
const SAID_GLUED: Record<string, RegExp> = { git: /^(--message|--grep|--author|--pretty|--format)=/, gh: /^(--title|--body|--notes|--message)=/ };
// sed's "s/this/that/" with only the flags that print or count: it runs nothing. (GNU's "e" flag and command do.)
const SED_SWAPS = /^s([^\\\w\s])(?:\\[\s\S]|(?!\1)[^\\])*\1(?:\\[\s\S]|(?!\1)[^\\])*\1[gpiI0-9]*$/;
// Text as runs of words, cut where a command would end and at whatever isn't part of a plain word.
const wordsIn = (text: string): string[][] => text.split(/[;|&\n]+/).map((piece) => piece.split(/[\s"'`()[\]{}<>,!$\\\0\x01]+/).filter(Boolean)).filter((seq) => seq.length);
// The runs of words in a command's arguments, in the options taken off it, in what it's fed or piped
// and in the values put in front of it. A word with a stretch that isn't known keeps its place.
function namedIn(run: Ran): string[][] {
  const [cmd, ...args] = run.words;
  const seqs: string[][] = [];
  for (const a of run.assigns) seqs.push(...wordsIn(a.slice(a.indexOf("=") + 1)));
  if (!cmd) return seqs;
  for (const option of run.options) for (const value of option.length > 1 ? option.slice(1) : option[0].includes("=") ? [option[0]] : []) seqs.push(...wordsIn(value)); // git -c x.y='git push'
  const says = ONLY_SAYS.has(cmd) && !(cmd === "rg" && args.some((a) => a.startsWith("--pre")));
  const programFed = /^(sed|gsed|awk|gawk|mawk|jq)$/.test(cmd) && args.some((a, n) => /^-f(-|\/dev\/stdin)$/.test(a) || (/^(-f|--file|--from-file)$/.test(a) && /^(-|\/dev\/stdin)$/.test(args[n + 1] ?? "")));
  if (run.feeds && !says && (programFed || !FED_AS_TEXT.has(cmd))) seqs.push(...wordsIn(run.feeds));
  // git grep only searches, unless it's told to open what it finds in a program.
  if (says || SEEN_THROUGH.has(cmd) || (cmd === "git" && args[0] === "grep" && !args.some((a) => /^(-O|--open-files-in-pager)/.test(a)))) return seqs;
  let cur: string[] = [];
  const flush = () => { if (cur.length) seqs.push(cur); cur = []; };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (SAID_OPTION[cmd]?.test(a)) { flush(); i++; continue; }
    if (SAID_GLUED[cmd]?.test(a)) { flush(); continue; }
    if ((cmd === "sed" || cmd === "gsed") && SED_SWAPS.test(a)) { flush(); continue; }
    if (/^[\w@%+=:,./~\0\x01-]+$/.test(a)) { cur.push(a); continue; }
    const pieces = wordsIn(a);
    pieces.forEach((piece, n) => { if (n > 0) flush(); cur.push(...piece); });
    if (/[;|&\n]\s*$/.test(a)) flush();
  }
  flush();
  return seqs;
}
// The first of your rules this command meets: deny before ask.
// unsure: no rule is known to match, but part of the command isn't known until it runs (a variable
// as the command, eval of text made on the way, a line the reader can't follow) and this rule
// could be about it. That is never taken for "no rule": it asks, whatever the rule's own verdict.
// said: the command names what the rule is about inside another program's arguments or code, where
// it can't be told whether it runs. That asks too.
// script: it is named in a script the line runs (the file as the line names it, or the package.json
// script), or with unread that script is too large to look through. Either asks.
// scripts: where the line runs, for reading those. Without it no file is read.
export type RuleHit = { verdict: "deny" | "ask"; rule: string; unsure?: true; said?: true; script?: string; unread?: true };
export function shellRule(command: string, also: string[] = [], scripts?: ScriptPlaces): RuleHit | null {
  const s = shellSettings();
  const rules = (["deny", "ask"] as const).flatMap((verdict) => (s[verdict] ?? []).filter((rule) => rule.trim()).map((rule) => ({
    verdict, rule, forms: [...new Set([rule, flagsFirstRule(rule)].filter((f): f is string => !!f).map((f) => f.trim().replace(/\s+/g, " ")))],
  })));
  if (!rules.length) return null;
  // The command's texts, once for each set of one-letter flags a rule names.
  const made = new Map<string, ReturnType<typeof ruleTexts>>();
  const textsFor = (form: string) => {
    const keep = ruleLetters(form), key = [...keep].sort().join("");
    if (!made.has(key)) made.set(key, ruleTexts(String(command), also, keep));
    return made.get(key)!;
  };
  for (const { verdict, rule, forms } of rules) {
    for (const form of forms) {
      const re = globToRegex(form), texts = textsFor(form);
      if (texts.sure.some((t) => re.test(t)) || (form.endsWith("*") && texts.starts.some((t) => re.test(t)))) return { verdict, rule };
    }
  }
  for (const { rule, forms } of rules) {
    if (forms.some((form) => { const texts = textsFor(form); return texts.maybe.some((t) => mayMatch(form, t)) || texts.kept.some((t) => mayMatch(form, t, true)); })) return { verdict: "ask", rule, unsure: true };
  }
  for (const { rule, forms } of rules) {
    if (forms.some((form) => { const re = globToRegex(form), texts = textsFor(form); return texts.said.some((t) => re.test(t)) || texts.saidMaybe.some((t) => mayMatch(form, t)); })) return { verdict: "ask", rule, unsure: true, said: true };
  }
  if (scripts?.folders.length) for (const script of scriptsOn(String(command), scripts)) {
    if (script.text === null) return { verdict: "ask", rule: rules[0].rule, unsure: true, said: true, script: script.name, unread: true };
    for (const { rule, forms } of rules) {
      if (forms.some((form) => textNames(script.text!, form))) return { verdict: "ask", rule, unsure: true, said: true, script: script.name };
    }
  }
  return null;
}

// ---------- The scripts a line runs ----------
// A rule is about commands, and a line can run one without a word of it: "sh scripts/ship.sh"
// runs whatever that file says now, which may not be what it said when you allowed the line. So
// the files a line names as a script are read and the rules tried on their text, the way they
// are tried on code handed to an interpreter on the line itself: a command named there asks.
//   - a program given as a path (./scripts/ship.sh, bin/release), unless it is a compiled program
//   - every argument of a shell or an interpreter that is a file (sh x.sh, node --require ./a.js
//     b.js, python3 tools/x.py, source env.sh): the script, and what it is told to load first
//   - the script "npm run <name>" names (npm test, pnpm <name>, yarn <name>, bun run <name>), with
//     its pre and post, from the nearest package.json
// folders: where the line's commands may run (where it starts, and where its "cd" goes); a name is
// looked for in each. vars: variables the shell will have that a path may be written with.
// A file too large to look through comes back with no text, and asks. What the script goes on to
// run by a name of its own stays out of sight, as the top of this file says.
export type ScriptPlaces = { folders: string[]; vars?: Record<string, string> };
type Script = { name: string; text: string | null };
const SCRIPT_MAX = 2 * 1024 * 1024;
const RUNS_A_FILE = /^(sh|bash|zsh|dash|ksh|fish|source|\.|node|nodejs|deno|bun|tsx|ts-node|python[\d.]*|pypy3?|ruby|perl|php)$/;
const PACKAGE_TOOLS = /^(npm|pnpm|yarn|bun)$/;
// A compiled program (ELF, Mach-O) is not a script: its text says nothing a rule could be tried on.
const COMPILED = ["7f454c46", "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "bebafeca"];
function scriptText(file: string): string | null | undefined {
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK); // (a pipe by that name is not waited on)
    try {
      const is = fstatSync(fd);
      if (!is.isFile()) return undefined;
      const head = Buffer.alloc(4);
      if (readSync(fd, head, 0, 4, 0) === 4 && COMPILED.includes(head.toString("hex"))) return undefined;
      if (is.size > SCRIPT_MAX) return null;
      const text = readFileSync(fd, "utf8");
      return text.length > SCRIPT_MAX ? null : text;
    } finally { closeSync(fd); }
  } catch { return undefined; } // not there, or not to be read: nothing the line could run as a script either
}
// The text of a package.json script and its pre and post, from the nearest package.json at or above `dir`.
function packageScript(dir: string, name: string): string | null | undefined {
  for (let at = dir, n = 0; n < 64; n++) {
    const text = scriptText(join(at, "package.json"));
    if (text === null) return null;
    if (text !== undefined) {
      let scripts: unknown;
      try { scripts = JSON.parse(text)?.scripts; } catch { return undefined; }
      if (!scripts || typeof scripts !== "object") return undefined;
      const lines = [`pre${name}`, name, `post${name}`].flatMap((k) => { const v = Object.hasOwn(scripts as object, k) ? (scripts as Record<string, unknown>)[k] : undefined; return typeof v === "string" ? [v] : []; });
      return lines.length ? lines.join("\n") : undefined;
    }
    const up = dirname(at);
    if (up === at) return undefined;
    at = up;
  }
  return undefined;
}
function scriptsOn(command: string, where: ScriptPlaces): Script[] {
  let line = command;
  for (const [name, value] of Object.entries(where.vars ?? {})) line = line.replace(new RegExp(`\\$(?:${name}\\b|\\{${name}\\})`, "g"), () => value);
  const found = new Map<string, Script>();
  const file = (word: string | undefined) => {
    if (!word || word === "-" || holed(word)) return;
    const path = word.replace(/^~(?=\/)/, homedir());
    for (const dir of where.folders) {
      const abs = resolve(dir, path);
      if (found.has(abs)) continue;
      const text = scriptText(abs);
      if (text !== undefined) found.set(abs, { name: word.startsWith("/") ? word.slice(word.lastIndexOf("/") + 1) : word, text });
    }
  };
  for (const run of readCommand(line).runs) {
    if (found.size > 32) break;
    file(run.path);
    const [cmd, ...args] = run.words;
    if (RUNS_A_FILE.test(cmd ?? "")) for (const a of args.slice(0, 32)) { file(a); if (a.startsWith("-") && a.includes("=")) file(a.slice(a.indexOf("=") + 1)); }
    if (PACKAGE_TOOLS.test(cmd ?? "")) {
      const name = /^(run|run-script)$/.test(args[0] ?? "") ? args[1] : args[0];
      if (!name || name.startsWith("-") || holed(name)) continue;
      // (Also where an option of the tool's names another folder: npm --prefix web run ship.)
      const dirs = [...where.folders, ...where.folders.flatMap((dir) => run.options.flatMap((o) => o.slice(1).filter((v) => !holed(v)).map((v) => resolve(dir, v))))];
      for (const dir of dirs) {
        const key = `${dir}\0${name}`;
        if (found.has(key)) continue;
        const text = packageScript(dir, name);
        if (text !== undefined) found.set(key, { name: `the "${name}" script in package.json`, text });
      }
    }
  }
  return [...found.values()];
}
// Does the text name a command this form of a rule is about? Read as a command named in another
// program's code is (ruleTexts, said): each run of words, from every word that could be the
// command's own, as what those words would run. Where a command ends in a file can't be told (the
// quote that closed it is gone), so for a rule with no * at its end every start of the words counts.
// A rule that begins with * is about a line's text wherever it stands, and is tried on each line's.
// Kept by the text and the rule, since one command is asked about several times over.
const SCAN_MAX = 50_000;
const scanned = new Map<string, boolean>();
function textNames(text: string, form: string): boolean {
  const key = createHash("sha1").update(form).update("\0").update(text).digest("hex");
  const was = scanned.get(key);
  if (was !== undefined) return was;
  if (scanned.size > 256) scanned.clear();
  const re = globToRegex(form), keep = ruleLetters(form), open = form.endsWith("*");
  const lead = form.split(" ")[0].split("*")[0].toLowerCase();
  const meets = (words: string[]): boolean => {
    for (let n = open ? words.length : 1; n <= words.length; n++) {
      const start = words.slice(0, n);
      if (start.length && (re.test(start.join(" ")) || re.test(flagsFirst(start, keep)))) return true;
    }
    return false;
  };
  let tries = 0;
  const names = (): boolean => {
    for (const seq of wordsIn(text)) {
      if (!lead) { if (re.test(seq.join(" "))) return true; continue; }
      for (let i = 0; i < seq.length; i++) {
        const eq = seq[i].lastIndexOf("=");
        for (const first of eq >= 0 && eq < seq[i].length - 1 ? [seq[i], seq[i].slice(eq + 1)] : [seq[i]]) {
          if (!first.toLowerCase().includes(lead)) continue;
          if (++tries > SCAN_MAX) return true; // more than can be looked through: never taken for "not named"
          for (const run of readWords([first, ...seq.slice(i + 1, i + 12)])) if ([run.words, run.written, ...run.layers].some(meets)) return true;
        }
      }
    }
    return false;
  };
  const named = names();
  scanned.set(key, named);
  return named;
}
// What a card or a reply says about the rule a command met.
export const ruleNote = (hit: RuleHit): string => hit.script
  ? (hit.unread ? `This command runs ${hit.script}, which is too large to check against your rules ("${hit.rule}").`
    : `This command runs ${hit.script}, which names what your rule "${hit.rule}" is about. What a script goes on to run can't be told from the command.`)
  : hit.said
  ? `This command names what your rule "${hit.rule}" is about inside another program's arguments or code, where it can't be told whether it runs.`
  : hit.unsure
  ? `Part of this command isn't known until it runs, so it can't be checked against your rule "${hit.rule}".`
  : `Your rule "${hit.rule}" says to always ask about this.`;

// The same in a few words, for a sentence that goes on.
export const ruleWhy = (hit: RuleHit): string => hit.script ? (hit.unread ? `it runs ${hit.script}, which is too large to check against your rules` : `it runs ${hit.script}, which names what your rule "${hit.rule}" is about`)
  : hit.said ? `it names what your rule "${hit.rule}" is about inside another program's arguments or code`
  : hit.unsure ? `part of it isn't known until it runs, so your rule "${hit.rule}" may be about it` : `your rule "${hit.rule}" says to ask about this`;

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
// after: the operator that joins it to the part before it (none for the first).
export type ShellPart = { words: string[]; vars: boolean; literal$: boolean; after?: ";" | "&&" | "||" | "|" };
const HARMLESS_REDIRECTS = ["2>&1", "2>/dev/null", ">/dev/null", "1>/dev/null"];
export function splitWrapped(command: string): ShellPart[] | null {
  const src = command.trim();
  if (!src || /[\n\r\0]/.test(src)) return null;
  const parts: ShellPart[] = [];
  let words: string[] = [], vars = false, literal$ = false;
  let word: string | null = null; // the word being read (null between words)
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  let after: ShellPart["after"];
  const endPart = (op?: ShellPart["after"]) => { endWord(); if (!words.length) return false; parts.push({ words, vars, literal$, ...(after ? { after } : {}) }); words = []; vars = false; literal$ = false; after = op; return true; };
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
    else if (c === ";") { if (!endPart(";")) return null; }
    else if (c === "&" || c === "|") {
      if (src[i + 1] !== c && c === "&") return null;          // a lone &: something left running behind
      if (c === "|" && src[i + 1] === "&") return null;        // |&
      if (!endPart(src[i + 1] === c ? (c === "&" ? "&&" : "||") : "|")) return null;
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
export type AutoOpts = { cdOk?: (folder: string) => boolean; folder?: string; sandbox?: boolean; scripts?: ScriptPlaces };

// Where a line's commands run, as far as its words say. This is the one reading of it: the
// approval below goes by it, and so does the folder an approval is looked up and kept for
// (tools.tool.ts), so the two can't come to different folders for the same line.
//   stays   it changes folder nowhere: it runs where it was started
//   cd      it goes to one folder first and runs everything there: "cd <folder> && …", the folder
//           a plain path, and nothing but an echo after a ; or || (a "cd" that fails stops what
//           && joins to it, and nothing else; what comes after a ; runs wherever the shell then is)
//   null    it can't be told: a "cd" in any other shape (cd x; …, cd x | …, cd x || …, one that
//           isn't first, pushd and popd), or a line that can't be read in full and has one in it
// A redirect on the "cd" itself (cd web 2>/dev/null && …) and quotes round its folder change
// nothing about where it goes, and the reader has already taken them off.
const MOVES = new Set(["cd", "pushd", "popd"]);
const MOVES_TEXT = /(^|[\s;&|(){}`'"])(cd|pushd|popd)([\s;&|)'"]|$)/;
export type Place = { stays: true } | { cd: string };
export function placeOf(command: string): Place | null {
  const parts = splitWrapped(command);
  if (!parts) return MOVES_TEXT.test(command) ? null : { stays: true };
  const moves = (p: ShellPart) => p.words.some((w) => MOVES.has(w));
  if (!parts.some(moves)) return { stays: true };
  const [first, ...rest] = parts;
  if (first.words[0] !== "cd" || first.words.length !== 2 || first.vars || /^-|[~*?[]/.test(first.words[1]) || !first.words[1]) return null;
  if (!rest.length || rest[0].after !== "&&" || rest.some(moves)) return null;
  // After a ; or || only what does nothing wherever it runs (echo "EXIT: $?", true).
  const loose = rest.findIndex((p) => p.after === ";" || p.after === "||");
  if (loose >= 0 && rest.slice(loose).some((p) => !wrapperPart(p, false, {}))) return null;
  return { cd: first.words[1] };
}
function wrapperPart(part: ShellPart, first: boolean, o: AutoOpts): boolean {
  const [cmd, ...args] = part.words;
  // echo prints its words. A * ? [ or ~ would have the shell fill in file names first, so those ask.
  if (cmd === "echo") return args.every((a) => !/[*?[$]/.test(a.replace(/\$\?/g, "")) && !a.startsWith("~")); // of the variables, only $?
  if (part.vars && cmd !== "export") return false; // $? is for echo; $PATH and $HOME for a PATH
  if (cmd === "true") return args.length === 0;
  // A plain path only: the shell would fill in ~ * ? [ itself, and the caller is asked about the text as written.
  // (Only as the line's one move, "cd <folder> && …": wrappedApproval has asked placeOf.)
  if (cmd === "cd") return first && args.length === 1 && !/^-|[~*?[]/.test(args[0]) && !!o.cdOk?.(args[0]);
  if (cmd === "export") return !part.literal$ && args.length === 1 && args[0].startsWith("PATH=") && pathValueOk(args[0].slice(5));
  if (cmd === "set") return args.length > 0 && /^( (-[eu]+|-[eu]*o pipefail))+$/.test(" " + args.join(" "));
  if (cmd === "tail" || cmd === "head") return /^( (-\d+|-[nc] ?[+-]?\d+|-[nc][+-]?\d+))*$/.test(args.length ? " " + args.join(" ") : "");
  return false;
}

const matcher = (cmd: string) => (prefix: string) => (prefix.includes("*") ? globToRegex(prefix).test(cmd) : cmd === prefix || cmd.startsWith(prefix + " "));

// npm ls, outdated and view with the flags that only change what is printed, written out in full.
// Any other flag asks: npm takes a flag for a program to run (--git, --script-shell, --viewer,
// --node-options), and a word after a flag it doesn't know as that flag's value.
const NPM_READS: Record<string, RegExp> = {
  ls: /^(--all|-a|--json|--long|-l|--parseable|-p|--global|-g|--depth=\d+|--omit=(dev|optional|peer)|--include=(dev|optional|peer|prod)|--link|--package-lock-only|--unicode|--no-unicode|--production|--prod|--dev|--workspaces|-ws|--include-workspace-root)$/,
  outdated: /^(--all|-a|--json|--long|-l|--parseable|-p|--global|-g|--workspaces|-ws)$/,
  view: /^(--json|--workspaces|-ws)$/,
};
// A package by its name in the registry, with a version or tag if it has one: not a/b (a GitHub
// repository, which npm fetches with git), a URL, a file or a folder. view's field names fit it too.
const NPM_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?$/i;
function npmReads(sub: string, args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (NPM_READS[sub].test(a)) continue;
    if (/^(-w|--workspace)$/.test(a) && NPM_NAME.test(args[i + 1] ?? "")) { i++; continue; }
    if (/^--workspace=/.test(a) && NPM_NAME.test(a.slice(12))) continue;
    if (a === "--depth" && sub === "ls" && /^\d+$/.test(args[i + 1] ?? "")) { i++; continue; }
    if (a.startsWith("-") || !NPM_NAME.test(a)) return false;
  }
  return true;
}
// date with nothing but what says which time to print and how: the flags named here, a value for
// the two that take one (-d a date in words, -r a file whose time it prints) and one +format. Any
// other word asks: an option that reads a file or sets the clock, a start of a long option, a
// second operand. This is asked of the reader's words (readsAsBuiltin), where a quoted format or
// date is one word.
const DATE_FLAG = /^(-[uR]+|-[uR]*I(date|hours|minutes|seconds|ns)?|--utc|--universal|--rfc-email|--rfc-2822|--iso-8601(=(date|hours|minutes|seconds|ns))?|--rfc-3339=(date|seconds|ns)|-v[+-]?\d+[ymwdHMS]|--help|--version)$/;
function datePrints(args: string[]): boolean {
  let format = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (DATE_FLAG.test(a)) continue;
    if (/^(-[uR]*[dr]|--date|--reference)$/.test(a)) { if (++i >= args.length) return false; continue; } // its value is the next word, whatever that is
    if (/^(-[uR]*[dr].|--(date|reference)=.)/.test(a)) continue; // its value is in the word
    if (a.startsWith("+") && !format) { format = true; continue; }
    return false;
  }
  return true;
}
// Is this command, as its words, on the built-in read-only list? A command that prints a version
// is the whole of it: the tool and the one flag ("npm --version false run x" runs x).
const PRINTS_VERSION = new Set(DEFAULT_ALLOW.filter((e) => / (--version|-v)$/.test(e)));
function builtinWords(words: string[]): boolean {
  const entry = DEFAULT_ALLOW.map((e) => e.split(" ")).find((e) => e.every((w, i) => words[i] === w) && (!PRINTS_VERSION.has(e.join(" ")) || words.length === e.length));
  if (!entry) return false;
  if (entry[0] === "date" && words.slice(1).some((w) => /^(-[A-Za-z]*s|--set)/.test(w) || /^\d/.test(w))) return false; // date -s, date 0101…: sets the clock
  return entry[0] !== "npm" || PRINTS_VERSION.has(entry.join(" ")) || npmReads(entry[1], words.slice(2));
}
// The reader's word on it (command.service.ts), which is the last one: every command it finds in
// the line is a harmless wrapper or on the built-in list, with nothing between the line and the
// program: no sudo or other wrapper, no path to the program, no global options (git -C, npm
// --prefix), nothing run inside another command, nothing it can't tell.
const WRAPPER_NAMES = new Set(["cd", "export", "set", "echo", "tail", "head", "true"]);
function readsAsBuiltin(command: string): boolean {
  const reading = readCommand(command);
  if (reading.unreadable || !reading.runs.length) return false;
  return reading.runs.every((run) => {
    if (run.unknown || run.inner || run.calls || run.through.length || run.path || run.options.length || run.appends || run.fed) return false;
    if (WRAPPER_NAMES.has(run.written[0])) return true;
    return run.assigns.every((a) => HARMLESS_ENV.test(a)) && !run.written.some(holed) && builtinWords(run.written) && (run.written[0] !== "date" || datePrints(run.written.slice(1)));
  });
}

// One simple command (no operators), as its text with spaces collapsed: would it run without asking?
function simpleApproval(cmd: string, yours: string[]): "builtin" | "yours" | null {
  if (!cmd || UNSAFE_CHARS.test(cmd) || UNSAFE_ARGS.test(` ${cmd} `) || redirects(cmd)) return null;
  const words = cmd.split(" ");
  if (shortened(words)) return null;
  // Arguments must stay inside the camp and away from secrets.
  for (const w of words.slice(1)) {
    const whole = w.replace(/^['"]|['"]$/g, "");
    if (/['"]/.test(whole)) return null; // quotes inside a word (".""env") hide what it names
    // What the word may name: itself, the value after a flag's "=", and for a short flag whatever is
    // glued to it. Which letter takes a value isn't known for every tool, so each ending of the word
    // is tried (-f.env, -la.env, -I/etc): one that names a place out of bounds asks.
    const named = /^-[^-]/.test(whole) ? [whole.replace(/^-[^=]*=/, ""), ...Array.from({ length: whole.length - 2 }, (_, k) => whole.slice(k + 2))] : [whole.replace(/^-[^=]*=/, "")];
    for (const bare of named) {
      // ":" covers git's rev:path form (git show HEAD:.env).
      if (bare.startsWith("/") || bare.startsWith("~") || /^[a-zA-Z]:/.test(bare) || /(^|[/:])\.\.(\/|$)/.test(bare) || /(^|[/:])\.env/.test(bare)) return null; // (C:/… is a full path too)
      if (/(^|[/:])camp\/agents(\/|$)/.test(bare) || /[*?[]/.test(bare)) return null; // private workspaces; globs
    }
  }
  const matches = matcher(cmd);
  const bare = words.map((w) => w.replace(/^['"]|['"]$/g, ""));
  if (builtinWords(bare) && (!matches("git branch") || gitBranchOnlyLists(words.slice(2))) && gitFlagsOk(words)) return "builtin";
  if (staysAsked(bare)) return null;
  return yours.some(matches) ? "yours" : null;
}

// What no line of an allow-list covers, however wide it is: the command asks each time (or is
// allowed as that exact command, which you saw whole).
//   - a word that names git's own data (.git/hooks/pre-commit, .git/config): what is written there
//     git runs later, as you
//   - git mv: it moves the file before it finds the place isn't one it keeps, so "git mv x
//     .git/hooks/pre-commit" plants a hook, and through a symlink no word shows it
//   - git rebase, in every form: -x (alone, glued to its command, or among other letters: -ix)
//     runs the program it's given after each commit, and --continue, --skip and --edit-todo carry
//     on with a list of steps kept in .git, where an "exec" line runs a program too. That list is
//     written by whatever rebase came before, one run in the sandbox included, so no form of it
//     can be told from its words to run nothing. (git cherry-pick --continue reads a list as
//     well, and git refuses an "exec" line there.)
//   - git apply --unsafe-paths (writes outside the folder) and --build-fake-ancestor (writes the
//     file it names), by any start of their names
//   - git with a setting on the line (-c, --config-env) or --exec-path: either can name a program
//   - git archive, format-patch and bundle: each writes the file or folder it's told to (-o)
const GIT_TAKES_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env", "--super-prefix"]);
const GIT_SETS = ["-c", "--config-env", "--exec-path"];
const GIT_WRITES_WHERE_TOLD = new Set(["archive", "format-patch", "bundle"]);
//   - the git commands that run a program they're handed, or set one up for a later git to run:
//     bisect (run), submodule (foreach), filter-branch, difftool and mergetool (-x, the tool a
//     setting names), config (an alias, a pager, an editor, where hooks are), hook (run),
//     maintenance (start puts a job in launchd or cron), for-each-repo, and the ones that serve or
//     send (daemon, instaweb, send-email, imap-send, the bridges to other systems)
//   - a git command with an address that is itself a command line (ext::sh -c …), a --template
//     folder (clone and init copy its hooks into the new repository, and the checkout runs them),
//     or grep's -O, which opens what it finds in a program
const GIT_RUNS_WHAT_TOLD = new Set(["bisect", "submodule", "filter-branch", "filter-repo", "difftool", "mergetool", "config", "hook", "maintenance", "for-each-repo",
  "daemon", "instaweb", "send-email", "imap-send", "p4", "svn", "cvsserver", "shell", "gui", "citool", "credential", "fast-import", "remote-ext", "remote-fd"]);
const GIT_DATA = /(^|[/=:])\.git(\/|$)/i;
const APPLY_LEAVES = ["unsafe-paths", "build-fake-ancestor"];
function staysAsked(words: string[]): boolean {
  if (words.slice(1).some((w) => GIT_DATA.test(w))) return true;
  if (words[0] !== "git") return false;
  // What git does is its first word that isn't an option of git's own, or the value of one:
  // git -C web rebase …, git --work-tree . rebase …
  const at = words.findIndex((a, k) => k > 0 && !a.startsWith("-") && !GIT_TAKES_VALUE.has(words[k - 1]));
  // A setting given on the line can name a program (git -c alias.x='!cmd' x, -c core.pager=…),
  // and --exec-path says where git's own programs are found.
  if (words.slice(1, at < 0 ? undefined : at).some((a) => GIT_SETS.some((o) => a === o || a.startsWith(o + "=")))) return true;
  if (at < 0) return false;
  const sub = words[at], args = words.slice(at + 1);
  if (sub === "mv" || sub === "rebase" || GIT_WRITES_WHERE_TOLD.has(sub) || GIT_RUNS_WHAT_TOLD.has(sub)) return true;
  if (args.some((a) => /(^|=)ext::/i.test(a) || (/^--te/.test(a) && "--template".startsWith(a.split("=")[0])))) return true;
  if (sub === "grep" && args.some((a) => /^-[a-zA-Z]*O/.test(a) && !a.startsWith("--"))) return true;
  if (sub === "apply") return args.some((a) => { const m = /^--([\w-]+)/.exec(a); return !!m && APPLY_LEAVES.some((full) => full.startsWith(m[1])); });
  return false;
}

// A command of several parts (or one with a variable in front, or quotes): every part must be a
// harmless wrapper or a simple command that would run on its own. Parts you allowed and built-in
// read-only ones are not mixed in one command: they run differently (as approved, or in a
// read-only sandbox), so a mix asks.
function wrappedApproval(command: string, yours: string[], o: AutoOpts): "builtin" | "yours" | null {
  const parts = splitWrapped(command);
  if (!parts) return null;
  // A line that moves somewhere is read as doing so only in the one shape where it's known where
  // everything after it runs (placeOf): any other "cd" is no wrapper, and the line asks.
  const place = placeOf(command);
  const run: string[] = []; // the parts that aren't wrappers, as text
  for (const [i, part] of parts.entries()) {
    if (part.words[0] === "cd" && !(place && "cd" in place)) return null;
    if (wrapperPart(part, i === 0, o)) continue;
    if (part.vars) return null;
    run.push(withoutEnv(part.words).join(" ").replace(/\s+/g, " ").trim());
  }
  // Your rules again, on each part as the shell will see it (quotes off, variables in front gone).
  if (shellRule(command, [...parts.map((p) => p.words.join(" ")), ...run], o.scripts)) return null;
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
// o.folder: the folder the command is for (approvalFolder in tools.tool.ts). What "Always allow"
// kept for that folder counts only with it; without it, only the lines that have no folder do.
// o.sandbox: whether this machine has a sandbox (named only by tests; the machine's own answer otherwise).
// o.scripts: where the line runs, so your rules are tried on the scripts it names too (scriptsOn).
export type Approval = { by: "builtin" } | { by: "yours"; scope: "folder" | "everywhere" | "skill" };
// And for one you allowed, how far that reaches:
//   "folder"      kept from a card for the folder this command is for
//   "everywhere"  a line with no folder: one you wrote in Settings, or kept before folders were saved
//   "skill"       a command you approved for an imported skill (its own approval, pinned to the script)
// What you allowed, you allowed with you here. In a run nobody is watching (a job, a trigger, the
// watcher), and outside any run, where nothing says who is there (maybeUnattended), a command you
// allowed runs only inside the sandbox (tools.tool.ts puts it there): the command is yours, what
// it runs is the folder's code, which that run may just have changed. On a machine with no
// sandbox, then, nothing you allowed applies to such a run: approvalOf says so, and coveredBy is
// the same answer without that, for saying why a command wasn't run.
// (What the outpost runs by itself in such a run is held to the same: the folder's checks and
// the camp's own hooks in verify.service.ts and hooks.service.ts, a new worktree's setup commands
// in setup.service.ts and a job's script in scheduler.service.ts. All of them ask maybeUnattended.)
export function approvalOf(command: string, o: AutoOpts = {}): Approval | null {
  const a = coveredBy(command, o);
  return a?.by === "yours" && maybeUnattended() && !(o.sandbox ?? sandboxAvailable()) ? null : a;
}
export function coveredBy(command: string, o: AutoOpts = {}): Approval | null {
  const s = shellSettings();
  if (approvalNow() === "ask") return null;
  if (shellRule(command, [], o.scripts)) return null; // your deny and ask rules win over every allow
  // (Read with care: the file can be edited by hand, and a line that isn't a line allows nothing.)
  const lines = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const kept = o.folder && s.folders && typeof s.folders === "object" && Object.hasOwn(s.folders, o.folder) ? s.folders[o.folder] : undefined;
  const here = { exact: lines(kept?.exact), allow: lines(kept?.allow) };
  // Commands you chose "Always allow" for run as-is, but only that exact command.
  if (here.exact.includes(command.trim())) return { by: "yours", scope: "folder" };
  if (s.exact?.includes(command.trim())) return { by: "yours", scope: "everywhere" };
  // A second line is a second command: it is never folded into the first one's arguments.
  if (/[\n\r\0]/.test(command.trim())) return null;
  const read = (yours: string[]) => simpleApproval(command.trim().replace(/\s+/g, " "), yours) ?? wrappedApproval(command, yours, o);
  // The narrowest say-so that covers every part of it: this folder's own lines, then a skill's
  // commands with them, then the lines with no folder.
  const folder = here.allow, skill = approvedSkillPrefixes();
  let verdict = read(folder);
  if (verdict === "yours") return { by: "yours", scope: "folder" };
  if (verdict === null && skill.length && (verdict = read([...folder, ...skill])) === "yours") return { by: "yours", scope: "skill" };
  if (verdict === null && (verdict = read([...folder, ...skill, ...(s.allow ?? [])])) === "yours") return { by: "yours", scope: "everywhere" };
  // A built-in one runs unasked only if the reader finds the same thing in the line as it was matched on.
  return verdict === "builtin" && readsAsBuiltin(command) ? { by: "builtin" } : null;
}
// Whether a line runs git, and whether in the repository of the folder it runs in: for what has
// to know which repository's hooks a git command would run (tools.tool.ts). "elsewhere": it names
// another repository (-C, --git-dir, --work-tree, GIT_DIR=…), or it can't be read well enough to say.
const GIT_ELSEWHERE = /^(-C|--git-dir|--work-tree)(=|$)|^GIT_(DIR|WORK_TREE|COMMON_DIR|CONFIG\w*|EXEC_PATH)=/;
export function gitIn(command: string): "none" | "here" | "elsewhere" {
  const parts = splitWrapped(command);
  if (!parts) return /(^|[^\w.-])git([^\w.-]|$)/.test(command) ? "elsewhere" : "none";
  let found: "none" | "here" | "elsewhere" = "none";
  for (const p of parts) {
    if (!p.words.some((w) => w === "git" || w.endsWith("/git"))) continue;
    if (p.vars || p.words.some((w) => GIT_ELSEWHERE.test(w))) return "elsewhere";
    found = "here";
  }
  return found;
}
export const autoApproval = (command: string, o: AutoOpts = {}): "builtin" | "yours" | null => approvalOf(command, o)?.by ?? null;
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
// Not rebase (-x runs a program after each commit, and --continue whatever an earlier rebase left
// to do), apply (a patch writes any file it names, and with --unsafe-paths outside the folder) or
// mv (it can move a file into .git/hooks): each of those is asked about, or allowed as the exact
// command you saw. A line for rebase or mv that is already on your allow-list covers nothing any
// more, and one for apply only its forms that stay inside the folder (staysAsked).
const GIT_OK = new Set(["add", "commit", "switch", "checkout", "merge", "cherry-pick"]);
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
