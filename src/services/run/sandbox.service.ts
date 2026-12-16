// The shell sandbox (macOS and Linux): when it's on, commands the crew runs can't reach the network, can't
// write outside the folder they're working in (plus temp folders), and can't read your keys or
// .env files. Because of those limits they run without asking you first, which is what lets tests
// and type checks run unattended. Anything that needs more (an install, a push) is asked for the
// usual way and runs outside the sandbox only if you approve it. Nor can a sandboxed command start
// something that runs outside it: on macOS nothing is opened through LaunchServices (`open` of an
// app, a file or a link fails), since launchd would start it unsandboxed, and nothing is mounted
// (a disk image a command filled itself would otherwise appear in the project unchecked).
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
//    sandbox). Nor, on either system, can the folder a repository is in be moved away or swapped
//    for another: the working folder itself, and each repository found in it when the command
//    starts, with the folders above it. On Linux the rules cover the repositories
//    there when the command starts; bubblewrap can only cover a name that exists, so a .git or a
//    .git/commondir made where there was none isn't refused there. Instead it is moved aside when
//    the command ends, with a line in the feed and in what the crew is told (gitLook below), so
//    "git init" and "git clone" in a project need the unsandboxed approval on Linux too.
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
// Nor keep a new repository from appearing in the working folder, where there was none. On macOS
// a folder made in a temp folder, with a repository and a git config of its own in it, can be
// moved in whole (one rename, or one clone of the folder: the sandbox is asked about the folder's
// name, not what is in it, and has no rule that tells such a move from making or removing a
// folder), to a new place or in place of a folder that held no repository. On Linux one made where
// there was none is moved aside when the command ends, but only as far as that look reaches
// (gitLook: a few folders down, outside node_modules and the like). What that config names never runs when the camp runs git there:
// every git the camp starts switches it off (utils/gitsafe.ts, gitSafeEnv below). Git you run
// yourself inside such a folder, or an editor that runs it for you, reads that config as usual.
// The project's own repository and the ones already in it can't be replaced this way.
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

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, renameSync, statSync, type Dirent } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { CAMP, CODE_ROOT } from "../../config/paths.js";
import { outpostsHome } from "../../config/outpost.js";
import { gitRepoOverrides, gitRepoOverridesSync, gitSafe, gitSafeFor, type GitSafe, type GitSetting } from "../../utils/gitsafe.js";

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
  // ChatGPT plan: transcripts and approved reads are private even though only tokens are sealed.
  "Library/Application Support/the-outpost-chatgpt-plan", ".local/share/the-outpost-chatgpt-plan",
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

// The environment for git when the camp itself runs it (the git tool, the Files flyout, checkpoints,
// commits and pushes you ask for) in a folder whose git config it can't trust: a sandboxed command
// may have brought that config in, and git runs the programs a config names as you, outside the
// sandbox. What is switched off, and how, is in utils/gitsafe.ts, the one place every git the camp
// starts goes through; here it is given the camp's environment without its secrets. `more` adds
// settings for one call (gitRepoSettings); `o` lets your hooks, your signing or your ssh settings
// through for something you asked for yourself.
export function gitSafeEnv(more: GitSetting[] = [], o: GitSafe = {}): NodeJS.ProcessEnv {
  return gitSafe(childEnv(), more, o);
}

// The settings that switch off what the repository's own config in `dir` names for git to run on
// particular files and remotes: clean/smudge filters (status, diff, blame and add run a file's
// "clean" filter), textconv and diff drivers, merge drivers, an ssh command, credential helpers, a
// signing program. The ones set up only in your own git config (~/.gitconfig: git-lfs, say) are
// yours and stay on. Reading the config runs nothing. `env`: what the git command itself will run
// under, when that isn't plain gitSafeEnv() (a snapshot's own GIT_DIR).
export const gitRepoSettings = (dir: string, env: NodeJS.ProcessEnv = gitSafeEnv()): Promise<GitSetting[]> => gitRepoOverrides(dir, env);
export const gitRepoSettingsSync = (dir: string, env: NodeJS.ProcessEnv = gitSafeEnv()): GitSetting[] => gitRepoOverridesSync(dir, env);
// (Its first name, from when filters were all it covered: the git tool and the code tools ask by it.)
export const gitFilterOverrides = (dir: string): Promise<GitSetting[]> => gitRepoSettings(dir);
// The environment for one git command in `dir`: gitSafeEnv with the repository's settings undone
// when the command is one that could run them (gitNeedsOverrides).
export const gitEnvFor = (dir: string, args: string[], o: GitSafe = {}): Promise<NodeJS.ProcessEnv> => gitSafeFor(dir, args, childEnv(), o);

const anyCase = (s: string) => s.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Git's own config, hooks and submodule repositories, in any repository (nested ones, ones made a
// moment ago): git runs what they name, and the camp and you run git outside the sandbox. And what
// says where those are: .git itself (a folder, or in a worktree or submodule the file that points
// at one), so it can't be renamed aside, written and put back, swapped for another or made where
// there was none; commondir, which points git at another folder's config and hooks; a worktree's
// config.worktree; and each worktree's own folder under .git/worktrees, which holds its commondir.
// Every segment in any case (matching HOOK_SETTINGS below) so the profile itself doesn't rely on
// Seatbelt's case-folding on case-insensitive macOS disks.
const GIT_RUNS = `/\\.${anyCase("git")}(/(${anyCase("config")}(\\.${anyCase("worktree")})?|${anyCase("commondir")}|${anyCase("hooks")}(/.*)?|${anyCase("modules")}(/.*)?|${anyCase("worktrees")}(/[^/]+(/(${anyCase("commondir")}|${anyCase("config")}\\.${anyCase("worktree")}))?)?))?$`;
const TEMP_DIRS = ["/private/tmp", "/private/var/folders"];

// macOS: the folders that can't be moved away or removed, so none can be swapped for another with a
// .git of its own (a rename moves a folder and everything in it in one step, and the sandbox is
// asked about the folder's own name only, never about the .git inside it): each writable folder
// itself, and for each repository found in it (the ones bubblewrap pins on Linux, gitIn), the
// folder it is in and the folders between that and the writable one. By their exact paths, so
// files and folders inside them are made, renamed and removed as before.
function heldFolders(plan: SandboxPlan): string[] {
  const held = new Set<string>();
  for (const root of [...plan.writable, ...(plan.writableAgain ?? [])]) {
    held.add(root);
    if (basename(root) === ".git") continue; // a worktree's common folder: all of it that matters is refused by name already
    const { dirs, files } = gitIn(root);
    for (const g of [...dirs, ...files]) for (let p = dirname(g); p !== root && within(p, root); p = dirname(p)) held.add(p);
  }
  return [...held];
}
// (No rule at all when nothing is writable: a deny with no paths would cover every file.)
const heldRule = (plan: SandboxPlan) => { const held = heldFolders(plan); return held.length ? `(deny file-write-unlink ${held.map((p) => `(literal ${q(p)})`).join(" ")})` : ""; };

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
    // Nor through AppleEvents: `osascript -e 'tell application "Terminal" to do script …'` would
    // have an app that's already running do it, outside this sandbox. Only macOS's Automation
    // prompt stood in the way, and an app that already has that permission isn't asked again.
    "(deny appleevent-send)",
    // Nothing mounted: a command could otherwise fill a disk image in a temp folder (a repository
    // with a config and hooks of its own, say) and have it mounted over the project or a folder in
    // it, which no rule about writing files sees. hdiutil and diskutil fail instead.
    "(deny file-mount)",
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
    // Nor may the folders the repositories are in be moved away or removed (heldFolders).
    heldRule(plan),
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
  // in the writable folders (bubblewrap can only cover what is already there,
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
  // Each by its real path, once: bubblewrap can't mount over a path that goes through a link
  // (~/Outposts kept on another disk and linked from home) and won't start at all then. Covering
  // where the link leads hides it by either name.
  const hidden = new Set<string>();
  const hide = (named: string) => {
    let p: string;
    try { p = realpathSync.native(named); } catch { return; } // not there
    if (hidden.has(p)) return;
    hidden.add(p);
    if (statSync(p).isDirectory()) args.push("--tmpfs", p);
    else args.push("--ro-bind", "/dev/null", p);
  };
  for (const p of [...PRIVATE_HOME.map((x) => join(HOME, x)), ...(plan.unreadable ?? []), ...busSockets(), ...otherCampPaths(camps)]) hide(p);
  for (const root of plan.envRoots ?? plan.writable) for (const env of envFilesIn(root)) hide(env);
  return [...args, "/bin/sh", "-c", command];
}
const within = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : dir + "/");
const isDir = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
// Generated, dependency and cache folders never hold a repository of your own, and skipping them
// keeps the walk cheap without a shallow depth cap.
const WALK_SKIP = new Set([
  "node_modules", ".git", ".pnpm-store", ".yarn",
  ".venv", "venv", "__pycache__", ".tox", ".mypy_cache", ".pytest_cache",
  "dist", "build", "target", "coverage",
  ".next", ".nuxt", ".turbo", ".vite", ".cache", ".parcel-cache", ".svelte-kit",
  ".gradle", "Pods", "DerivedData",
]);
// Dirent.isDirectory() uses d_type without a stat syscall and never follows symlinks; fall back
// to lstat only when a filesystem reports DT_UNKNOWN (all Dirent type checks false).
const isSubdir = (dir: string, e: Dirent) =>
  e.isDirectory() || (!e.isFile() && !e.isSymbolicLink() && !e.isSocket() && !e.isFIFO() && !e.isBlockDevice() && !e.isCharacterDevice() && isDir(join(dir, e.name)));
// Names matching `want` under `root`. Breadth-first with a directory budget so deep repositories
// are covered without hanging on huge or cyclical trees, and shallow entries are always found first.
function namedIn(root: string, want: RegExp, depth: number, maxDirs = 10_000): string[] {
  const out: string[] = [];
  const queue: [dir: string, d: number][] = [[root, 0]];
  let head = 0;
  let dirs = 0;
  while (head < queue.length && dirs < maxDirs && out.length < 500) {
    const [dir, d] = queue[head++];
    dirs++;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (want.test(e.name)) {
        out.push(join(dir, e.name));
        if (out.length >= 500) break;
        continue;
      }
      if (d < depth && !WALK_SKIP.has(e.name) && isSubdir(dir, e)) queue.push([join(dir, e.name), d + 1]);
    }
  }
  return out;
}
const envFilesIn = (root: string) => namedIn(root, /^\.env/, 4);
// The repositories in `root`: their .git folders (`root` itself, when it is one: a worktree's common
// folder), and the .git files of worktrees and submodules, which say where theirs is.
function gitIn(root: string): { dirs: string[]; files: string[] } {
  const found = namedIn(root, /^\.git$/, Infinity);
  const isFile = (p: string) => { try { return lstatSync(p).isFile(); } catch { return false; } };
  return { dirs: [...(basename(root) === ".git" && isDir(root) ? [root] : []), ...found.filter(isDir)], files: found.filter(isFile) };
}
// ---------- Linux: what a sandboxed command made where git looks ----------
// bubblewrap can only cover a name that is there (bwrapArgs), so a sandboxed command can still make
// a .git where there was none (in a new folder, or for a gitlink it adds to the index, which your
// next git status then treats as a submodule) or a .git/commondir that sends git to another
// folder's config and hooks. Your next plain git run there would read what it wrote. So the camp
// looks before and after each sandboxed command, in the folders it may write, and moves aside
// (renames, never deletes) each that is new: gitLook below, called by runShell in tools.tool.ts.
//
// The look is bounded to keep it cheap: GIT_LOOK_DEPTH folders down, at most GIT_LOOK_DIRS folders
// each time, skipping WALK_SKIP (node_modules, build output, caches) and the plan's read-only
// folders. A .git made deeper than that, inside one of those folders, or past the budget in a
// folder the look before didn't reach, is left where it is. A new worktree's folder under
// .git/worktrees (the camp makes its own worktrees while a command may be running) isn't touched:
// git reads it only through a .git file that names it, and that .git file would be new.
export const GIT_LOOK_DEPTH = 6;
export const GIT_LOOK_DIRS = 5_000;
// What one look found: the paths named .git and the commondir files in them (marks), the folders it
// read (seen: the ones it walked, each .git folder it looked in, each .git/worktrees/<name>), and
// whether it read all it was meant to (whole: no budget ran out).
export type GitMarks = { marks: string[]; seen: string[]; whole: boolean };

export function gitMarks(roots: string[], o: { skip?: string[]; depth?: number; maxDirs?: number } = {}): GitMarks {
  const depth = o.depth ?? GIT_LOOK_DEPTH, maxDirs = o.maxDirs ?? GIT_LOOK_DIRS;
  const skip = o.skip ?? [];
  const marks: string[] = [], seen: string[] = [];
  let whole = true;
  // A .git folder: its commondir, and each worktree's under .git/worktrees.
  const inGit = (g: string) => {
    seen.push(g);
    if (existsSync(join(g, "commondir"))) marks.push(join(g, "commondir"));
    const trees = join(g, "worktrees");
    let names: string[] = [];
    try { names = readdirSync(trees); } catch { return; }
    for (const n of names) {
      const t = join(trees, n);
      if (!isDir(t)) continue;
      seen.push(t);
      if (existsSync(join(t, "commondir"))) marks.push(join(t, "commondir"));
    }
  };
  for (const root of [...new Set(roots)]) {
    if (basename(root) === ".git" && isDir(root)) { inGit(root); continue; } // a worktree's common folder
    const queue: [dir: string, d: number][] = [[root, 0]];
    let dirs = 0;
    for (let head = 0; head < queue.length; head++) {
      if (dirs++ >= maxDirs) { whole = false; break; }
      const [dir, d] = queue[head];
      let entries: Dirent[];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      seen.push(dir);
      for (const e of entries) {
        const p = join(dir, e.name);
        if (e.name === ".git") { marks.push(p); if (isDir(p)) inGit(p); continue; }
        if (d < depth && !WALK_SKIP.has(e.name) && !skip.some((s) => within(p, s)) && isSubdir(dir, e)) queue.push([p, d + 1]);
      }
    }
  }
  return { marks, seen, whole };
}

// The marks that are new after a command: in `after` but not `before`, and only where the look
// before would have seen them (its folder was read then, or that look was whole and the folder is
// new). One inside a new .git goes with it. Pure: the look is gitMarks, the moving gitLook.
export function plantedGit(before: GitMarks, after: GitMarks): string[] {
  const had = new Set(before.marks), read = new Set(before.seen);
  const fresh = after.marks.filter((p) => {
    if (had.has(p)) return false;
    const at = dirname(p);
    if (read.has(at)) return true;
    // A folder the look before didn't read: new, if it read everything (a .git there only, since a
    // commondir sits in a .git folder or a worktree's, and a new one of those is dealt with above).
    return before.whole && basename(p) === ".git";
  });
  return fresh.filter((p) => !fresh.some((q) => q !== p && basename(q) === ".git" && within(p, q))).sort();
}

// The sibling a planted entry is moved to: its name, then ".sandbox-made-" and the time.
export function asideName(p: string, now: Date = new Date(), taken: (p: string) => boolean = (q) => { try { lstatSync(q); return true; } catch { return false; } }): string {
  const at = now.toISOString().replace(/\.\d+Z$/, "").replace(/[-:]/g, "").replace("T", "-");
  const base = `${p}.sandbox-made-${at}`;
  let name = base;
  for (let n = 2; taken(name); n++) name = `${base}-${n}`;
  return name;
}

export type MovedAside = { from: string; to: string | null }; // to: null when it couldn't be moved
// Before a command runs in `plan`'s sandbox (Linux), a look at what is there; call what it returns
// once the command has ended: it moves aside each .git and commondir the command made and says
// which. Elsewhere (macOS refuses them outright) and for a plan with nothing writable, nothing.
export function gitLook(plan: SandboxPlan, kind: SandboxKind | null = sandboxKind()): (() => MovedAside[]) | null {
  if (kind !== "bwrap") return null;
  const roots = [...plan.writable, ...(plan.writableAgain ?? [])].filter((p) => existsSync(p));
  if (!roots.length) return null;
  const skip = (plan.readOnly ?? []).filter((r) => !(plan.writableAgain ?? []).some((a) => within(a, r)));
  const before = gitMarks(roots, { skip });
  return () => plantedGit(before, gitMarks(roots, { skip })).map((from) => {
    const to = asideName(from);
    try { renameSync(from, to); return { from, to }; } catch { return { from, to: null }; }
  });
}

// What the feed and the crew are told, in one line. show: how a path is written (displayPath).
export function movedAsideNote(moved: MovedAside[], show: (p: string) => string = (p) => p): string {
  const done = moved.filter((m) => m.to).map((m) => `${show(m.from)} → ${basename(m.to!)}`);
  const stuck = moved.filter((m) => !m.to).map((m) => show(m.from));
  return `[The sandbox moved aside what this command made where git looks, which a git run there outside the sandbox would have read: ` +
    [done.length ? done.join(", ") : "", stuck.length ? `couldn't move ${stuck.join(", ")}` : ""].filter(Boolean).join("; ") +
    `. To make a repository in a project (git init, git clone, git submodule add), run that command with unsandboxed: true, which asks the user.]`;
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
