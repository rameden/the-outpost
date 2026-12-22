import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api.service.ts";
import { REPO_CHANGED, RUN_ENDED } from "../services/bus.service.ts";
import type { Link, RepoInfo } from "../types/camp.ts";

// The linked repositories, read when something that changes them happens: a link added, removed or
// pointed elsewhere, a run ending, a commit or a removed worktree, coming back to the window. (Not each
// time the page's state is read again: `links` is a new list every time, so it's compared by what it says.)
//
// A read that fails says nothing about the folders, so what was read before stays, with `failed` beside
// it, and it's tried again by itself. unread(name): a linked folder no read has told us about as it's
// linked now, so whether it's a repository, and what's in it, isn't known.
const SETTLE = 300, RETRY = 15_000;
type Known = { repos: RepoInfo[]; as: Record<string, string> }; // as: the links the read was for, as they were then
const linksOf = (links: Link[] | undefined): Record<string, string> => Object.fromEntries((links ?? []).map((l) => [l.name, JSON.stringify([l.path, l.access])]));

export function useRepos(links: Link[] | undefined) {
  const [known, setKnown] = useState<Known>({ repos: [], as: {} });
  const [failures, setFailures] = useState(0); // in a row
  const as = linksOf(links);
  const key = links && JSON.stringify(as);
  const now = useRef(as);
  now.current = as;
  const asked = useRef(0), shown = useRef(0); // reads are numbered, so an old answer can't replace a newer one
  const failedAt = useRef(0); // the newest read that failed: an older one's answer is taken, and it's still tried again

  const take = useCallback((repos: RepoInfo[], then: Record<string, string>) => {
    if (shown.current > failedAt.current) setFailures(0);
    // A repository that's still linked as it was and isn't in the answer keeps what was known of it: the
    // answer leaves one out when git couldn't say, too.
    setKnown((old) => ({ as: then, repos: [...repos, ...old.repos.filter((r) => old.as[r.link] === then[r.link] && !repos.some((x) => x.link === r.link))] }));
  }, []);
  const load = useCallback(async () => {
    const mine = ++asked.current, then = now.current;
    try {
      const { repos } = await api<{ repos: RepoInfo[] }>("/api/repos");
      if (mine > shown.current) { shown.current = mine; take(repos, then); }
    } catch { if (mine > shown.current) { failedAt.current = Math.max(failedAt.current, mine); setFailures((n) => n + 1); } }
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
    const r = await api<{ repos: RepoInfo[] }>("/api/repo/branch", { link, name, create });
    shown.current = ++asked.current; // a read asked for before the switch is out of date now
    take(r.repos, then);
  }, [take]);

  const repos = known.repos.filter((r) => as[r.link] !== undefined && as[r.link] === known.as[r.link]);
  const unread = (name: string) => as[name] !== undefined && known.as[name] !== as[name];
  return { repos, unread, failed: failures > 0, reload: load, switchBranch };
}
