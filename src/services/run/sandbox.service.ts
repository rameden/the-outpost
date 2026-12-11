// The shell sandbox (macOS and Linux): when it's on, commands the crew runs can't reach the network, can't
// write outside the folder they're working in (plus temp folders), and can't read your keys or
// .env files. Because of those limits they run without asking you first, which is what lets tests
// and type checks run unattended. Anything that needs more (an install, a push) is asked for the
// usual way and runs outside the sandbox only if you approve it. Nor can a sandboxed command start
// something that runs outside it: on macOS nothing is opened through LaunchServices (`open` of an
// app, a file or a link fails), since launchd would start it unsandboxed.
//
// Turn it on in mission control (Quests tab) or with "shell": { "sandbox": true } in
// camp/settings.json. On macOS it uses the system's own sandbox-exec. On Linux it uses bubblewrap
// (bwrap, from your distribution's "bubblewrap" package), when it's installed and the system lets
// it make a namespace (it's tried once). Elsewhere it stays off and every command asks, as before.
//
// Allowed hosts (macOS): "shell": { "allowHosts": ["registry.npmjs.org", "*.github.com"] } lets
// sandboxed commands reach those hosts, and only those, through a proxy the camp runs (netproxy.service.ts),
// so installs and fetches stop needing an unsandboxed approval. On Linux a sandboxed command has
// its own network with nothing but its own localhost, so allowed hosts don't apply there yet.
//
// Linux differences: .env files are hidden in the folder the command works in (to a few levels
// deep, outside node_modules and .git) rather than anywhere on disk, and localhost is the
// sandbox's own: a server you run outside it can't be reached from inside. Nor, the other way,
// can a server started in it be reached from outside, so a background process that will serve
// (bash with background: true) asks to run outside the sandbox there (mustLeaveSandbox in tools.tool.ts).
//
// Two things it's also used for, whether or not you turned it on, wherever it's available:
//  - The simple read-only commands that never ask (ls, git status, git diff…) run inside it with
//    nothing writable but temp folders. "git diff" runs whatever program the folder's git config
//    names, so "read-only" is enforced rather than assumed.
//  - No sandboxed command can change what git reads in any repository under the project, because
//    the camp and you run git there later, outside the sandbox: its config and hooks (.git/config,
//    .git/hooks, .git/modules), nor what says where those are. .git can't be moved aside, written
//    and put back, or swapped for another, nor can a worktree's .git file or a commondir be
//    rewritten. So "git init", "git config" and "git remote add" inside a project need the
//    unsandboxed approval; commits, branches, stashes, rebases and gc work. Repositories in temp
//    folders are left alone. On macOS no .git or commondir can be made where there was none either,
//    so "git worktree add" needs the approval too (the camp makes its own worktrees outside the
//    sandbox). On Linux the rules cover the repositories there when the command starts, and the
//    folders that hold them can't be moved; but bubblewrap can only cover a name that exists, so a
//    .git or a .git/commondir made where there was none isn't refused there.
//  - Nor a linked folder's hook settings (.outpost/, .claude/settings.json and settings.local.json),
//    whose hooks the camp runs once you trust them: a command could otherwise switch them off
//    for the rest of a run. A worktree of the folder isn't covered (they aren't read from there).
//  - Nor can it read or write anything of another outpost's camp/ (its model keys, connectors,
//    conversations, runs and browser) or the star chart's, on either system (otherCamps below):
//    the ones in ~/Outposts and the code's own folder.
//
// What it does not do: protect the working folder itself. A sandboxed command can still change or
// delete files there (that's what running a build or a formatter needs). Use a worktree for work
// you want kept apart from your own checkout.
//
// Nor (on macOS) does it keep a command from connecting to mission control's port: localhost is
// open so test servers work, and sandbox-exec can't reliably carve one port out of that. What
// keeps a command from driving the camp is the access token, which it can't read (camp/.token is
// hidden from the sandbox and from the file tools). The same goes for every other way to a key on
// this machine, since the command can connect to those ports too: another outpost's camp/.token
// and the star chart's camp/.chart-key (the whole of those camp/ folders, otherCamps below, and on
// macOS those two names wherever they are, KEY_FILES), the desktop app's storage, where its pages
// keep their keys, and your browsers'. The star chart answers
// nothing without its key for the same reason (services/outposts/hub.service.ts). On Linux the
// sandbox has its own localhost.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { CAMP, CODE_ROOT } from "../../config/paths.js";
import { outpostsHome } from "../../config/outpost.js";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
export type SandboxKind = "seatbelt" | "bwrap";
let bwrapPath: string | null | undefined;
// bubblewrap is there and works here (some systems don't allow unprivileged namespaces): tried once.
function findBwrap(): string | null {
  if (bwrapPath !== undefined) return bwrapPath;
  bwrapPath = null;
  for (const p of ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"]) {
    if (!existsSync(p)) continue;
    try { execFileSync(p, ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-net", "/bin/true"], { stdio: "ignore", timeout: 5000 }); bwrapPath = p; } catch { /* not allowed here */ }
    break;
  }
  return bwrapPath;
}
export function sandboxKind(): SandboxKind | null {
  if (process.platform === "darwin") return existsSync(SANDBOX_EXEC) ? "seatbelt" : null;
  if (process.platform === "linux") return findBwrap() ? "bwrap" : null;
  return null;
}
export const sandboxAvailable = () => sandboxKind() !== null;
export const SANDBOX_NEEDS = "The sandbox needs macOS (sandbox-exec) or Linux with bubblewrap (bwrap) installed.";

const q = (p: string) => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const HOME = homedir();
// Credentials no command needs for building or testing.
const PRIVATE_HOME = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".claude", ".config/gh", ".config/gcloud", ".config/anthropic", "Library/Keychains",
  // Linux's keyrings on disk (the macOS keychain's counterpart; see busSockets for the running one).
  ".local/share/keyrings", ".local/share/kwalletd",
  // Your browsers' own folders: history (which holds mission control's link, key and all, and a
  // sandboxed command can reach localhost), cookies, and saved sign-ins. Test browsers that tools
  // download for themselves (Playwright, Puppeteer) keep their files elsewhere and are unaffected.
  "Library/Application Support/Google/Chrome", "Library/Application Support/Chromium", "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Arc", "Library/Application Support/Vivaldi", "Library/Application Support/Firefox", "Library/Application Support/com.operasoftware.Opera",
  "Library/Safari", "Library/Cookies", "Library/Containers/com.apple.Safari",
  ".mozilla", ".config/google-chrome", ".config/chromium", ".config/BraveSoftware", ".config/microsoft-edge",
  // The desktop app's pages keep their keys in its storage as a browser's do, every outpost's and
  // the star chart's: those folders of its own (Electron's, named for the app). Its log and what
  // it notes of its windows, beside them, stay readable.
  ...["Library/Application Support/Outpost", ".config/Outpost"].flatMap((app) => ["Local Storage", "Session Storage", "IndexedDB", "Cookies"].map((kept) => `${app}/${kept}`)),
  // What you've typed at a prompt, which now and then includes a pasted key.
  ".zsh_history", ".bash_history", ".zsh_sessions"];
// The same, as full paths: what is never attached by its path either (attachments.service.ts).
export const privateHome = () => PRIVATE_HOME.map((p) => join(HOME, p));

// An outpost's key and the star chart's, in any outpost's folder on this machine (and their
// set-aside and half-written forms): with one, a command that can reach localhost could drive that
// outpost, or have the chart sign it in to any of them. A plan hides the private files of the
// outpost the command runs in (sandboxUnreadable in tools.tool.ts), and otherCamps the whole camp/
// of the outposts in ~/Outposts and the code's folder; on macOS these two are hidden by name as
// well, wherever an outpost's folder is (a pattern bubblewrap can't follow).
export const KEY_FILES = `/${CAMP}/\\.(token|chart-key)(\\.[^/]*)?$`;

// Every other outpost's camp/ on this machine, and the star chart's: its model keys (providers.json),
// connector settings, every conversation and run, its browser's cookies, its key. A plan hides
// this outpost's own private files (sandboxUnreadable in tools.tool.ts); the others' are hidden
// whole, for reading and writing. Outposts live in ~/Outposts/<name>/ (outpostsHome()) and in the
// code's own folder, whose camp/ is the star chart's too (src/config/outpost.ts, scripts/launch.ts):
// by folder, not by a list of the outposts there now, so on macOS one made later is covered as well
// (on Linux, every one there when the command starts). Their .env files are hidden with every other
// .env on macOS; on Linux the ones at the top of each outpost's folder are covered here.
export type OtherCamps = { homes: string[]; code: string[]; own: string };
export function otherCamps(o: { home?: string; code?: string; here?: string } = {}): OtherCamps {
  const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
  const both = (p: string) => [...new Set([p, real(p)])];
  const own = real(o.here ?? process.cwd());
  const code = o.code ?? CODE_ROOT;
  return { homes: both(o.home ?? outpostsHome()), code: real(code) === own ? [] : both(code), own };
}
function otherCampsRule(c: OtherCamps): string {
  const ownCamp = `(require-not (subpath ${q(join(c.own, CAMP))}))`;
  const rules = [
    ...c.homes.map((h) => `(require-all (regex ${q(`^${reEscape(h.replace(/\/+$/, ""))}/[^/]+/${CAMP}(/|$)`)}) ${ownCamp})`),
    ...c.code.map((root) => `(subpath ${q(join(root, CAMP))})`),
  ];
  return `(deny file-read* file-write* ${rules.join(" ")})`;
}
function otherCampPaths(c: OtherCamps): string[] {
  const outposts = c.homes.flatMap((h) => {
    try { return readdirSync(h, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => join(h, e.name)); } catch { return []; }
  }).filter((dir) => { try { return realpathSync.native(dir) !== c.own; } catch { return false; } });
  return [...new Set([...outposts, ...c.code])].flatMap((dir) => [join(dir, CAMP), ...namedIn(dir, /^\.env/, 0)]);
}

export type SandboxPlan = {
  writable: string[];      // folders the command may write in (real paths)
  readOnly?: string[];     // inside those, paths that stay read-only
  writableAgain?: string[]; // inside the read-only ones, folders that are writable after all (an agent's own outputs)
  unreadable?: string[];   // extra paths the command can't read
  envRoots?: string[];     // Linux: folders whose .env files are covered over (default: the writable ones)
  hookRoots?: string[];    // linked folders inside the writable ones, whose hook settings nothing writes (real paths)
};

// ---------- What a command the crew starts gets to see of your environment ----------
// The camp loads .env into its own environment (scripts/env.mjs), so its API key, your Jira token
// and the like are all there. A command an agent runs has no use for them, and a sandboxed `env`
// would print them, so they're left out of every shell command and connector the camp starts:
// names starting ANTHROPIC_, JIRA_ or CLAUDE_CODE_OAUTH, and any name ending _API_KEY, _TOKEN,
// _SECRET, _PASSWORD or _CREDENTIALS. To let one through on purpose (GH_TOKEN for `gh`, say), name
// it in CAMP_SHELL_ENV_ALLOW, comma-separated: CAMP_SHELL_ENV_ALLOW=GH_TOKEN,NPM_TOKEN
const SECRET_ENV = /^(ANTHROPIC_|JIRA_|CLAUDE_CODE_OAUTH)|(_API_KEY|_TOKEN|_SECRET|_PASSWORD|_CREDENTIALS)$/i;
export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const keep = new Set((process.env.CAMP_SHELL_ENV_ALLOW ?? "").split(",").map((n) => n.trim()).filter(Boolean));
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (keep.has(name) || !SECRET_ENV.test(name)) env[name] = value;
  return { ...env, ...extra };
}

// The environment for git when the camp itself runs it (the git tool, the Files flyout) in a
// folder whose git config it can't trust: a sandboxed command may have written that config, and
// git runs the programs a config names (a file-system monitor, hooks, filters) as you, outside
// the sandbox. These settings come after the repository's own and win over it. `more` adds
// settings for one call (see gitFilterOverrides). No secrets are passed on either.
export function gitSafeEnv(more: [key: string, value: string][] = []): NodeJS.ProcessEnv {
  const env = childEnv({ GIT_PAGER: "cat", PAGER: "cat", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" });
  // These would name a program to run, or point git at another repository or config.
  for (const name of ["GIT_EXTERNAL_DIFF", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG_PARAMETERS", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_ASKPASS", "GIT_EDITOR"]) delete env[name];
  const pairs: [string, string][] = [
    ["core.fsmonitor", "false"],               // a program run on every status and diff
    ["core.hooksPath", "/dev/null"],           // no hooks (post-index-change runs when the index is refreshed)
    ["core.pager", "cat"],
    ["log.showSignature", "false"],            // gpg.program
    ["status.submoduleSummary", "false"],      // these two make git run itself inside each submodule
    ["diff.submodule", "short"],
    ["safe.bareRepository", "explicit"],       // a folder made to look like a bare repository isn't taken for one
    ...more,
  ];
  let n = Number(env.GIT_CONFIG_COUNT) || 0;   // after any you set yourself
  for (const [key, value] of pairs) { env[`GIT_CONFIG_KEY_${n}`] = key; env[`GIT_CONFIG_VALUE_${n}`] = value; n++; }
  env.GIT_CONFIG_COUNT = String(n);
  return env;
}

// Settings that switch off every clean/smudge filter the repository's own config defines. status,
// diff and blame run a file's "clean" filter to compare it with what's committed, and a filter
// is a program named in the config. Filters set up only in your own git config (~/.gitconfig:
// git-lfs, say) are yours and stay on; one the repository's config defines or redefines is off.
// Reading the config runs nothing.
export function gitFilterOverrides(dir: string): Promise<[string, string][]> {
  const find = (scoped: boolean) => new Promise<{ out: string; failed: boolean }>((done) => {
    execFile("git", ["config", ...(scoped ? ["--show-scope"] : []), "-z", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"],
      { cwd: dir, timeout: 8000, maxBuffer: 1_000_000, encoding: "utf8", env: gitSafeEnv() },
      (err, stdout) => done({ out: String(stdout ?? ""), failed: !!err && (err as { code?: unknown }).code !== 1 })); // 1: nothing matched
  });
  const nameOf = (entry: string) => entry.split("\n")[0].match(/^filter\.(.*)\.[a-z]+$/s)?.[1];
  return (async () => {
    const names = new Set<string>();
    // Each entry is "scope\0key\nvalue\0". (Zero-separated, so a filter's name can't be made to hide another line.)
    let { out, failed } = await find(true);
    const parts = out.split("\0");
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const name = nameOf(parts[i + 1]);
      if (name !== undefined && parts[i] !== "global" && parts[i] !== "system") names.add(name);
    }
    // A git too old to say where a setting comes from: every filter is switched off.
    if (failed) { ({ out, failed } = await find(false)); for (const entry of out.split("\0")) { const name = nameOf(entry); if (name !== undefined) names.add(name); } }
    // An empty command means "no filter"; required=false so the missing filter isn't an error.
    return [...names].flatMap((name): [string, string][] => [
      [`filter.${name}.clean`, ""], [`filter.${name}.smudge`, ""], [`filter.${name}.process`, ""], [`filter.${name}.required`, "false"],
    ]);
  })();
}

// Git's own config, hooks and submodule repositories, in any repository (nested ones, ones made a
// moment ago): git runs what they name, and the camp and you run git outside the sandbox. And what
// says where those are: .git itself (a folder, or in a worktree or submodule the file that points
// at one), so it can't be renamed aside, written and put back, swapped for another or made where
// there was none; commondir, which points git at another folder's config and hooks; a worktree's
// config.worktree; and each worktree's own folder under .git/worktrees, which holds its commondir.
const GIT_RUNS = "/\\.git(/(config(\\.worktree)?|commondir|hooks(/.*)?|modules(/.*)?|worktrees(/[^/]+(/(commondir|config\\.worktree))?)?))?$";
const TEMP_DIRS = ["/private/tmp", "/private/var/folders"];

// A linked folder's own hook settings: .outpost/ (hooks.json) and Claude Code's .claude/settings.json
// and settings.local.json (hooks.service.ts, claudehooks.service.ts). The camp runs the hooks they
// declare once you trust them, pinned to a hash, so a command that rewrote them would switch your
// trusted hooks off for the rest of the run (or, with a hash it could guess, change them). The file
// tools already refuse them (links.service.ts); this is the same for a shell command. Only in the
// folder that was linked, since that's the one they're read from: a worktree of it can check out a
// branch that changes them. The names in any case (a disk that ignores case reads .OUTPOST as
// .outpost), the .outpost and .claude folders themselves (so neither can be made, swapped in by a
// rename or moved away), and the folder and the ones between it and the writable root (so it
// can't be moved aside for an empty one).
const anyCase = (s: string) => s.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const HOOK_SETTINGS = `/(\\.${anyCase("outpost")}(/.*)?|\\.${anyCase("claude")}(/${anyCase("settings")}(\\.${anyCase("local")})?\\.${anyCase("json")})?)$`;
function hookSettingsRules(plan: SandboxPlan): string {
  const rules = (plan.hookRoots ?? []).flatMap((root) => {
    const pinned: string[] = [];
    const under = plan.writable.find((w) => root !== w && root.startsWith(w.endsWith("/") ? w : w + "/"));
    if (under) for (let p = root; p.length > under.length && p !== dirname(p); p = dirname(p)) pinned.push(`(literal ${q(p)})`);
    return [`(regex ${q(`^${reEscape(root.replace(/\/+$/, ""))}${HOOK_SETTINGS}`)})`, ...pinned];
  });
  return rules.length ? `(deny file-write* ${rules.join(" ")})` : "";
}

export function sandboxProfile(plan: SandboxPlan, camps: OtherCamps = otherCamps()): string {
  const sub = (paths: string[]) => paths.map((p) => `(subpath ${q(p)})`).join(" ");
  return [
    "(version 1)",
    "(allow default)",
    // Nothing started through LaunchServices: an app, a .command file, a document or a link that
    // macOS's `open` (or anything else that asks LaunchServices) hands over is started by launchd,
    // outside this sandbox, with the network and every file. A command could otherwise make a
    // small .app in its own folder and open it. `open` fails with error -54 instead.
    "(deny lsopen)",
    // No network, except talking to itself: test servers on localhost keep working.
    "(deny network*)",
    '(allow network-outbound (remote ip "localhost:*"))',
    '(allow network-inbound (local ip "localhost:*"))',
    '(allow network-bind (local ip "localhost:*") (local ip "*:*"))',
    // (That includes mission control's own port. A rule denying one localhost port was tried here
    // and doesn't hold: next to the "localhost:*" allow, sandbox-exec ignores it most of the time,
    // whichever comes first. See "What it does not do" at the top.)
    // Writes: only the working folder and temp folders.
    "(deny file-write*)",
    `(allow file-write* ${sub([...plan.writable, ...TEMP_DIRS, "/dev"])})`,
    plan.readOnly?.length ? `(deny file-write* ${sub(plan.readOnly)})` : "",
    plan.writableAgain?.length ? `(allow file-write* ${sub(plan.writableAgain)})` : "",
    // Not git's config or hooks, wherever a repository is (after the allow, so it wins). Temp
    // folders are left alone: test suites make repositories there, and the camp never runs git there.
    `(deny file-write* (require-all (regex #"${GIT_RUNS}") ${TEMP_DIRS.map((t) => `(require-not (subpath ${q(t)}))`).join(" ")}))`,
    // Nor a linked folder's hook settings (wherever it is, temp folders included).
    hookSettingsRules(plan),
    // Reads: not your credentials, not .env files anywhere, and no outpost's key or the star chart's.
    `(deny file-read* ${sub([...PRIVATE_HOME.map((p) => join(HOME, p)), ...(plan.unreadable ?? [])])} (regex #"/\\.env[^/]*$") (regex #"${KEY_FILES}"))`,
    // Nor anything of another outpost's camp/ or the star chart's.
    otherCampsRule(camps),
  ].filter(Boolean).join("\n");
}

// Linux: where the desktop's message bus and its keyring listen. A token kept in the system's
// credential store (secrets.service.ts) is handed to any program that asks over that bus, and binding a
// folder read-only doesn't stop a program connecting to a socket in it. So a sandboxed command
// gets these covered over, as it gets the keychain's folder denied on macOS. (The bus also takes
// requests to start programs, outside the sandbox.) An address that names no path is an abstract
// socket, which --unshare-net has already cut off.
export function busSockets(env: NodeJS.ProcessEnv = process.env, uid: number | null = process.getuid?.() ?? null): string[] {
  const out = new Set<string>();
  const runtimes = [env.XDG_RUNTIME_DIR, uid === null ? undefined : `/run/user/${uid}`].filter((r): r is string => !!r && isAbsolute(r));
  for (const runtime of runtimes) { out.add(join(runtime, "bus")); out.add(join(runtime, "keyring")); }
  for (const address of (env.DBUS_SESSION_BUS_ADDRESS ?? "").split(";")) {
    if (!address.startsWith("unix:")) continue;
    const path = address.slice(5).split(",").find((part) => part.startsWith("path="))?.slice(5);
    if (!path) continue;
    let plain = path;
    try { plain = decodeURIComponent(path); } catch { /* as written */ }
    if (isAbsolute(plain)) out.add(plain);
  }
  return [...out];
}

// Linux: everything read-only, then the writable folders (and /tmp) bound back writable, the
// read-only ones inside them bound read-only again, and what mustn't be read covered over.
// --unshare-net: no network but its own localhost. --die-with-parent: Stop ends it.
export function bwrapArgs(plan: SandboxPlan, command: string, camps: OtherCamps = otherCamps()): string[] {
  const args = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-net", "--unshare-pid", "--die-with-parent", "--new-session"];
  const writable = [...plan.writable, "/tmp", "/var/tmp"].filter((p) => existsSync(p));
  const readOnly = (plan.readOnly ?? []).filter((p) => existsSync(p));
  const again = (plan.writableAgain ?? []).filter((p) => existsSync(p));
  // Whether the plan lets `p` be written: the nearest folder that the plan names and that holds it
  // decides (a folder writable after all over a read-only one, a read-only one over a writable one).
  const nearest = (list: string[], p: string) => Math.max(-1, ...list.filter((a) => within(p, a)).map((a) => a.length));
  const writableAt = (p: string) => {
    const w = nearest(writable, p), r = nearest(readOnly, p), g = nearest(again, p);
    return g >= 0 && g >= r ? true : r >= 0 && r >= w ? false : w >= 0;
  };
  // Every bind, by path: as the plan has it, or read-only whatever it says.
  const binds = new Map<string, boolean>();
  const bind = (p: string, forceReadOnly = false) => binds.set(p, !forceReadOnly && binds.get(p) !== false && writableAt(p));
  for (const p of [...writable, ...readOnly, ...again]) bind(p);
  // Git's config, hooks, submodule repositories and what points at them, in each repository found
  // a few levels down in the writable folders (bubblewrap can only cover what is already there,
  // so a repository made inside the sandbox isn't covered until the next command). Each .git, a
  // worktree's or submodule's .git file, each worktree's folder under .git/worktrees and the
  // folders between it and the writable folder are made mount points of their own, which can't
  // be renamed or removed (EBUSY): so .git can't be moved aside, written and put back, nor the
  // folder holding it swapped for one with a .git of its own. Their files are as writable as
  // before (commits, branches, stashes, gc); config and the rest are bound read-only.
  const pinDown = (root: string, to: string) => { for (let p = to; p !== root && within(p, root); p = dirname(p)) bind(p); };
  for (const root of [...plan.writable, ...again]) {
    const { dirs, files } = gitIn(root);
    for (const g of dirs) {
      pinDown(root, g);
      for (const part of ["config", "config.worktree", "commondir", "hooks", "modules"]) if (existsSync(join(g, part))) bind(join(g, part), true);
      const trees = join(g, "worktrees");
      if (!isDir(trees)) continue;
      bind(trees);
      for (const t of readdirSync(trees).map((n) => join(trees, n)).filter(isDir)) {
        bind(t);
        for (const part of ["commondir", "config.worktree"]) if (existsSync(join(t, part))) bind(join(t, part), true);
      }
    }
    for (const f of files) { pinDown(root, dirname(f)); bind(f, true); }
  }
  for (const r of hookSettingsIn(plan.hookRoots ?? [])) bind(r, true);
  // Outer folders first: a bind shows the folder as it is on disk, so it would cover any made inside it before.
  const depth = (p: string) => p.split("/").length;
  for (const [p, rw] of [...binds].sort(([a], [b]) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0))) args.push(rw ? "--bind" : "--ro-bind", p, p);
  const hide = (p: string) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) args.push("--tmpfs", p);
    else args.push("--ro-bind", "/dev/null", p);
  };
  for (const p of [...PRIVATE_HOME.map((x) => join(HOME, x)), ...(plan.unreadable ?? []), ...busSockets(), ...otherCampPaths(camps)]) hide(p);
  for (const root of plan.envRoots ?? plan.writable) for (const env of envFilesIn(root)) hide(env);
  return [...args, "/bin/sh", "-c", command];
}
const within = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : dir + "/");
const isDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
// Names matching `want` a few levels down (bwrap can't match a pattern the way sandbox-exec can).
function namedIn(root: string, want: RegExp, depth: number): string[] {
  const out: string[] = [];
  const walk = (dir: string, d: number) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      const p = join(dir, n);
      if (want.test(n)) { out.push(p); continue; }
      if (d > 0 && n !== "node_modules" && n !== ".git") { try { if (statSync(p).isDirectory()) walk(p, d - 1); } catch { /* gone */ } }
    }
  };
  walk(root, depth);
  return out.slice(0, 500);
}
const envFilesIn = (root: string) => namedIn(root, /^\.env/, 4);
// The repositories in `root`: their .git folders (`root` itself, when it is one: a worktree's common
// folder), and the .git files of worktrees and submodules, which say where theirs is.
function gitIn(root: string): { dirs: string[]; files: string[] } {
  const found = namedIn(root, /^\.git$/, 4);
  const isFile = (p: string) => { try { return lstatSync(p).isFile(); } catch { return false; } };
  return { dirs: [...(basename(root) === ".git" && isDir(root) ? [root] : []), ...found.filter(isDir)], files: found.filter(isFile) };
}
// Linux: a linked folder's hook settings, to bind read-only. bubblewrap can only cover what is
// there, so: the .outpost folder whole; Claude Code's settings files one by one, or the whole
// .claude folder when one of them is missing (it can't be made there then). A folder that has no
// .outpost or no .claude yet can have one made by a sandboxed command, which the macOS sandbox
// refuses; as can moving aside a linked folder below the writable root (a mount can be carried
// along by renaming a folder above it).
function hookSettingsIn(roots: string[]): string[] {
  const isFile = (p: string) => { try { return lstatSync(p).isFile(); } catch { return false; } };
  return [...new Set(roots)].flatMap((root) => {
    const out: string[] = [];
    if (isDir(join(root, ".outpost"))) out.push(join(root, ".outpost"));
    const claude = join(root, ".claude");
    if (isDir(claude)) {
      const files = ["settings.json", "settings.local.json"].map((f) => join(claude, f));
      out.push(...(files.every(isFile) ? files : [claude]));
    }
    return out;
  });
}

// The command line that runs `command` inside the sandbox. env: what to add to its environment
// (the allowed-hosts proxy, when there is one).
// camps: where the other outposts are (otherCamps), named only by tests.
export function sandboxed(command: string, plan: SandboxPlan, kind: SandboxKind | null = sandboxKind(), camps: OtherCamps = otherCamps()): { file: string; args: string[] } {
  if (kind === "bwrap") return { file: findBwrap() ?? "bwrap", args: bwrapArgs(plan, command, camps) };
  return { file: SANDBOX_EXEC, args: ["-p", sandboxProfile(plan, camps), "/bin/sh", "-c", command] };
}
