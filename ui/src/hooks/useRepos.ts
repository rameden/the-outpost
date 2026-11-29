import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api.service.ts";
import type { RepoInfo } from "../types/camp.ts";

// The linked repositories, reloaded when `reloadKey` changes (links added or removed, a send).
export function useRepos(reloadKey: unknown) {
  const [repos, setRepos] = useState<RepoInfo[]>([]);
  const load = useCallback(async () => {
    try { setRepos((await api<{ repos: RepoInfo[] }>("/api/repos")).repos); } catch { setRepos([]); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  // Switch your checkout of a linked repository to a branch (or a new one), then look again.
  const switchBranch = useCallback(async (link: string, name: string, create: boolean) => {
    const r = await api<{ repos: RepoInfo[] }>("/api/repo/branch", { link, name, create });
    setRepos(r.repos);
  }, []);
  return { repos, reload: load, switchBranch };
}
