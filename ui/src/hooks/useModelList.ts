import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { ModelList } from "../types/camp.ts";

// The model list, per runtime (your subscription and the API offer different models).
const lists = new Map<string, ModelList>();

// A provider was connected or disconnected: the lists are out of date.
export const forgetModelLists = () => lists.clear();

// The model list for this runtime, loaded once and shared (the picker and the Settings page).
export function useModelList(runtime: string) {
  const [list, setList] = useState<ModelList | null>(lists.get(runtime) ?? null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (lists.has(runtime)) return void setList(lists.get(runtime)!);
    let gone = false;
    api<ModelList>("/api/models").then(
      (l) => { lists.set(runtime, l); if (!gone) setList(l); },
      (e) => { if (!gone) setError(errorText(e)); },
    );
    return () => { gone = true; };
  }, [runtime]);
  return { list, error };
}
