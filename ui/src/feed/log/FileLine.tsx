// A file written during a step, as one of the step's action lines: "create" or "update" as a
// ToolLine's tool, and the path in its input's place, a link that opens the file in the viewer. (The feed keeps the file in place of the call that
// wrote it, so this line is that call's.) The run's Result box lists the file as well.

import { LinkButton, ToolLine } from "../../parts/parts.tsx";
import { crewOf } from "../said.tsx";
import { say } from "../../services/bus.service.ts";
import type { FileNode } from "../reducer.ts";

export function FileLine({ file }: { file: FileNode }) {
  return (
    <div className="lg-acts">
      <div className="lg-act">
        <ToolLine tool={file.change === "created" ? "create" : "update"} crew={crewOf(file.who).crew} />
        <code className="lg-act-file"><LinkButton inherit icon={false} title={`Open ${file.path}`} onClick={() => say({ do: "open-file", path: file.path })}>{file.path}</LinkButton></code>
      </div>
    </div>
  );
}
