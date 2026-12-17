// Settings → Skills, the parts that are Settings' own: how many proposals wait, and the installed
// skills (the approved ones on disk).
import { useCallback, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { leadName, plural } from "../utils/format.ts";
import { w, a as an } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { Icon } from "../components/bits.tsx";
import { Button, EmptyState, Plate, PlateBody, SettingsNote, SettingsSub } from "../parts/parts.tsx";
import { Confirm } from "../components/Confirm.tsx";
import { Presence } from "../components/Presence.tsx";
import { SkillEditor } from "./SkillEditor.tsx";
import { SkillStanding } from "../components/SkillCare.tsx";
import { complain } from "../components/StatusLine.tsx";
import { AlwaysOn } from "./AlwaysOn.tsx";

// Skills the lead proposed are approved or turned down in the Inbox (Activity → Inbox), with
// everything else that waits on you. Here: how many, and the way there.
export function SkillProposals({ S, onOpenInbox }: { S: CampState; onOpenInbox?: () => void }) {
  const n = S.skills.length;
  return (
    <p className="panel-note">
      Skills the {leadName()} proposed after {w("expeditions")}. Nothing goes live until you approve it.{" "}
      {n ? <><b>{n} {plural(n, "proposal")} {n === 1 ? "is" : "are"} waiting.</b>{" "}{onOpenInbox && <Button variant="quiet" small onClick={onOpenInbox}>Answer {n === 1 ? "it" : "them"} in the Inbox</Button>}</> : "None is waiting."}
    </p>
  );
}

export function InstalledSkills({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [asking, setAsking] = useState<{ owner: string; name: string } | null>(null);
  const [editing, setEditing] = useState<{ owner: string; name: string } | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);
  const remove = async () => {
    if (!asking) return;
    try { await api("/api/skills/remove", asking); } catch (e) { complain(errorText(e)); }
    setAsking(null);
    refresh();
  };
  const owners = [...new Set(S.installedSkills.map((s) => s.owner))];
  const label = (o: string) => { const c = S.characters.find((x) => x.id === o); return c ? `${c.emoji} ${c.name}` : o === "shared" ? "Shared by everyone" : o; };
  return (
    <div className="skills-installed">
      <SettingsSub>Installed</SettingsSub>
      <SettingsNote>Approved skills in skills/&lt;owner&gt;/. Each {w("crew")} member uses its own plus the shared ones, opening one when a task seems to match. Tick {an("crew")} member under a skill to have them follow it always.</SettingsNote>
      {!owners.length && <EmptyState quiet title="None yet." />}
      <Presence>{editing && <SkillEditor key={`${editing.owner}/${editing.name}`} owner={editing.owner} name={editing.name} onClose={closeEditor} onSaved={refresh} />}</Presence>
      <Presence>{asking && (
        <Confirm title={`Remove ${asking.owner}/${asking.name}?`} action="Remove the skill" danger onConfirm={remove} onCancel={() => setAsking(null)}>
          <p>Its folder, skills/{asking.owner}/{asking.name}/, is deleted, along with any commands you let it run without asking. The {w("crew")} stops seeing it from their next run.</p>
        </Confirm>
      )}</Presence>
      {owners.map((o) => (
        <div key={o} className="skill-owner">
          <SettingsSub>{label(o)}</SettingsSub>
          <ul className="list">
            {S.installedSkills.filter((s) => s.owner === o).map((s) => (
              <li key={s.path}>
                <Plate title={<><Icon name="bolt" /> {s.name}</>}
                  foot={<>
                    <Button variant="quiet" small title="Change this skill's instructions, or the files beside them" onClick={() => setEditing({ owner: s.owner, name: s.name })}>Edit</Button>
                    <Button variant="quiet" small title="Take this skill off the disk" onClick={() => setAsking({ owner: s.owner, name: s.name })}>Remove</Button>
                  </>}>
                  <PlateBody>
                    <div className="meta">{s.description || "No description."}</div><div className="meta"><code>{s.path}</code></div>
                    {s.commands?.length > 0 && <div className="meta skill-commands">Runs without asking: {s.commands.map((c) => <code key={c}>{c}</code>)}</div>}
                  </PlateBody>
                  <SkillStanding skill={s} refresh={refresh} />
                  <AlwaysOn S={S} skill={s} refresh={refresh} />
                </Plate></li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
