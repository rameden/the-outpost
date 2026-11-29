// Which GitHub account this outpost works as, and choosing among the ones the GitHub CLI (gh) is
// signed in to, from a button in mission control.
//
// gh has one active account for the whole machine, and `gh auth switch` changes it for everything
// on it: your terminal, and every other outpost that's running. So an outpost never switches it.
// It remembers a login of its own (camp/settings.json, with its other settings), and every gh the
// camp starts, and every push, runs as that login: gh hands over that login's token
// (`gh auth token --user <login>`) and it's given to that one child process as GH_TOKEN.
// The token is never kept: not in a file, a log, the event stream or a tool's result, and not in
// the camp's own environment, so a command the crew runs never sees it (see childEnv in
// sandbox.ts, which leaves every *_TOKEN out besides).
//
// The crew's own shell goes by the same login without holding the token either: a `gh` of the
// camp's is first on its PATH (src/shims/gh) and fetches the token for each gh it starts, and git
// in that shell asks that same file for github.com's sign-in. See githubShellEnv below.
//
// An outpost that has never chosen goes by whatever account gh has active, as it always did.
// If the login it chose is no longer signed in, nothing falls back to another account: gh calls,
// pushes and pull requests are refused, and say why.
//
// Only you choose it (from the page, which needs this launch's key). No agent has a tool for it.

import { execFile } from "node:child_process";
import { accessSync, chmodSync, constants } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { githubLogin, setGithubLogin } from "./settings.js";

const HOST = "github.com";
const TIMEOUT_MS = 15_000;

export type GithubAccount = { login: string; active: boolean; ok: boolean };
// accounts: the ones gh is signed in to; `active` is gh's own active one (what your terminal uses).
// login: the one this outpost works as. pinned: this outpost chose it (otherwise it's gh's active
// one). signedOut: it chose one that gh is no longer signed in to, so nothing goes to GitHub.
export type GithubStatus =
  | { available: true; accounts: GithubAccount[]; login: string | null; pinned: boolean; signedOut: boolean }
  | { available: false; reason: string };

// ---------- Running gh ----------
// Every place the camp runs the GitHub CLI goes through here: the same program (CAMP_GH points at
// another gh; the tests use a stand-in), the same environment (it never stops to ask, pages
// nothing, and prints no colour codes), and the same account: this outpost's.
const ghPath = () => process.env.CAMP_GH || "gh";
const plainEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_PAGER: "cat", PAGER: "cat", GIT_TERMINAL_PROMPT: "0" });
export type GhOptions = { cwd?: string; timeout?: number; maxBuffer?: number; signal?: AbortSignal; input?: string };
function start(args: string[], o: GhOptions, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((done, fail) => {
    const child = execFile(ghPath(), args, { cwd: o.cwd, timeout: o.timeout ?? 60_000, maxBuffer: o.maxBuffer ?? 8 * 1024 * 1024, signal: o.signal, encoding: "utf8", env },
      (err, stdout, stderr) => (err ? fail(Object.assign(err, { stdout, stderr })) : done(stdout)));
    child.stdin?.on("error", () => { /* it exited before reading: the callback reports why */ });
    child.stdin?.end(o.input ?? "");
  });
}
// What gh printed, run as this outpost's account. A failure is the error as node gives it (code
// "ENOENT" when gh isn't installed), with stdout and stderr on it: each caller says what that
// means where it's shown. When the outpost's account is signed out, gh isn't started at all.
export async function gh(args: string[], o: GhOptions = {}): Promise<string> {
  return start(args, o, (await asAccount(o.signal)).env);
}

// ---------- As this outpost's account ----------
const same = (a: string, b: string | null | undefined) => !!b && a.toLowerCase() === b.toLowerCase();
const signedOutWords = (login: string, so = "so nothing was sent to GitHub") =>
  `${login} is this outpost's GitHub account, but gh is no longer signed in to it, ${so}. Sign in again with \`gh auth login\`, or choose another account in the status menu.`;

// The login's token, from gh's own store (your keychain), for one child process. It goes to the
// caller and nowhere else; what gh printed never goes into an error.
async function tokenFor(login: string, signal?: AbortSignal): Promise<string> {
  let token = "";
  try { token = (await start(["auth", "token", "--hostname", HOST, "--user", login], { timeout: TIMEOUT_MS, signal }, plainEnv())).trim(); }
  catch (e: any) {
    if (e && typeof e === "object") e.stdout = ""; // whatever it had printed by then goes no further
    if (e?.code === "ENOENT" || signal?.aborted) throw e; // gh isn't installed, or the run was stopped: the caller says which
    const why = String(e?.stderr ?? "").trim().split("\n")[0] ?? "";
    if (why && !/no oauth token/i.test(why)) throw new Error(`gh couldn't hand over ${login}'s sign-in (${why.slice(0, 200)}), so nothing was sent to GitHub.`);
  }
  if (!token) throw new Error(signedOutWords(login));
  return token;
}

// The environment for one child process: the camp's own, and when this outpost has chosen an
// account, that account's token. (gh reads GH_TOKEN before GITHUB_TOKEN; the other is taken out
// so nothing the child starts goes by a different account's.)
async function asAccount(signal?: AbortSignal): Promise<{ env: NodeJS.ProcessEnv; login: string | null }> {
  const env = plainEnv();
  const login = githubLogin();
  if (!login) return { env, login }; // never chosen here: whatever gh has active, as it always was
  env.GH_TOKEN = await tokenFor(login, signal);
  delete env.GITHUB_TOKEN;
  return { env, login };
}
export const githubEnv = async (signal?: AbortSignal): Promise<NodeJS.ProcessEnv> => (await asAccount(signal)).env;

// The same for a git command that talks to GitHub (a push). Git doesn't read GH_TOKEN, so for
// that one command github.com's credentials come from gh, which answers with the token it was
// given (`gh auth git-credential`: what `gh auth setup-git` sets up, here for one process), and a
// remote written for ssh (git@github.com:owner/name) goes over https instead, because an ssh key
// is an account of its own that the outpost has no say in. These are settings for the one process
// (GIT_CONFIG_*, which win over the repository's config and yours): no config file is touched,
// and the token is never part of an address. An outpost that never chose gets none of it.
export async function githubGitEnv(signal?: AbortSignal): Promise<NodeJS.ProcessEnv> {
  const { env, login } = await asAccount(signal);
  if (!login) return env;
  return gitAsksGh(env, ghPath());
}
// Those settings, added to `env`: github.com's sign-in comes from `program auth git-credential`.
function gitAsksGh(env: NodeJS.ProcessEnv, program: string): NodeJS.ProcessEnv {
  const quoted = `'${program.replace(/'/g, `'\\''`)}'`;
  const pairs: [string, string][] = [
    [`credential.https://${HOST}.helper`, ""], // forget the helpers set up elsewhere (yours may answer as another account)
    [`credential.https://${HOST}.helper`, `!${quoted} auth git-credential`],
    [`url.https://${HOST}/.insteadOf`, `git@${HOST}:`],
    [`url.https://${HOST}/.insteadOf`, `ssh://git@${HOST}/`],
  ];
  let n = Number(env.GIT_CONFIG_COUNT) || 0; // after any you set yourself
  for (const [key, value] of pairs) { env[`GIT_CONFIG_KEY_${n}`] = key; env[`GIT_CONFIG_VALUE_${n}`] = value; n++; }
  env.GIT_CONFIG_COUNT = String(n);
  return env;
}

// ---------- In the crew's own shell ----------
// A command the crew runs (the bash tool, a job's script, a check, a setup command: everything
// that goes through runShell in tools.ts) starts gh and git itself, so the camp can't hand the
// token to one child process as it does above. It mustn't put it in the shell's environment
// either: any command there, and so any tool result, could print it.
//
// So the shell gets no token. It gets a folder first on its PATH holding the camp's own `gh`
// (src/shims/gh), and the login in OUTPOST_GITHUB_LOGIN. That gh asks the real one for the login's
// token each time it's run and becomes the real gh with it, for that one process. git gets the
// same settings as a push of the camp's own, with that file as github.com's credential helper.
// It refuses `gh auth token` and `gh auth status --show-token` (they'd print the token) and
// `gh auth switch` (it changes the machine's account), and when the login is signed out it says
// so and stops git there too, so nothing goes out as another account.
//
// This is for the ordinary case: gh and git run as the outpost's account, and nothing prints the
// token by accident. It isn't a wall. A command that calls the real gh by its full path can still
// ask it for any signed-in account's token, as it could before any of this; only the sandbox,
// where gh can't read its sign-ins at all, stops that.
//
// An outpost that never chose gets `env` back untouched. So does Windows, where the crew's shell
// has no /bin/sh to run the file with: there it goes by gh's active account, as before.
const SHELL_GH = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "src", "shims", "gh"); // the same file from src/ and from dist/
let shellGhChecked = false;
function shellGh(): string {
  if (shellGhChecked) return SHELL_GH;
  try { accessSync(SHELL_GH, constants.X_OK); }
  catch {
    // Copied without its mode (a zip, some file shares): the shell would walk past it to the real gh.
    try { chmodSync(SHELL_GH, 0o755); accessSync(SHELL_GH, constants.X_OK); }
    catch { throw new Error(`this outpost works as a GitHub account of its own, and the file that makes gh and git here use it (${SHELL_GH}) is missing or can't be run. Without it they'd go out as the machine's account instead.`); }
  }
  shellGhChecked = true;
  return SHELL_GH;
}
export function githubShellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const login = githubLogin();
  if (!login || process.platform === "win32") return env;
  const program = shellGh();
  const path = env.PATH || "/usr/local/bin:/usr/bin:/bin";
  return gitAsksGh({ ...env, OUTPOST_GITHUB_LOGIN: login, PATH: `${dirname(program)}${delimiter}${path}` }, program);
}

// A check on a pull request, as gh or GitHub's API describes it: did it fail, and is it still going?
const checkResult = (c: any) => String(c?.conclusion || c?.state || c?.status || "");
export const checkFailed = (c: any) => /FAIL|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED/i.test(checkResult(c));
export const checkPending = (c: any) => /PENDING|QUEUED|IN_PROGRESS|EXPECTED|WAITING/i.test(checkResult(c));

// ---------- Which account ----------
// gh's own account commands: which accounts it's signed in to. Never run as the outpost's
// account, since they're how that account is found.
async function ghAuth(args: string[]): Promise<string> {
  try { return await start(args, { timeout: TIMEOUT_MS }, plainEnv()); }
  catch (e: any) {
    if (e?.code === "ENOENT") throw new Error("The GitHub CLI (gh) isn't installed.");
    // `gh auth status` exits 1 when an account's token has a problem, but still prints its JSON.
    if (!String(e?.stdout ?? "").trim()) throw new Error(String(e?.stderr || e?.message).trim());
    return e.stdout;
  }
}

export async function githubStatus(): Promise<GithubStatus> {
  const pinned = githubLogin();
  try {
    const out = JSON.parse(await ghAuth(["auth", "status", "--json", "hosts", "--hostname", HOST]));
    const list: any[] = out?.hosts?.[HOST] ?? [];
    const accounts = list
      .filter((a) => typeof a?.login === "string" && a.login)
      .map((a) => ({ login: String(a.login), active: a.active === true, ok: a.state === "success" }));
    // Signed in to nothing: nothing to show, unless this outpost chose an account. Then it's said.
    if (!accounts.length && !pinned) return { available: false, reason: "gh isn't signed in to github.com. Run `gh auth login`." };
    const mine = pinned ? accounts.find((a) => same(a.login, pinned)) : accounts.find((a) => a.active);
    return { available: true, accounts, login: mine?.login ?? pinned, pinned: !!pinned, signedOut: !!pinned && !mine };
  } catch (e: any) {
    return { available: false, reason: e.message };
  }
}

// Who this outpost's pushes and pull requests go out as, for the page to say before you press the
// button. problem: why they'd be refused. Null when gh isn't there to ask.
export type GithubIdentity = { login: string; problem?: string };
export async function githubIdentity(): Promise<GithubIdentity | null> {
  const st = await githubStatus();
  if (!st.available || !st.login) return null;
  return { login: st.login, ...(st.signedOut ? { problem: signedOutWords(st.login, "so nothing can be pushed or opened as it") } : {}) };
}

// Choose the account this outpost works as: `login`, or with no name, the other one (when gh is
// signed in to two). It changes this outpost's setting and nothing else: gh's active account,
// which your terminal and every other outpost go by, stays as it is.
export async function switchGithub(login?: string): Promise<GithubStatus> {
  const now = await githubStatus();
  if (!now.available) throw new Error(now.reason);
  const others = now.accounts.filter((a) => !same(a.login, now.login));
  const target = login ? now.accounts.find((a) => same(a.login, login)) : others.length === 1 ? others[0] : undefined;
  if (!target) {
    if (!login) throw new Error("Say which account to switch to.");
    throw new Error(now.accounts.length
      ? `${login} isn't one of the accounts gh is signed in to (${now.accounts.map((a) => a.login).join(", ")}). Add it with \`gh auth login\`.`
      : `gh isn't signed in to any account. Add ${login} with \`gh auth login\`.`);
  }
  await tokenFor(target.login); // gh has to be able to hand its sign-in over, or the first push would be refused
  setGithubLogin(target.login);
  return githubStatus();
}
