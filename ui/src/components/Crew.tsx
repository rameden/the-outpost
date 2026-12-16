// The crew, as a bar: by default a slim strip with each agent's icon and name (plus what
// they're doing, while they're doing it). The "Crew" rail under the roster area (the same
// rail History, Files and the terminal have) opens it up into cards that also show each one's
// level and model, and folds it again; your choice is remembered. The + at the end adds a crew
// member. Click an agent for its page; on a card, click the model line to change model, effort,
// or turns.
//
// Opened up, the cards have a line over them with the label and a tally (how many, and how many
// are out), and the + is a dashed card after the last one (styles/crew.css).
// A crew member's picture is the mark drawn for them under the theme pack that's on, in their
// colour (CrewPicture.tsx); anyone with no drawing keeps their emoji.

import { useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { glide, motionOK } from "../utils/motion.ts";
import { Button, Count, CrewTag, Rail, type Crew as PartCrew } from "../parts/parts.tsx";
import { AvatarCostume } from "./Costume.tsx";
import { CrewPicture } from "./CrewPicture.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, cx, shortModel } from "../utils/format.ts";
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
  const opened = !slim; // the cards: the tally line over them, and the + among them
  const pictureOf = (id: string | undefined, emoji: string) => <CrewPicture id={id} emoji={emoji} />;
  const bar = useRef<HTMLElement>(null);
  const busy = S?.characters.filter((c) => (crew[c.name]?.status ?? "idle") !== "idle").length ?? 0;
  // Opening the bar up (or folding it down) slides each crew card, the rail itself, and everything
  // after the roster smoothly into place via transform, without popping.
  const toggle = () => {
    const crewZone = bar.current?.closest<HTMLElement>(".crew-zone");
    const area = crewZone?.querySelector<HTMLElement>(".crew-area") ?? null;
    const rail = crewZone?.querySelector<HTMLElement>(".crew-rail") ?? null;
    const members = bar.current ? [...bar.current.querySelectorAll<HTMLElement>(":scope > .member")] : [];
    const zone = bar.current?.closest<HTMLElement>(".zone");
    const after: HTMLElement[] = [];
    for (let el = zone?.nextElementSibling; el; el = el.nextElementSibling) after.push(el as HTMLElement);
    const areaBefore = area?.getBoundingClientRect().height ?? 0;
    glide(
      () => setSlim((on) => { storeSet("camp-crew", on ? "cards" : "slim"); return !on; }),
      [...members, rail, ...after],
      { within: zone?.parentElement },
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
  return (
    <div className="crew-zone">
      <div className="crew-area">
        <div className={cx("crew-half", opened && "opened")}>
          {opened && S && <div className="crew-head"><span className="pc-label">{w("Crew")}</span><Count>{S.characters.length}{busy > 0 && ` · ${busy} out`}</Count></div>}
          <section className={cx("crew", slim && "slim")} aria-label={`The ${w("crew")}`} ref={bar}>
            {S?.characters.map((c) => {
              const st: CrewStatus = crew[c.name] ?? { status: "idle", line: "" };
              const xp = S.xp[c.name] ?? 0;
              const out = quests.filter((q) => q.who === c.name);
              const several = out.length > 1;
              const outLines = several ? `\n${out.map((q) => `• ${q.brief || cap(an("quest"))}: ${q.waiting ? "waiting for your OK" : q.line || "working"}`).join("\n")}` : "";
              const statusText = statusLine(st, out);
              const busyNow = st.status !== "idle";
              // A member is a card (opened up) or a name in the strip: their tag opens their page, and
              // what they're doing follows the name while they're doing it (always, on a card).
              return (
                <div key={c.id} className={cx("member", cClass(c.name), busyNow && st.status)}>
                  <CrewTag crew={CREW.has(c.id) ? c.id as PartCrew : "other"} className={cClass(c.name)}
                    meta={busyNow || opened ? <span className="member-status">{statusText}</span> : undefined}
                    title={slim ? `${c.name}: ${statusText}${outLines}\n${shortModel(c.model)} · ${c.effort} · Lv ${Math.floor(xp / 50) + 1}\n${c.role}\nClick to open ${c.name}'s page.`
                      : `${several ? `${statusText}${outLines}\n\n` : ""}${c.role}\n${c.personality ?? ""}\nClick to open ${c.name}'s page.`} aria-label={`Open ${c.name}'s page`}
                    onClick={() => onOpenAgent(c.id)}>
                    {/* One piece, so the tag keeps its three columns: the swatch, who, and what they're doing. */}
                    <span className="member-who">
                      <span className="avatar" aria-hidden="true">{pictureOf(c.id, c.emoji)}<AvatarCostume name={c.name} /></span>
                      <span className="member-name">{c.name}</span>
                      {several && <span aria-label={`${out.length} ${w("quests")} out`}><Count>×{out.length}</Count></span>}
                    </span>
                  </CrewTag>
                  {opened && (
                    <div className="member-kit">
                      <Button small variant="quiet" className={cx("kit-btn", c.overridden && "custom")} title={c.overridden ? "Custom model (click to change)" : "Change model"}
                        aria-haspopup="dialog" aria-expanded={pickerFor === c.id} onClick={(ev) => onOpenPicker(c, ev.currentTarget)}>
                        {shortModel(c.model)} · {c.effort}{c.maxTurns !== c.defaultMaxTurns ? ` · ${c.maxTurns} turns` : ""} ▾
                      </Button>
                      {c.custom && onEdit && <Button small variant="quiet" icon="note" aria-label={`Edit ${c.name}`} title={`Edit ${c.name}`} onClick={() => onEdit(c)} />}
                      <span className="pc-meta" title={`${xp} XP`}>Lv {Math.floor(xp / 50) + 1}</span>
                    </div>
                  )}
                </div>
              );
            })}
            {opened && S && onAdd && <Button className="crew-add-card" icon="plus" aria-label={`Add ${an("crew")} member`} title={`Add ${an("crew")} member`} onClick={onAdd} />}
          </section>
          {S && onAdd && !opened && <Button small variant="quiet" className="crew-add" icon="plus" aria-label={`Add ${an("crew")} member`} title={`Add ${an("crew")} member`} onClick={onAdd} />}
        </div>
      </div>
      {S && (
        <Rail side="flat" icon="chevron" label={w("Crew")} className="crew-rail" aria-expanded={!slim} aria-label={slim ? `Show more about the ${w("crew")}` : `Show less about the ${w("crew")}`}
          title={slim ? `Open the ${w("crew")} up into cards: level, model, and what each is doing` : `Fold the ${w("crew")} down to a slim strip`} onClick={toggle} />
      )}
    </div>
  );
}
