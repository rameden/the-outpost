// Files attached to something that isn't sent yet. Only this page knows of them, so it says so to
// the outpost now and then while they wait here: an upload nothing refers to counts as unused once
// it's a day old, and one said to be held counts from then (uploads.service.ts).
import { useEffect } from "react";
import { api } from "../services/api.service.ts";

export const HOLD_EVERY_MS = 3_600_000;
const batchOf = (path: string | undefined) => /(?:^|\/)uploads\/([\w-]{6,40})\//.exec(path ?? "")?.[1];

export function useHeldUploads(paths: (string | undefined)[]) {
  const batches = [...new Set(paths.map(batchOf).filter((b) => b !== undefined))].sort().join(" ");
  useEffect(() => {
    if (!batches) return;
    // (One that doesn't get through is made up for by the next: a day has twenty-four of them.)
    const hold = () => { api("/api/uploads/hold", { batches: batches.split(" ") }).catch(() => {}); };
    const back = () => { if (document.visibilityState === "visible") hold(); }; // (timers stop while the computer sleeps)
    const timer = setInterval(hold, HOLD_EVERY_MS);
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [batches]);
}
