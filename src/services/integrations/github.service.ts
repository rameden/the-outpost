// Which GitHub account this outpost works as, and choosing among the ones the GitHub CLI (gh) is
// signed in to, from a button in mission control.
//
// gh has one active account for the whole machine, and `gh auth switch` changes it for everything
// on it: your terminal, and every other outpost that's running. So an outpost never switches it.
// It remembers a login of its own (camp/settings.json, with its other settings), and every gh the
// camp starts, and every push, runs as that login: gh hands over that login's token
// (`gh auth token --user <login>`) and it's given to that one child process as GH_TOKEN.
// The token is never kept: not in a file, a log, the event stream or a tool's result, and not in
// the camp's own environment.
//
// A command the crew runs outside the sandbox works as that account too (githubCrewEnv). It could
// ask gh for any account's token by itself, so being handed this one's lets it at nothing new. A
// sandboxed command can't (the keychain and gh's own folder are hidden from it), and a run nobody
// watches is sandboxed and reads other people's words, so there it isn't given one, unless you let
// GH_TOKEN through with CAMP_SHELL_ENV_ALLOW. Nor is a command that only the approval reviewer cleared,
// with the same exception. Connectors, language servers, a folder's checks and
// hooks, and a job's script never are: they get childEnv (sandbox.service.ts) and no more.
//
// An outpost that has never chosen goes by whatever account gh has active, as it always did.
// If the login it chose is no longer signed in, nothing falls back to another account: gh calls,
// pushes and pull requests are refused, and say why.
//
// Only you choose it (from the page, which needs this launch's key). No agent has a tool for it.

import { execFile } from "node:child_process";
import { githubLogin, setGithubLogin } from "../outposts/settings.service.js";
import { gitSafe } from "../../utils/gitsafe.js";
import { registerSecret } from "../../utils/redact.js";

const HOST = "github.com";
const TIMEOUT_MS = 15_000;

export type GithubAccount = { login: string; active: boolean; ok: boolean };
// accounts: the ones gh is signed in to; `active` is gh's own active one (what your terminal uses).
// login: the one this outpost works as. pinned: this outpost chose it (otherwise it's gh's active
// one). signedOut: it chose one that gh is no longer signed in to, so nothing goes to GitHub.
export type GithubStatus =
  | { available: true; accounts: GithubAccount[]; login: string | null; pinned: boolean; signedOut: boolean }
  | { available: false; reason: string };

// ---------- Who counts as one of the repository's own ----------
// Whoever owns the repository, its organisation's members, and the collaborators given access to it,
// by the authorAssociation GitHub gives with a comment, a review or an issue. A contributor, a
// first-timer or anyone else isn't, and nor is anyone GitHub didn't say it of. It's the one rule for
// whose words may start work with nobody watching (triggers.service.ts) and whose comments are
// studied for a project's rules (prstudy.service.ts).
const REVIEWERS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
export const isReviewer = (association: unknown): boolean => REVIEWERS.has(String(association ?? "").toUpperCase());

// ---------- Running gh ----------
// Every place the camp runs the GitHub CLI goes through here: the same program (CAMP_GH points at
// another gh; the tests use a stand-in), the same environment (it never stops to ask, pages
// nothing, and prints no colour codes), and the same account: this outpost's.
const ghPath = () => process.env.CAMP_GH || "gh";
const plainEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_PAGER: "cat", PAGER: "cat", GIT_TERMINAL_PROMPT: "0" });
export type GhOptions = { cwd?: string; timeout?: number; maxBuffer?: number; signal?: AbortSignal; input?: string };
function start(args: string[], o: GhOptions, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((done, fail) => {
    // gh runs git itself in the folder it's given: nothing that folder's own git config names
    // to run by itself runs there either (utils/gitsafe.ts).
    const child = execFile(ghPath(), args, { cwd: o.cwd, timeout: o.timeout ?? 60_000, maxBuffer: o.maxBuffer ?? 8 * 1024 * 1024, signal: o.signal, encoding: "utf8", env: gitSafe(env, [], { network: true }) },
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
// caller and nowhere else; what gh printed never goes into an error. The redactor is told of it, so
// every record that goes through redact has it masked, whatever a token looks like by then.
export const TOKEN_KIND = "github-token";
async function tokenFor(login: string, signal?: AbortSignal, so = "so nothing was sent to GitHub"): Promise<string> {
  let token = "";
  try { token = (await start(["auth", "token", "--hostname", HOST, "--user", login], { timeout: TIMEOUT_MS, signal }, plainEnv())).trim(); }
  catch (e: any) {
    if (e && typeof e === "object") e.stdout = ""; // whatever it had printed by then goes no further
    if (e?.code === "ENOENT" || signal?.aborted) throw e; // gh isn't installed, or the run was stopped: the caller says which
    const why = String(e?.stderr ?? "").trim().split("\n")[0] ?? "";
    if (why && !/no oauth token/i.test(why)) throw new Error(`gh couldn't hand over ${login}'s sign-in (${why.slice(0, 200)}), ${so}.`);
  }
  if (!token) throw new Error(signedOutWords(login, so));
  registerSecret(token, TOKEN_KIND);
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
  if (login) withGitCredentials(env);
  return env;
}

// What a shell in the terminal pane adds to its environment so the gh and git push you type there
// go as this outpost's account too: its token and the same git credentials as a push. It's your
// own shell (no agent reaches it, routes/terminal.routes.ts), so it gets only these, not the
// settings above that quiet gh and git for a process nobody watches. Empty when this outpost
// never chose (gh's active account, as your other terminals). Throws when the chosen account is
// signed out, with the words the terminal shows.
export async function githubShellEnv(): Promise<{ set: NodeJS.ProcessEnv; unset: string[] }> {
  const login = githubLogin();
  if (!login) return { set: {}, unset: [] };
  const set: NodeJS.ProcessEnv = { GH_TOKEN: await tokenFor(login), GIT_CONFIG_COUNT: process.env.GIT_CONFIG_COUNT };
  withGitCredentials(set);
  return { set, unset: ["GITHUB_TOKEN"] };
}

// What a command the crew runs gets on top of `base`, the environment it would have had: the same
// token and git credentials. null when this outpost never chose, and then nothing is added. token:
// for the caller to mask in what the command prints, since what a tool returns goes to the model,
// the feed and the journal.
// The chosen account signed out, or no gh: the command still runs, since most have nothing to do
// with GitHub, but gh and git get a token GitHub refuses, so neither goes by another account's
// sign-in instead. problem is what to tell whoever ran it, if it was gh or git that failed.
export type CrewAccount = { env: NodeJS.ProcessEnv; token?: string; problem?: string };
// cleared: the approval reviewer let this one run and nobody said yes to it, so it isn't handed the
// sign-in either. It goes the way a signed-out one does; token is still given, to mask one it fetches itself.
export async function githubCrewEnv(base: NodeJS.ProcessEnv, signal?: AbortSignal, o: { cleared?: boolean } = {}): Promise<CrewAccount | null> {
  const login = githubLogin();
  if (!login) return null;
  const so = "so gh and git commands here have no sign-in to GitHub";
  let token: string | undefined;
  let problem: string | undefined;
  try { token = await tokenFor(login, signal, so); }
  catch (e: any) { problem = e?.code === "ENOENT" ? `This outpost works on GitHub as ${login}, through the GitHub CLI (gh), which isn't installed, ${so}.` : String(e?.message ?? e); }
  if (o.cleared) problem ??= `The approval reviewer cleared this command, not the user, ${so}. If it needs GitHub, run the gh or git step as a command of its own: the user is asked about those.`;
  const env: NodeJS.ProcessEnv = { GH_TOKEN: o.cleared ? "signed-out" : token ?? "signed-out", GIT_CONFIG_COUNT: base.GIT_CONFIG_COUNT };
  withGitCredentials(env);
  return { env, token, problem };
}

function withGitCredentials(env: NodeJS.ProcessEnv): void {
  const quoted = `'${ghPath().replace(/'/g, `'\\''`)}'`;
  const pairs: [string, string][] = [
    [`credential.https://${HOST}.helper`, ""], // forget the helpers set up elsewhere (yours may answer as another account)
    [`credential.https://${HOST}.helper`, `!${quoted} auth git-credential`],
    [`url.https://${HOST}/.insteadOf`, `git@${HOST}:`],
    [`url.https://${HOST}/.insteadOf`, `ssh://git@${HOST}/`],
  ];
  let n = Number(env.GIT_CONFIG_COUNT) || 0; // after any you set yourself
  for (const [key, value] of pairs) { env[`GIT_CONFIG_KEY_${n}`] = key; env[`GIT_CONFIG_VALUE_${n}`] = value; n++; }
  env.GIT_CONFIG_COUNT = String(n);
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
