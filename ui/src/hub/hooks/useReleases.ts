import { useCallback, useEffect, useState } from "react";
import type { Releases } from "../../../../src/services/outposts/releases.service.ts";

export type Ask = <T>(path: string, body?: object) => Promise<T>;

export type Notes = { data: Releases | null; error: string; checking: boolean; checkNow: () => Promise<void> };

// The notes, read when the drawer opens and again on coming back from an outpost (which may have written new ones).
export function useReleases(ask: Ask): Notes {
  const [data, setData] = useState<Releases | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const load = useCallback(() => { ask<Releases>("/api/releases").then((r) => { setData(r); setError(""); }, (e) => setError(why(e))); }, [ask]);
  useEffect(() => {
    load();
    window.addEventListener("pageshow", load);
    return () => window.removeEventListener("pageshow", load);
  }, [load]);
  const checkNow = async () => {
    setChecking(true);
    try { setData(await ask<Releases>("/api/releases/refresh", {})); setError(""); } catch (e) { setError(why(e)); } finally { setChecking(false); }
  };
  return { data, error, checking, checkNow };
}
