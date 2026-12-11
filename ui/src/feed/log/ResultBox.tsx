// What a run wrote, in one box under its log: its pictures as one grid of tiles (PictureGrid.tsx),
// so they're seen in the conversation, then a row per other file (FileRow.tsx).

import { plural } from "../../utils/format.ts";
import { pictureUrl } from "../FileCard.tsx";
import { PictureGrid } from "../PictureGrid.tsx";
import type { FileNode } from "../reducer.ts";
import { FileRow } from "./FileRow.tsx";

export function ResultBox({ files }: { files: FileNode[] }) {
  if (!files.length) return null;
  const pictures = files.filter((f) => pictureUrl(f.path));
  return (
    <div className="lg-result" role="group" aria-label="Result">
      <div className="lg-result-head"><b>Result</b><span className="lg-meta">{files.length} {plural(files.length, "file")}</span></div>
      {pictures.length > 0 && <div className="lg-result-shot"><PictureGrid files={pictures} /></div>}
      {files.filter((f) => !pictureUrl(f.path)).map((f) => <FileRow key={f.id} file={f} />)}
    </div>
  );
}
