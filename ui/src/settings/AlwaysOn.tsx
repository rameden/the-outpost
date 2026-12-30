import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { cx, takesQuests } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { Toggle } from "../parts/parts.tsx";
import { complain } from "../components/StatusLine.tsx";

type Skill = Pick<CampState["installedSkills"][number], "owner" | "name" | "alwaysFor">;
// Who can follow a skill at all: everyone who's sent work for a shared one, its owner for one of their own.
export const canFollow = (characters: CampState["characters"], skill: Pick<Skill, "owner">) =>
  characters.filter((c) => takesQuests(c) && (skill.owner === "shared" || c.id === skill.owner));

// Who follows a skill always. Normally a skill is listed for the crew by name and description,
// and opened when a task seems to match. Ticked here, its instructions go into every one of that
// crew member's prompts, so they follow it without having to notice it applies.
export function AlwaysOn({ S, skill, refresh }: { S: CampState; skill: Skill; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const on = skill.alwaysFor ?? [];
  const who = canFollow(S.characters, skill);
  if (!who.length) return null;
  const set = async (id: string, yes: boolean) => {
    setBusy(true);
    try { await api("/api/skills/always", { owner: skill.owner, name: skill.name, agents: yes ? [...on, id] : on.filter((x) => x !== id) }); refresh(); }
    catch (e) { complain(errorText(e)); }
    setBusy(false);
  };
  return (
    <div className="skill-always" role="group" aria-label={`Who always follows ${skill.name}`}
      title={`Ticked, this skill's instructions are in every one of that ${w("crew")} member's prompts. Unticked, they see its name and description and open it when a task seems to match. Each one that's always on makes every prompt a little longer.`}>
      <span className="meta">Always on for</span>
      {who.map((c) => (
        <Toggle key={c.id} className={cx("skill-always-who", on.includes(c.id) && "on")} checked={on.includes(c.id)} disabled={busy}
          onChange={(ev) => set(c.id, ev.target.checked)} label={c.name} />
      ))}
    </div>
  );
}
