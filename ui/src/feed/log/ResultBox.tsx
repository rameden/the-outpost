// What a run wrote, in one box under its log: a row per file (FileRow.tsx). A picture keeps the
// feed's own card, so it's still seen in the conversation the moment it's made.

import type { ReactNode } from "react";
import { plural } from "../../utils/format.ts";
import { pictureUrl } from "../FileCard.tsx";
import type { FeedNode, FileNode } from "../reducer.ts";
import { FileRow } from "./FileRow.tsx";

export function ResultBox({ files, view }: { files: FileNode[]; view: (node: FeedNode) => ReactNode }) {
  if (!files.length) return null;
  return (
    <div className="lg-result" role="group" aria-label="Result">
      <div className="lg-result-head"><b>Result</b><span className="lg-meta">{files.length} {plural(files.length, "file")}</span></div>
      {files.map((f) => (pictureUrl(f.path) ? <div key={f.id} className="lg-result-shot">{view(f)}</div> : <FileRow key={f.id} file={f} />))}
    </div>
  );
}
