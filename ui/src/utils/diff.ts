// A unified diff laid out side by side: what was on the left, what is on the right, line against
// line. A run of removed lines is paired with the run of added lines that replaced it.

// pieces: a reworded line's words, each marked where the line it's paired with differs (compareTexts).
export type Piece = { text: string; changed?: boolean };
export type Cell = { n: number; text: string; pieces?: Piece[] } | null;
export type DiffRow = { kind: "same" | "changed" | "hunk"; left: Cell; right: Cell; label?: string };

export function sideBySide(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let a = 0, b = 0, started = false;
  let gone: Cell[] = [], came: Cell[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(gone.length, came.length); i++) rows.push({ kind: "changed", left: gone[i] ?? null, right: came[i] ?? null });
    gone = []; came = [];
  };
  for (const line of diff.split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunk) {
      flush();
      if (started) rows.push({ kind: "hunk", left: null, right: null, label: hunk[3].trim() });
      a = Number(hunk[1]); b = Number(hunk[2]); started = true;
      continue;
    }
    if (!started || line.startsWith("\\")) continue; // the file header, or "\ No newline at end of file"
    if (line.startsWith("-")) gone.push({ n: a++, text: line.slice(1) });
    else if (line.startsWith("+")) came.push({ n: b++, text: line.slice(1) });
    else { flush(); rows.push({ kind: "same", left: { n: a++, text: line.slice(1) }, right: { n: b++, text: line.slice(1) } }); }
  }
  flush();
  // A diff's last line is followed by a newline, which reads here as one empty unchanged line: drop it.
  const last = rows[rows.length - 1];
  if (last?.kind === "same" && last.left?.text === "" && diff.endsWith("\n")) rows.pop();
  return rows;
}

// The same rows in one column, as git prints them: each run of removed lines, then the added
// lines that replaced it. old and now: the line's number before and after (one is missing for a
// line that was removed or added).
export type UnifiedRow = { kind: "same" | "add" | "del" | "hunk"; old?: number; now?: number; text: string; pieces?: Piece[] };
export function unified(rows: DiffRow[]): UnifiedRow[] {
  const out: UnifiedRow[] = [];
  let gone: UnifiedRow[] = [], came: UnifiedRow[] = [];
  const flush = () => { out.push(...gone, ...came); gone = []; came = []; };
  for (const r of rows) {
    if (r.kind === "changed") {
      if (r.left) gone.push({ kind: "del", old: r.left.n, text: r.left.text, pieces: r.left.pieces });
      if (r.right) came.push({ kind: "add", now: r.right.n, text: r.right.text, pieces: r.right.pieces });
      continue;
    }
    flush();
    if (r.kind === "hunk") out.push({ kind: "hunk", text: r.label ?? "" });
    else out.push({ kind: "same", old: r.left?.n, now: r.right?.n, text: r.left?.text ?? "" });
  }
  flush();
  return out;
}

// How many lines a unified diff adds and removes (its file header, +++ and ---, isn't counted).
export function diffCounts(diff: string): { add: number; del: number } {
  let add = 0, del = 0, started = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) { started = true; continue; }
    if (!started) continue;
    if (line.startsWith("+")) add++;
    else if (line.startsWith("-")) del++;
  }
  return { add, del };
}

// Two texts compared line by line, into the rows a unified diff gives (sideBySide), so they're
// drawn the same way (components/DiffTable.tsx). Blank lines and trailing spaces aren't a change.
// Within a run of removed lines and the run that replaced it, a removed line and an added one that
// say much the same (a reworded note) share a row, and each marks the words that differ.

const lcsTable = <T,>(a: T[], b: T[]): number[][] => {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  return t;
};

// The walk through two lists that keeps the most items in common: each step keeps, drops or adds one.
function walk<T>(a: T[], b: T[]): { kind: "same" | "del" | "add"; i: number; j: number }[] {
  const t = lcsTable(a, b), out: { kind: "same" | "del" | "add"; i: number; j: number }[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push({ kind: "same", i: i++, j: j++ });
    else if (j >= b.length || (i < a.length && t[i + 1][j] >= t[i][j + 1])) out.push({ kind: "del", i: i++, j });
    else out.push({ kind: "add", i, j: j++ });
  }
  return out;
}

const words = (line: string) => line.match(/\w+|\s+|[^\w\s]/g) ?? [];
const wordSet = (line: string) => new Set(line.toLowerCase().match(/\w+/g) ?? []);
// How much two lines share, 0 to 1: the words both use against all the words either uses.
function alike(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return (2 * both) / (a.size + b.size);
}
// Lines that share at least this much are shown as one line reworded.
const REWORDED = 0.5;

// The words of an old line and a new one, each marked where the other differs.
function wordPieces(was: string, now: string): [Piece[], Piece[]] {
  const a = words(was), b = words(now), left: Piece[] = [], right: Piece[] = [];
  const put = (list: Piece[], text: string, changed: boolean) => {
    const last = list[list.length - 1];
    if (last && !!last.changed === changed) last.text += text;
    else list.push(changed ? { text, changed } : { text });
  };
  for (const s of walk(a, b)) {
    if (s.kind === "same") { put(left, a[s.i], false); put(right, b[s.j], false); }
    else if (s.kind === "del") put(left, a[s.i], true);
    else put(right, b[s.j], true);
  }
  return [joinGaps(left), joinGaps(right)];
}

// A space or a comma left unchanged between two changes joins them, so an edit reads as one mark
// and not a scatter of small ones.
function joinGaps(list: Piece[]): Piece[] {
  const out: Piece[] = [];
  list.forEach((x, i) => {
    const last = out[out.length - 1];
    const gap = !x.changed && /^[\s\W]*$/.test(x.text) && last?.changed && list[i + 1]?.changed;
    if (last?.changed && (x.changed || gap)) last.text += x.text;
    else out.push({ ...x });
  });
  return out;
}

// A run of removed lines against the run that replaced it. Reworded lines are lined up, the most
// alike pairs that keep both sides in order; the lines between them sit side by side as git's runs
// do (sideBySide), first against first.
function pairUp(gone: NonNullable<Cell>[], came: NonNullable<Cell>[]): DiffRow[] {
  const g = gone.map((c) => wordSet(c.text)), c = came.map((x) => wordSet(x.text));
  const sim = (i: number, j: number) => alike(g[i], c[j]);
  const best = Array.from({ length: gone.length + 1 }, () => new Array<number>(came.length + 1).fill(0));
  for (let i = gone.length - 1; i >= 0; i--) for (let j = came.length - 1; j >= 0; j--) {
    const s = sim(i, j);
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], s >= REWORDED ? s + best[i + 1][j + 1] : 0);
  }
  const rows: DiffRow[] = [];
  let left: NonNullable<Cell>[] = [], right: NonNullable<Cell>[] = [];
  const zip = () => {
    for (let k = 0; k < Math.max(left.length, right.length); k++) rows.push({ kind: "changed", left: left[k] ?? null, right: right[k] ?? null });
    left = []; right = [];
  };
  let i = 0, j = 0;
  while (i < gone.length || j < came.length) {
    const s = i < gone.length && j < came.length ? sim(i, j) : 0;
    if (s >= REWORDED && best[i][j] === s + best[i + 1][j + 1]) {
      zip();
      const [was, now] = wordPieces(gone[i].text, came[j].text);
      rows.push({ kind: "changed", left: { ...gone[i++], pieces: was }, right: { ...came[j++], pieces: now } });
    } else if (j >= came.length || (i < gone.length && best[i][j] === best[i + 1][j])) left.push(gone[i++]);
    else right.push(came[j++]);
  }
  zip();
  return rows;
}

export function compareTexts(before: string, after: string): DiffRow[] {
  const lines = (s: string) => s.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  const a = lines(before), b = lines(after), rows: DiffRow[] = [];
  let n = 1, m = 1, gone: NonNullable<Cell>[] = [], came: NonNullable<Cell>[] = [];
  const flush = () => { rows.push(...pairUp(gone, came)); gone = []; came = []; };
  for (const s of walk(a.map((l) => l.trim()), b.map((l) => l.trim()))) {
    if (s.kind === "same") { flush(); rows.push({ kind: "same", left: { n: n++, text: a[s.i] }, right: { n: m++, text: b[s.j] } }); }
    else if (s.kind === "del") gone.push({ n: n++, text: a[s.i] });
    else came.push({ n: m++, text: b[s.j] });
  }
  flush();
  return rows;
}

// How many lines rows add and remove.
export const rowCounts = (rows: DiffRow[]) => ({
  add: rows.filter((r) => r.kind === "changed" && r.right).length,
  del: rows.filter((r) => r.kind === "changed" && r.left).length,
});
