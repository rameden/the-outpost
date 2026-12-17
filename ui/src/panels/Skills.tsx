// Skills: the ones the lead proposed, waiting for your OK, then the crew's own.

import { api, errorText } from "../services/api.service.ts";
import { CrewSkills } from "../components/CrewSkills.tsx";
import { Button, CodeBlock, Disclosure, EmptyState, Plate, PlateBody, Stamp } from "../parts/parts.tsx";
import { leadName, stripFrontmatter } from "../utils/format.ts";
import { plateNo } from "./plateNo.ts";
import { complain } from "../components/StatusLine.tsx";

import { w } from "../utils/words.ts";
import type { Panel } from "./types.ts";

export function Skills({ S, refresh }: Panel) {
  const act = (owner: string, name: string, action: "approve" | "reject") => api("/api/skills", { owner, name, action }).then(refresh, (e) => complain(errorText(e)));
  return (
    <>
      <p className="panel-note">Skills the {leadName()} proposed after {w("expeditions")}. Nothing goes live until you approve it.</p>
      {!S.skills.length ? <EmptyState no="PROPOSALS 00" title="No proposals">After a good {w("expedition")}, the {leadName()} may propose a skill that captures what worked.</EmptyState> : (
        <ul className="list">
          {S.skills.map((s, i) => (
            <li key={`${s.owner}/${s.name}`}>
              <Plate className="rec" no={plateNo("SKILL", i)} title={`${s.owner}/${s.name}`} tone="wait"
                stamp={<Stamp tone="wait">{s.current ? "Replaces current" : "New"}</Stamp>}
                foot={<>
                  <Button small variant="primary" onClick={() => act(s.owner, s.name, "approve")}>Approve</Button>
                  <Button small variant="danger" onClick={() => act(s.owner, s.name, "reject")}>Reject</Button>
                </>}>
                <PlateBody>
                  <p className="rec-text"><b>Why</b> {s.reason || "No reason given."}</p>
                  <div className="raw-code"><CodeBlock lang="Markdown">{stripFrontmatter(s.proposed)}</CodeBlock></div>
                  {s.current && <Disclosure summary="Current version"><div className="raw-code"><CodeBlock lang="Markdown">{stripFrontmatter(s.current)}</CodeBlock></div></Disclosure>}
                </PlateBody>
              </Plate>
            </li>
          ))}
        </ul>
      )}
      <CrewSkills S={S} refresh={refresh} />
    </>
  );
}
