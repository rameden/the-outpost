// The Walkthrough's map, worked out: which stars a change draws and where each stands. Pure, so the
// same change always draws the same map: nothing here is random, reads the clock or touches the page.
//
// skyOf() reads a walkthrough's stops and facts into stars and lines, by the map's rules: a star is
// one changed piece in one stop (a piece with edits for two stops is a star in both, sized by that
// stop's lines), a stop's tests fold into one mark and so do its types with their imports and
// comments, unchanged code that uses a changed piece is a hollow star, and unchanged code three or
// more changed pieces share is a hub. smallMap() then places one stop's stars for the card in the
// conversation (Card.tsx). The full-screen page lays every stop out in columns from the same sky.

import { foldOf, hasName, isTypeKind, type Facts, type Fold, type Piece, type Stop } from "../../../src/shared/walkthrough.ts";

/** How a star is drawn: a filled star for a piece the change added, edited or took out; a hollow one
 *  for unchanged code that uses a changed piece; a ring with a dot for a hub; a hollow one with a
 *  count for the callers a folded map leaves out. With `fold`, three small stars in its colour. */
export type Mark = "new" | "changed" | "removed" | "caller" | "hub" | "more";

export type Star = {
  id: string;        // its own on the map: "<stop>:<piece id>", "<stop>:tests", "<stop>:uses:<file>#<name>", "<stop>:<hub id>"
  stop: number;      // the stop it stands in, from 0
  mark: Mark;
  fold?: Fold;       // it stands for several pieces of one kind
  name: string;      // as it's labelled: "badgesShown()", "4 tests", "+3 more"
  file: string;      // "" for a fold over several files
  line: number;
  added: number;     // the lines of this stop's edits in it
  removed: number;
  count: number;     // the pieces it stands for; for a hub, how many stars use it; for "more", the callers left out
  pieces: string[];  // the changed pieces it stands for, by id (none for unchanged code)
};

/** A line: `from` uses `to`. soft: it reaches unchanged code that uses the change (drawn dashed).
 *  within: both ends are in one stop. */
export type Edge = { from: string; to: string; soft: boolean; within: boolean };
export type Sky = { stars: Star[]; edges: Edge[] };

// A folded map draws this many callers of a stop and counts the rest, and this many hubs.
const CALLERS_SHOWN = 2, HUBS_SHOWN = 3, HUB_USERS = 3;
const FOLD_WORD: Record<string, string> = { type: "types", imports: "imports", comment: "comments" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A piece's name as the map writes it: a function with its brackets, as the stops' words do. */
export const starName = (p: Pick<Piece, "kind" | "name">): string => (hasName(p) && (p.kind === "function" || p.kind === "method") ? `${p.name}()` : p.name);

/** The stars and lines of a walkthrough. fold (the default): by the fold rule, with the hubs and
 *  callers cut to what a folded map shows; false: every piece a star, every hub and caller drawn. */
export function skyOf(stops: readonly Pick<Stop, "edits">[], facts: Pick<Facts, "pieces" | "uses" | "callers" | "hubs">, o: { fold?: boolean } = {}): Sky {
  const fold = o.fold !== false;
  const stars: Star[] = [];
  const at = new Map<string, Map<number, string>>(); // a piece → the star it's drawn as, by stop
  const put = (piece: string, stop: number, star: string) => { let m = at.get(piece); if (!m) at.set(piece, (m = new Map())); m.set(stop, star); };

  stops.forEach((stop, i) => {
    const own = new Set(stop.edits);
    const folded: Record<"tests" | "types", { piece: Piece; added: number; removed: number }[]> = { tests: [], types: [] };
    const one = ({ piece, added, removed }: { piece: Piece; added: number; removed: number }) => {
      const id = `${i}:${piece.id}`;
      stars.push({ id, stop: i, mark: piece.state, name: starName(piece), file: piece.file, line: piece.line, added, removed, count: 1, pieces: [piece.id] });
      put(piece.id, i, id);
    };
    for (const piece of facts.pieces) {
      const mine = piece.edits.filter((e) => own.has(e.id));
      if (!mine.length) continue;
      const here = { piece, added: mine.reduce((n, e) => n + e.added.length, 0), removed: mine.reduce((n, e) => n + e.removed.length, 0) };
      const into = fold ? foldOf(piece) : null;
      if (into === "tests" || into === "types") folded[into].push(here); else one(here);
    }
    for (const kind of ["types", "tests"] as const) {
      const all = folded[kind];
      if (all.length === 1) one(all[0]); // (one piece isn't a fold: it's drawn as itself)
      if (all.length < 2) continue;
      const id = `${i}:${kind}`;
      const words = kind === "tests" ? "tests" : list([...new Set(all.map(({ piece }) => FOLD_WORD[piece.kind] ?? "types"))]);
      const files = new Set(all.map(({ piece }) => piece.file));
      stars.push({
        id, stop: i, fold: kind, mark: all.every(({ piece }) => piece.state === "new") ? "new" : "changed", name: `${all.length} ${words}`,
        file: files.size === 1 ? all[0].piece.file : "", line: files.size === 1 ? all[0].piece.line : 0,
        added: all.reduce((n, x) => n + x.added, 0), removed: all.reduce((n, x) => n + x.removed, 0), count: all.length, pieces: all.map(({ piece }) => piece.id),
      });
      for (const { piece } of all) put(piece.id, i, id);
    }
  });

  const seen = new Set<string>(), edges: Edge[] = [];
  const join = (from: string, to: string, soft: boolean, within: boolean) => {
    if (from === to || seen.has(`${from}>${to}`)) return;
    seen.add(`${from}>${to}`); edges.push({ from, to, soft, within });
  };
  // A use joins the two pieces where they share a stop. Where they share none, it joins the first
  // stop each is in: a line that leaves its stop.
  for (const use of facts.uses) {
    const a = at.get(use.from), b = at.get(use.to);
    if (!a || !b) continue;
    const shared = [...a.keys()].filter((i) => b.has(i));
    if (shared.length) for (const i of shared) join(a.get(i)!, b.get(i)!, false, true);
    else join(a.values().next().value!, b.values().next().value!, false, false);
  }

  // What uses a changed piece and didn't change itself, in the first stop it reaches into. Code
  // before tests, so a folded map's two are the callers a reader would name.
  const callers = new Map<number, { name: string; file: string; line: number; test: boolean; uses: Set<string> }[]>();
  for (const c of facts.callers) {
    const reached = c.uses.flatMap((u) => [...(at.get(u)?.entries() ?? [])]);
    if (!reached.length) continue;
    const stop = Math.min(...reached.map(([i]) => i));
    const here = callers.get(stop) ?? [];
    callers.set(stop, here);
    here.push({ name: c.kind === "function" || c.kind === "method" ? `${c.name}()` : c.name, file: c.file, line: c.line, test: c.test || c.kind === "test", uses: new Set(reached.filter(([i]) => i === stop).map(([, star]) => star)) });
  }
  for (const [stop, found] of [...callers].sort((a, b) => a[0] - b[0])) {
    const all = [...found.filter((c) => !c.test), ...found.filter((c) => c.test)];
    const shown = fold ? all.slice(0, CALLERS_SHOWN) : all, rest = all.slice(shown.length);
    for (const c of shown) {
      const id = `${stop}:uses:${c.file}#${c.name}`;
      if (stars.some((s) => s.id === id)) continue;
      stars.push({ id, stop, mark: "caller", name: c.name, file: c.file, line: c.line, added: 0, removed: 0, count: 1, pieces: [] });
      for (const u of c.uses) join(id, u, true, true);
    }
    if (rest.length) {
      const id = `${stop}:more`;
      stars.push({ id, stop, mark: "more", name: `+${rest.length} more`, file: "", line: 0, added: 0, removed: 0, count: rest.length, pieces: [] });
      for (const u of new Set(rest.flatMap((c) => [...c.uses]))) join(id, u, true, true);
    }
  }

  // What several changed pieces share and the change didn't touch. A hub stands in the stop most of
  // its users are in. Folded: only what three or more stars share, and no types (the changed types
  // are folded too, so a type they share ties nothing a reader can see).
  const hubs = new Map<number, { star: Star; users: string[] }[]>();
  for (const h of facts.hubs) {
    const tally = new Map<number, Set<string>>();
    for (const u of h.users) for (const [i, star] of at.get(u) ?? []) tally.set(i, (tally.get(i) ?? new Set()).add(star));
    if (!tally.size) continue;
    const [stop, users] = [...tally].sort((a, b) => b[1].size - a[1].size || a[0] - b[0])[0];
    if (users.size < (fold ? HUB_USERS : 2) || (fold && isTypeKind(h.kind))) continue;
    const star: Star = { id: `${stop}:${h.id}`, stop, mark: "hub", name: h.kind === "function" || h.kind === "method" ? `${h.name}()` : h.name, file: h.file, line: h.line, added: 0, removed: 0, count: users.size, pieces: [] };
    hubs.set(stop, [...(hubs.get(stop) ?? []), { star, users: [...users] }]);
  }
  for (const [, found] of [...hubs].sort((a, b) => a[0] - b[0])) {
    const all = found.sort((a, b) => b.users.length - a.users.length);
    for (const h of fold ? all.slice(0, HUBS_SHOWN) : all) { stars.push(h.star); for (const u of h.users) join(u, h.star.id, false, true); }
  }
  return { stars, edges };
}

/** What a star says when it's pointed at: what it is, where, and how much of it changed. */
export function starTitle(s: Star): string {
  const where = s.file ? `${s.file}${s.line ? `:${s.line}` : ""}` : "";
  const lines = `+${s.added} −${s.removed}`;
  if (s.mark === "hub") return `${s.name}  ${where}\nUnchanged code that ${plural(s.count, "changed piece uses", "changed pieces use")}`;
  if (s.mark === "caller") return `${s.name}  ${where}\nUses what changed, and didn't change itself`;
  if (s.mark === "more") return `${plural(s.count, "more thing uses", "more things use")} what changed`;
  if (s.fold) return `${s.name}${where ? `  ${where}` : ""}\n${lines}`;
  return `${s.name}  ${where}\n${s.mark === "new" ? "New" : s.mark === "removed" ? "Removed" : "Changed"}, ${lines}`;
}

// ---------- The small map ----------
// One stop's stars in rows across the card: what they share first, then the changed pieces in the
// order the facts have them, the folds, and last the unchanged code that uses them. The stars of a
// row share its width evenly, so three stars fill the card as well as six do.

export type Placed = Star & { x: number; y: number; r: number; label: string };
export type Drawn = Edge & { d: string };
export type SmallMap = { width: number; height: number; stars: Placed[]; lines: Drawn[] };

const WIDTH = 560, PER_ROW = 6, ROW = 78, TOP = 40, FOOT = 34, GAP = 4, CHAR = 6.4;
const RANK = (s: Star) => (s.mark === "hub" ? 0 : s.mark === "caller" || s.mark === "more" ? 4 : s.fold === "types" ? 2 : s.fold === "tests" ? 3 : 1);
const round = (n: number) => Math.round(n * 10) / 10;

/** A star's size: by the lines changed for a piece, by its users for a hub. */
export function starRadius(s: Star): number {
  if (s.mark === "hub") return Math.min(12, 5 + s.count);
  if (s.mark === "caller" || s.mark === "more") return 5;
  if (s.fold) return 9;
  return round(Math.max(5, Math.min(15, 3.5 + Math.sqrt(s.added + s.removed) * 1.2)));
}

const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, Math.max(1, most - 1))}…`);

/** One stop of a sky, placed for the card. Lines are the ones inside the stop. */
export function smallMap(sky: Sky, stop = 0, o: { width?: number; perRow?: number } = {}): SmallMap {
  const width = o.width ?? WIDTH, most = Math.max(1, o.perRow ?? PER_ROW);
  const mine = sky.stars.filter((s) => s.stop === stop);
  const order = mine.map((s, i) => ({ s, i })).sort((a, b) => RANK(a.s) - RANK(b.s) || a.i - b.i).map(({ s }) => s);
  const rows = Math.ceil(order.length / most), per = Math.ceil(order.length / Math.max(1, rows)) || 1, cell = width / per;
  const stars: Placed[] = order.map((s, k) => ({
    ...s, r: starRadius(s), x: round(cell * (k % per) + cell / 2), y: TOP + Math.floor(k / per) * ROW,
    label: cut(s.name, Math.max(4, Math.floor((cell - 8) / CHAR))),
  }));
  const by = new Map(stars.map((s) => [s.id, s]));
  const lines: Drawn[] = [];
  sky.edges.forEach((e, k) => {
    const a = by.get(e.from), b = by.get(e.to);
    if (!a || !b) return;
    lines.push({ ...e, d: pathOf(a, b, cell, k) });
  });
  return { width, height: stars.length ? TOP + (rows - 1) * ROW + FOOT : 0, stars, lines };
}

// A line from one star's edge to another's. Neighbours in a row are joined straight across; two
// further apart in a row go over the stars between them; two in different rows curve across, or
// out to one side and back when they stand one above the other.
function pathOf(a: Placed, b: Placed, cell: number, k: number): string {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dy) < 1) {
    const dir = dx > 0 ? 1 : -1;
    if (Math.abs(dx) <= cell * 1.5) return `M${round(a.x + dir * (a.r + GAP))} ${a.y} L${round(b.x - dir * (b.r + GAP))} ${b.y}`;
    // (Over, but never past the top of its own row: the row's stars start TOP below it.)
    const y1 = a.y - a.r - GAP, y2 = b.y - b.r - GAP, lift = Math.max(4, Math.min(12 + Math.abs(dx) / cell * 5, Math.min(y1, y2) - (a.y - TOP + 2)));
    return `M${a.x} ${round(y1)} C${round(a.x + dx * 0.25)} ${round(Math.min(y1, y2) - lift)} ${round(b.x - dx * 0.25)} ${round(Math.min(y1, y2) - lift)} ${b.x} ${round(y2)}`;
  }
  if (Math.abs(dx) > 1) {
    const dir = dx > 0 ? 1 : -1, x1 = a.x + dir * (a.r + GAP), x2 = b.x - dir * (b.r + GAP), mx = (x2 - x1) / 2;
    return `M${round(x1)} ${a.y} C${round(x1 + mx)} ${a.y} ${round(x2 - mx)} ${b.y} ${round(x2)} ${b.y}`;
  }
  const side = k % 2 ? 1 : -1, out = 22 + Math.min(26, Math.abs(dy) * 0.1), x1 = a.x + side * (a.r + GAP), x2 = b.x + side * (b.r + GAP);
  return `M${round(x1)} ${a.y} C${round(x1 + side * out)} ${a.y} ${round(x2 + side * out)} ${b.y} ${round(x2)} ${b.y}`;
}
