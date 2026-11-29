// Skills: the ones the lead proposed, waiting for your OK, then the crew's own.

import { api, errorText } from "../services/api.service.ts";
import { CrewSkills } from "../components/CrewSkills.tsx";
import { Empty, Icon } from "../components/bits.tsx";
import { cx, leadName, stripFrontmatter } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { complain } from "../components/StatusLine.tsx";

import { w } from "../utils/words.ts";
type Panel = { S: CampState; refresh: () => void };

export function Skills({ S, refresh }: Panel) {
  const act = (owner: string, name: string, action: "approve" | "reject") => api("/api/skills", { owner, name, action }).then(refresh, (e) => complain(errorText(e)));
  return (
    <>
      <p className="panel-note">Skills the {leadName()} proposed after {w("expeditions")}. Nothing goes live until you approve it.</p>
      {!S.skills.length ? <Empty title="No proposals">After a good {w("expedition")}, the {leadName()} may propose a skill that captures what worked.</Empty> : (
        <ul className="list">
          {S.skills.map((s) => (
            <li className="card" key={`${s.owner}/${s.name}`}>
              <div className="card-top"><span className="who"><Icon name="bolt" /> {s.owner}/{s.name}</span><span className={cx("pill", s.current && "live")}>{s.current ? "Replaces current" : "New"}</span></div>
              <div className="clamp open"><b>Why</b> {s.reason || "No reason given."}</div>
              <pre className="raw">{stripFrontmatter(s.proposed)}</pre>
              {s.current && <details><summary>Current version</summary><pre className="raw">{stripFrontmatter(s.current)}</pre></details>}
              <div className="card-actions">
                <button className="btn small primary" type="button" onClick={() => act(s.owner, s.name, "approve")}>Approve</button>
                <button className="btn small danger" type="button" onClick={() => act(s.owner, s.name, "reject")}>Reject</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <CrewSkills S={S} refresh={refresh} />
    </>
  );
}
