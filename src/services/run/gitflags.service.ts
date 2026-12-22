// The flags read-only git may take: an allowlist per subcommand, for the crew's git tool
// (tools/git.tool.ts) and for the git commands typed into bash that run without asking
// (shell.service.ts).
//
// Why a list of exact names and not a list of bad ones: git takes any unique start of a long
// option's name, so "blame --conte=<file>" is --contents and prints any file on the machine, and
// a deny-list of full names never sees it coming. Here an abbreviation simply isn't on the list.
//
// Each flag is one of:
//   bool      takes nothing: --stat, -w
//   value     takes a value, attached (--author=x, -n5) or as the next argument (--author x, -n 5)
//   optional  may take a value, attached only (--stat=80, -M50%, --relative=src)
// and its value is one of these kinds:
//   num       digits only
//   text      anything; given as the next argument it still gets the path checks, in case git
//             reads it as a revision or path instead
//   path      a path: inside the repository and not a secret, like a bare path
//   range     -L's "<start>,<end>:<file>": what follows each colon is checked as a path
//   format    --format and --pretty: a built-in name, or a format of its own, never %G (signature
//             checks run gpg) and never a name the repository's config defines (pretty.<name>)
// Short flags without values can be run together (-sb); a run with any other letter in it is refused.

export type GitSub = "status" | "diff" | "log" | "show" | "blame";
type Kind = "num" | "text" | "path" | "range" | "format";
type Spec = { bool: Set<string>; value: Map<string, Kind>; optional: Map<string, Kind>; letters: Set<string>; counts: boolean };

const words = (s: string) => s.trim().split(/\s+/);
const kinds = (entries: string) => new Map(words(entries).map((e) => { const [name, kind] = e.split(":"); return [name, kind as Kind]; }));

// What diff, log and show share: how a diff is shown.
const DIFF_BOOL = words(`
  -p -u --patch -s --no-patch --raw --patch-with-raw --patch-with-stat --stat --numstat --shortstat
  --compact-summary --summary --name-only --name-status --check --full-index --binary --no-abbrev
  -w --ignore-all-space -b --ignore-space-change --ignore-space-at-eol --ignore-cr-at-eol --ignore-blank-lines
  --minimal --patience --histogram --indent-heuristic --no-indent-heuristic --no-renames --find-copies-harder
  -D --irreversible-delete -R -a --text -W --function-context -z --no-prefix --no-color --exit-code --quiet
  --pickaxe-all --pickaxe-regex --no-ext-diff --no-textconv --no-relative`);
const DIFF_VALUE = "-S:text -G:text -I:text --ignore-matching-lines:text --diff-filter:text --diff-algorithm:text --inter-hunk-context:num --find-object:text --src-prefix:text --dst-prefix:text --line-prefix:text --word-diff-regex:text --anchored:text --stat-width:num --stat-name-width:num --stat-count:num --stat-graph-width:num";
const DIFF_OPTIONAL = "-U:num --unified:num --stat:text --dirstat:text --abbrev:num --word-diff:text --find-renames:text --find-copies:text --break-rewrites:text -M:text -C:text -B:text --relative:path";
const DIFF_LETTERS = "p u s w b a R z W D";

// What log and show add: which commits, and how each is shown.
const LOG_BOOL = words(`
  --oneline --graph --all --reverse --merges --no-merges --first-parent --follow --abbrev-commit --no-abbrev-commit
  --no-decorate --source --parents --children --left-right --cherry-pick --cherry-mark --cherry --boundary
  --ancestry-path --simplify-by-decoration --simplify-merges --full-history --dense --sparse --remove-empty
  --topo-order --date-order --author-date-order --relative-date --log-size --no-walk --no-expand-tabs
  --all-match --invert-grep -i --regexp-ignore-case -E --extended-regexp -F --fixed-strings -P --perl-regexp
  --not --no-min-parents --no-max-parents -m -c --cc -t -r --no-diff-merges --combined-all-paths --name-only`);
const LOG_VALUE = "-n:num --max-count:num --skip:num --since:text --until:text --after:text --before:text --author:text --committer:text --grep:text -L:range --diff-merges:text --encoding:text";
const LOG_OPTIONAL = "--min-parents:num --max-parents:num --format:format --pretty:format --date:text --decorate:text --branches:text --tags:text --remotes:text --glob:text --exclude:text --expand-tabs:num";
const LOG_LETTERS = "i E F P m c t r";

const spec = (bool: string[], value: string, optional: string, letters: string, counts = false): Spec =>
  ({ bool: new Set(bool), value: kinds(value), optional: kinds(optional), letters: new Set(words(letters)), counts });

const SPECS: Record<GitSub, Spec> = {
  status: spec(
    words(`-s --short -b --branch --long --show-stash -z --no-column --ahead-behind --no-ahead-behind --renames --no-renames`),
    "", "--porcelain:text --untracked-files:text -u:text --ignored:text --find-renames:num", "s b z"),
  diff: spec([...DIFF_BOOL, "--cached", "--staged", "--merge-base", "--base", "--ours", "--theirs"], DIFF_VALUE, DIFF_OPTIONAL, DIFF_LETTERS),
  log: spec([...DIFF_BOOL, ...LOG_BOOL], `${DIFF_VALUE} ${LOG_VALUE}`, `${DIFF_OPTIONAL} ${LOG_OPTIONAL}`, `${DIFF_LETTERS} ${LOG_LETTERS}`, true),
  show: spec([...DIFF_BOOL, ...LOG_BOOL], `${DIFF_VALUE} ${LOG_VALUE}`, `${DIFF_OPTIONAL} ${LOG_OPTIONAL}`, `${DIFF_LETTERS} ${LOG_LETTERS}`, true),
  blame: spec(
    words(`-w -e --show-email -l -t -s -n --show-number -f --show-name -p --porcelain --line-porcelain --incremental
           -b --root --show-stats --reverse --first-parent --minimal -c --score-debug`),
    // (--date and --encoding go to git's revision parser, which takes them only as --date=<format>.)
    "-L:range --ignore-rev:text", "-C:num -M:num --abbrev:num --date:text --encoding:text", "w e l t s n f p b c"),
};

// Flags worth explaining when they're refused: they run programs, read or write files outside the
// repository, or (status -v) print a diff that runs the repository's textconv programs.
const DANGEROUS = ["--output", "--no-index", "--ext-diff", "--textconv", "--contents", "--ignore-revs-file", "--orderfile", "--exec",
  "--upload-pack", "--open-files-in-pager", "--show-signature", "--git-dir", "--work-tree", "--config-env", "--paginate",
  "--ignore-submodules", "--submodule", "--output-directory"];

const HINTS: Record<GitSub, string> = {
  status: "--short, -b, --porcelain, --untracked-files=all",
  diff: "--stat, --name-only, --cached, -U5, -w, -M",
  log: "--oneline, -n 10, --stat, -p, --since=<date>, --author=<name>, --grep=<text>, -S <text>, -L <start>,<end>:<file>, --follow -- <file>, --format=<format>",
  show: "--stat, --name-only, -p, --format=<format>",
  blame: "-L <start>,<end>, -w, -C, -M, -e, --date=<format>",
};

const BUILTIN_FORMATS = new Set(words("oneline short medium full fuller reference email raw mboxrd"));

function why(sub: GitSub, flag: string): string {
  if (sub === "status" && (flag === "-v" || "--verbose".startsWith(flag) && flag.length > 3)) {
    return `status ${flag} isn't available here (its diff can run programs). Use diff for what changed.`;
  }
  const long = flag.startsWith("--") && flag.length > 3;
  if (DANGEROUS.some((d) => d === flag || (long && d.startsWith(flag))) || /^-O/.test(flag) || (sub === "blame" && flag === "-S")) {
    return `${flag} isn't available here (it can run programs or read files outside the repository).`;
  }
  return `${flag} isn't one of the flags git ${sub} takes here. Write flags out in full (abbreviations aren't accepted); for example ${HINTS[sub]}.`;
}

// Why these arguments aren't allowed, or null when they're fine. checkPath says why a revision or
// path (or a value that names one) isn't allowed; the git tool checks the repository's bounds and
// secrets there, and bash approval checks them itself, word by word.
export function refusedGitArgs(sub: GitSub, args: string[], checkPath: (value: string) => string | null): string | null {
  const s = SPECS[sub];
  const value = (flag: string, kind: Kind, v: string, separate: boolean): string | null => {
    if (kind === "num") return /^\d+$/.test(v) ? null : `${flag} takes a number, not "${v}".`;
    if (kind === "format") {
      if (/%G/.test(v)) return "Signature checks (%G… formats) aren't available here.";
      if (!/%|^t?format:/.test(v) && !BUILTIN_FORMATS.has(v)) return `${flag}=${v} isn't a built-in format: use one of ${[...BUILTIN_FORMATS].join(", ")}, or format:<your format>.`;
      return null;
    }
    if (kind === "path") return checkPath(v);
    // The range can have colons in it (/std::string/) and so can the file's name, so what follows each is taken for the file.
    if (kind === "range") {
      for (let i = v.indexOf(":"); i >= 0; i = v.indexOf(":", i + 1)) { const rest = v.slice(i + 1); const no = rest.startsWith(":") ? null : checkPath(rest); if (no) return no; }
      return null;
    }
    return separate ? checkPath(v) : null;
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      for (const p of args.slice(i + 1)) { const no = checkPath(p); if (no) return no; }
      return null;
    }
    if (!a.startsWith("-") || a === "-") {
      if (a === "-") return why(sub, a);
      const no = checkPath(a);
      if (no) return no;
      continue;
    }
    if (s.bool.has(a)) continue;
    if (s.counts && /^-\d+$/.test(a)) continue; // log -5
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq < 0 ? a : a.slice(0, eq);
      const kind = s.value.get(name) ?? s.optional.get(name);
      if (!kind) return why(sub, name);
      if (eq >= 0) { const no = value(name, kind, a.slice(eq + 1), false); if (no) return no; continue; }
      if (s.optional.has(name)) continue;
      if (i + 1 >= args.length) return `${name} needs a value.`;
      const no = value(name, kind, args[++i], true);
      if (no) return no;
      continue;
    }
    // A short flag: -n, -n5, -U3, -M50%, or several without values run together (-sb).
    const name = a.slice(0, 2);
    const kind = s.value.get(name) ?? s.optional.get(name);
    if (kind) {
      if (a.length > 2) { const no = value(name, kind, a.slice(2), false); if (no) return no; continue; }
      if (s.optional.has(name)) continue;
      if (i + 1 >= args.length) return `${name} needs a value.`;
      const no = value(name, kind, args[++i], true);
      if (no) return no;
      continue;
    }
    for (const ch of a.slice(1)) if (!s.letters.has(ch)) return why(sub, `-${ch}`);
  }
  return null;
}

// A line of history (-L) or a file's own (--follow): git takes no excludes beside either, so the git
// tool runs them another way, which only holds with these flags (a rename git finds by other rules
// would lead to a file nobody checked).
const TRACED = new Set(words(`-L --follow -p -u --patch -s --no-patch --stat --shortstat --numstat --oneline --format --pretty --date
  --abbrev-commit --no-decorate --no-color -n --max-count --since --until --after --before --author --committer --grep -i -E -F --no-merges --first-parent`));
export type Traced = { by: "-L" | "--follow"; no?: string };
export function tracedLog(args: string[]): Traced | null {
  const { flags, revs, paths, rest } = splitGitArgs("log", args);
  const has = (name: string) => flags.some((f) => f.name === name);
  const by = has("-L") ? "-L" : has("--follow") ? "--follow" : null;
  if (!by) return null;
  const odd = has("-L") && has("--follow") ? "--follow" : flags.find((f) => !TRACED.has(f.name) && !/^\d$/.test(f.name[1]))?.name;
  if (odd) return { by, no: `${by} doesn't go with ${odd} here. It takes -p, --stat, -n, --oneline, --format, --since, --author, --grep and the like.` };
  if (by === "-L" && (rest || paths.length)) return { by, no: "-L names its file itself (-L <start>,<end>:<file>), so it takes no path after --." };
  if (by === "--follow" && (paths.length !== 1 || /[*?[\\]|^:/.test(paths[0]))) return { by, no: `--follow takes exactly one file, after --, with no wildcard: ["--follow", "--", "src/app.ts"]${revs.length && !paths.length ? ` (${revs.at(-1)} came before it)` : ""}.` };
  return { by };
}

// Arguments already allowed (refusedGitArgs), taken apart: each flag by its name with the arguments it
// is written in (letters run together are parted), what isn't a flag, and what follows "--".
type Flag = { name: string; args: string[] };
export function splitGitArgs(sub: GitSub, args: string[]): { flags: Flag[]; revs: string[]; paths: string[]; rest: boolean; order: (Flag | string)[] } {
  const s = SPECS[sub], order: (Flag | string)[] = [];
  const end = args.indexOf("--") < 0 ? args.length : args.indexOf("--");
  for (let i = 0; i < end; i++) {
    const a = args[i];
    if (!a.startsWith("-")) { order.push(a); continue; }
    const long = a.startsWith("--"), name = long ? a.split("=")[0] : s.bool.has(a) ? a : a.slice(0, 2);
    const attached = long ? a.includes("=") : a.length > 2;
    if (s.value.has(name)) order.push({ name, args: attached ? [a] : [a, args[++i]] });
    else if (long || s.bool.has(a) || s.optional.has(name) || /^-\d/.test(a)) order.push({ name, args: [a] });
    else for (const ch of a.slice(1)) order.push({ name: `-${ch}`, args: [`-${ch}`] });
  }
  return { flags: order.filter((o) => typeof o !== "string"), revs: order.filter((o) => typeof o === "string"), paths: args.slice(end + 1), rest: end < args.length, order };
}

// Which commits and files were asked about, without how they're shown: for listing the names of what
// was left out of an answer. A search of the files' own words (-S, -G) isn't kept, since which names
// it left would tell what is in them; `searching` keeps it, for a run that leaves those files out.
const ASKED = new Set(words(`--cached --staged --merge-base --all --not --branches --tags --remotes --glob --exclude --no-walk --ancestry-path
  --merges --no-merges --first-parent --min-parents --max-parents --no-min-parents --no-max-parents -m -c --cc --diff-merges
  -n --max-count --skip --since --until --after --before --author --committer --grep --all-match --invert-grep
  -i --regexp-ignore-case -E --extended-regexp -F --fixed-strings -P --perl-regexp --topo-order --date-order --author-date-order
  --untracked-files -u --ignored`));
const SEARCH = new Set(words("-S -G --pickaxe-regex --pickaxe-all --find-object --diff-filter"));
export function gitAsked(sub: GitSub, args: string[], searching = false): { asked: string[]; paths: string[]; counted: boolean } {
  const { order, paths } = splitGitArgs(sub, args);
  const counts = (o: Flag | string) => typeof o !== "string" && (/^-\d$/.test(o.name) || ["-n", "--max-count", "--skip"].includes(o.name));
  const kept = order.filter((o) => typeof o === "string" || counts(o) || ASKED.has(o.name) || (searching && SEARCH.has(o.name)));
  return { asked: kept.flatMap((o) => (typeof o === "string" ? [o] : o.args)), paths, counted: kept.some(counts) };
}

// For tests: every flag name allowed for a subcommand.
export function allowedGitFlags(sub: GitSub): string[] {
  const s = SPECS[sub];
  return [...s.bool, ...s.value.keys(), ...s.optional.keys()];
}
