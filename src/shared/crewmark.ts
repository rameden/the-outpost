// A crew member's own drawing: the mark in their ring, for someone you added. The camp's seven have
// theirs in the page's code (ui/src/config/marks.tsx); one of your own has a drawing only when one was
// made for them (crew/draft.service.ts asks the small model for it), and otherwise shows their emoji.
//
// It's kept as a short list of plain shapes in the same 24-unit box, drawn as lines in their colour,
// and never as markup: what a model wrote goes through markFrom, which keeps only these shapes, with
// numbers that are numbers and a path that is nothing but path commands.

export type MarkShape =
  | { path: string }                                    // an SVG path's d
  | { circle: [number, number, number] }                // cx, cy, r
  | { ellipse: [number, number, number, number] }       // cx, cy, rx, ry
  | { rect: [number, number, number, number, number] }  // x, y, width, height, corner radius
  | { line: [number, number, number, number] };         // x1, y1, x2, y2
export type Mark = MarkShape[];

export const MARK_SHAPES = 8;   // the most shapes in one mark
export const MARK_PATH = 400;   // the most characters in one path
const PATH = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9\s.,+\-eE]*$/;

// A number in or near the box, to two places. (A little outside is allowed: a curve's handle can sit there.)
function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= -6 && n <= 30 ? Math.round(n * 100) / 100 : null;
}
function nums(v: unknown, least: number, most = least): number[] | null {
  if (!Array.isArray(v) || v.length < least || v.length > most) return null;
  const out = v.map(num);
  return out.every((n) => n !== null) ? out as number[] : null;
}

function shapeFrom(s: unknown): MarkShape | null {
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  if (typeof o.path === "string") {
    const d = o.path.trim().replace(/\s+/g, " ");
    return d.length >= 3 && d.length <= MARK_PATH && PATH.test(d) ? { path: d } : null;
  }
  const circle = nums(o.circle, 3);
  if (circle) return circle[2] > 0 ? { circle: circle as [number, number, number] } : null;
  const ellipse = nums(o.ellipse, 4);
  if (ellipse) return ellipse[2] > 0 && ellipse[3] > 0 ? { ellipse: ellipse as [number, number, number, number] } : null;
  const rect = nums(o.rect, 4, 5);
  if (rect) return rect[2] > 0 && rect[3] > 0 ? { rect: [rect[0], rect[1], rect[2], rect[3], Math.max(0, rect[4] ?? 0)] } : null;
  const line = nums(o.line, 4);
  return line ? { line: line as [number, number, number, number] } : null;
}

// The mark in what was sent or read from a file: the shapes that are shapes, up to MARK_SHAPES of
// them. undefined when there's nothing to draw.
export function markFrom(input: unknown): Mark | undefined {
  if (!Array.isArray(input)) return undefined;
  const shapes = input.slice(0, 24).map(shapeFrom).filter((s): s is MarkShape => !!s).slice(0, MARK_SHAPES);
  return shapes.length ? shapes : undefined;
}
