// A unified diff laid out side by side: what was on the left, what is on the right, line against
// line. A run of removed lines is paired with the run of added lines that replaced it.

export type Cell = { n: number; text: string } | null;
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
export type UnifiedRow = { kind: "same" | "add" | "del" | "hunk"; old?: number; now?: number; text: string };
export function unified(rows: DiffRow[]): UnifiedRow[] {
  const out: UnifiedRow[] = [];
  let gone: UnifiedRow[] = [], came: UnifiedRow[] = [];
  const flush = () => { out.push(...gone, ...came); gone = []; came = []; };
  for (const r of rows) {
    if (r.kind === "changed") {
      if (r.left) gone.push({ kind: "del", old: r.left.n, text: r.left.text });
      if (r.right) came.push({ kind: "add", now: r.right.n, text: r.right.text });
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
