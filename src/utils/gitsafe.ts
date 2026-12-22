// Running git in a repository whose config can't be trusted. Git runs the programs its config
// names, as you: a file-system monitor on every status, hooks, a pager, an editor, clean and
// smudge filters, diff and merge drivers, an ssh command, credential helpers, a signing program.
// A repository's own config (.git/config and whatever it includes) is a file in the folder, and a
// command that could write it, or bring a whole repository in from somewhere it could write one,
// would otherwise have the next git the camp runs there start its program outside the sandbox.
//
// Every git the camp starts takes its environment from here (tests/integration/git-spawns.test.ts
// holds the code to that). Two layers, both as settings given in the environment, which git reads
// after the repository's own and so win over it:
//
//   gitSafe(env)             what git runs by itself, switched off whatever the config says. No
//                            lookup, so nothing can change between looking and running.
//   gitRepoOverrides(dir)    what the repository's own config names for git to run on particular
//                            files or remotes, each put back to what your own config (~/.gitconfig,
//                            the system's) says, or switched off. Your own settings are yours and
//                            stay: git-lfs, your credential helper, your signing key.
//
// The second layer has to read the config to know the names in it (a filter's, a diff driver's, a
// remote's: git has no setting that switches them all off). When it can't be read (git config
// fails, takes too long, or lists more than is taken), there is no answer, and no answer isn't "it
// names nothing": the lookup says so (gitUnread), and gitSafe makes no environment from that. It
// throws GitRefused, so the git command isn't started at all. That is the one place every caller
// goes through, so one that swallows a failed lookup still can't run git there.
//
// What is left open: the lookup and the command are two processes. Something still running that
// can write the repository's config (or a file it includes, or can put another folder in its
// place) may add a filter between them, and git then runs it. Settings in the environment can
// only undo names that are known, so this can't be closed from here; it would take running that
// git in the sandbox as well, or not at all while a sandboxed process is alive.
//
// Aliases need nothing: git never lets one stand in for a command of its own, and those are all
// the camp runs.
//
// What it doesn't cover: settings that run nothing but point git somewhere else (core.worktree,
// a remote's address, url.*.insteadOf), and an external diff, for which git has no "off" setting:
// one the repository names is replaced by nothing, so a diff of those files fails instead of
// running it. Pass --no-ext-diff where a diff is shown.
//
// Nothing here knows about the camp: the star chart's updater and the scripts use it too.

import { execFile, execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export type GitSafe = {
  hooks?: boolean;    // the repository's hooks run: for a commit, a push or a switch you asked for yourself
  signing?: boolean;  // commits are signed as your config says (commit.gpgSign is otherwise off)
  network?: boolean;  // your own GIT_SSH, GIT_SSH_COMMAND, GIT_ASKPASS, SSH_ASKPASS and core.gitproxy are kept, for a fetch or a push
};
export type GitSetting = [key: string, value: string];

// What a lookup answers when the repository's config couldn't be read: one entry that is no
// setting (git has no key without a section, so a config can't hold it), with why as its value.
const UNREAD = "!unread";
const unread = (dir: string, why: string): GitSetting[] => [[UNREAD, `git wasn't run in ${dir}: the repository's git settings couldn't be read (${why}), so nothing could keep the programs they name from running.`]];
// Why git can't be run with these settings (they are no settings: the lookup failed), or null.
export const gitUnread = (more: GitSetting[]): string | null => more.find(([key]) => key === UNREAD)?.[1] ?? null;
// Thrown in place of an environment for a repository whose settings couldn't be read.
export class GitRefused extends Error {
  constructor(why: string) { super(why); this.name = "GitRefused"; }
}

// These would name a program to run, or point git at another repository or config.
// (GIT_ASKPASS and SSH_ASKPASS are programs asked for a password when there's no terminal to ask on.
// One you set may answer by itself, from a keychain, so a fetch or a push keeps them. One that opens
// a window nobody answers is ended with git at its limit.)
const UNSET = ["GIT_EXTERNAL_DIFF", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG_PARAMETERS", "GIT_PROXY_COMMAND"];
const UNSET_OFFLINE = ["GIT_SSH", "GIT_SSH_COMMAND", "GIT_ASKPASS", "SSH_ASKPASS"];
const PROXY = /^core\.gitproxy$/i;

// `env` with git made safe to run in a folder whose git config it can't trust. `more` adds
// settings for one call (gitRepoOverrides); when that lookup had no answer this throws GitRefused,
// and there is nothing to run git under. A new object: `env` is left as it was.
export function gitSafe(env: NodeJS.ProcessEnv, more: GitSetting[] = [], o: GitSafe = {}): NodeJS.ProcessEnv {
  const why = gitUnread(more);
  if (why !== null) throw new GitRefused(why);
  const out: NodeJS.ProcessEnv = { ...env, GIT_PAGER: "cat", PAGER: "cat", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_EDITOR: ":", GIT_SEQUENCE_EDITOR: ":" };
  for (const name of [...UNSET, ...(o.network ? [] : UNSET_OFFLINE)]) delete out[name];
  // A proxy command (core.gitproxy, run to reach a git:// remote) is the one setting no override
  // undoes: git takes the first it reads, and the repository's own is read before these. This
  // variable is asked before any of them, and empty means no proxy. So none where the command
  // isn't yours to connect with, and none in a repository that names one (your own is off there too).
  if (!o.network || more.some(([key]) => PROXY.test(key))) out.GIT_PROXY_COMMAND = "";
  const pairs: GitSetting[] = [
    ["core.fsmonitor", "false"],               // a program run on every status and diff
    ...(o.hooks ? [] : [["core.hooksPath", "/dev/null"] as GitSetting]), // no hooks (post-index-change runs when the index is refreshed)
    ["core.pager", "cat"],
    ...(o.network ? [] : [["core.askPass", ""] as GitSetting]), // a program asked for a password (yours is kept for a fetch or a push)
    ["log.showSignature", "false"],            // gpg.program
    ...(o.signing ? [] : [["commit.gpgSign", "false"], ["tag.gpgSign", "false"]] as GitSetting[]), // commit-tree and merge sign too
    ["status.submoduleSummary", "false"],      // these four make git run itself inside each submodule,
    ["diff.submodule", "short"],               // under the submodule's config and without these settings
    ["submodule.recurse", "false"],
    ["fetch.recurseSubmodules", "false"],
    ["protocol.ext.allow", "never"],           // a remote address that is a command line (ext::sh -c …)
    ["safe.bareRepository", "explicit"],       // a folder made to look like a bare repository isn't taken for one
    ...more,
  ];
  let n = Number(out.GIT_CONFIG_COUNT) || 0;   // after any you set yourself
  for (const [key, value] of pairs) { out[`GIT_CONFIG_KEY_${n}`] = key; out[`GIT_CONFIG_VALUE_${n}`] = value; n++; }
  out.GIT_CONFIG_COUNT = String(n);
  return out;
}

// Whether a git command can run something the repository's config names for particular files or
// remotes (so gitRepoOverrides is worth its lookup): everything but the plumbing that reads and
// writes commits and refs and never looks at the working files or writes the index. (write-tree
// isn't one of them: writing the index back, git reads again any file changed in the same second
// as the index, through its clean filter.)
const PLAIN = new Set(["rev-parse", "rev-list", "for-each-ref", "update-ref", "symbolic-ref", "check-ref-format", "commit-tree",
  "cat-file", "ls-tree", "merge-base", "config", "init", "remote"]);
export function gitNeedsOverrides(args: string[], o: GitSafe = {}): boolean {
  const sub = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-C" && args[i - 1] !== "-c");
  // (Asked to sign, or to show a file through its filters, even the plumbing runs a program.)
  return !sub || !PLAIN.has(sub) || (!!o.signing && sub === "commit-tree") || args.some((a) => /^(-S|--gpg-sign|--textconv|--filters)/.test(a));
}

// What a repository's own config may name for git to run, and what each is put back to when your
// own config doesn't say: `off` is the setting's "nothing" (or git's own default program).
// Section and variable names are matched in any case, as git reads them.
const NAMED: { key: RegExp; off: string }[] = [
  { key: /^diff\..+\.textconv$/i, off: "cat" },                // shows the file as it is
  { key: /^diff\.(.+\.)?(external|command)$/i, off: "" },      // no "off": the diff fails instead of running it
  { key: /^merge\..+\.driver$/i, off: "git merge-file --marker-size=%L %A %O %B" }, // git's own text merge
  { key: /^core\.sshcommand$/i, off: "ssh" },
  { key: /^core\.askpass$/i, off: "" },
  { key: PROXY, off: "" },                                     // (what switches it off is gitSafe's GIT_PROXY_COMMAND, on seeing this)
  { key: /^core\.alternaterefscommand$/i, off: "" },
  { key: /^gpg\.program$/i, off: "gpg" },
  { key: /^gpg\.openpgp\.program$/i, off: "gpg" },
  { key: /^gpg\.ssh\.program$/i, off: "ssh-keygen" },
  { key: /^gpg\.x509\.program$/i, off: "gpgsm" },
  { key: /^gpg\.ssh\.defaultkeycommand$/i, off: "" },
  { key: /^remote\..+\.uploadpack$/i, off: "git-upload-pack" },
  { key: /^remote\..+\.receivepack$/i, off: "git-receive-pack" },
];
const HELPER = /^credential\.(.+\.)?helper$/i;                 // a list: "" empties it, then your own are put back
const FILTER = /^filter\.(.+)\.(clean|smudge|process|required)$/is;

// Each entry of `git config --show-scope -z --list` is "scope\0key\nvalue\0" (zero-separated, so a
// name can't be made to hide another line). Without scopes (a git too old to say where a setting
// comes from), every entry counts as the repository's.
function parse(out: string, scoped: boolean): { yours: boolean; key: string; value: string }[] {
  const parts = out.split("\0");
  const entries: { yours: boolean; key: string; value: string }[] = [];
  for (let i = 0; i + (scoped ? 1 : 0) < parts.length; i += scoped ? 2 : 1) {
    const entry = parts[scoped ? i + 1 : i];
    if (!entry) continue;
    const cut = entry.indexOf("\n");
    const scope = scoped ? parts[i] : "local";
    entries.push({ yours: scope === "global" || scope === "system" || scope === "command", key: cut < 0 ? entry : entry.slice(0, cut), value: cut < 0 ? "true" : entry.slice(cut + 1) });
  }
  return entries;
}
// The settings that undo what the repository's own config names. The same key, compared the way
// git does: the first and last parts in any case, the middle (a filter's or remote's name) as written.
const norm = (k: string) => {
  const f = k.indexOf("."), l = k.lastIndexOf(".");
  return f === l ? k.toLowerCase() : k.slice(0, f).toLowerCase() + k.slice(f, l) + k.slice(l).toLowerCase();
};
const same = (a: string, b: string) => norm(a) === norm(b);
function overridesFrom(entries: { yours: boolean; key: string; value: string }[]): GitSetting[] {
  const out: GitSetting[] = [];
  const theirs = entries.filter((e) => !e.yours);
  const done = new Set<string>();
  const once = (key: string) => { const k = norm(key); if (done.has(k)) return false; done.add(k); return true; };
  for (const e of theirs) {
    const filter = e.key.match(FILTER)?.[1];
    if (filter !== undefined) {
      // A filter the repository defines or redefines is off whole. An empty command means "no
      // filter"; required=false so the missing filter isn't an error.
      if (once(`filter.${filter}.clean`)) out.push([`filter.${filter}.clean`, ""], [`filter.${filter}.smudge`, ""], [`filter.${filter}.process`, ""], [`filter.${filter}.required`, "false"]);
      continue;
    }
    if (HELPER.test(e.key)) {
      if (once(e.key)) out.push([e.key, ""], ...entries.filter((y) => y.yours && same(y.key, e.key) && y.value).map((y): GitSetting => [e.key, y.value]));
      continue;
    }
    const named = NAMED.find((n) => n.key.test(e.key));
    if (!named || !once(e.key)) continue;
    const yours = entries.filter((y) => y.yours && same(y.key, e.key)).pop();
    out.push([e.key, yours ? yours.value : named.off]);
  }
  return out;
}

// The environment for one git command in `dir`: gitSafe(env), with the repository's settings
// undone when the command is one that could run them. The lookup reads under the same
// environment, so settings you gave in it (a credential helper for one push) count as yours.
// Rejects with GitRefused when those settings couldn't be read: the command isn't to be run.
export async function gitSafeFor(dir: string, args: string[], env: NodeJS.ProcessEnv, o: GitSafe = {}): Promise<NodeJS.ProcessEnv> {
  const base = gitSafe(env, [], o);
  if (!gitNeedsOverrides(args, o)) return base;
  const more = await gitRepoOverrides(dir, base);
  return more.length ? gitSafe(env, more, o) : base;
}

const LIST = (scoped: boolean) => ["config", ...(scoped ? ["--show-scope"] : []), "-z", "--list"];
const READING = { timeout: 8000, maxBuffer: 16_000_000, encoding: "utf8" as const };

// How one `git config --list` went. `none`: git never started (the folder isn't there, or git
// isn't on this machine), so there's nothing to read and the command itself can't start either.
// `why`: it started and gave no whole answer. `again`: it ended by itself with an error, which a
// git too old for --show-scope does, so the list is asked for once more without scopes.
type Listed = { out: string } | { none: true } | { why: string; again: boolean };
type Failed = Error & { code?: unknown; status?: unknown; killed?: boolean; signal?: unknown };
const NOT_STARTED = new Set(["ENOENT", "ENOTDIR", "EACCES"]);
function listed(err: Failed | null, stdout: unknown, stderr: unknown): Listed {
  if (!err) return { out: String(stdout ?? "") };
  const code = err.code;
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || code === "ENOBUFS") return { why: `the list is over ${READING.maxBuffer / 1_000_000} MB`, again: false };
  if (code === "ETIMEDOUT" || err.killed) return { why: `listing them took over ${READING.timeout / 1000} seconds`, again: false };
  if (typeof code === "string" && NOT_STARTED.has(code)) return { none: true };
  if (err.signal) return { why: `git config was stopped (${String(err.signal)})`, again: false };
  if (typeof code === "number" || typeof err.status === "number") return { why: String(stderr ?? "").trim().split("\n")[0].slice(0, 200) || "git config failed", again: true };
  return { why: err.message.split("\n")[0], again: false };
}
const again = (l: Listed) => "why" in l && l.again;
const settings = (dir: string, l: Listed, scoped: boolean): GitSetting[] =>
  ("out" in l ? overridesFrom(parse(l.out, scoped)) : "none" in l ? [] : unread(dir, l.why));

// The settings to add for a git command in `dir`, read under `env` (itself from gitSafe, so the
// lookup runs nothing; it carries GIT_DIR when the repository isn't the folder's own). A folder
// that isn't a repository has none. A repository whose config couldn't be read has no answer:
// what comes back then is no list of settings (gitUnread says why), and gitSafe throws on it.
// Neither of these throws or rejects.
export async function gitRepoOverrides(dir: string, env: NodeJS.ProcessEnv): Promise<GitSetting[]> {
  const list = (scoped: boolean) => new Promise<Listed>((done) => {
    execFile("git", LIST(scoped), { cwd: dir, env, ...READING }, (err, stdout, stderr) => done(listed(err, stdout, stderr)));
  });
  const first = await list(true);
  return again(first) ? settings(dir, await list(false), false) : settings(dir, first, true);
}
// Where git finds the hooks of the repository `dir` is in: core.hooksPath where any config sets it
// (the last one read wins, as in git; a path that isn't whole is from the top of the working
// folder), else hooks/ in the repository's own git folder. `common` is that git folder. Read
// under `env`, which has to leave hooks on (gitSafe with hooks: true), or the answer is its own
// /dev/null. none: not a repository. unread: git's settings there couldn't be listed.
export function gitHooksDirSync(dir: string, env: NodeJS.ProcessEnv): { hooks: string; common: string } | { none: true } | { unread: string } {
  let top = "", common = "";
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel", "--git-common-dir"], { cwd: dir, env, stdio: ["ignore", "pipe", "ignore"], ...READING }).split("\n");
    top = out[0]?.trim() ?? ""; common = out[1]?.trim() ? resolve(dir, out[1].trim()) : "";
  } catch { return { none: true }; }
  if (!top || !common) return { none: true };
  const list = (scoped: boolean): Listed => {
    try { return { out: execFileSync("git", LIST(scoped), { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], ...READING }) }; }
    catch (e) { return listed(e as Failed, "", (e as { stderr?: unknown }).stderr); }
  };
  let l = list(true), scoped = true;
  if (again(l)) { l = list(false); scoped = false; }
  if (!("out" in l)) return { unread: "none" in l ? "git didn't start there" : l.why };
  const set = parse(l.out, scoped).filter((e) => e.key.toLowerCase() === "core.hookspath").pop()?.value;
  if (set === undefined) return { hooks: join(common, "hooks"), common };
  const path = set.replace(/^~(?=\/|$)/, homedir());
  return { hooks: isAbsolute(path) ? path : resolve(top, path), common };
}
export function gitRepoOverridesSync(dir: string, env: NodeJS.ProcessEnv): GitSetting[] {
  const list = (scoped: boolean): Listed => {
    try { return { out: execFileSync("git", LIST(scoped), { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], ...READING }) }; }
    catch (e) { return listed(e as Failed, "", (e as { stderr?: unknown }).stderr); }
  };
  const first = list(true);
  return again(first) ? settings(dir, list(false), false) : settings(dir, first, true);
}
