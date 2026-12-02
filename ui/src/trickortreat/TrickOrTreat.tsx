// Trick or treat: while the Halloween decoration is on, the pumpkin after Today's date is a door to
// knock on. Someone from the crew answers with a trick (a joke on the page that undoes itself) or a
// treat (a burst of sweets or confetti), and says which in a short line beside it. A knock in the
// few seconds after another isn't answered. For anyone who has asked for less motion, the line
// alone says what would have happened. What can be answered, and how, is in tricks.ts.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useSeason } from "../stores/themes.store.ts";
import { crewName } from "../utils/format.ts";
import { motionOK } from "../utils/motion.ts";
import { w } from "../utils/words.ts";
import { answerId, choose, GAP_MS, line, pieces, playTrick, ready, type Piece } from "./tricks.ts";

const BURST_MS = 1200; // how long a treat's pieces are on the page
const LINE_MS = 6000;  // how long the line stays after a knock

export function TrickOrTreat() {
  const season = useSeason();
  return season === "halloween" ? <Door /> : null;
}

function Door() {
  const [said, setSaid] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [burst, setBurst] = useState<{ n: number; treat: string; pieces: Piece[] } | null>(null);
  const lastAt = useRef(0), last = useRef<string | null>(null), n = useRef(0);
  const undo = useRef<(() => void) | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };

  // Leaving Today (or Halloween ending) takes a trick off at once, and stops what's still to come.
  useEffect(() => () => { undo.current?.(); timers.current.forEach(clearTimeout); }, []);

  const knock = () => {
    const now = Date.now();
    if (!ready(now, lastAt.current)) return;
    lastAt.current = now;
    const a = choose(Math.random, last.current);
    last.current = answerId(a);
    const moving = motionOK();
    setSaid(line(a, crewName(a.who), !moving));
    setWaiting(true);
    later(() => setWaiting(false), GAP_MS);
    const mine = ++n.current;
    later(() => { if (n.current === mine) setSaid(""); }, LINE_MS);
    if (!moving) return;
    if (a.kind === "trick") { undo.current?.(); undo.current = playTrick(a.trick.id); }
    else {
      setBurst({ n: mine, treat: a.treat.id, pieces: pieces(18) });
      later(() => setBurst((b) => (b?.n === mine ? null : b)), BURST_MS);
    }
  };

  return (
    <span className="tot">
      {/* aria-disabled, not disabled, so the button keeps its place under the keyboard while it waits. */}
      <button type="button" className="tot-door" aria-label="Trick or treat" aria-disabled={waiting || undefined}
        title={waiting ? "Someone's just answered: knock again in a moment" : `Trick or treat: knock, and someone from the ${w("crew")} answers`}
        onClick={knock} />
      {burst && (
        <span className={`tot-burst tot-${burst.treat}`} key={burst.n} aria-hidden="true">
          {burst.pieces.map((p, i) => (
            <i key={i} className={`tot-piece b${p.colour}`} style={{ "--dx": `${p.dx}px`, "--dy": `${p.dy}px`, "--turn": `${p.turn}deg` } as CSSProperties} />
          ))}
        </span>
      )}
      <span className="tot-line" role="status">{said}</span>
    </span>
  );
}
