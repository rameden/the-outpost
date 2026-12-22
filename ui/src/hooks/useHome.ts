import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { tryAgainIn } from "./useRead.ts";
import type { HomePage } from "../types/camp.ts";

// The page both sections read (the same one Today reads). A read that fails is said in `note` and
// tried again by itself, a little later each time, until one comes back or the section is left.
export function useHome(project?: string) {
  const [home, setHome] = useState<HomePage | null>(null);
  const [note, setNote] = useState("");
  const asked = useRef(0);   // which ask is the latest: an older one's answer is dropped
  const fails = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const said = useRef("");   // the failed read's own words, so a try that works takes only those away
  const load = useCallback((byItself = false): Promise<void> => {
    clearTimeout(timer.current);
    const mine = ++asked.current;
    return api<HomePage>(`/api/home${project ? `?project=${encodeURIComponent(project)}` : ""}`).then((h) => {
      if (mine !== asked.current) return;
      fails.current = 0;
      setHome(h);
      // A try made by itself leaves a note that isn't its own (what a button's work said) where it is.
      setNote((was) => (byItself && was !== said.current ? was : ""));
    }, (e) => {
      if (mine !== asked.current) return;
      said.current = errorText(e);
      setNote(said.current);
      timer.current = setTimeout(() => void load(true), tryAgainIn(++fails.current));
    });
  }, [project]);
  useEffect(() => {
    void load();
    return () => { asked.current++; clearTimeout(timer.current); };
  }, [load]);
  return { home, note, setNote, load };
}
