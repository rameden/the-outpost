import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../services/api.service.ts";
import { REPO_CHANGED, RUN_ENDED } from "../services/bus.service.ts";
import type { Link, RepoInfo } from "../types/camp.ts";

// The linked repositories, read when something that changes them happens: a link added, removed or
// pointed elsewhere, a run ending, a commit or a removed worktree, coming back to the window. (Not each
// time the page's state is read again: `links` is a new list every time, so it's compared by what it says.)
//
// A read that fails says nothing about the folders, so what was read before stays, with `failed` beside
// it, and it's tried again by itself. unread(name): a linked folder no read has told us about as it's
// linked now, so whether it's a repository, and what's in it, isn't known.
//
// A read git answered only in part fails too (503), and says which folders it has no answer about and
// why, with the repositories it could read: those are taken, so only the folders it names stay unread,
// each with its reason (why(name)), and what was known of them before stays as well.
const SETTLE = 300, RETRY = 15_000;
type Unread = { link: string; why: string };
type Known = { repos: RepoInfo[]; as: Record<string, string>; why: Record<string, string> }; // as: the links the read was for, as they were then; why: git's reason for each it gave no answer about
const partOf = (e: unknown): { repos: RepoInfo[]; unread: Unread[] } | null => {
  const d = e instanceof ApiError ? e.data as { repos?: unknown; unread?: unknown } | undefined : undefined;
  return d && Array.isArray(d.repos) && Array.isArray(d.unread) && d.unread.length ? { repos: d.repos as RepoInfo[], unread: d.unread as Unread[] } : null;
};
const linksOf = (links: Link[] | undefined): Record<string, string> => Object.fromEntries((links ?? []).map((l) => [l.name, JSON.stringify([l.path, l.access])]));

export function useRepos(links: Link[] | undefined) {
  const [known, setKnown] = useState<Known>({ repos: [], as: {}, why: {} });
  const [failures, setFailures] = useState(0); // in a row
  const as = linksOf(links);
  const key = links && JSON.stringify(as);
  const now = useRef(as);
  now.current = as;
  const asked = useRef(0), shown = useRef(0); // reads are numbered, so an old answer can't replace a newer one
  const failedAt = useRef(0); // the newest read that failed: an older one's answer is taken, and it's still tried again

  // unread: the links the answer says git told it nothing about. Each stays as it was known before, or not known at all.
  const take = useCallback((repos: RepoInfo[], then: Record<string, string>, unread: Unread[] = []) => {
    if (shown.current > failedAt.current) setFailures(0);
    // A repository that's still linked as it was and isn't in the answer keeps what was known of it: the
    // answer leaves one out when git couldn't say, too.
    setKnown((old) => {
      const as = { ...then };
      for (const u of unread) { if (old.as[u.link] === undefined) delete as[u.link]; else as[u.link] = old.as[u.link]; }
      return { as, why: Object.fromEntries(unread.map((u) => [u.link, u.why])), repos: [...repos, ...old.repos.filter((r) => old.as[r.link] === as[r.link] && !repos.some((x) => x.link === r.link))] };
    });
  }, []);
  const load = useCallback(async () => {
    const mine = ++asked.current, then = now.current;
    try {
      const { repos } = await api<{ repos: RepoInfo[] }>("/api/repos");
      if (mine > shown.current) { shown.current = mine; take(repos, then); }
    } catch (e) {
      if (mine <= shown.current) return;
      failedAt.current = Math.max(failedAt.current, mine); setFailures((n) => n + 1);
      const part = partOf(e);
      if (part) take(part.repos, then, part.unread); // (still a failure: it's tried again for the folders it left out)
    }
  }, [take]);

  useEffect(() => { if (key !== undefined) void load(); }, [load, key]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const again = () => { clearTimeout(t); t = setTimeout(() => void load(), SETTLE); }; // several at once (runs played back) are one read
    const on = [REPO_CHANGED, RUN_ENDED, "focus"];
    for (const name of on) window.addEventListener(name, again);
    return () => { clearTimeout(t); for (const name of on) window.removeEventListener(name, again); };
  }, [load]);
  useEffect(() => {
    if (!failures) return;
    const t = setTimeout(() => void load(), RETRY);
    return () => clearTimeout(t);
  }, [failures, load]);

  // Switch your checkout of a linked repository to a branch (or a new one), then look again.
  const switchBranch = useCallback(async (link: string, name: string, create: boolean) => {
    const then = now.current;
    const r = await api<{ repos: RepoInfo[]; unread?: Unread[] }>("/api/repo/branch", { link, name, create });
    shown.current = ++asked.current; // a read asked for before the switch is out of date now
    take(r.repos, then, r.unread);
  }, [take]);

  const repos = known.repos.filter((r) => as[r.link] !== undefined && as[r.link] === known.as[r.link]);
  const unread = (name: string) => as[name] !== undefined && known.as[name] !== as[name];
  const why = (name: string): string | undefined => (unread(name) ? known.why[name] : undefined);
  return { repos, unread, why, failed: failures > 0, reload: load, switchBranch };
}
