// A crew member's picture: the mark drawn for them under the theme pack that's on (config/marks.tsx),
// as a line in their colour: the seven's, and Velocity's crew member's. A member you added is drawn the
// same way from the drawing made for them, if one was (stores/marks.store.ts). Someone with no mark of their own
// (a member you added, or one of the eight under a pack of yours) is drawn the same way if their emoji is one there is a drawing for, and
// otherwise shows their emoji. The same mark is on their planet in Orbit, the camp at rest and the
// memory map, which draw it into their own pictures with markFor.

import type { ReactNode } from "react";
import { EMOJI_MARKS, PACK_MARKS } from "../config/marks.tsx";
import type { Crew as PartCrew } from "../parts/parts.tsx";
import { ownMark } from "../stores/marks.store.ts";
import { packNow } from "../stores/themes.store.ts";
import type { Mark } from "../../../src/shared/crewmark.ts";
import { BUILT_IN, OUTRIDER } from "../utils/format.ts";

// The drawing for one of the camp's own (the seven, or Velocity's crew member), in a 24-unit box: under the pack that's on, or the one
// named. Nothing for anyone without one.
// A member you added has one only if a drawing was made for them (the crew dialog's "Draw an icon"): the
// same under every pack.
export const markOf = (id: string | null | undefined, pack: string = packNow()): ReactNode => {
  if (!id) return null;
  const theirs = PACK_MARKS[pack]?.[id];
  if (theirs) return theirs;
  const own = ownMark(id);
  return own ? drawn(own) : null;
};

// A drawing kept as shapes (src/shared/crewmark.ts), as the marks here are written: lines in a 24-unit box.
export function drawn(mark: Mark): ReactNode {
  return <>{mark.map((s, i) => (
    "path" in s ? <path key={i} d={s.path} />
      : "circle" in s ? <circle key={i} cx={s.circle[0]} cy={s.circle[1]} r={s.circle[2]} />
      : "ellipse" in s ? <ellipse key={i} cx={s.ellipse[0]} cy={s.ellipse[1]} rx={s.ellipse[2]} ry={s.ellipse[3]} />
      : "rect" in s ? <rect key={i} x={s.rect[0]} y={s.rect[1]} width={s.rect[2]} height={s.rect[3]} rx={s.rect[4]} />
      : <line key={i} x1={s.line[0]} y1={s.line[1]} x2={s.line[2]} y2={s.line[3]} />
  ))}</>;
}

// The drawing to show for a member: their own mark, or else the one for their emoji, if there is one.
// (An emoji may be written with or without its variation selector: "🛡️" is "🛡" and one more code.)
export const markFor = (id: string | null | undefined, emoji: unknown, pack?: string): ReactNode =>
  markOf(id, pack) ?? ((typeof emoji === "string" && EMOJI_MARKS[emoji.replace(/\uFE0F/g, "")]) || null);

// The picture where a member is shown: in the ring of an avatar, which sizes and colours it
// (styles/crew.css), or in a line of text beside their name. `id` is theirs if they are one of the
// seven; `emoji` is what to show when there's no drawing for them.
export function CrewPicture({ id, emoji, pack }: { id: string | null | undefined; emoji: ReactNode; pack?: string }) {
  const mark = markFor(id, emoji, pack);
  return mark ? <svg className="avatar-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{mark}</svg> : <>{emoji}</>;
}

// What a catalog Avatar or Drawer takes to draw them: their mark under the pack that's on; with none, one
// of the camp's own shows their emoji as a picture (the part would draw the Guild's mark otherwise) and
// anyone else their own emoji.
export const isSix = (id: string | null | undefined): boolean => !!id && BUILT_IN.includes(id);
// Who a catalog part draws them as: one of the camp's own, in the colour and with the Guild's drawing the
// part has for them (the seven, and Velocity's crew member), or "other" for anyone you added.
export const partCrew = (id: string | null | undefined): PartCrew => (isSix(id) || id === OUTRIDER ? id as PartCrew : "other");
export function ringOf(id: string | null | undefined, emoji: string | undefined): { mark: ReactNode } | { picture: ReactNode } | { emoji: string | undefined } {
  const mark = markFor(id, emoji);
  return mark ? { mark } : partCrew(id) !== "other" ? { picture: <span className="pc-avatar__emoji">{emoji}</span> } : { emoji };
}
