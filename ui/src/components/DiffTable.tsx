// A diff as the Files view draws it: old beside new (split), or in one column as git prints it
// (unified), every line with its numbers. The Files view (FilesView.tsx), a file's Changes tab
// (FileViewer.tsx) and a tidy of memory (settings/ProposalCard.tsx) all draw theirs with it, so
// they look the same. Which layout is a choice remembered for all of them (diffLayout).

import { useMemo, type ReactNode } from "react";
import { diffLayout } from "../stores/prefs.store.ts";
import { unified, type DiffRow, type Piece } from "../utils/diff.ts";
import { cx } from "../utils/format.ts";

export type DiffLayout = "split" | "unified";

// How many lines a diff adds and takes away, as +3 −1.
export function DiffCounts({ add, del }: { add: number; del: number }) {
  if (!add && !del) return null;
  return (
    <span className="fv-counts" aria-label={`${add} added, ${del} removed`}>
      {add > 0 && <span className="fv-add">+{add}</span>}{del > 0 && <span className="fv-del">−{del}</span>}
    </span>
  );
}

// The switch between the two layouts.
export function DiffLayoutTabs({ layout }: { layout: DiffLayout }) {
  return (
    <div className="file-tabs fv-layout" role="group" aria-label="Diff layout">
      <button type="button" aria-pressed={layout === "unified"} title="One column, as git prints it" onClick={() => diffLayout.set("unified")}>Unified</button>
      <button type="button" aria-pressed={layout === "split"} title="Old beside new" onClick={() => diffLayout.set("split")}>Split</button>
    </div>
  );
}

// A line's text: a reworded line with its changed words marked, otherwise as show draws it
// (coloured as code, say), or plain.
function Text({ text, pieces, show }: { text: string; pieces?: Piece[]; show?: (text: string) => ReactNode }) {
  if (pieces) return <>{pieces.map((x, k) => x.changed ? <mark key={k} className="fd-word">{x.text}</mark> : x.text)}</>;
  return <>{show ? show(text) : text}</>;
}

// className: what's added to file-diff; the Files view's own by default (fv-split or fv-unified).
export function DiffTable({ rows, layout, label, show, className }: { rows: DiffRow[]; layout: DiffLayout; label: string; show?: (text: string) => ReactNode; className?: string }) {
  const lines = useMemo(() => (layout === "unified" ? unified(rows) : []), [rows, layout]);
  if (layout === "split") {
    return (
      <div className={cx("file-diff", className ?? "fv-split")} role="table" aria-label={label}>
        {rows.map((r, i) => r.kind === "hunk" ? <div key={i} className="fd-hunk" role="row">⋯ {r.label}</div> : (
          <div key={i} className="fd-row" role="row">
            <span className={cx("fd-n", r.kind === "changed" && r.left && "del")}>{r.left?.n ?? ""}</span>
            <span className={cx("fd-t", r.kind === "changed" && (r.left ? "del" : "none"))} role="cell">{r.left ? <Text {...r.left} show={show} /> : ""}</span>
            <span className={cx("fd-n", r.kind === "changed" && r.right && "add")}>{r.right?.n ?? ""}</span>
            <span className={cx("fd-t", r.kind === "changed" && (r.right ? "add" : "none"))} role="cell">{r.right ? <Text {...r.right} show={show} /> : ""}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={cx("file-diff", className ?? "fv-unified")} role="table" aria-label={label}>
      {lines.map((l, i) => l.kind === "hunk" ? <div key={i} className="fd-hunk" role="row">⋯ {l.text}</div> : (
        <div key={i} className={cx("fv-u-row", l.kind)} role="row">
          <span className="fv-n">{l.old ?? ""}</span>
          <span className="fv-n">{l.now ?? ""}</span>
          <span className="fv-s" aria-hidden="true">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
          <span className="fv-t" role="cell"><Text text={l.text} pieces={l.pieces} show={show} /></span>
        </div>
      ))}
    </div>
  );
}
