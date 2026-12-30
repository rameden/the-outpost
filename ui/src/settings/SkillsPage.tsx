// Settings → Skills, the parts that are Settings' own: how many proposals wait, and the installed
// skills (the approved ones on disk). The installed ones are tiles, as the folders are on Folders: a
// group for each owner, a tile that says how the skill stands, and pressing it opens the skill's card
// under its group, one at a time across the groups. The card is where it's read about, set always on,
// pinned, edited and removed.
import { useCallback, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { leadName, plural } from "../utils/format.ts";
import { w, a as an } from "../utils/words.ts";
import type { CampState } from "../types/camp.ts";
import { Icon } from "../components/bits.tsx";
import { Button, EmptyState, ProviderCard, ProviderTiles, type ProviderTileItem, SettingsActions, SettingsNote, SettingsSub } from "../parts/parts.tsx";
import { Confirm } from "../components/Confirm.tsx";
import { Presence } from "../components/Presence.tsx";
import { SkillEditor } from "./SkillEditor.tsx";
import { SkillStanding } from "../components/SkillCare.tsx";
import { complain } from "../components/StatusLine.tsx";
import { AlwaysOn, canFollow } from "./AlwaysOn.tsx";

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

type Skill = CampState["installedSkills"][number];

// What a skill's tile says, the first of these that's so: who follows it always (who: the crew members
// who could, so one who has since left isn't counted), that the curator has it as stale, that it's
// pinned, and otherwise how much it's been used.
type Standing = Pick<ProviderTileItem, "status" | "ok" | "tone">;
export function standing(s: Pick<Skill, "owner" | "alwaysFor" | "createdBy" | "state" | "pinned" | "uses">, who: { id: string }[]): Standing {
  const on = who.filter((c) => s.alwaysFor?.includes(c.id)).length;
  if (on) return { status: s.owner !== "shared" ? "Always on" : on === who.length ? "Always on for all" : `Always on for ${on}`, ok: true };
  if (s.createdBy && s.state === "stale") return { status: "Stale", tone: "live" };
  if (s.createdBy && s.pinned) return { status: "Pinned" };
  return { status: s.uses ? `Used ${s.uses} ${plural(s.uses, "time")}` : "Not used yet" };
}

// One skill's card.
function SkillCard({ S, s, onEdit, onRemove, refresh }: { S: CampState; s: Skill; onEdit: () => void; onRemove: () => void; refresh: () => void }) {
  return (
    <ProviderCard name={<><Icon name="bolt" /> {s.name}</>} note={s.description || "No description."}>
      <div className="skill-body">
        <div className="meta"><code>{s.path}</code></div>
        {s.commands?.length > 0 && <div className="meta skill-commands">Runs without asking: {s.commands.map((c) => <code key={c}>{c}</code>)}</div>}
        <SkillStanding skill={s} refresh={refresh} />
        <AlwaysOn S={S} skill={s} refresh={refresh} />
        <SettingsActions>
          <Button small title="Change this skill's instructions, or the files beside them" onClick={onEdit}>Edit</Button>
          <Button small variant="danger" title="Take this skill off the disk" onClick={onRemove}>Remove</Button>
        </SettingsActions>
      </div>
    </ProviderCard>
  );
}

export function InstalledSkills({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [open, setOpen] = useState("");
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
  const label = (o: string) => { const c = S.characters.find((x) => x.id === o); return c ? c.name : o === "shared" ? "Shared by everyone" : o; };
  const tiles = (o: string) => S.installedSkills.filter((s) => s.owner === o).map((s): ProviderTileItem => {
    const it = { owner: s.owner, name: s.name };
    return {
      id: `${s.owner}/${s.name}`, name: s.name, ...standing(s, canFollow(S.characters, s)),
      panel: <SkillCard S={S} s={s} onEdit={() => setEditing(it)} onRemove={() => setAsking(it)} refresh={refresh} />,
    };
  });
  return (
    <div className="skills-installed">
      <SettingsSub>Installed</SettingsSub>
      <SettingsNote>Approved skills in skills/&lt;owner&gt;/. Each {w("crew")} member uses its own plus the shared ones, opening one when a task seems to match. Open one to edit or remove it, or to have {an("crew")} member follow it always.</SettingsNote>
      {!owners.length && <EmptyState quiet title="None yet." />}
      <Presence>{editing && <SkillEditor key={`${editing.owner}/${editing.name}`} owner={editing.owner} name={editing.name} onClose={closeEditor} onSaved={refresh} />}</Presence>
      <Presence>{asking && (
        <Confirm title={`Remove ${asking.owner}/${asking.name}?`} action="Remove the skill" danger onConfirm={remove} onCancel={() => setAsking(null)}>
          <p>Its folder, skills/{asking.owner}/{asking.name}/, is deleted, along with any commands you let it run without asking. The {w("crew")} stops seeing it from their next run.</p>
        </Confirm>
      )}</Presence>
      {owners.map((o) => <ProviderTiles key={o} label={label(o)} tiles={tiles(o)} open={open} onOpen={setOpen} />)}
    </div>
  );
}
