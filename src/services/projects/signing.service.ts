// Signed commits: what GitHub marks Verified. A commit the outpost makes from your Commit button
// is signed when this computer has a signing key, and before a branch is pushed or its pull
// request opened, every commit on it that hasn't been pushed yet and has no signature is signed
// too. Those are the ones the crew made in the shell (the sandbox keeps your key from them) and
// the ones the outpost made under its own name in a project it started.
//
// Signing one that's already made means making it again, so its id changes: that's why only
// commits no remote has are touched (one that is pushed already, or came in with a merge of a
// pushed branch, stays the commit it was). Each keeps its files, message, author and place in the
// history; you become its committer, which is what the signature vouches for. No files in the
// folder are touched and no hooks run.
//
// A computer with no signing key is left as it was: its commits go out unsigned.

import { gitSafeFor } from "../../utils/gitsafe.js";
import { answered, isGitCut, runGit, type GitHow } from "../../utils/gitrun.js";
import { currentSignal } from "../run/context.service.js";

// Under gitSafe (utils/gitsafe.ts): nothing the repository's own config names runs, so the program
// that signs is the one your own git config names (or git's default), with your own key.
const SIGNING = { signing: true };
// Throws when git fails, and a GitCut when it was ended (its time limit, or Stop) before it answered.
async function raw(cwd: string, args: string[], more: NodeJS.ProcessEnv = {}, how: GitHow = {}): Promise<string> {
  const env = await gitSafeFor(cwd, args, { ...process.env, ...more }, SIGNING);
  const ran = answered(args, await runGit(args, { cwd, env, maxBuffer: 50_000_000, signal: currentSignal(), ...how }));
  if (!ran.ok) throw Object.assign(new Error(`git ${args[0]} failed: code ${ran.code}`), { stderr: ran.err });
  return ran.out;
}
const git = async (cwd: string, args: string[]): Promise<string> => (await raw(cwd, args)).trim();
// "" when git says it isn't set. No answer throws: taken for "no key", it would send commits out unsigned.
const setting = (cwd: string, args: string[]) => git(cwd, args).catch((e) => { if (isGitCut(e)) throw e; return ""; });
// With text on its standard input, and more in its environment. Two minutes: your key's own
// program may ask you for its passphrase, in a window of its own.
const SIGN_MS = 120_000;
const gitWith = async (cwd: string, args: string[], input: string, env: NodeJS.ProcessEnv) =>
  (await raw(cwd, args, env, { input, limitMs: SIGN_MS })).trim();

// Whether git here has been told what to sign with (a GPG key or an SSH one), or to sign always.
export async function canSign(dir: string): Promise<boolean> {
  if (await setting(dir, ["config", "--get", "user.signingkey"])) return true;
  return (await setting(dir, ["config", "--type=bool", "--get", "commit.gpgsign"])) === "true";
}

// What `git commit` is given so the commit is signed: nothing when there's no key to sign with.
export const signFlags = async (dir: string): Promise<string[]> => ((await canSign(dir)) ? ["-S"] : []);

// A commit as git stores it: what it holds, what it follows, who wrote it, and whether it's signed.
type Stored = { id: string; tree: string; parents: string[]; author: { name: string; email: string; date: string } | null; signed: boolean; message: string };
async function stored(dir: string, id: string): Promise<Stored> {
  // (Untrimmed: the message is kept exactly, to the last newline.)
  const stdout = await raw(dir, ["cat-file", "commit", id]);
  const cut = stdout.indexOf("\n\n");
  const headers = cut === -1 ? stdout : stdout.slice(0, cut);
  const who = headers.match(/^author (.*) <([^>]*)> (\d+ [+-]\d{4})$/m);
  return {
    id,
    tree: headers.match(/^tree (\w+)$/m)?.[1] ?? "",
    parents: [...headers.matchAll(/^parent (\w+)$/gm)].map((m) => m[1]),
    author: who ? { name: who[1], email: who[2], date: who[3] } : null,
    // Read from the commit, not by checking the signature: a check needs the signer's public key
    // at hand (and, for an SSH key, a list of allowed signers), and says "none" without them.
    signed: /^gpgsig(-sha256)? /m.test(headers),
    message: cut === -1 ? "" : stdout.slice(cut + 2),
  };
}

// The commits on HEAD that no remote has, oldest first (each after the ones it follows).
async function unpushed(dir: string): Promise<Stored[]> {
  const ids = (await git(dir, ["rev-list", "--topo-order", "--reverse", "HEAD", "--not", "--remotes"])).split("\n").filter(Boolean);
  const out: Stored[] = [];
  for (const id of ids) out.push(await stored(dir, id));
  return out;
}

// Those of them that carry no signature.
export const unsignedUnpushed = async (dir: string): Promise<string[]> => (await unpushed(dir)).filter((c) => !c.signed).map((c) => c.id);

// Signs them: each is made again with a signature, and so is any commit after one (it has a new
// commit to follow). The branch then names the new last one. Returns how many had no signature.
// Nothing changes when there are none, or no key. If one can't be signed the branch is left as it
// was and this throws, so the push that asked never sends unsigned commits from a computer that signs.
export async function signUnpushed(dir: string): Promise<number> {
  const commits = await unpushed(dir);
  const unsigned = commits.filter((c) => !c.signed).length;
  if (!unsigned || !(await canSign(dir))) return 0;
  const now = new Map<string, string>(); // a commit made again: its old id, its new one
  try {
    for (const c of commits) {
      if (c.signed && !c.parents.some((p) => now.has(p))) continue;
      if (!c.tree || !c.author) throw new Error(`commit ${c.id.slice(0, 10)} couldn't be read`);
      const args = ["commit-tree", "-S", c.tree, ...c.parents.flatMap((p) => ["-p", now.get(p) ?? p]), "-F", "-"];
      now.set(c.id, await gitWith(dir, args, c.message, { GIT_AUTHOR_NAME: c.author.name, GIT_AUTHOR_EMAIL: c.author.email, GIT_AUTHOR_DATE: c.author.date }));
    }
    const was = commits[commits.length - 1].id;
    await git(dir, ["update-ref", "-m", "sign commits before pushing", "HEAD", now.get(was)!, was]);
  } catch (e: any) {
    const why = String(e?.stderr || e?.message || e).trim().split("\n").slice(-2).join(" ");
    throw new Error(`${unsigned} commit${unsigned === 1 ? " has" : "s have"} no signature and couldn't be signed (${why}). Nothing was pushed.`);
  }
  return unsigned;
}
