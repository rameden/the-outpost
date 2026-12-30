// The Walkthrough's map, worked out: which stars a change draws and where each stands. Pure, so the
// same change always draws the same map: nothing here is random, reads the clock or touches the page.
//
// skyOf() reads a walkthrough's stops and facts into stars and lines, by the map's rules: a star is
// one changed piece in one stop (a piece with edits for two stops is a star in both, sized by that
// stop's lines), a stop's tests fold into one mark and so do its types with their imports and
// comments, unchanged code that uses a changed piece is a hollow star, and unchanged code three or
// more changed pieces share is a hub. smallMap() then places one stop's stars for the card in the
// conversation (Card.tsx), and pageMap() every stop's in columns for the full-screen page (Map.tsx).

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
  also?: string[];   // the stars the same piece is in other stops, where it has edits for more than one
  inside?: { name: string; file: string; line: number; test: boolean }[]; // for "more": the callers it counts
};

/** A line: `from` uses `to`. soft: it reaches unchanged code that uses the change (drawn dashed).
 *  within: both ends are in one stop. */
export type Edge = { from: string; to: string; soft: boolean; within: boolean };
/** One edit made in several places: the stars it's in, in the map's order, and how many lines each shares. */
export type Repeated = { id: string; lines: number; stars: string[] };
export type Sky = { stars: Star[]; edges: Edge[]; repeats: Repeated[] };

// A folded map draws this many callers of a stop and counts the rest, and this many hubs.
const CALLERS_SHOWN = 2, HUBS_SHOWN = 3, HUB_USERS = 3;
const FOLD_WORD: Record<string, string> = { type: "types", imports: "imports", comment: "comments" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A piece's name as the map writes it: a function with its brackets, as the stops' words do. */
export const starName = (p: Pick<Piece, "kind" | "name">): string => (hasName(p) && (p.kind === "function" || p.kind === "method") ? `${p.name}()` : p.name);

/** The stars and lines of a walkthrough. fold (the default): by the fold rule, with the hubs and
 *  callers cut to what a folded map shows; false: every piece a star, every hub and caller drawn. */
export function skyOf(stops: readonly Pick<Stop, "edits">[], facts: Pick<Facts, "pieces" | "uses" | "callers" | "hubs"> & Partial<Pick<Facts, "repeats">>, o: { fold?: boolean } = {}): Sky {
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
      // One type, or one file's imports, isn't a fold: it's drawn as itself. Tests fold even when
      // there's one: a test's name is a sentence, and cut to fit under a star it says nothing.
      if (all.length === 1 && kind === "types") one(all[0]);
      if (all.length < (kind === "tests" ? 1 : 2)) continue;
      const id = `${i}:${kind}`;
      const words = kind === "tests" ? (all.length === 1 ? "test" : "tests") : list([...new Set(all.map(({ piece }) => FOLD_WORD[piece.kind] ?? "types"))]);
      const files = new Set(all.map(({ piece }) => piece.file));
      stars.push({
        id, stop: i, fold: kind, mark: all.every(({ piece }) => piece.state === "new") ? "new" : "changed", name: `${all.length} ${words}`,
        file: files.size === 1 ? all[0].piece.file : "", line: files.size === 1 ? all[0].piece.line : 0,
        added: all.reduce((n, x) => n + x.added, 0), removed: all.reduce((n, x) => n + x.removed, 0), count: all.length, pieces: all.map(({ piece }) => piece.id),
      });
      for (const { piece } of all) put(piece.id, i, id);
    }
  });
  // A piece with edits for more than one stop: each of its stars knows the others.
  for (const s of stars) {
    if (s.fold) continue;
    const others = [...at.get(s.pieces[0])!].filter(([i]) => i !== s.stop).map(([, star]) => star);
    if (others.length) s.also = others;
  }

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

  // What uses a changed piece and didn't change itself, in the first stop it reaches into. A folded
  // map names two of them, and never a test (its name is a sentence): the rest are counted.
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
    const shown = fold ? all.filter((c) => !c.test).slice(0, CALLERS_SHOWN) : all, rest = all.slice(shown.length);
    for (const c of shown) {
      const id = `${stop}:uses:${c.file}#${c.name}`;
      // (Two of one name in one file, a method in two classes say, are one star with both's lines.)
      if (!stars.some((s) => s.id === id)) stars.push({ id, stop, mark: "caller", name: c.name, file: c.file, line: c.line, added: 0, removed: 0, count: 1, pieces: [] });
      for (const u of c.uses) join(id, u, true, true);
    }
    if (rest.length) {
      const id = `${stop}:more`;
      const name = rest.every((c) => c.test) ? plural(rest.length, "test", "tests") : `+${rest.length} more`;
      stars.push({ id, stop, mark: "more", name, file: "", line: 0, added: 0, removed: 0, count: rest.length, pieces: [], inside: rest.map(({ name, file, line, test }) => ({ name, file, line, test })) });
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

  // The same lines added in several places: no use joins them, and they're one edit all the same.
  // Each place is the star of the stop that owns its edit; a repeat that folds into one star joins nothing.
  const owner = new Map<string, number>();
  stops.forEach((stop, i) => { for (const e of stop.edits) if (!owner.has(e)) owner.set(e, i); });
  const order = new Map(stars.map((s, k) => [s.id, k]));
  const repeats: Repeated[] = [];
  for (const r of facts.repeats ?? []) {
    const found = new Set<string>();
    for (const place of r.places) { const star = at.get(place.piece)?.get(owner.get(place.edit) ?? -1); if (star) found.add(star); }
    if (found.size > 1) repeats.push({ id: r.id, lines: r.lines.length, stars: [...found].sort((a, b) => order.get(a)! - order.get(b)!) });
  }
  return { stars, edges, repeats };
}

/** What a star says when it's pointed at: what it is, where, and how much of it changed. */
export function starTitle(s: Star): string {
  const where = s.file ? `${s.file}${s.line ? `:${s.line}` : ""}` : "";
  const lines = `+${s.added} −${s.removed}`;
  if (s.mark === "hub") return `${s.name}  ${where}\nUnchanged code that ${plural(s.count, "changed piece uses", "changed pieces use")}`;
  if (s.mark === "caller") return `${s.name}  ${where}\nUses what changed, and didn't change itself`;
  if (s.mark === "more") return `${s.inside?.every((c) => c.test) ? plural(s.count, "unchanged test uses", "unchanged tests use") : plural(s.count, "more thing uses", "more things use")} what changed`;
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
    lines.push({ ...e, d: pathOf(a, b, cell, k, TOP) });
  });
  return { width, height: stars.length ? TOP + (rows - 1) * ROW + FOOT : 0, stars, lines };
}

// A line from one star's edge to another's. Neighbours in a row are joined straight across; two
// further apart in a row go over the stars between them; two in different rows curve across, or
// out to one side and back when they stand one above the other. room: how far above a star's
// middle a line over its row may climb.
function pathOf(a: Placed, b: Placed, cell: number, k: number, room: number, width = Infinity): string {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dy) < 1) {
    const dir = dx > 0 ? 1 : -1;
    if (Math.abs(dx) <= cell * 1.5) return `M${round(a.x + dir * (a.r + GAP))} ${a.y} L${round(b.x - dir * (b.r + GAP))} ${b.y}`;
    // (Over, but never past the top of its own row: the row's stars start TOP below it.)
    const y1 = a.y - a.r - GAP, y2 = b.y - b.r - GAP, lift = Math.max(4, Math.min(12 + Math.abs(dx) / cell * 5, Math.min(y1, y2) - (a.y - room + 2)));
    return `M${a.x} ${round(y1)} C${round(a.x + dx * 0.25)} ${round(Math.min(y1, y2) - lift)} ${round(b.x - dx * 0.25)} ${round(Math.min(y1, y2) - lift)} ${b.x} ${round(y2)}`;
  }
  if (Math.abs(dx) > 1) {
    const dir = dx > 0 ? 1 : -1, x1 = a.x + dir * (a.r + GAP), x2 = b.x - dir * (b.r + GAP), mx = (x2 - x1) / 2;
    return `M${round(x1)} ${a.y} C${round(x1 + mx)} ${a.y} ${round(x2 - mx)} ${b.y} ${round(x2)} ${b.y}`;
  }
  // (To one side or the other by turns, but never off the edge of the map.)
  const out = 22 + Math.min(26, Math.abs(dy) * 0.1), reach = Math.max(a.r, b.r) + GAP + out * 0.75;
  const side = a.x - reach < 0 ? 1 : a.x + reach > width ? -1 : k % 2 ? 1 : -1, x1 = a.x + side * (a.r + GAP), x2 = b.x + side * (b.r + GAP);
  return `M${round(x1)} ${a.y} C${round(x1 + side * out)} ${a.y} ${round(x2 + side * out)} ${b.y} ${round(x2)} ${b.y}`;
}

// ---------- The page's map ----------
// Every stop a column, left to right, on the full-screen page. A column is one or more cells wide
// and every cell is the same width: the tallest column is given another cell until the map fits the
// height it has, and after that while the cells stay wide enough to read a name in. In a column:
// what its stars share first, then the changed pieces in the order the facts have them (so a file's
// stay together, under the file's name), the folds, and last the unchanged code that uses them.
// Nothing here depends on anything but the sky and the box, so the same change in the same window
// is always the same map.

export type Column = { stop: number; x: number; width: number; per: number; rows: number; head: string[] };
/** The words over the first star of a run: its file, or what the run is ("shared", "unchanged"). */
export type Cap = { text: string; title: string; x: number; y: number };
export type PageStar = Placed & { cap?: Cap };
/** A tie isn't a use: it joins one function's stars in two stops, or with `repeat` the stars one
 *  repeated edit is in, each to the next. Dotted, and lit at either end's stop. */
export type Tie = { from: string; to: string; d: string; repeat?: string; within: boolean };
export type PageMap = { width: number; height: number; cell: number; columns: Column[]; stars: PageStar[]; lines: Drawn[]; ties: Tie[] };

/** The page's measures. minCell: the narrowest a cell gets before the map scrolls sideways.
 *  comfort: past fitting, columns widen only while a cell stays this wide. head: a column's number,
 *  its title on two lines and its rule. row: one row of stars, with the file's name above each run
 *  (cap, above the star's middle) and the star's own below. at: a row's top to its stars' middles. */
export const PAGE = { minCell: 72, comfort: 96, maxCell: 148, head: 62, row: 68, at: 36, foot: 12, cap: 23, room: 20 } as const;
const CAP_CHAR = 6.1, HEAD_CHAR = 5.8;

/** A title on at most `most` lines of `chars` letters, broken between words; what doesn't fit is cut. */
export function headLines(text: string, chars: number, most = 2): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (!line || next.length <= chars) { line = next; continue; }
    if (out.length === most - 1) { line = next; break; }
    out.push(cut(line, chars));
    line = word;
  }
  if (line) out.push(cut(line, chars));
  return out;
}

const groupOf = (s: Star) => (s.mark === "hub" ? "^" : s.mark === "caller" || s.mark === "more" ? "~" : s.fold ? "" : s.file);
const CAPS: Record<string, [text: string, title: string]> = {
  "^": ["shared", "Unchanged code that several of this stop's changed pieces use"],
  "~": ["unchanged", "Uses what this stop changed, and didn't change itself"],
};
const base = (file: string) => file.slice(file.lastIndexOf("/") + 1);

/** A walkthrough's sky placed for the page, in a box of this size. titles: the stops', in order
 *  (a stop with no stars still has its column). Wider than the box when there are more stops than
 *  it has room for cells, and taller when a stop has more stars than fit: the page scrolls it then. */
export function pageMap(sky: Sky, titles: readonly string[], box: { width: number; height: number }): PageMap {
  const n = titles.length;
  if (!n) return { width: 0, height: 0, cell: 0, columns: [], stars: [], lines: [], ties: [] };
  // A column's stars, by kind and then as the facts have them, with a file's pieces kept together
  // (a lone type is drawn as itself, and comes after its stop's other pieces in the sky).
  const by = titles.map((_, i) => {
    const mine = sky.stars.filter((s) => s.stop === i), first = new Map<string, number>();
    mine.forEach((s, k) => { if (RANK(s) === 1 && !first.has(s.file)) first.set(s.file, k); });
    const file = (s: Star) => (RANK(s) === 1 ? first.get(s.file)! : 0);
    return mine.map((s, k) => ({ s, k })).sort((a, b) => RANK(a.s) - RANK(b.s) || file(a.s) - file(b.s) || a.k - b.k).map(({ s }) => s);
  });
  const most = Math.max(n, Math.floor(box.width / PAGE.minCell));
  const fit = Math.max(1, Math.floor((box.height - PAGE.head - PAGE.foot) / PAGE.row));
  const per = by.map(() => 1);
  const rowsOf = (i: number) => Math.ceil(by[i].length / per[i]);
  for (let total = n; total < most; total++) {
    let t = 0;
    for (let i = 1; i < n; i++) if (by[i].length / per[i] > by[t].length / per[t]) t = i;
    if (by[t].length <= per[t]) break; // every column is one row already
    if (Math.max(...by.map((_, i) => rowsOf(i))) <= fit && box.width / (total + 1) < PAGE.comfort) break; // it fits, and one more would crowd the names
    per[t]++;
  }
  const total = per.reduce((a, b) => a + b, 0);
  // (Rounded down, so the cells together are never a fraction wider than the box they were fitted to.)
  const cell = Math.max(PAGE.minCell, Math.min(PAGE.maxCell, Math.floor(box.width / total * 10) / 10));
  const chars = Math.max(4, Math.floor((cell - 6) / CHAR));

  const columns: Column[] = [], stars: PageStar[] = [];
  let x = 0;
  by.forEach((list, i) => {
    const width = round(cell * per[i]);
    columns.push({ stop: i, x: round(x), width, per: per[i], rows: rowsOf(i), head: headLines(titles[i], Math.max(4, Math.floor((width - 12) / HEAD_CHAR))) });
    list.forEach((s, k) => {
      const col = k % per[i], star: PageStar = {
        ...s, r: starRadius(s), x: round(x + cell * col + cell / 2), y: PAGE.head + PAGE.at + Math.floor(k / per[i]) * PAGE.row, label: cut(s.name, chars),
      };
      // The first star of a run says what the run is, over as many cells as the run has in its row.
      const group = groupOf(s);
      if (group && (k === 0 || groupOf(list[k - 1]) !== group)) {
        let span = 1;
        while (col + span < per[i] && list[k + span] && groupOf(list[k + span]) === group) span++;
        const [text, title] = CAPS[group] ?? [cut(base(group), Math.max(3, Math.floor((cell * span - 8) / CAP_CHAR))), group];
        star.cap = { text, title, x: round(star.x - cell / 2 + 5), y: star.y - PAGE.cap };
      }
      stars.push(star);
    });
    x += width;
  });

  const at = new Map(stars.map((s) => [s.id, s]));
  const lines: Drawn[] = [];
  sky.edges.forEach((e, k) => {
    const a = at.get(e.from), b = at.get(e.to);
    if (a && b) lines.push({ ...e, d: pathOf(a, b, cell, k, PAGE.room, x) });
  });
  const ties: Tie[] = [];
  stars.forEach((a, k) => {
    for (const id of a.also ?? []) { const b = at.get(id); if (b && a.stop < b.stop) ties.push({ from: a.id, to: b.id, d: pathOf(a, b, cell, k, PAGE.room, x), within: false }); }
  });
  for (const r of sky.repeats) {
    const places = r.stars.map((id) => at.get(id)).filter((s): s is PageStar => !!s).sort((a, b) => a.stop - b.stop || a.y - b.y || a.x - b.x);
    places.slice(1).forEach((b, k) => { const a = places[k]; ties.push({ from: a.id, to: b.id, d: pathOf(a, b, cell, k, PAGE.room, x), repeat: r.id, within: a.stop === b.stop }); });
  }
  return { width: round(x), height: PAGE.head + Math.max(1, ...columns.map((c) => c.rows)) * PAGE.row + PAGE.foot, cell, columns, stars, lines, ties };
}
