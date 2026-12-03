// The decorations with a scene along the bottom of the window (scene.ts), by their id (utils/seasons.ts).
import type { Pack } from "./scene.ts";
import { NEW_YEAR } from "./newyear/pack.ts";
import { WINTER } from "./winter/pack.ts";

const PACKS: Readonly<Record<string, Pack>> = { winter: WINTER, newyear: NEW_YEAR };

export const packFor = (id: string | null | undefined): Pack | null => (id && PACKS[id]) || null;
