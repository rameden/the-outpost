// The crew, as a bar: the Parts Catalog's CrewBar. By default a slim strip with each member's ring and
// name (plus what they're doing, while they're doing it). The "Crew" rail under it opens it up into
// cards that also show each one's level and model, and folds it again; your choice is remembered. The +
// at the end adds a crew member. Click a member for their page; on a card, click the model line to
// change model, effort, or turns, and the pencil on one you added to edit them.
//
// A member's drawing is the mark drawn for them under the theme pack that's on (CrewPicture.tsx), in
// their colour; anyone with no drawing keeps their emoji.

import { useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { glide, motionOK } from "../utils/motion.ts";
import { Button, Count, CrewBar, type Crew as PartCrew, type CrewBarMember } from "../parts/parts.tsx";
import { AvatarCostume } from "./Costume.tsx";
import { markFor } from "./CrewPicture.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, shortModel } from "../utils/format.ts";
import { w, a as an, cap } from "../utils/words.ts";
import type { CampState, Character } from "../types/camp.ts";
import { statusLine, type CrewStatus } from "../feed/reducer.ts";

// The crew the catalog has a colour for; anyone else is "other", in the colour the camp gave them (cClass).
const CREW = new Set<string>(["quartermaster", "scout", "scribe", "artificer", "warden", "wizard"]);

export type OpenPicker = (c: Character, anchor: HTMLElement) => void;

// onAdd / onEdit: the + card at the end opens the crew dialog; so does the pencil on a crew member you added.
export function Crew({ S, store, pickerFor, onOpenAgent, onOpenPicker, onAdd, onEdit }: {
  S: CampState | null; store: FeedStore; pickerFor: string | null; onOpenAgent: (id: string) => void; onOpenPicker: OpenPicker;
  onAdd?: () => void; onEdit?: (c: Character) => void;
}) {
  const crew = useFeed(store, (s) => s.crew);
  const quests = useFeed(store, (s) => s.quests); // every quest that's out: a crew member can have several
  const [slim, setSlim] = useState(() => storeGet("camp-crew") !== "cards");
  const zone = useRef<HTMLDivElement>(null);
  // Opening the bar up (or folding it down) slides each crew card, the rail itself, and everything
  // after the roster smoothly into place via transform, without popping.
  const toggle = () => {
    const root = zone.current;
    const area = root?.querySelector<HTMLElement>(".pc-crewbar__area") ?? null;
    const rail = root?.querySelector<HTMLElement>(".pc-crewbar__rail") ?? null;
    const members = root ? [...root.querySelectorAll<HTMLElement>(".pc-crewbar__list > .pc-crewbar__member")] : [];
    const part = root?.closest<HTMLElement>(".zone");
    const after: HTMLElement[] = [];
    for (let el = part?.nextElementSibling; el; el = el.nextElementSibling) after.push(el as HTMLElement);
    const areaBefore = area?.getBoundingClientRect().height ?? 0;
    glide(
      () => setSlim((on) => { storeSet("camp-crew", on ? "cards" : "slim"); return !on; }),
      [...members, rail, ...after],
      { within: part?.parentElement },
    );
    if (motionOK() && area && typeof area.animate === "function") {
      const delta = Math.round(area.getBoundingClientRect().height - areaBefore);
      if (delta > 0) {
        area.animate(
          [{ clipPath: `inset(0 0 ${delta}px 0)` }, { clipPath: "inset(0 0 0px 0)" }],
          { duration: 240, easing: "cubic-bezier(.22, 1, .36, 1)" },
        );
      }
    }
  };
  const key = (c: Character) => c.id ?? c.name;
  const members: CrewBarMember[] = (S?.characters ?? []).map((c) => {
    const st: CrewStatus = crew[c.name] ?? { status: "idle", line: "" };
    const level = Math.floor((S!.xp[c.name] ?? 0) / 50) + 1;
    const out = quests.filter((q) => q.who === c.name);
    const several = out.length > 1;
    const outLines = several ? `\n${out.map((q) => `• ${q.brief || cap(an("quest"))}: ${q.waiting ? "waiting for your OK" : q.line || "working"}`).join("\n")}` : "";
    const says = statusLine(st, out);
    const model = shortModel(c.model);
    const six = CREW.has(c.id);
    // Their drawing under the pack that's on; with none, their emoji (one of the six would get the Guild's otherwise).
    const mark = markFor(c.id, c.emoji);
    return {
      id: key(c), crew: six ? c.id as PartCrew : "other", name: c.name, status: st.status, line: says, level, model,
      effort: `${c.effort}${c.maxTurns !== c.defaultMaxTurns ? ` · ${c.maxTurns} turns` : ""}`, custom: c.overridden,
      ...(mark ? { mark } : six ? { picture: <span className="pc-avatar__emoji">{c.emoji}</span> } : { emoji: c.emoji }),
      className: cClass(c.name) || undefined,
      count: several ? <span aria-label={`${out.length} ${w("quests")} out`}><Count>×{out.length}</Count></span> : undefined,
      title: slim ? `${c.name}: ${says}${outLines}\n${model} · ${c.effort} · Lv ${level}\n${c.role}\nClick to open ${c.name}'s page.`
        : `${several ? `${says}${outLines}\n\n` : ""}${c.role}\n${c.personality ?? ""}\nClick to open ${c.name}'s page.`,
      over: <AvatarCostume name={c.name} />,
      tools: c.custom && onEdit ? <Button small variant="quiet" icon="note" aria-label={`Edit ${c.name}`} title={`Edit ${c.name}`} onClick={() => onEdit(c)} /> : undefined,
    };
  });
  return (
    <div className="crew-zone" ref={zone}>
      {S && (
        <CrewBar members={members} opened={!slim} label={w("Crew")} pickerFor={pickerFor} onToggle={toggle} onAdd={onAdd}
          onOpen={(id) => onOpenAgent(id)}
          onPickModel={(id, anchor) => { const c = S.characters.find((x) => key(x) === id); if (c) onOpenPicker(c, anchor); }} />
      )}
    </div>
  );
}
