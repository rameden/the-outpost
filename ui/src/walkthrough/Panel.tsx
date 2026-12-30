// The Walkthrough page's panel: the words beside the map. At a stop it says what the stop is for,
// what to watch for, a line to say and one question to check yourself (the answer behind a press),
// then the stop's pieces, and what of the change is in no stop. With a star picked it shows that
// piece: what it is and where, the other stop it's also in, what it uses and what uses it, and what
// this stop changed in it, as the app's own diff.
//
// A map can't show what a line of code now says; this is where that is read.

import { useMemo } from "react";
import { editsOf, type Edit, type Piece, type PieceKind, type Walkthrough } from "../../../src/shared/walkthrough.ts";
import { DiffTable } from "../components/DiffTable.tsx";
import { Button } from "../parts/parts.tsx";
import type { DiffRow } from "../utils/diff.ts";
import { plural } from "../utils/format.ts";
import { NotInStop, StopWords } from "./Card.tsx";
import { starRadius, type Sky, type Star } from "./layout.ts";
import { Mark } from "./SmallMap.tsx";

const KIND: Record<PieceKind, string> = {
  function: "function", method: "method", class: "class", module: "module", constant: "constant", type: "type", test: "test",
  imports: "import lines", comment: "comment", code: "lines outside any definition", file: "file", generated: "generated file",
};
const changed = (s: Star) => s.mark === "new" || s.mark === "changed" || s.mark === "removed";
const where = (s: { file: string; line: number }) => (s.file ? `${s.file}${s.line ? `:${s.line}` : ""}` : "");
const short = (file: string) => file.slice(file.lastIndexOf("/") + 1);
const counts = (s: { added: number; removed: number }) => `+${s.added} −${s.removed}`;

/** An edit's lines as the diff draws them: what it took out beside what it put in, by line number. */
export function rowsOf(edits: readonly Edit[]): DiffRow[] {
  const rows: DiffRow[] = [];
  edits.forEach((e, i) => {
    if (i) rows.push({ kind: "hunk", left: null, right: null, label: `line ${e.line}` });
    for (let k = 0; k < Math.max(e.removed.length, e.added.length); k++) {
      rows.push({ kind: "changed", left: k < e.removed.length ? { n: e.was + k, text: e.removed[k] } : null, right: k < e.added.length ? { n: e.line + k, text: e.added[k] } : null });
    }
  });
  return rows;
}

// A star as a row to press: its mark as the map draws it, its name, and how much changed or where it is.
function StarRow({ s, from, onPick }: { s: Star; from: number; onPick: (id: string) => void }) {
  const r = s.fold ? 9 : Math.max(4, Math.min(8, starRadius(s) * 0.6));
  return (
    <li>
      <Button variant="quiet" className="walk-row" onClick={() => onPick(s.id)} title={where(s) || undefined}>
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><Mark s={s} x={10} y={10} r={r} /></svg>
        <code>{s.name}</code>
        <span className="walk-row-meta">{s.stop !== from ? `stop ${s.stop + 1} · ` : ""}{changed(s) ? counts(s) : s.file ? `${short(s.file)}${s.line ? `:${s.line}` : ""}` : ""}</span>
      </Button>
    </li>
  );
}
function Rows({ head, stars, from, onPick }: { head: string; stars: readonly Star[]; from: number; onPick: (id: string) => void }) {
  if (!stars.length) return null;
  return (
    <div>
      <h4 className="walk-head">{head}</h4>
      <ul className="walk-rows">{stars.map((s) => <StarRow key={s.id} s={s} from={from} onPick={onPick} />)}</ul>
    </div>
  );
}

function PieceDiff({ piece, own }: { piece: Piece; own: ReadonlySet<string> }) {
  const rows = useMemo(() => rowsOf(piece.edits.filter((e) => own.has(e.id))), [piece, own]);
  return (
    <DiffTable path={`${short(piece.file)}${piece.line ? `:${piece.line}` : ""}`} rows={rows} layout="unified" label={`What changed in ${piece.name}`}>
      {rows.length ? undefined : piece.kind === "generated" ? "A program wrote this file: it's counted, and not read." : "Nothing of it to show as lines."}
    </DiffTable>
  );
}

// stop: the one you're at, from 0. pick: the star whose piece is shown in place of the stop's words.
// onPick: go to a star (and to its stop, when it's in another), or with null back to the stop's words.
export function Panel({ w, sky, stop, pick, onStop, onPick }: {
  w: Walkthrough; sky: Sky; stop: number; pick: string | null; onStop: (stop: number) => void; onPick: (star: string | null) => void;
}) {
  const at = useMemo(() => new Map(sky.stars.map((s) => [s.id, s])), [sky]);
  const pieces = useMemo(() => new Map(w.facts.pieces.map((p) => [p.id, p])), [w]);
  const here = w.stops[stop], star = pick ? at.get(pick) : undefined;
  const own = useMemo(() => new Set(here?.edits ?? []), [here]);
  if (!here) return null;

  if (!star) {
    const mine = sky.stars.filter((s) => s.stop === stop && changed(s)).sort((a, b) => b.added + b.removed - (a.added + a.removed));
    const joined = sky.edges.some((e) => at.get(e.from)?.stop === stop && at.get(e.to)?.stop === stop) || sky.repeats.some((r) => r.stars.filter((id) => at.get(id)?.stop === stop).length > 1);
    const files = new Set([...editsOf(w.facts)].filter(([id]) => own.has(id)).map(([, x]) => x.piece.file));
    const unfollowed = w.facts.unfollowed.filter((f) => files.has(f)).length;
    return (
      <div className="walk-panel-body">
        <p className="walk-quiet" role="status">Stop {stop + 1} of {w.stops.length}</p>
        <h3 className="walk-title">{here.title}</h3>
        <StopWords key={stop} stop={here} say />
        {!joined && mine.length > 1 && (
          <p className="walk-note">Nothing joins this stop's pieces on the map: none of them uses another, and they share no unchanged code. What they have in common is what the stop is for.</p>
        )}
        {unfollowed > 0 && (
          <p className="walk-note">{unfollowed === 1 ? "What uses what couldn't be followed in one of this stop's files, so its stars may have lines missing." : `What uses what couldn't be followed in ${unfollowed} of this stop's files, so their stars may have lines missing.`}</p>
        )}
        <Rows head={`In this stop: ${mine.length}`} stars={mine} from={stop} onPick={onPick} />
        <NotInStop w={w} />
        <div className="walk-nav">
          <Button disabled={stop === 0} onClick={() => onStop(stop - 1)}>Back</Button>
          <Button disabled={stop === w.stops.length - 1} onClick={() => onStop(stop + 1)}>Next stop</Button>
        </div>
      </div>
    );
  }

  const mine = star.pieces.map((id) => pieces.get(id)).filter((p): p is Piece => !!p);
  const one = mine.length === 1 && !star.fold ? mine[0] : undefined;
  const says = star.mark === "hub" ? `Unchanged. ${star.count} changed ${plural(star.count, "piece uses", "pieces use")} it.`
    : star.mark === "caller" ? "Unchanged. It uses what this change touched."
    : star.mark === "more" ? "Unchanged code that uses what this stop changed."
    : star.fold ? `Folded: ${star.count} ${plural(star.count, "piece")}, ${counts(star)}`
    : `${star.mark === "new" ? "New" : star.mark === "removed" ? "Removed" : "Changed"} ${one ? KIND[one.kind] : "piece"} · ${counts(star)}`;
  const uses = sky.edges.filter((e) => e.from === star.id).map((e) => at.get(e.to)).filter((s): s is Star => !!s);
  const usedBy = sky.edges.filter((e) => e.to === star.id).map((e) => at.get(e.from)).filter((s): s is Star => !!s);
  const also = (star.also ?? []).map((id) => at.get(id)).filter((s): s is Star => !!s);
  const repeats = sky.repeats.filter((r) => r.stars.includes(star.id));
  return (
    <div className="walk-panel-body">
      <div><Button small variant="quiet" icon="chevronLeft" onClick={() => onPick(null)}>Stop {stop + 1}: {here.title}</Button></div>
      <h3 className="walk-title walk-title--code">{star.name}</h3>
      <p className="walk-note">{says}</p>
      {where(star) && <p className="walk-where">{where(star)}</p>}
      {also.length > 0 && (
        <div>
          <h4 className="walk-head">Also in</h4>
          <p className="walk-note">This stop owns some of its edits and another owns the rest, so it stands in both. Here you see this stop's.</p>
          <ul className="walk-rows">
            {also.map((s) => (
              <li key={s.id}><Button variant="quiet" className="walk-row" onClick={() => onPick(s.id)}>
                <b>{s.stop + 1}</b><span className="walk-row-name">{w.stops[s.stop]?.title}</span><span className="walk-row-meta">{counts(s)}</span>
              </Button></li>
            ))}
          </ul>
        </div>
      )}
      {repeats.map((r) => (
        <Rows key={r.id} head={`The same ${r.lines} ${plural(r.lines, "line")}, added in ${r.stars.length - 1} other ${plural(r.stars.length - 1, "place")}`}
          stars={r.stars.filter((id) => id !== star.id).map((id) => at.get(id)).filter((s): s is Star => !!s)} from={stop} onPick={onPick} />
      ))}
      <Rows head={`Uses: ${uses.length}`} stars={uses} from={stop} onPick={onPick} />
      <Rows head={`Used by: ${usedBy.length}`} stars={usedBy} from={stop} onPick={onPick} />
      {star.inside && (
        <div>
          <h4 className="walk-head">Inside</h4>
          <ul className="walk-inside">{star.inside.map((c, i) => <li key={i}><code>{c.name}</code><span className="walk-where">{short(c.file)}:{c.line}</span></li>)}</ul>
        </div>
      )}
      {mine.length > 0 && (
        <div className="walk-diffs">
          <h4 className="walk-head">{one ? "What this stop changed in it" : `What this stop changed in them: ${mine.length}`}</h4>
          {mine.map((p) => (
            <div key={p.id} className="walk-diff">
              {!one && <p className="walk-diff-name"><code>{p.name}</code></p>}
              <PieceDiff piece={p} own={own} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
