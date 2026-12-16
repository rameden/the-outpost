// What the file editor's keys do to its text (FileEditor.tsx): Tab and Shift-Tab move lines in
// and out, and Enter starts the new line where the last one began. Each answers one replacement
// of a stretch of the text and where the selection sits after it, so the box can make it as a
// single edit that undo takes back.

export type Edit = { from: number; to: number; text: string; select: [number, number] };

// What one step of indentation is in this file: a tab if its lines start with tabs, or as many
// spaces as its shallowest indented line has (two when nothing says).
export function indentUnit(text: string): string {
  if (/^\t/m.test(text)) return "\t";
  let least = 0;
  for (const m of text.matchAll(/^( +)\S/gm)) if (!least || m[1].length < least) least = m[1].length;
  return " ".repeat(least === 4 || least === 8 ? least : 2);
}

const lineStart = (value: string, at: number) => value.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (value: string, at: number) => { const i = value.indexOf("\n", at); return i < 0 ? value.length : i; };

// Tab with nothing selected puts one step in at the caret. With a selection, or going out, every
// line the selection touches moves a step (a line it only reaches the start of is left alone).
export function indentEdit(value: string, start: number, end: number, unit: string, out: boolean): Edit {
  if (!out && start === end) return { from: start, to: end, text: unit, select: [start + unit.length, start + unit.length] };
  const from = lineStart(value, start);
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const to = lineEnd(value, last);
  const strip = unit === "\t" ? /^(\t| {1,2})/ : new RegExp(`^(\\t| {1,${unit.length}})`);
  let first = 0, all = 0;
  const lines = value.slice(from, to).split("\n").map((line, i) => {
    const next = out ? line.replace(strip, "") : line ? unit + line : line;
    if (!i) first = next.length - line.length;
    all += next.length - line.length;
    return next;
  });
  return { from, to, text: lines.join("\n"), select: [Math.max(from, start + first), Math.max(from, end + all)] };
}

// Enter: a new line that starts with the white space the caret's line starts with.
export function newlineEdit(value: string, start: number, end: number): Edit {
  const from = lineStart(value, start);
  const lead = value.slice(from, start).match(/^[ \t]*/)![0];
  const at = start + 1 + lead.length;
  return { from: start, to: end, text: `\n${lead}`, select: [at, at] };
}
