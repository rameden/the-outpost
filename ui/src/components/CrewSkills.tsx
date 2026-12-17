import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Plate, PlateBody, SettingsNote, SettingsSub } from "../parts/parts.tsx";
import { Icon } from "./bits.tsx";
import { ArchivedSkills, SkillStanding } from "./SkillCare.tsx";

// Skills in Records: the ones the crew wrote, with where each stands, under the proposals.
export function CrewSkills({ S, refresh }: { S: CampState; refresh: () => void }) {
  const theirs = (S.installedSkills ?? []).filter((s) => s.createdBy);
  if (!theirs.length && !(S.archivedSkills ?? []).length) return null;
  return (
    <>
      {theirs.length > 0 && (
        <div className="wiki-group">
          <SettingsSub>Written by the {w("crew")}</SettingsSub>
          <SettingsNote>Skills you approved. One that goes unused is marked stale and later archived, unless you pin it.</SettingsNote>
          <ul className="list">
            {theirs.map((s, i) => (
              <li key={s.path}>
                <Plate className="rec" no={`SKILL ${String(i + 1).padStart(2, "0")}`} title={<><Icon name="bolt" /> {s.owner}/{s.name}</>}>
                  <PlateBody>
                    <div className="meta">{s.description || "No description."}</div>
                    <SkillStanding skill={s} refresh={refresh} />
                  </PlateBody>
                </Plate>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ArchivedSkills S={S} refresh={refresh} />
    </>
  );
}
