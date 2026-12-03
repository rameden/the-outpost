// The decorations with a scene along the bottom of the window (scene.ts), by their id (utils/seasons.ts).
import type { Pack } from "./scene.ts";
import { WINTER } from "./winter/pack.ts";

const PACKS: Readonly<Record<string, Pack>> = { winter: WINTER };

export const packFor = (id: string | null | undefined): Pack | null => (id && PACKS[id]) || null;
