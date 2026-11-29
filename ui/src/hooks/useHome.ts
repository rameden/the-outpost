import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { HomePage } from "../types/camp.ts";

// The page both sections read (the same one Today reads).
export function useHome(project?: string) {
  const [home, setHome] = useState<HomePage | null>(null);
  const [note, setNote] = useState("");
  const load = useCallback(() => api<HomePage>(`/api/home${project ? `?project=${encodeURIComponent(project)}` : ""}`).then((h) => { setHome(h); setNote(""); }, (e) => setNote(errorText(e))), [project]);
  useEffect(() => { void load(); }, [load]);
  return { home, note, setNote, load };
}
