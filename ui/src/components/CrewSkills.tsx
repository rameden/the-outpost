import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Icon } from "./bits.tsx";
import { ArchivedSkills, SkillStanding } from "./SkillCare.tsx";

// Skills in Records: the ones the crew wrote, with where each stands, under the proposals.
export function CrewSkills({ S, refresh }: { S: CampState; refresh: () => void }) {
  const theirs = (S.installedSkills ?? []).filter((s) => s.createdBy);
  if (!theirs.length && !(S.archivedSkills ?? []).length) return null;
  return (
    <>
      {theirs.length > 0 && (
        <div className="wiki-group" style={{ marginTop: 22 }}>
          <h4>Written by the {w("crew")}</h4>
          <p>Skills you approved. One that goes unused is marked stale and later archived, unless you pin it.</p>
          <ul className="list">
            {theirs.map((s) => (
              <li key={s.path} className="card">
                <div className="card-top"><span className="who"><Icon name="bolt" /> {s.owner}/{s.name}</span></div>
                <div className="meta">{s.description || "No description."}</div>
                <SkillStanding skill={s} refresh={refresh} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <ArchivedSkills S={S} refresh={refresh} />
    </>
  );
}
