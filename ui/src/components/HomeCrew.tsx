// The crew over Today's greeting, as a constellation: the Quartermaster in the middle and the others
// round them, each a star you can press. The ring puts their name in the message box; the name under it
// opens their page. While somebody is working, their line says what on. It stands in for the crew bar,
// which is put away while Today is on. What Today hands it is drawn over them: the merged pull requests'
// shooting stars (ShootingStars.tsx).
import type { CSSProperties, ReactNode } from "react";
import { Avatar, Button, LinkButton } from "../parts/parts.tsx";
import { AvatarCostume } from "./Costume.tsx";
import { partCrew, ringOf } from "./CrewPicture.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { statusLine, type CrewStatus } from "../feed/reducer.ts";
import { a, w } from "../utils/words.ts";
import { cClass, handleOf, LEAD, takesQuests } from "../utils/format.ts";
import type { CampState, Character } from "../types/camp.ts";

// Where each of the camp's own stands, in hundredths of the box, and the lines between them. A member you
// added takes the next spare spot; more than there are spots go in a row underneath.
const SPOTS: Record<string, [number, number]> = {
  quartermaster: [50, 50], scout: [23, 28], scribe: [75, 22], artificer: [88, 66], warden: [31, 74], wizard: [60, 12], surveyor: [66, 80],
};
const SPARE: [number, number][] = [[11, 66], [94, 24], [7, 24], [38, 14], [42, 87]];
const JOINS: [string, string][] = [
  ["quartermaster", "scout"], ["quartermaster", "scribe"], ["quartermaster", "artificer"], ["quartermaster", "warden"], ["scout", "warden"],
  ["scribe", "artificer"], ["quartermaster", "wizard"], ["scout", "wizard"], ["quartermaster", "surveyor"], ["artificer", "surveyor"],
];

/** Which spot each member has, and who has none. */
export function crewSpots(members: Pick<Character, "id">[]) {
  const spare = [...SPARE];
  const at = new Map<string, [number, number]>();
  const row: string[] = [];
  for (const { id } of members) {
    const spot = SPOTS[id] ?? spare.shift();
    if (spot) at.set(id, spot);
    else row.push(id);
  }
  return { at, row };
}

type CrewSkyProps = {
  S: CampState;
  store?: FeedStore;
  /** Put their name in the message box: their handle, as the @ menu writes it. */
  onAsk?: (handle: string) => void;
  onOpenAgent?: (id: string) => void;
  onAdd?: () => void;
  children?: ReactNode;
};

function Working({ store, name }: { store: FeedStore; name: string }) {
  const st: CrewStatus | undefined = useFeed(store, (s) => s.crew[name]);
  const quests = useFeed(store, (s) => s.quests);
  if (!st || (st.status !== "active" && st.status !== "waiting")) return null;
  const line = statusLine(st, quests.filter((q) => q.who === name));
  return <span className="crew-star-line" data-status={st.status} title={line}>{line}</span>;
}

export function HomeCrew({ S, store, onAsk, onOpenAgent, onAdd, children }: CrewSkyProps) {
  const members = (S.characters ?? []).filter(takesQuests);
  if (!members.length) return null;
  const { at, row } = crewSpots(members);
  const joins = [...JOINS];
  // A member you added is joined to whoever stands nearest.
  for (const [id, [x, y]] of at) {
    if (id in SPOTS) continue;
    const near = [...at].filter(([o]) => o in SPOTS).sort((a, b) => Math.hypot(a[1][0] - x, a[1][1] - y) - Math.hypot(b[1][0] - x, b[1][1] - y))[0];
    if (near) joins.push([near[0], id]);
  }
  const star = (c: Character) => {
    const spot = at.get(c.id);
    return (
      <li key={c.id} className="crew-star" data-lead={c.id === LEAD || undefined} style={spot && { "--x": `${spot[0]}%`, "--y": `${spot[1]}%` } as CSSProperties}>
        <LinkButton icon={false} className="crew-star-ring" aria-label={`Ask ${c.name}`} title={`Ask ${c.name}: ${c.role}`} onClick={() => onAsk?.(handleOf(c))}>
          <Avatar crew={partCrew(c.id)} size={c.id === LEAD ? 56 : 44} {...ringOf(c.id, c.emoji)} initial={c.name} className={cClass(c.name) || undefined} over={<AvatarCostume name={c.name} />} />
        </LinkButton>
        <LinkButton icon={false} className="crew-star-name" title={`Open ${c.name}'s page`} onClick={() => onOpenAgent?.(c.id)}>{c.name}</LinkButton>
        {store && <Working store={store} name={c.name} />}
      </li>
    );
  };
  return (
    <div className="crew-sky">
      <svg className="crew-sky-joins" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {joins.map(([a, b]) => {
          const p = at.get(a), q = at.get(b);
          return p && q && <line key={`${a}-${b}`} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} />;
        })}
      </svg>
      <ul className="crew-sky-stars" aria-label={`The ${w("crew")}`}>{members.filter((c) => at.has(c.id)).map(star)}</ul>
      {row.length > 0 && <ul className="crew-sky-row" aria-label={`More of the ${w("crew")}`}>{members.filter((c) => row.includes(c.id)).map(star)}</ul>}
      {onAdd && <Button variant="quiet" icon="plus" className="crew-sky-add" aria-label={`Add ${a("member")}`} title={`Add ${a("member")}`} onClick={onAdd} />}
      {children}
    </div>
  );
}
