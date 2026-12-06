// The decorations with a scene along the bottom of the window (scene.ts), by their id (utils/seasons.ts).
// Each pack is loaded only when its decoration is on, with its own stylesheet (the pack's module
// imports it), so Winter's elves don't load at New Year, nor either for anyone without a scene.

import { useEffect, useState } from "react";
import type { Pack } from "./scene.ts";

const LOAD: Readonly<Record<string, () => Promise<Pack>>> = {
  winter: () => import("./winter/pack.ts").then((m) => m.WINTER),
  newyear: () => import("./newyear/pack.ts").then((m) => m.NEW_YEAR),
  autumn: () => import("./autumn/pack.ts").then((m) => m.AUTUMN),
  spring: () => import("./spring/pack.ts").then((m) => m.SPRING),
  halloween: () => import("./halloween/pack.ts").then((m) => m.HALLOWEEN),
};

const loaded = new Map<string, Pack>();
const loading = new Map<string, Promise<Pack | null>>();

/** Whether the decoration `id` has a scene. */
export const hasScene = (id: string | null | undefined): id is string => !!id && Object.hasOwn(LOAD, id);

/** The decoration's pack, loaded once (null: it has none, or it couldn't be loaded, and the page goes without). */
export function loadPack(id: string | null | undefined): Promise<Pack | null> {
  if (!hasScene(id)) return Promise.resolve(null);
  const have = loaded.get(id);
  if (have) return Promise.resolve(have);
  let p = loading.get(id);
  if (!p) {
    p = LOAD[id]().then((pack) => { loaded.set(id, pack); return pack; }, () => { loading.delete(id); return null; });
    loading.set(id, p);
  }
  return p;
}

/** The decoration's pack, once it's loaded (at once if it has been before); null till then, and for one with none. */
export function usePack(id: string | null | undefined): Pack | null {
  const [, ready] = useState(0);
  const pack = hasScene(id) ? loaded.get(id) ?? null : null;
  useEffect(() => {
    if (!hasScene(id) || loaded.has(id)) return;
    let live = true;
    void loadPack(id).then((p) => { if (live && p) ready((n) => n + 1); });
    return () => { live = false; };
  }, [id]);
  return pack;
}
