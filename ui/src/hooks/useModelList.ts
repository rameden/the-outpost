import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { ModelList } from "../types/camp.ts";

// The model list, per runtime (your subscription and the API offer different models).
const lists = new Map<string, ModelList>();
// Those on their way, so what asks at the same moment (the crew bar and the message box) shares one request.
const asking = new Map<string, Promise<ModelList>>();
function ask(runtime: string): Promise<ModelList> {
  const going = asking.get(runtime);
  if (going) return going;
  const asked = api<ModelList>("/api/models").finally(() => { if (asking.get(runtime) === asked) asking.delete(runtime); });
  asking.set(runtime, asked);
  return asked;
}

// A provider was connected or disconnected: the lists are out of date.
export const forgetModelLists = () => { lists.clear(); asking.clear(); };

// The same list for what isn't drawn from it (the message box's @ list): the one kept, else asked for as below.
export const modelListFor = (runtime: string): Promise<ModelList> =>
  lists.has(runtime) ? Promise.resolve(lists.get(runtime)!) : ask(runtime).then((l) => { lists.set(runtime, l); return l; });

// The model list for this runtime, loaded once and shared (the picker and the Settings page). null: it isn't needed.
export function useModelList(runtime: string | null) {
  const [list, setList] = useState<ModelList | null>(runtime === null ? null : lists.get(runtime) ?? null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (runtime === null) return;
    if (lists.has(runtime)) return void setList(lists.get(runtime)!);
    let gone = false;
    ask(runtime).then(
      (l) => { lists.set(runtime, l); if (!gone) setList(l); },
      (e) => { if (!gone) setError(errorText(e)); },
    );
    return () => { gone = true; };
  }, [runtime]);
  return { list, error };
}
