// A file written during a step, as one of the step's action lines: "create" or "update", and the
// path, which opens the file in the viewer. (The feed keeps the file in place of the call that
// wrote it, so this line is that call's.) The run's Result box lists the file as well.

import { say } from "../../services/bus.service.ts";
import type { FileNode } from "../reducer.ts";

export function FileLine({ file }: { file: FileNode }) {
  return (
    <div className="lg-acts">
      <div className="lg-act">
        <span className="lg-verb">{file.change === "created" ? "create" : "update"}</span>
        <button type="button" className="lg-act-what lg-act-file" title={`Open ${file.path}`} onClick={() => say({ do: "open-file", path: file.path })}>{file.path}</button>
        <span className="lg-tail" />
      </div>
    </div>
  );
}
