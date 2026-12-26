// The shell sandbox (macOS and Linux): when it's on, commands the crew runs can't reach the network, can't
// write outside the folder they're working in (plus temp folders: on Linux, ones of the sandbox's
// own), and can't read your keys or
// .env files, nor give one another name or path to read it by (ENV_FILES, hiddenHeldRule). Nor can one change what the
// outpost reads as settings when it next starts, before any sandbox (its .env and tsconfig.json:
// startFiles), there or not, nor what it runs from (tsx's compile cache in the temp folder:
// tsxCaches). Because of those limits they run without asking you first, which is what lets tests
// and type checks run unattended. Anything that needs more (an install, a push) is asked for the
// usual way and runs outside the sandbox only if you approve it. Nor can a sandboxed command start
// something that runs outside it: on macOS nothing is opened through LaunchServices (`open` of an
// app, a file or a link fails), since launchd would start it unsandboxed, launchctl isn't run (and
// launchd itself takes no job from a command, nor starts or stops one of yours), and nothing is mounted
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
// Linux differences: a command can't connect to a socket on this machine's disk (systemd's, Docker's,
// tmux's, the ssh agent's), which would let it start something outside the sandbox or use what you're
// signed in to: /run, /tmp and /var/tmp are empty folders of its own, gone when it ends, and a socket
// anywhere else that a program has open when the command starts is covered over (socketFolders and
// socketsIn below, with what that leaves). What a command writes in /tmp isn't there for the next
// one: $TMPDIR is, a folder of the sandbox's own. On macOS the network rule refuses such sockets,
// and the temp folders are the system's.
// .env files are hidden in the folder the command works in (to a few levels
// deep, outside node_modules and .git) rather than anywhere on disk. Each one hidden is a mount
// point, so it can't be renamed or removed either, and a folder that's moved takes what hides the
// .env in it along. Localhost, too, is the sandbox's own: a server you run outside it can't be
// reached from inside. Nor, the other way, can a server started in it be reached from outside, so
// a background process that will serve (bash with background: true) asks to run outside the sandbox
// there (mustLeaveSandbox in tools.tool.ts).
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
//    the command ends (a background process's, every half minute while it runs too; one an outpost
//    killed mid-command left, at its next start), with a line in the feed and in what the crew is
//    told (gitLook below), so
//    "git init" and "git clone" in a project need the unsandboxed approval on Linux too.
//  - Nor a linked folder's hook settings (.outpost/, .claude/settings.json and settings.local.json),
//    whose hooks the camp runs once you trust them: a command could otherwise switch them off
//    for the rest of a run. A worktree of the folder isn't covered (they aren't read from there).
//  - Nor can it read or write anything of another outpost's camp/ (its model keys, connectors,
//    conversations, runs and browser) or the star chart's, on either system (otherCamps below):
//    the ones in ~/Outposts, the code's own folder, and any other found by what's in it inside the
//    folders a command works in (campsIn in services/outposts/camps.service.ts).
//
// What it does not do: protect the working folder itself. A sandboxed command can still change or
// delete files there (that's what running a build or a formatter needs). Use a worktree for work
// you want kept apart from your own checkout.
//
// Nor keep a new repository from appearing in the working folder, where there was none. On macOS
// a folder made in a temp folder, with a repository and a git config of its own in it, can be
// moved in whole (one rename of the folder: the sandbox is asked about the folder's name, not
// what is in it, and has no rule that tells such a move from making or removing a folder), to a new place or in place of a folder that held no repository. On Linux one made where
// there was none is moved aside when the command ends, but only as far as that look reaches
// (gitLook: a few folders down, outside node_modules and the like). What that config names never runs when the camp runs git there:
// every git the camp starts switches it off (utils/gitsafe.ts, gitSafeEnv below). Git you run
// yourself inside such a folder, or an editor that runs it for you, reads that config as usual.
// The project's own repository and the ones already in it can't be replaced this way.
//
// Nor (on macOS) keep a command from unloading one of your launchd jobs, which then doesn't run until
// you log in again or load it: a program that asks launchd itself, without launchctl, is let through
// for that one request, and no rule of the sandbox is asked about it (every operation that names mach,
// XPC, jobs or signals was tried).
//
// Nor (on macOS) from reading the environment another of your programs was started with. ps is
// refused, but the kernel answers the same question for any program of yours that isn't Apple's own
// (sysctl's kern.procargs2), and no rule of the sandbox is asked about it: even one that denies
// everything lets it through. So a key exported in the shell you start a program from can be
// read while that program runs. What the outpost loads from .env once it's running isn't in its own,
// but it is in that of what it starts with its environment outside this sandbox: the Claude Code CLI
// (all but the Anthropic key), another company's CLI, a connector's own token, and a command of the
// crew's that runs outside it as the outpost's GitHub account (that account's token). On Linux a
// command sees no process but its own.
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
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, utimesSync, type Dirent } from "node:fs";
import { homedir, tmpdir, totalmem } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { CAMP, campDir, outpostPath } from "../../config/paths.js";
import { writeAtomic } from "../../utils/atomic.js";
import { memoryLimit } from "./memlimit.service.js";
import { processStart } from "../../utils/procstart.js";
import { campName, campsIn, looksLikeCamp, otherCampOf, otherCamps, otherOutposts, type OtherCamps } from "../outposts/camps.service.js";
import { PRIVATE_CAMP_DIRS, PRIVATE_CAMP_FILES } from "../outposts/privatecamp.service.js";
import { passwordIn, secretVar } from "../../utils/secretnames.js";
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
// Credentials no command needs for building or testing. These are places in your home folder, not
// names that are secret wherever they are (those are utils/secretnames.ts): a repository's own
// .docker/ or .codex/ is ordinary code.
const PRIVATE_HOME = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".claude", ".config/gh", ".config/gcloud", ".config/anthropic", "Library/Keychains",
  // The coding CLIs' own sign-ins, with what you've said to them. Claude Code and the ACP runners read
  // theirs from outside this sandbox: only the commands the crew types are inside it.
  ".claude.json", ".codex", ".copilot", ".gemini", ".grok", ".cursor", ".hermes",
  // Other clouds' and tools' sign-ins.
  ".azure", ".oci", ".doppler", ".serverlessrc", ".awsume", ".terraform.d", ".vault-token", ".pgpass", ".my.cnf", ".boto", ".s3cfg",
  ".cargo/credentials", ".cargo/credentials.toml", ".gem/credentials", ".config/git/credentials", ".config/op", ".config/hub", ".config/doctl", ".config/rclone",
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
  ".zsh_history", ".bash_history", ".zsh_sessions", ".node_repl_history", ".python_history", ".psql_history", ".mysql_history"];
// Where some of them are when they've been moved, by the variables that say so in the environment the
// outpost was started with. One that a command's own shell start files set isn't known here.
// (A folder that holds your home folder, or the outpost's own, can't be hidden: left out.)
export function movedPrivate(env: NodeJS.ProcessEnv = process.env): string[] {
  const at = (name: string, ...inside: string[]) => { const v = env[name]; return v && isAbsolute(v) ? (inside.length ? inside.map((p) => join(v, p)) : [join(v)]) : []; };
  const under = (name: string, usual: string) => at(name, ...PRIVATE_HOME.filter((p) => p.startsWith(usual)).map((p) => p.slice(usual.length)));
  const keep = [HOME, outpostPath()].map((p) => realPath(p) ?? p);
  return [
    ...(env.XDG_CONFIG_HOME ? under("XDG_CONFIG_HOME", ".config/") : []), ...(env.XDG_DATA_HOME ? under("XDG_DATA_HOME", ".local/share/") : []),
    ...["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GNUPGHOME", "DOCKER_CONFIG", "GH_CONFIG_DIR", "GLAB_CONFIG_DIR", "CLOUDSDK_CONFIG", "AZURE_CONFIG_DIR",
      "PGPASSFILE", "AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE", "NPM_CONFIG_USERCONFIG", "npm_config_userconfig", "NETRC", "GOOGLE_APPLICATION_CREDENTIALS", "HISTFILE"].flatMap((name) => at(name)),
    ...at("CARGO_HOME", "credentials", "credentials.toml"),
    ...(env.KUBECONFIG ?? "").split(":").filter((p) => isAbsolute(p)).map((p) => join(p)),
  ].filter((p) => { const real = realPath(p) ?? p; return !keep.some((k) => within(k, real)); });
}
// The same, as full paths: what is never attached by its path either (attachments.service.ts).
// With them, the copies of ~/.claude.json that Claude Code leaves beside it (.claude.json.backup.<time>):
// each holds the same sign-in and connector keys. These are the ones there now; one it makes while a
// command runs is hidden by name on macOS (CLAUDE_JSON), and can be read on Linux.
export function privateHome(): string[] {
  let copies: string[] = [];
  try { copies = readdirSync(HOME).filter((name) => /^\.claude\.json./i.test(name)); } catch { /* a home that can't be listed: the names above */ }
  return [...new Set([...[...PRIVATE_HOME, ...copies].map((p) => join(HOME, p)), ...movedPrivate()])];
}
// A folder no command in the sandbox can work in, since it's in one of those: linked before it was
// hidden, say. (Linking one now is refused: unlinkable in platform.ts.)
export function hiddenFolder(dir: string): boolean {
  const real = realPath(dir) ?? dir;
  return privateHome().some((p) => within(real, realPath(p) ?? p));
}
// Where a path really is, past any link on the way (a ~/.ssh kept in a dotfiles folder, say). Of one
// that isn't there yet, the folder it would be in. Not a path that leads to /dev: a history file
// linked to /dev/null keeps nothing, and hiding /dev/null would break most commands.
function realPath(p: string): string | undefined {
  for (let dir = p, rest = ""; ; rest = join(basename(dir), rest), dir = dirname(dir)) {
    try { const real = join(realpathSync.native(dir), rest); return within(real, "/dev") ? undefined : real.replace(/(.)\/$/, "$1"); } catch { if (dir === dirname(dir)) return p; }
  }
}
// What no command reads, whole, as macOS's rules need it: Seatbelt sees a file where it really is, so
// each by that path as well as by the one it was given by. (A link inside one of these folders that
// leads out of it isn't followed: what it leads to can be read where that is. So it is on Linux.)
const hiddenWhole = (plan: SandboxPlan) => [...new Set([...privateHome(), ...plan.unreadable].flatMap((p) => [p, realPath(p) ?? p]))];

// An outpost's key and the star chart's, in any outpost's folder on this machine (and their
// set-aside and half-written forms): with one, a command that can reach localhost could drive that
// outpost, or have the chart sign it in to any of them. A plan hides the private files of the
// outpost the command runs in (sandboxUnreadable in tools.tool.ts), and otherCamps the whole camp/
// of the outposts in ~/Outposts and the code's folder; on macOS these two are hidden by name as
// well, wherever an outpost's folder is (a pattern bubblewrap can't follow), in any case, since a
// disk that ignores case opens CAMP/.Token for camp/.token. What keeps the name on them is
// hiddenHeldRule and FOLDER_CLONES.
const anyCase = (s: string) => s.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KEY_NAME = `\\.(${anyCase("token")}|${anyCase("chart-key")})(\\.[^/]*)?$`;
export const KEY_FILES = `/${anyCase(CAMP)}/${KEY_NAME}`;

// Every other outpost's camp/ on this machine, and the star chart's: its model keys (providers.json),
// connector settings, every conversation and run, its browser's cookies, its key. A plan hides
// this outpost's own private files (sandboxUnreadable in tools.tool.ts); the others' are hidden
// whole, for reading and writing. Outposts live in ~/Outposts/<name>/ (outpostsHome()) and in the
// code's own folder, whose camp/ is the star chart's too (src/config/outpost.ts, scripts/launch.ts):
// by folder, not by a list of the outposts there now, so on macOS one made later is covered as well
// (on Linux, every one there when the command starts). Their .env files are hidden with every other
// .env on macOS; on Linux the ones at the top of each outpost's folder are covered here.
// Where they are is services/outposts/camps.service.ts, which the file tools and git go by too; one
// kept elsewhere is found by what is in it, before the command starts: in the folders it works in and in
// every linked one (campsIn: four folders down, 4,000 folders in all), and as far down as the walk for
// repositories goes in the ones it may write (`deep`: gitIn, 10,000 folders each).
function campsHere(plan: SandboxPlan, camps: OtherCamps, deep: string[]): string[] {
  const roots = [...new Set([...plan.writable, ...(plan.envRoots ?? []), ...(plan.readable ?? [])])];
  return [...new Set([...campsIn(roots, camps), ...deep.filter((dir) => looksLikeCamp(dir) && otherCampOf(dir, camps))])];
}
// macOS: the private files of an outpost kept anywhere else (not linked, or past those limits), by their
// names in a folder called camp or like a copy of one. Not in the folders the command works in, where a
// project may have a camp/settings.json of its own, nor in temp folders, where test suites make outposts.
// (Several patterns, since macOS refuses a whole profile over one string longer than about a thousand
// characters, and any-case spelling makes four of each letter.)
const CAMP_PRIVATE = [...groups([...PRIVATE_CAMP_FILES], 10).map((names) => `(${names})([.-][^/]*)?$`), ...groups([...PRIVATE_CAMP_DIRS], 10).map((names) => `(${names})(/|$)`)]
  .map((names) => `/${anyCase(CAMP)}([^a-zA-Z/][^/]*)?/${names}`);
function groups(names: string[], size: number): string[] {
  return Array.from({ length: Math.ceil(names.length / size) }, (_, i) => names.slice(i * size, (i + 1) * size).map((n) => anyCase(reEscape(n))).join("|"));
}
const campNamesRule = (plan: SandboxPlan, c: OtherCamps) => `(deny file-read* (require-all (require-any ${CAMP_PRIVATE.map((r) => `(regex ${q(r)})`).join(" ")}) ${
  [...new Set([...(c.own ? [join(c.own, CAMP)] : []), ...plan.writable, ...(plan.envRoots ?? []), ...TEMP_DIRS])].map((p) => `(require-not (subpath ${q(p)}))`).join(" ")}))`;
// macOS: ~/.claude.json and every copy of it, whenever it was made.
const CLAUDE_JSON = [...new Set([HOME, realPath(HOME) ?? HOME])].map((h) => `(regex ${q(`^${reEscape(h)}/\\.${anyCase("claude")}\\.${anyCase("json")}(\\..*)?$`)})`).join(" ");
// found: the ones campsHere found, wherever they are.
function otherCampsRule(c: OtherCamps, found: string[]): string {
  const ownCamp = `(require-not (subpath ${q(join(c.own, CAMP))}))`;
  const rules = [
    ...c.homes.map((h) => `(require-all (regex ${q(`^${reEscape(h.replace(/\/+$/, ""))}/(\\.branches/)?[^/]+/${CAMP}(/|$)`)}) ${ownCamp})`),
    ...[...c.code.map((root) => join(root, CAMP)), ...found].map((camp) => `(subpath ${q(camp)})`),
  ];
  return `(deny file-read* file-write* ${rules.join(" ")})`;
}
function otherCampPaths(c: OtherCamps): string[] {
  return otherOutposts(c).flatMap((dir) => [join(dir, CAMP), ...namedIn(dir, ENV_NAME, 0)]);
}

export { otherCamps };

export type SandboxPlan = {
  writable: string[];      // folders the command may write in (real paths)
  readOnly?: string[];     // inside those, paths that stay read-only
  writableAgain?: string[]; // inside the read-only ones, folders that are writable after all (an agent's own outputs)
  unreadable: string[];    // extra paths the command can't read: the outpost's private files (sandboxUnreadable in tools.tool.ts). Asked of every caller, so none leaves them out unawares
  envRoots?: string[];     // Linux: folders whose .env files are covered over (default: the writable ones)
  readable?: string[];     // Linux: folders the command reads that may be in one that's covered (socketFolders), a project on a disk under /run/media say: put back, read-only
  hookRoots?: string[];    // linked folders inside the writable ones, whose hook settings nothing writes (real paths)
  startFiles?: string[];   // what the outpost reads as settings when it next starts (startFilesFor in tools.tool.ts): not written, made, replaced or moved, whether or not it's there (real paths)
  caches?: string[];       // tsx's compile caches, which the outpost runs from when it next starts: read, never written (default tsxCaches(); named only by tests)
};

// ---------- What a command the crew starts gets to see of your environment ----------
// The camp loads .env into its own environment (scripts/env.mjs), so its API key, your Jira token
// and the like are all there. A command an agent runs has no use for them, and a sandboxed `env`
// would print them, so they're left out of every shell command and connector the camp starts: any
// variable whose name says it's a secret (secretVar in utils/secretnames.ts: AWS_SECRET_ACCESS_KEY,
// DATABASE_URL, PGPASSWORD…), any whose value is an address with a password in it, and the camp's own
// settings for Anthropic and Jira, secret or not. To let one through on purpose (GH_TOKEN for `gh`,
// say), name it in CAMP_SHELL_ENV_ALLOW, comma-separated: CAMP_SHELL_ENV_ALLOW=GH_TOKEN,NPM_TOKEN
//
// In an outpost that chose its GitHub account, the crew's own commands get that account's token, which
// isn't in the camp's environment to begin with: the bash tool adds it (shellFor in tools.tool.ts,
// githubCrewEnv in github.service.ts) outside the sandbox, and in it only when GH_TOKEN or
// GITHUB_TOKEN is named here. Never this function, which connectors and language servers go through too.
//
// A proxy's address stays even with a password in it (HTTPS_PROXY): git's fetches and pushes, and the
// connectors, get this environment too, and behind such a proxy they would reach nothing without it.
//
// scripts/env.mjs names the code's own tsconfig.json for tsx (TSX_TSCONFIG_PATH), for Outpost's own
// starts, and says which one it named (CAMP_OWN_TSCONFIG). Neither goes to what's started for the
// crew or for you in your projects (ownStartLeftOut): tsx there reads the project's own tsconfig.json,
// as it does in your terminal. One you named yourself, in your shell or in .env, is yours and stays.
const CAMP_OWN_ENV = /^(ANTHROPIC_|JIRA_|CLAUDE_CODE_OAUTH)/i;
const OWN_TSCONFIG = "CAMP_OWN_TSCONFIG";
const forOwnStart = (name: string, value: string | undefined, env: NodeJS.ProcessEnv) => name === OWN_TSCONFIG || (name === "TSX_TSCONFIG_PATH" && !!value && value === env[OWN_TSCONFIG]);
// An environment without them, for a shell that isn't a crew command's (the Terminal pane).
export const ownStartLeftOut = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name, value]) => !forOwnStart(name, value, env)));
const PROXY_ENV = /_PROXY$/i;
const withheld = (name: string, value = "") => CAMP_OWN_ENV.test(name) || secretVar(name) || (!PROXY_ENV.test(name) && passwordIn(value) !== undefined);
const letThrough = () => new Set((process.env.CAMP_SHELL_ENV_ALLOW ?? "").split(",").map((n) => n.trim()).filter(Boolean));
export const githubTokenLetThrough = (): boolean => { const names = letThrough(); return names.has("GH_TOKEN") || names.has("GITHUB_TOKEN"); };
export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const keep = letThrough();
  const env: NodeJS.ProcessEnv = {};
  const settings: [string, string][] = [];
  for (const [name, value] of Object.entries(process.env)) {
    if (!keep.has("GIT_CONFIG_COUNT") && /^GIT_CONFIG_(COUNT|(KEY|VALUE)_\d+)$/.test(name)) continue; // (below)
    if (forOwnStart(name, value, process.env)) continue;
    if (keep.has(name) || !withheld(name, value)) env[name] = value;
  }
  // Git settings given as numbered pairs. Git stops when one of a pair is missing, so a setting that
  // carries a secret (a sign-in header, an address with a password in it) goes as a pair, and the rest
  // are numbered again.
  if (!keep.has("GIT_CONFIG_COUNT")) for (let i = 0; i < Math.min(Number(process.env.GIT_CONFIG_COUNT) || 0, 1000); i++) {
    const key = process.env[`GIT_CONFIG_KEY_${i}`], value = process.env[`GIT_CONFIG_VALUE_${i}`];
    if (key === undefined || value === undefined) continue;
    if (/extraheader|password|token|secret/i.test(key) || passwordIn(key.replace(/^url\./i, "")) || passwordIn(value)) continue;
    settings.push([key, value]);
  }
  settings.forEach(([key, value], i) => { env[`GIT_CONFIG_KEY_${i}`] = key; env[`GIT_CONFIG_VALUE_${i}`] = value; });
  if (settings.length) env.GIT_CONFIG_COUNT = String(settings.length);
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
function heldFolders(plan: SandboxPlan): { held: string[]; keys: string[]; deep: string[] } {
  const held = new Set<string>(), camps: string[] = [];
  for (const root of [...plan.writable, ...(plan.writableAgain ?? [])]) {
    held.add(root);
    if (basename(root) === ".git") continue; // a worktree's common folder: all of it that matters is refused by name already
    const { dirs, files } = gitIn(root, camps); // (the camps in the same walk, for hiddenHeldRule and campsHere)
    for (const g of [...dirs, ...files]) for (let p = dirname(g); p !== root && within(p, root); p = dirname(p)) held.add(p);
  }
  return { held: [...held], keys: camps.filter(hasKey), deep: camps };
}
// (No rule at all when nothing is writable: a deny with no paths would cover every file.)
const heldRule = (held: string[]) => (held.length ? `(deny file-write-unlink ${held.map((p) => `(literal ${q(p)})`).join(" ")})` : "");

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

// The outpost's start files: no write, no new file, link or folder by that name, nothing renamed onto
// it or it away. By name in any case, since a disk that ignores case (macOS's, as a rule) opens
// .ENV for .env. A hard link to it made somewhere writable is a write to it as well, and refused.
function startFilesRule(plan: SandboxPlan): string {
  const files = plan.startFiles ?? [];
  return files.length ? `(deny file-write* ${files.map((p) => `(regex ${q(`^${reEscape(dirname(p))}/${anyCase(reEscape(basename(p)))}$`)})`).join(" ")})` : "";
}

// tsx's compile cache. tsx compiles each TypeScript module as it's loaded and keeps what it made in
// <temp folder>/tsx-<uid>/, in a file named by a hash of the module's source, and the next process
// that loads the module runs that file as it finds it, unchecked. Every start of an outpost but prod
// mode goes through tsx (npm start, the desktop app, scripts/outpost.ts, the launchd watcher, the
// systemd unit), as do npm test and npm run cli, all outside the sandbox. Temp folders are writable
// from it, so a command could rewrite any module of the camp there, and the next start would run it
// as you. So no sandboxed command writes there, nor moves the temp folder that holds it aside to
// change it and put it back. It gets a temp folder of its own instead (sandboxTemp), where its own
// tsx keeps a cache that only sandboxed commands read. The temp folders tsx is looked for in: this
// process's (TMPDIR), and /tmp, where tsx keeps it when TMPDIR isn't set (a job launchd starts).
export function tsxCaches(temps: string[] = [tmpdir(), "/tmp"], uid: number = process.getuid?.() ?? 0): string[] {
  const out = new Set<string>();
  for (const t of temps) { try { out.add(join(realpathSync.native(t), `tsx-${uid}`)); } catch { /* not there */ } }
  return [...out];
}

// A sandboxed command's own temp folder (its TMPDIR): <temp folder>/outpost-box-<uid>, made by the
// outpost, so its tsx keeps its cache there and not in the outpost's (tsxCaches). If that name is
// something else (a link, or not yours), one of this process's own.
let ownBox: string | undefined;
export function sandboxTemp(): string {
  const uid = process.getuid?.() ?? 0;
  const box = join(realpathSync.native(tmpdir()), `outpost-box-${uid}`);
  try { mkdirSync(box, { mode: 0o700 }); } catch { /* there already, or can't be */ }
  try { const st = lstatSync(box); if (st.isDirectory() && st.uid === uid) return box; } catch { /* not there */ }
  return ownBox ??= realpathSync.native(mkdtempSync(join(tmpdir(), `outpost-box-${uid}-`)));
}

// macOS: the caches, by path in any case, and by pattern in every user's temp folder (a start with
// another TMPDIR than this process's); and the folders between each and the writable folder it's
// in, which can't be moved away or removed (a rename is asked about the folder's own name only,
// never about what's inside it, as with heldFolders).
function cachesRules(plan: SandboxPlan): string {
  const caches = plan.caches ?? tsxCaches();
  const uid = process.getuid?.() ?? 0;
  const anyPath = (p: string) => anyCase(reEscape(p));
  const roots = [...plan.writable, ...TEMP_DIRS];
  const held = new Set<string>();
  for (const c of caches) for (let p = dirname(c); p !== dirname(p) && roots.some((r) => within(p, r) && p !== r); p = dirname(p)) held.add(p);
  const userTemp = `^/private/var/folders/[^/]+/[^/]+/${anyCase("T")}`;
  return [
    `(deny file-write* ${[...caches.map((c) => `(regex ${q(`^${anyPath(c)}(/.*)?$`)})`), `(regex ${q(`${userTemp}/${anyCase(`tsx-${uid}`)}(/.*)?$`)})`].join(" ")})`,
    `(deny file-write-unlink ${[...[...held].map((p) => `(regex ${q(`^${anyPath(p)}$`)})`), `(regex ${q(`${userTemp}$`)})`].join(" ")})`,
  ].join("\n");
}

// macOS: .env and .env.anything, in any case. They're kept from being read by name, so the name has
// to stay on them: a file renamed to anything else could be read. So none can be renamed or swapped,
// nor have another file renamed onto it. Seatbelt asks one question, file-write-unlink, for a
// rename's source, a file it replaces, both sides of a swap and a removal, so the rule can't refuse
// the first without the last. What it can go by is the program asking: the system's rm only ever
// removes, and macOS (with SIP on) lets nothing be loaded into it, so rm still may (REMOVERS: rm -rf node_modules,
// or a build folder, with a dependency's .env in it), and any other program (npm ci, node's rmSync)
// is refused. A hard link and a copy are refused already, as reads.
// No folder is left out, not temp ones as they are for git, nor node_modules: a rename, or a clone,
// of a folder is asked about the folder's own name only, so one with a .env in it can be moved
// into any that was, and the file renamed there. A new .env.example can be made, and any of them
// written in place.
// What a name can't cover: a second hard link to the file made earlier, outside the sandbox, or the
// file a .env that is a symlink leads to. Each can be read by its own name.
// prod.env and .dev.vars are the same kind of file, and go by the same rule.
const ENV_FILES = `/(\\.${anyCase("env")}[^/]*|[^/]*\\.${anyCase("env")}|\\.${anyCase("dev")}\\.${anyCase("vars")})$`;
const ENV_NAME = new RegExp(`^${ENV_FILES.slice(1)}`);
// (rm and unlink are one file with two names, and the system may know it by either.)
const REMOVERS = ["/bin/rm", "/bin/unlink"];

// macOS: what else is kept from being read stays at the path it's kept by, too. An outpost's key is
// hidden by its name and its folder's (KEY_FILES), and your credentials, the plan's own unreadable
// files and the other outposts' camp/ by their paths, so a rename of one of them, or of any folder
// above it, would leave it readable. None can be renamed, swapped or removed where the command may
// write: the hidden things themselves, what's in them, and the folders above them. (Seatbelt asks
// about the name on the disk, so a path written in other letters is refused as well.)
//
// The keys are held where they are when the command starts, by the camp/ folders they're in (`keys`,
// from the walk heldFolders makes), and not by a pattern for any folder. That would have to refuse
// removing any .token, or any folder named camp, anywhere: ordinary projects have both, and a test
// suite that makes an outpost in a temp folder couldn't clear it away. The cost that's left: a command
// can't move or remove a folder that holds an outpost with a key, and that goes for rm as well, which
// may remove a .env (REMOVERS): clearing an outpost away with its key isn't everyday work, as clearing
// node_modules is, so it's asked for outside the sandbox. What this doesn't reach: a key in an
// outpost made after the command started, one inside a folder the walk skips (WALK_SKIP) or past its
// limits (10,000 folders, and 500 camp/ folders with a key in them, those nearest the top first), and
// one in a temp folder, unless that outpost is this one, in ~/Outposts or the code's own.
function hiddenHeldRule(plan: SandboxPlan, whole: string[], keys: string[], camps: OtherCamps): string {
  const roots = [...plan.writable, ...(plan.writableAgain ?? []), ...TEMP_DIRS];
  const bare = (p: string) => p.replace(/\/+$/, "");
  const others = [...camps.homes, ...camps.code].map(bare);
  const above = new Set<string>(others.filter((p) => roots.some((r) => within(p, r))));
  for (const h of [...whole, ...keys.map((camp) => join(camp, ".token")), ...others]) for (let p = dirname(h); p !== dirname(p) && roots.some((r) => within(p, r)); p = dirname(p)) above.add(p);
  return `(deny file-write-unlink ${[
    ...whole.map((p) => `(subpath ${q(p)})`),
    CLAUDE_JSON,
    ...[...above].map((p) => `(literal ${q(p)})`),
    ...keys.map((camp) => `(regex ${q(`^${reEscape(camp)}/${KEY_NAME}`)})`),
    // Each outpost's folder in ~/Outposts, by pattern as otherCampsRule has them; a loose file there isn't held.
    ...camps.homes.map((h) => `(require-all (vnode-type DIRECTORY) (regex ${q(`^${reEscape(bare(h))}/(\\.branches/)?[^/]+$`)}))`),
  ].join(" ")})`;
}

// macOS: no folder is cloned whole in one call (clonefile(2) of a folder). Seatbelt asks about the
// folder's own name only, and only that it can be read, so a clone of a folder above anything hidden,
// wherever it is, put a readable copy of it in a temp folder: another outpost's camp/ by a clone of
// the outpost's folder, say. Which folders hold something hidden can't be known (KEY_FILES is hidden
// anywhere), so it's all of them. A clone of a file is asked about that file and still works, which
// is what cp -c, ditto and Node's fs.cp do; a tool that clones whole folders and doesn't fall back
// to copying has to be told to copy. (Asked for only where this macOS has the operation: an unknown
// one would stop every command from starting.)
const FOLDER_CLONES = "(if (defined? 'file-clone) (deny file-clone (vnode-type DIRECTORY)))";

export function sandboxProfile(plan: SandboxPlan, camps: OtherCamps = otherCamps()): string {
  const sub = (paths: string[]) => paths.map((p) => `(subpath ${q(p)})`).join(" ");
  const { held, keys, deep } = heldFolders(plan);
  const found = campsHere(plan, camps, deep);
  const whole = [...hiddenWhole(plan), ...found];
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
    // Nor through launchd. It takes a new job from nobody in here, but launchctl could still set one
    // that's there going (kickstart) or stop it. For those launchd wants an entitlement that launchctl
    // carries (and macOS kills a copy of launchctl), so a program of a command's own that asks is
    // refused by launchd. Taking a job away is the one thing it lets any program ask, which no rule here
    // stops: see the top of this file.
    '(deny process-exec* file-read* (literal "/bin/launchctl"))',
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
    // Nor what the outpost reads as settings when it starts (after the allows, so it wins).
    startFilesRule(plan),
    // Not git's config or hooks, wherever a repository is (after the allow, so it wins). Temp
    // folders are left alone: test suites make repositories there, and the camp never runs git there.
    `(deny file-write* (require-all (regex #"${GIT_RUNS}") ${TEMP_DIRS.map((t) => `(require-not (subpath ${q(t)}))`).join(" ")}))`,
    // Nor may the folders the repositories are in be moved away or removed (heldFolders).
    heldRule(held),
    // Nor a .env file's name, which is what keeps it from being read (below): only rm may remove one.
    `(deny file-write-unlink (require-all (regex #"${ENV_FILES}") ${REMOVERS.map((p) => `(require-not (process-path ${q(p)}))`).join(" ")}))`,
    // Nor the path of anything else that's hidden, nor may a folder be cloned whole, hidden files and all.
    hiddenHeldRule(plan, whole, keys, camps),
    FOLDER_CLONES,
    // Nor a linked folder's hook settings (wherever it is, temp folders included).
    hookSettingsRules(plan),
    // Nor tsx's compile cache, which the outpost runs from at its next start (tsxCaches).
    cachesRules(plan),
    // Reads: not your credentials, not .env files anywhere, and no outpost's key or the star chart's.
    `(deny file-read* ${sub(whole)} ${CLAUDE_JSON} (regex #"${ENV_FILES}") (regex #"${KEY_FILES}"))`,
    // Nor anything of another outpost's camp/ or the star chart's.
    otherCampsRule(camps, found),
    campNamesRule(plan, camps),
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

// Linux: the folders where programs keep the sockets they listen on. A read-only bind doesn't stop a
// program connecting to a socket in it, and some of what listens there starts programs for whoever
// asks, outside the sandbox: systemd (/run/user/<uid>/systemd), Docker (/run/docker.sock), tmux and
// screen (/tmp, /run/screen), an editor's own (/run/user, /tmp). Others hand out what you're signed
// in to: the ssh and gpg agents, the desktop's bus. So each is an empty folder of the command's own,
// gone when it ends: /run, both temp folders, and the one XDG_RUNTIME_DIR names if that's elsewhere.
function socketFolders(env: NodeJS.ProcessEnv = process.env): string[] {
  const runtime = env.XDG_RUNTIME_DIR && isAbsolute(env.XDG_RUNTIME_DIR) ? [env.XDG_RUNTIME_DIR] : [];
  const real = ["/run", "/var/run", "/tmp", "/var/tmp", ...runtime].map(realPath)
    .filter((p): p is string => !!p && isDir(p) && !within(realPath(HOME) ?? HOME, p));
  return [...new Set(real)].filter((p) => !real.some((o) => o !== p && within(p, o)));
}
// The rest of the sockets on this machine, wherever they are (under your home folder, say: git's
// credential cache, a Docker that runs as you): the ones a program has open now, as the system lists
// them. Abstract ones (no path) are cut off by --unshare-net. One that a program made by a path
// relative to its own folder is listed as that, which doesn't say where it is, so it isn't covered;
// nor is one made outside socketFolders after the command started.
export function socketsIn(list: string): string[] {
  return [...new Set(list.split("\n").map((l) => /^\S+: (?:\S+ +){5}\d+ (\/.*)$/.exec(l)?.[1]).filter((p): p is string => !!p))];
}
const openSockets = () => { try { return socketsIn(readFileSync("/proc/net/unix", "utf8")); } catch { return []; } };
// Of those, the ones that only answer which accounts the machine has, for one whose own account isn't in
// /etc/passwd (a directory's, a systemd-homed one, NixOS's): without them whoami, ssh and node's
// os.userInfo() fail there. They stay as they are, or are put back where their folder is covered. Not
// winbind's, which signs you in as well as naming you.
export const NAME_SOCKETS = ["/var/lib/sss/pipes/nss", "/run/nscd/socket", "/run/systemd/userdb/io.systemd.Multiplexer"];
// What tells a program where such a socket is. The sockets are out of reach whatever these say: without
// them a program says there's no agent, no Docker, rather than failing on an address.
const SOCKET_ENV = ["SSH_AUTH_SOCK", "SSH_AGENT_PID", "GPG_AGENT_INFO", "DOCKER_HOST", "CONTAINER_HOST", "TMUX", "TMUX_PANE", "STY",
  "DBUS_SESSION_BUS_ADDRESS", "DBUS_SYSTEM_BUS_ADDRESS", "XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "VSCODE_IPC_HOOK_CLI"];
// Programs that PATH finds in a folder that's covered, put back: NixOS's are all in
// /run/current-system/sw/bin, and fnm's node is in /run/user/<uid>/fnm_multishells/<id>/bin. The first
// link on the way there is made again as it is; with none, the folder itself is bound, read-only.
function programsUnder(covers: string[], path: string): [at: string, args: string[]][] {
  const out = new Map<string, string[]>();
  for (const dir of path.split(":")) {
    const cover = isAbsolute(dir) ? covers.find((c) => dir !== c && within(dir, c)) : undefined;
    if (!cover || !existsSync(dir)) continue;
    let at = cover;
    for (const part of dir.slice(cover.length).split("/").filter(Boolean)) {
      at = join(at, part);
      let to = "";
      try { to = readlinkSync(at); } catch { continue; } // (not a link)
      out.set(at, ["--symlink", to, at]);
      break;
    }
    if (!out.has(at)) out.set(at, ["--ro-bind", at, at]);
  }
  return [...out];
}

// What a folder in a covered one needs of those above it, up to the cover: the repository or workspace it's
// part of (its .git or package list, the settings its files extend) and the packages installed above it
// (node_modules, a Python .venv), which programs look for there. Put back read-only with it; the rest of the covered folder stays unseen.
const WORKSPACE = [".git", "package.json", "pnpm-workspace.yaml", "Cargo.toml", "go.work", "pyproject.toml"];
function neededAbove(p: string, covers: string[]): string[] {
  const cover = covers.find((c) => p !== c && within(p, c));
  const out: string[] = [];
  if (cover) for (let dir = dirname(p); dir !== cover; dir = dirname(dir)) out.push(...(WORKSPACE.some((name) => existsSync(join(dir, name))) ? [dir] : []), ...["node_modules", ".venv"].map((name) => join(dir, name)).filter(isDir));
  return out;
}

// Linux: everything read-only, then the folders that hold sockets covered (socketFolders), the
// writable folders and the sandbox's own temp folder (sandboxTemp, which outlives the command, as
// /tmp in here doesn't) bound back writable, the read-only ones inside them bound read-only again,
// and what mustn't be read covered over.
// --unshare-net: no network but its own localhost. --die-with-parent: Stop ends it.
// `on`: the machine's open sockets, PATH, name sockets, covered folders and their size, named only by tests.
//
// A covered folder is kept in memory, which the watch on a command's memory (memlimit.service.ts) doesn't
// count, and could grow to half the machine's each. So each has a size, a quarter of what a command may
// hold: a build that fills /tmp is told the disk is full. Only where this bubblewrap can (an older one has no --size).
let bwrapSizes: boolean | undefined;
function tmpBytes(): number | undefined {
  if (!bwrapPath) return undefined;
  try { bwrapSizes ??= /--size\b/.test(execFileSync(bwrapPath, ["--help"], { encoding: "utf8", timeout: 5000 })); } catch { bwrapSizes = false; }
  return bwrapSizes ? Math.floor((memoryLimit() ?? totalmem()) / 4) : undefined;
}
export function bwrapArgs(plan: SandboxPlan, command: string, camps: OtherCamps = otherCamps(), on: { sockets?: string[]; path?: string; names?: string[]; covers?: string[]; tmpBytes?: number } = { tmpBytes: tmpBytes() }): string[] {
  const args = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-net", "--unshare-pid", "--die-with-parent", "--new-session"];
  const covers = on.covers ?? socketFolders();
  const names = (on.names ?? NAME_SOCKETS).map(realPath).filter((p) => p !== undefined);
  const temp = sandboxTemp();
  const writable = plan.writable.filter((p) => existsSync(p));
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
  // A folder the command only reads, when it's in one that's covered: put back, read-only.
  const read = [...(plan.readable ?? []), ...(plan.envRoots ?? [])].filter((p) => existsSync(p));
  for (const p of [...read, ...[...read, ...writable].flatMap((r) => neededAbove(r, covers))]) if (covers.some((c) => p !== c && within(p, c)) && nearest(writable, p) < 0) bind(p, true);
  // Git's config, hooks, submodule repositories and what points at them, in each repository found
  // in the writable folders (bubblewrap can only cover what is already there,
  // so a repository made inside the sandbox isn't covered until the next command). Each .git, a
  // worktree's or submodule's .git file, each worktree's folder under .git/worktrees and the
  // folders between it and the writable folder are made mount points of their own, which can't
  // be renamed or removed (EBUSY): so .git can't be moved aside, written and put back, nor the
  // folder holding it swapped for one with a .git of its own. Their files are as writable as
  // before (commits, branches, stashes, gc); config and the rest are bound read-only.
  const pinDown = (root: string, to: string) => { for (let p = to; p !== root && within(p, root); p = dirname(p)) bind(p); };
  const deep: string[] = []; // the camps in the same walk, for campsHere
  for (const root of [...plan.writable, ...again]) {
    const { dirs, files } = gitIn(root, deep);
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
  // The outpost's start files: one that's there is bound read-only, so it can't be written, nor
  // renamed or removed (a mount point: EBUSY). One that isn't is held by an empty file bound over
  // with /dev/null: bubblewrap makes that file (it stays, empty, which the start reads as nothing)
  // so no command can make one there. Only where the plan would have let it be written: in a
  // read-only folder there's nothing to keep, and bubblewrap couldn't make the file there.
  const missing: string[] = [];
  for (const p of plan.startFiles ?? []) {
    if (!writableAt(dirname(p)) || !isDir(dirname(p))) continue;
    let st: ReturnType<typeof lstatSync> | null = null;
    try { st = lstatSync(p); } catch { /* not there */ }
    if (!st) missing.push(p);
    else if (!st.isSymbolicLink()) bind(p, true); // (a link can't be bound over: where it leads is what's read, and covered if it's a .env)
  }
  // tsx's compile caches (tsxCaches): each bound read-only over itself (made first if it isn't
  // there, so it can be), and the folders between it and the writable folder it's in made mount
  // points, so neither it nor they can be moved aside, changed and put back. One that's a link
  // isn't covered: bubblewrap would bind where it leads.
  for (const c of plan.caches ?? tsxCaches()) {
    const root = writable.filter((w) => w !== c && within(c, w)).sort((a, b) => b.length - a.length)[0];
    if (!root || !writableAt(c)) continue;
    try { mkdirSync(c, { recursive: true }); } catch { continue; }
    if (!isDir(c)) continue;
    pinDown(root, dirname(c));
    bind(c, true);
  }
  // Outer folders first: a bind shows the folder as it is on disk, so it would cover any made inside it before.
  // (A covered folder comes before a bind of the same one, which is then the plan's own choice.)
  const depth = (p: string) => p.split("/").filter(Boolean).length;
  const shown = [...binds.keys(), temp];
  const programs = programsUnder(covers, on.path ?? process.env.PATH ?? "").filter(([at]) => !shown.some((p) => within(at, p) || within(p, at)));
  const mounts: [at: string, args: string[]][] = [
    ...covers.map((c): [string, string[]] => [c, [...(on.tmpBytes ? ["--size", String(on.tmpBytes)] : []), "--tmpfs", c]]),
    ...names.filter((p) => covers.some((c) => within(p, c)) && existsSync(p)).map((p): [string, string[]] => [p, ["--ro-bind", p, p]]),
    ...programs,
    ...(binds.has(temp) ? [] : [[temp, ["--bind", temp, temp]] as [string, string[]]]),
    ...[...binds].map(([p, rw]): [string, string[]] => [p, [rw ? "--bind" : "--ro-bind", p, p]]),
  ];
  for (const [, mount] of mounts.sort(([a], [b]) => depth(a) - depth(b))) args.push(...mount);
  for (const p of missing) args.push("--ro-bind", "/dev/null", p);
  // Each by its real path, once: bubblewrap can't mount over a path that goes through a link
  // (~/Outposts kept on another disk and linked from home) and won't start at all then. Covering
  // where the link leads hides it by either name.
  const hidden = new Set<string>();
  const hide = (named: string) => {
    const p = realPath(named);
    if (!p || !existsSync(p) || hidden.has(p)) return;
    hidden.add(p);
    if (statSync(p).isDirectory()) args.push("--tmpfs", p);
    else args.push("--ro-bind", "/dev/null", p);
  };
  // Sockets first: some are in the folders below, which are covered whole after them.
  const reachable = (p: string) => nearest(covers, p) <= nearest([...shown, ...programs.map(([at]) => at)], p);
  for (const p of (on.sockets ?? openSockets()).map(realPath)) if (p && !names.includes(p) && (nearest(covers, p) < 0 || reachable(p))) hide(p);
  for (const p of [...privateHome(), ...plan.unreadable, ...busSockets(), ...otherCampPaths(camps), ...campsHere(plan, camps, deep)]) hide(p);
  for (const root of plan.envRoots ?? plan.writable) for (const env of envFilesIn(root)) hide(env);
  for (const env of namedIn(camps.own, ENV_NAME, 0)) hide(env); // this outpost's own (its model keys), wherever the command runs
  return [...args, ...SOCKET_ENV.flatMap((name) => ["--unsetenv", name]), "--setenv", "TMPDIR", temp, "/bin/sh", "-c", command];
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
// At most 500 matches. camps: a list to add the folders to that are called camp, or like a copy of one,
// and have something of an outpost's in them (looksLikeCamp), 500 at most as well; the walk goes on for
// them when it has all the matches it may return.
function namedIn(root: string, want: RegExp, depth: number, maxDirs = 10_000, camps?: string[]): string[] {
  const out: string[] = [];
  const queue: [dir: string, d: number][] = [[root, 0]];
  let head = 0;
  let dirs = 0;
  while (head < queue.length && dirs < maxDirs && (camps || out.length < 500)) {
    const [dir, d] = queue[head++];
    dirs++;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    if (camps && camps.length < 500 && (looksLikeCamp(dir) || (campName(basename(dir)) && hasKey(dir)))) camps.push(dir);
    for (const e of entries) {
      if (want.test(e.name)) {
        if (out.length < 500) out.push(join(dir, e.name));
        else if (!camps) break;
        continue;
      }
      if (d < depth && !WALK_SKIP.has(e.name) && isSubdir(dir, e)) queue.push([join(dir, e.name), d + 1]);
    }
  }
  return out;
}
const KEY_FILE = new RegExp(`^${KEY_NAME}`);
const hasKey = (camp: string) => { try { return readdirSync(camp).some((name) => KEY_FILE.test(name)); } catch { return false; } };
const envFilesIn = (root: string) => namedIn(root, ENV_NAME, 4);
// The repositories in `root`: their .git folders (`root` itself, when it is one: a worktree's common
// folder), and the .git files of worktrees and submodules, which say where theirs is.
function gitIn(root: string, camps?: string[]): { dirs: string[]; files: string[] } {
  const found = namedIn(root, /^\.git$/, Infinity, undefined, camps);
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
// A background process can run for hours, so its folders are looked at while it runs as well
// (watchGitLook), not only when it ends. And an outpost killed mid-command never gets to look after
// it: the look before is kept on disk while the command runs (camp/sandbox-looks/), and the next
// start looks for what such a command left (sweepGitLooks, from server.ts).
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
const moveAside = (planted: string[]): MovedAside[] => planted.map((from) => {
  const to = asideName(from);
  try { renameSync(from, to); return { from, to }; } catch { return { from, to: null }; }
});

// A look taken before a command: now() moves aside what it has made so far and keeps looking (a
// background process, while it runs); end() does the same once more, when it has ended, and lets
// go of the look. Each entry is said once: one that couldn't be moved isn't said again.
export type GitLook = { now: () => MovedAside[]; end: () => MovedAside[] };

// Before a command runs in `plan`'s sandbox (Linux), a look at what is there. Elsewhere (macOS
// refuses them outright) and for a plan with nothing writable, nothing. keep: false for a look
// that isn't kept on disk for the next start (tests that run outside a throwaway outpost).
export function gitLook(plan: SandboxPlan, kind: SandboxKind | null = sandboxKind(), o: { keep?: boolean } = {}): GitLook | null {
  if (kind !== "bwrap") return null;
  const roots = [...plan.writable, ...(plan.writableAgain ?? [])].filter((p) => existsSync(p));
  if (!roots.length) return null;
  const skip = (plan.readOnly ?? []).filter((r) => !(plan.writableAgain ?? []).some((a) => within(a, r)));
  const before = gitMarks(roots, { skip });
  const kept = o.keep === false ? undefined : keepLook({ roots, skip, before });
  const said = new Set<string>();
  let ended = false;
  const look = () => {
    const moved = moveAside(plantedGit(before, gitMarks(roots, { skip })).filter((p) => !said.has(p)));
    for (const m of moved) if (!m.to) said.add(m.from); // (one that was moved is gone; one that wasn't would be found again)
    return moved;
  };
  return {
    now: () => (ended ? [] : look()),
    end: () => {
      if (ended) return [];
      ended = true;
      try { return look(); } finally { if (kept) forgetLook(kept); }
    },
  };
}

// ---------- Linux: looking while a background process runs ----------
// Every GIT_WATCH_MS, or a hundred times as long as the last look took if that's longer: the
// look is bounded (GIT_LOOK_DIRS folders), and this keeps it under 1% of the camp's time for each
// background process however big the folder is (a whole look of the code's own checkout, about
// 5,000 folders, takes about 0.2 s: every 30 s then).
export const GIT_WATCH_MS = 30_000;
// onMoved: what was moved aside at each look that found something. Returns what stops it.
export function watchGitLook(look: GitLook, onMoved: (moved: MovedAside[]) => void, every = GIT_WATCH_MS): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    const t0 = performance.now();
    let moved: MovedAside[] = [];
    try { moved = look.now(); } catch { /* looked at again next time */ }
    const took = performance.now() - t0;
    if (moved.length) { try { onMoved(moved); } catch { /* said or not, it's moved */ } }
    if (!stopped) { timer = setTimeout(tick, Math.max(every, took * 100)); timer.unref(); }
  };
  timer = setTimeout(tick, every);
  timer.unref();
  return () => { stopped = true; clearTimeout(timer); };
}

// ---------- Linux: what an outpost killed mid-command left ----------
// Each look is kept in camp/sandbox-looks/<pid>-<time>-<n>.json while its command runs (who kept it,
// its folders and the look before), and goes when it ends. While any is kept, this process touches
// them every GIT_WATCH_MS, so a file's time says when the outpost was last up. camp/ is read-only to
// every sandboxed command, so none can change what's kept.
export const GIT_LOOKS_DIR = campDir("sandbox-looks");
type KeptLook = { owner: { pid: number; start: string | null }; roots: string[]; skip: string[]; before: GitMarks };
const keptLooks = new Set<string>();
let ownStart: string | null | undefined;
let keptSeq = 0;
let heartbeat: NodeJS.Timeout | undefined;
export function touchGitLooks(at: Date = new Date()): void {
  for (const path of keptLooks) { try { utimesSync(path, at, at); } catch { /* gone: the next start finds nothing */ } }
}
function keepLook(look: Omit<KeptLook, "owner">): string | undefined {
  ownStart ??= processStart(process.pid);
  const path = outpostPath(GIT_LOOKS_DIR, `${process.pid}-${Date.now().toString(36)}-${keptSeq++}.json`);
  try { writeAtomic(path, JSON.stringify({ owner: { pid: process.pid, start: ownStart }, ...look } satisfies KeptLook)); } catch { return undefined; } // (a read-only camp: no look at the next start, no worse)
  keptLooks.add(path);
  if (!heartbeat) { heartbeat = setInterval(() => touchGitLooks(), GIT_WATCH_MS); heartbeat.unref(); }
  return path;
}
function forgetLook(path: string): void {
  keptLooks.delete(path);
  try { rmSync(path, { force: true }); } catch { /* the next start looks, and finds nothing new */ }
  if (!keptLooks.size && heartbeat) { clearInterval(heartbeat); heartbeat = undefined; }
}
const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

// At the start, the looks a process that's gone kept: what each command made since its look before
// is moved aside, as it would have been when the command ended. Only what was made while that
// outpost was up (by the file's time, give or take a beat): nothing of the camp's runs once it's
// gone (bubblewrap's --die-with-parent), so a repository made since, by you or anything else, is
// left alone. Run once the leftover commands are stopped (sweepOrphans, sweepForeground). A look
// whose owner is still running (a terminal camp on the same folder) is that one's own.
export function sweepGitLooks(): MovedAside[] {
  const dir = outpostPath(GIT_LOOKS_DIR);
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const moved: MovedAside[] = [];
  for (const name of names) {
    const path = join(dir, name);
    if (keptLooks.has(path)) continue;
    if (!name.endsWith(".json")) {
      // Half written by a process killed mid-write (atomic.ts's tmp names): gone once it's old.
      try { if (Date.now() - statSync(path).mtimeMs > 60_000) rmSync(path, { force: true }); } catch { /* gone meanwhile */ }
      continue;
    }
    let kept: Partial<KeptLook> | null = null, upTo = 0;
    try { kept = JSON.parse(readFileSync(path, "utf8")); upTo = statSync(path).mtimeMs + 2 * GIT_WATCH_MS; } catch { /* torn: nothing to go on */ }
    const owner = kept?.owner;
    if (owner && typeof owner.pid === "number" && pidAlive(owner.pid) && (!owner.start || processStart(owner.pid) === owner.start)) continue;
    const before = kept?.before;
    if (kept && Array.isArray(kept.roots) && before && Array.isArray(before.marks) && Array.isArray(before.seen)) {
      const roots = kept.roots.filter((r) => typeof r === "string" && existsSync(r));
      const skip = Array.isArray(kept.skip) ? kept.skip.filter((r) => typeof r === "string") : [];
      const made = (p: string) => { try { return lstatSync(p).ctimeMs <= upTo; } catch { return false; } };
      if (roots.length) moved.push(...moveAside(plantedGit({ marks: before.marks, seen: before.seen, whole: !!before.whole }, gitMarks(roots, { skip })).filter(made)));
    }
    try { rmSync(path, { force: true }); } catch { /* read again next time, and found gone */ }
  }
  return moved;
}

// What the start says of them, on the terminal.
export function movedAsideAtStart(moved: MovedAside[]): string {
  const done = moved.filter((m) => m.to).map((m) => `${m.from} → ${basename(m.to!)}`);
  const stuck = moved.filter((m) => !m.to).map((m) => m.from);
  return `Moved aside what a sandboxed command made where git looks before the last run of this outpost went down, which a git run there would have read: ` +
    [done.join(", "), stuck.length ? `couldn't move ${stuck.join(", ")}` : ""].filter(Boolean).join("; ") + ".";
}

// For tests: let go of the looks this process keeps, without looking.
export function resetGitLooksForTests(): void {
  for (const path of [...keptLooks]) forgetLook(path);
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
  // Its own temp folder (sandboxTemp), as TMPDIR: env execs the shell, so it's the same process.
  return { file: SANDBOX_EXEC, args: ["-p", sandboxProfile(plan, camps), "/usr/bin/env", `TMPDIR=${sandboxTemp()}`, "/bin/sh", "-c", command] };
}
