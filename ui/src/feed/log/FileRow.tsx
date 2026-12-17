// A file the crew wrote, as a row of the Result box: its path, what it is and how big, and a
// button that opens it in the viewer (the same thing a click on the feed's file card does).

import { Button } from "../../parts/parts.tsx";
import { say } from "../../services/bus.service.ts";
import { Icon } from "../../components/bits.tsx";
import { sizeText } from "../../components/Files.tsx";
import { isMarkdown } from "../../components/FileViewer.tsx";
import { typeOf } from "../FileCard.tsx";
import type { FileNode } from "../reducer.ts";

export function FileRow({ file }: { file: FileNode }) {
  const name = file.path.split("/").pop() || file.path;
  return (
    <div className="lg-file">
      <span className="lg-file-icon" aria-hidden="true"><Icon name="file" /></span>
      <span className="lg-file-path" title={file.path}>{file.path}</span>
      <span className="lg-meta">{file.change === "created" ? "Created" : "Updated"} · {typeOf(name)} · {sizeText(file.bytes)}</span>
      <Button small title={`Open ${file.path}`} aria-label={`Open ${name}, ${file.change} by ${file.who}`}
        onClick={() => say({ do: "open-file", path: file.path })}>{isMarkdown(name) ? "Read" : "Open"}</Button>
    </div>
  );
}
