// A checklist in a note: its items are Markdown task lines ("- [ ] milk", "- [x] eggs"), so a note
// that has one is still plain text: copied, attached or written up as a ticket, it reads the same.
//
// The page ticks an item by its line in the note (NoteEditor.tsx); the night shift unchecks every
// item of a note set to start each day afresh (nightshift.service.ts). Lines inside a code block
// aren't items, whatever they look like.

const ITEM = /^(\s*[-*+]\s+)\[([ xX])\](\s+(.*))?$/;
const FENCE = /^\s*```/;

export type ChecklistLine =
  | { kind: "item"; line: number; done: boolean; text: string; indent: number }
  | { kind: "text"; line: number; text: string; code: boolean };

// Every line of the note, each said to be an item or not.
export function checklistLines(text: string): ChecklistLine[] {
  let code = false;
  return text.split("\n").map((raw, line) => {
    if (FENCE.test(raw)) { code = !code; return { kind: "text", line, text: raw, code: true }; }
    const m = code ? null : ITEM.exec(raw);
    return m ? { kind: "item", line, done: m[2] !== " ", text: (m[4] ?? "").trim(), indent: m[1].length - m[1].trimStart().length }
      : { kind: "text", line, text: raw, code };
  });
}

// How far through it you are. total 0: the note has no checklist.
export function checklistOf(text: string): { done: number; total: number } {
  const items = checklistLines(text).filter((l) => l.kind === "item");
  return { done: items.filter((l) => l.kind === "item" && l.done).length, total: items.length };
}

// The note with the item on that line ticked (or unticked). A line that isn't an item is left as it is.
export function setItem(text: string, line: number, done: boolean): string {
  const at = checklistLines(text)[line];
  if (!at || at.kind !== "item") return text;
  const lines = text.split("\n");
  lines[line] = lines[line].replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}

// The note with every item unticked.
export function uncheckAll(text: string): string {
  const lines = text.split("\n");
  for (const l of checklistLines(text)) if (l.kind === "item" && l.done) lines[l.line] = lines[l.line].replace(/\[[xX]\]/, "[ ]");
  return lines.join("\n");
}

// The note with an item added: just under the last item if there is one (set in as far as it is),
// else at the end after a blank line.
export function addItem(text: string, item: string): string {
  const words = item.replace(/\s+/g, " ").trim();
  if (!words) return text;
  const last = checklistLines(text).filter((l) => l.kind === "item").at(-1);
  if (!last) return text.trim() ? `${text.trimEnd()}\n\n- [ ] ${words}` : `- [ ] ${words}`;
  const lines = text.split("\n");
  const lead = /^\s*[-*+]\s+/.exec(lines[last.line])![0];
  return [...lines.slice(0, last.line + 1), `${lead}[ ] ${words}`, ...lines.slice(last.line + 1)].join("\n");
}

// Lines turned into items: each line that isn't one already (and isn't blank) becomes "- [ ] …",
// keeping its words. A bullet or number in front goes; the item has its own.
export function toItems(text: string): string {
  const shapes = checklistLines(text);
  return text.split("\n").map((raw, i) => {
    const l = shapes[i];
    if (l.kind === "item" || l.code || !raw.trim() || /^\s*#/.test(raw)) return raw;
    const indent = raw.length - raw.trimStart().length;
    return `${raw.slice(0, indent)}- [ ] ${raw.trim().replace(/^([-*+]|\d+[.)])\s+/, "")}`;
  }).join("\n");
}
