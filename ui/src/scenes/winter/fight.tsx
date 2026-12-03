// A snowball fight between the two snow forts: an elf behind each, lobbing snowballs at the other's
// wall, one in the air at a time and not all of them hitting (scenes/winter/SnowballFight.tsx draws it).
import { SnowballFight, type Side } from "./SnowballFight.tsx";
import type { Activity, FortAt, Stage } from "../scene.ts";

const BEHIND = 12; // px from a fort's back edge to the middle of the elf behind it

export function sideOf(f: FortAt, stage: Stage): Side {
  const x = f.faces > 0 ? f.left - BEHIND : f.right + BEHIND;
  return { x, y: stage.surface(x), faces: f.faces, fortX: (f.left + f.right) / 2, fortTop: f.top };
}

export const FIGHT: Activity = {
  name: "fight",
  ms: 25_000,
  can: (stage) => stage.forts.length === 2,
  View: ({ stage, rand }) => stage.forts.length === 2
    ? <SnowballFight sides={[sideOf(stage.forts[0], stage), sideOf(stage.forts[1], stage)]} field={{ ground: (x) => stage.surface(x), width: stage.width }} rand={rand} />
    : null,
};
