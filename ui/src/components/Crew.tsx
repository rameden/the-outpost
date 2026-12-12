// The crew, as a bar: by default a slim strip with each agent's icon and name (plus what
// they're doing, while they're doing it). The "Crew" rail under the roster area (the same
// rail History, Files and the terminal have) opens it up into cards that also show each one's
// level and model, and folds it again; your choice is remembered. The + at the end adds a crew
// member. Click an agent for its page; on a card, click the model line to change model, effort,
// or turns.
//
// Opened up, the cards have a line over them with the label and a tally (how many, and how many
// are out), and the + is a dashed card after the last one. The bar is the same in both looks: only
// its type follows the look (styles/crew.css, and Ledger's mono in styles/ledger.css).
// A crew member's picture is the mark drawn for them under the theme pack that's on, in their
// colour (CrewPicture.tsx); anyone with no drawing keeps their emoji.

import { useLayoutEffect, useRef, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { glide } from "../utils/motion.ts";
import { Icon } from "./bits.tsx";
import { AvatarCostume } from "./Costume.tsx";
import { CrewPicture } from "./CrewPicture.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, cx, shortModel } from "../utils/format.ts";
import { w, a as an, cap } from "../utils/words.ts";
import type { CampState, Character } from "../types/camp.ts";
import { statusLine, type CrewStatus } from "../feed/reducer.ts";

// How far right (in px) to shift the crew chips to center them in the space available to them
// (the .crew strip itself, which already excludes +). Reads layout boxes (offsetLeft / offsetWidth),
// so it stays exact even while a transform transition is in flight.
export function crewCenterOffset(bar: HTMLElement): number {
  const width = bar.clientWidth;
  if (width <= 0) return 0;
  const items = bar.querySelectorAll<HTMLElement>(":scope > .member");
  if (!items.length) return 0;
  let minLeft = Infinity;
  let maxRight = -Infinity;
  for (const item of items) {
    const left = item.offsetLeft;
    const right = left + item.offsetWidth;
    if (left < minLeft) minLeft = left;
    if (right > maxRight) maxRight = right;
  }
  const contentWidth = maxRight - minLeft;
  if (contentWidth <= 0 || contentWidth >= width) return 0;
  const padRight = Number.parseFloat(getComputedStyle(bar).paddingRight) || 0;
  const maxShift = width - padRight - maxRight;
  if (maxShift <= 0) return 0;
  const ideal = (width - contentWidth) / 2 - minLeft;
  return Math.max(0, Math.min(Math.round(ideal), Math.floor(maxShift)));
}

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
  const settled = useRef<HTMLElement | null>(null);
  // Center the slim crew strip; float back left when expanded into cards.
  const centered = slim;
  const count = S?.characters.length ?? 0;
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const place = () => {
      if (!centered) { el.style.removeProperty("--crew-center"); return; }
      const dx = crewCenterOffset(el);
      if (dx > 0) el.style.setProperty("--crew-center", `${dx}px`);
      else el.style.removeProperty("--crew-center");
    };
    let raf = 0;
    if (settled.current !== el) {
      place();
      if (count > 0) {
        settled.current = el;
        raf = requestAnimationFrame(() => { el.dataset.centerMotion = ""; });
      }
    } else {
      el.dataset.centerMotion = "";
      place();
    }
    if (!centered || typeof ResizeObserver !== "function") return () => { if (raf) cancelAnimationFrame(raf); };
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => { if (raf) cancelAnimationFrame(raf); ro.disconnect(); };
  }, [centered, count]);
  const busy = S?.characters.filter((c) => (crew[c.name]?.status ?? "idle") !== "idle").length ?? 0;
  // Opening the bar up (or folding it down) moves everything after it: those glide to their new
  // places, and the bar's own contents fade up.
  const toggle = () => {
    const zone = bar.current?.closest<HTMLElement>(".zone");
    const after: HTMLElement[] = [];
    for (let el = zone?.nextElementSibling; el; el = el.nextElementSibling) after.push(el as HTMLElement);
    glide(() => setSlim((on) => { storeSet("camp-crew", on ? "cards" : "slim"); return !on; }), after, { within: zone?.parentElement, fresh: bar.current });
  };
  return (
    <div className="crew-zone">
      <div className="crew-area">
        <div className={cx("crew-half", opened && "opened")}>
          {opened && S && <div className="crew-head"><span>{w("Crew")}</span><span className="crew-tally">{S.characters.length}{busy > 0 && ` · ${busy} out`}</span></div>}
          <section className={cx("crew", slim && "slim")} aria-label={`The ${w("crew")}`} ref={bar}>
            {S?.characters.map((c) => {
              const st: CrewStatus = crew[c.name] ?? { status: "idle", line: "" };
              const xp = S.xp[c.name] ?? 0;
              const out = quests.filter((q) => q.who === c.name);
              const several = out.length > 1;
              const outLines = several ? `\n${out.map((q) => `• ${q.brief || cap(an("quest"))}: ${q.waiting ? "waiting for your OK" : q.line || "working"}`).join("\n")}` : "";
              const statusText = statusLine(st, out);
              return (
                <div key={c.id} className={cx("member", cClass(c.name), st.status !== "idle" && st.status)} role="button" tabIndex={0}
                  title={slim ? `${c.name}: ${statusText}${outLines}\n${shortModel(c.model)} · ${c.effort} · Lv ${Math.floor(xp / 50) + 1}\n${c.role}\nClick to open ${c.name}'s page.`
                    : `${several ? `${statusText}${outLines}\n\n` : ""}${c.role}\n${c.personality ?? ""}\nClick to open ${c.name}'s page.`} aria-label={`Open ${c.name}'s page`}
                  onClick={() => onOpenAgent(c.id)}
                  onKeyDown={(ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target === ev.currentTarget) { ev.preventDefault(); onOpenAgent(c.id); } }}>
                  <div className="avatar" aria-hidden="true">{pictureOf(c.id, c.emoji)}<AvatarCostume name={c.name} /></div>
                  <div className="member-main">
                    <div className="member-name">
                      <span>{c.name}</span>
                      {several && <span className="member-count" aria-label={`${out.length} ${w("quests")} out`}>×{out.length}</span>}
                      {c.custom && onEdit && (
                        <button type="button" className="member-edit" aria-label={`Edit ${c.name}`} title={`Edit ${c.name}`}
                          onClick={(ev) => { ev.stopPropagation(); onEdit(c); }}>✎</button>
                      )}
                      <span className="member-level" title={`${xp} XP`}>Lv {Math.floor(xp / 50) + 1}</span>
                    </div>
                    <button type="button" className={cx("kit-btn", c.overridden && "custom")} title={c.overridden ? "Custom model (click to change)" : "Change model"}
                      aria-haspopup="dialog" aria-expanded={pickerFor === c.id}
                      onClick={(ev) => { ev.stopPropagation(); onOpenPicker(c, ev.currentTarget); }}>
                      <span>{shortModel(c.model)} · {c.effort}{c.maxTurns !== c.defaultMaxTurns ? ` · ${c.maxTurns} turns` : ""}</span>▾
                    </button>
                    <div className="member-status"><span className="dot" /><span>{statusText}</span></div>
                  </div>
                </div>
              );
            })}
            {opened && S && onAdd && <button type="button" className="crew-add-card" aria-label={`Add ${an("crew")} member`} title={`Add ${an("crew")} member`} onClick={onAdd}>+</button>}
          </section>
          {S && onAdd && !opened && <button type="button" className="hist-icon crew-add" aria-label={`Add ${an("crew")} member`} title={`Add ${an("crew")} member`} onClick={onAdd}>+</button>}
        </div>
      </div>
      {S && (
        <button type="button" className="zone-rail crew-rail" aria-expanded={!slim} aria-label={slim ? `Show more about the ${w("crew")}` : `Show less about the ${w("crew")}`}
          title={slim ? `Open the ${w("crew")} up into cards: level, model, and what each is doing` : `Fold the ${w("crew")} down to a slim strip`} onClick={toggle}>
          <span>{w("Crew")}</span><Icon name={slim ? "chevron" : "chevronUp"} />
        </button>
      )}
    </div>
  );
}
