// Memory → By member: what changed on its own at the top, then every place memory is kept down the
// left: you (the note the whole crew shares), each crew member with their avatar, and each project.
// Each says what it holds (rules and notes), how full it is and what's waiting for your say about it;
// the one you pick opens on the right (MemoryLines.tsx, that place only). Crew names, emoji and
// colours are theirs as they are now, so they follow the pack that's on.

import type { ReactNode } from "react";
import { memoryKey, memoryWhere } from "../feed/conversation.ts";
import type { CampState, MemoryPlace } from "../types/camp.ts";
import { cClass, cx } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import { Avatar, NavItem, NavList, NavSection, SettingsNote, type Crew as PartCrew, type IconName } from "../parts/parts.tsx";
import { AvatarCostume } from "./Costume.tsx";
import { isSix, ringOf } from "./CrewPicture.tsx";
import { AutoChanges } from "../settings/AutoChanges.tsx";
import { MemoryLines } from "../settings/MemoryLines.tsx";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// avatar: a crew member's ring, as the crew bar draws it (the catalog's Avatar at 22px). icon: a place that isn't a member.
type Entry = { key: string; where: string; name: string; avatar?: ReactNode; icon?: IconName; m?: MemoryPlace };

// One place in the list: its picture and name, what it holds and how full it is, and a count of
// what waits for your say about it.
function RailItem({ e, on, waiting, onPick }: { e: Entry; on: boolean; waiting: number; onPick: (key: string) => void }) {
  const { m } = e;
  const rules = m?.rules?.length ?? 0, notes = m?.lines.length ?? 0;
  const full = m && m.limit ? Math.min(100, Math.round((m.size / m.limit) * 100)) : 0;
  const held = `${count(rules, "rule")} · ${count(notes, "note")}`;
  const over = !!m && m.unloaded > 0;
  return (
    <NavItem icon={e.icon} current={on} count={waiting || undefined} needs countTitle={waiting ? `${waiting} waiting for your say` : undefined}
      aria-label={`${e.name}: ${held}${waiting ? `, ${waiting} waiting for you` : ""}`}
      title={`${held}. ${m ? `${m.size.toLocaleString()} of ${m.limit.toLocaleString()} characters${over ? ": the oldest no longer fit in a prompt" : ""}` : "Nothing remembered yet"}${waiting ? `\n${waiting} waiting for your say` : ""}`}
      aside={<span className={cx(over ? "mem-over" : full >= 80 && "mem-near")}>{full}%</span>} onClick={() => onPick(e.key)}>
      {e.avatar}{e.name}
    </NavItem>
  );
}

export function MemoryRail({ S, member, onPick, refresh, onOpenInbox }: {
  S: CampState; member?: string; onPick: (key: string) => void; refresh: () => void; onOpenInbox?: () => void;
}) {
  const places = S.memory ?? [];
  const at = (where: string) => places.find((p) => p.where === where);
  const crew: Entry[] = (S.characters ?? []).map((c) => ({
    key: c.id, where: `agent:${c.id}`, name: c.name, m: at(`agent:${c.id}`),
    avatar: <Avatar crew={isSix(c.id) ? c.id as PartCrew : "other"} size={22} className={cClass(c.name) || undefined} {...ringOf(c.id, c.emoji)} over={<AvatarCostume name={c.name} />} />,
  }));
  const about = at("about");
  const you: Entry[] = about ? [{ key: "you", where: "about", name: "About you", avatar: <Avatar crew="other" size={22} initial="Y" />, m: about }] : [];
  const projects: Entry[] = places.filter((p) => p.kind === "project").map((p) => ({
    key: memoryKey(p.where), where: p.where, name: p.name.replace(/'s notes$/, ""), icon: "folder", m: p,
  }));
  const all = [...you, ...crew, ...projects];
  const picked = (member && all.find((e) => e.where === memoryWhere(member))) || crew[0] || all[0];
  const waitingAt = (where: string) => (S.memoryProposals ?? []).filter((p) => (p.where ?? "") === where).length;
  const item = (e: Entry) => <RailItem key={e.key} e={e} on={e === picked} waiting={waitingAt(e.where)} onPick={onPick} />;
  return (
    <>
      <AutoChanges auto={S.memoryAuto} refresh={refresh} />
      <SettingsNote>Only the newest part of each memory fits in a prompt; the rest is still on disk, and the {w("crew")} can search it with <code>recall</code> (along with past sessions, this project's earlier conversations and the wiki).</SettingsNote>
      <div className="mem-crew">
        <nav className="mem-rail" aria-label="Where memory is kept">
          <NavList>{you.map(item)}</NavList>
          <NavSection label={w("Crew")} />
          <NavList>{crew.map(item)}</NavList>
          {projects.length > 0 && <><NavSection label="Projects" /><NavList>{projects.map(item)}</NavList></>}
        </nav>
        <div className="mem-crew-view">
          {picked && <MemoryLines S={S} refresh={refresh} where={picked.where} onOpenInbox={onOpenInbox} />}
        </div>
      </div>
    </>
  );
}
