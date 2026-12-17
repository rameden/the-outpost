// What a run wrote, in one box under its log: its pictures as one grid of tiles (PictureGrid.tsx),
// so they're seen in the conversation, then a row per other file (FileRow.tsx). The box starts
// closed, its head a button that says how many files and opens it, so a run that wrote a lot
// doesn't push the conversation out of the way.

import { useState } from "react";
import { Disclosure } from "../../parts/parts.tsx";
import { plural } from "../../utils/format.ts";
import { pictureUrl } from "../FileCard.tsx";
import { PictureGrid } from "../PictureGrid.tsx";
import type { FileNode } from "../reducer.ts";
import { FileRow } from "./FileRow.tsx";

// The head is the catalog's Disclosure. The files are drawn only once it's open, so a closed box fetches no pictures.
export function ResultBox({ files }: { files: FileNode[] }) {
  const [open, setOpen] = useState(false);
  if (!files.length) return null;
  const pictures = files.filter((f) => pictureUrl(f.path));
  return (
    <div className="lg-result" role="group" aria-label="Result">
      <Disclosure summary="Result" meta={`${files.length} ${plural(files.length, "file")}`} open={open} onToggle={setOpen}>
        {open && pictures.length > 0 && <div className="lg-result-shot"><PictureGrid files={pictures} /></div>}
        {open && files.filter((f) => !pictureUrl(f.path)).map((f) => <FileRow key={f.id} file={f} />)}
      </Disclosure>
    </div>
  );
}
