// How the crew's skills are looked after, in the two places skills are shown (Settings → Skills,
// and Skills in Records): how much each is used, where the curator has it (active, stale or in
// the archive), pinning, restoring, and the switches for the learning review and the curator.
// The rules themselves are the server's (src/services/skills/curator.service.ts, src/services/memory/learning.service.ts); this only shows them.

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { plural } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Button, Input, Plate, PlateBody, SettingsNote, SettingsSub, Stamp, Toggle } from "../parts/parts.tsx";
import { complain } from "./StatusLine.tsx";
// Memory's lines and cards, out of the page's first stylesheet (styles/index.css says why).
import "../styles/memory-view.css";

type Skill = CampState["installedSkills"][number];
type Learning = CampState["settings"]["learning"];

const DAY = 86_400_000;
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const days = Math.floor((now - new Date(iso).getTime()) / DAY);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
// "Used 4 times, last 3 days ago." A use is the crew opening the skill, or a run with it always on.
export const usedLine = (s: { uses: number; last: string | null }) =>
  s.uses ? `Used ${s.uses} ${plural(s.uses, "time")}, last ${ago(s.last)}` : "Not used yet";

// "Suggested for 8 runs, opened in 3." How often a run whose task it fitted was pointed to it, and
// how often that run then opened it: a low share means its description doesn't say what it's for.
export const hitLine = (s: { suggested?: number; followed?: number }) =>
  s.suggested ? `Suggested for ${s.suggested} ${plural(s.suggested, "run")}, opened in ${s.followed ?? 0}` : "";

const post = (path: string, body: object, refresh: () => void) => api(path, body).then(refresh, (e) => complain(errorText(e)));

// On an installed skill's card: its use, and (for one the crew wrote) its state and a pin.
export function SkillStanding({ skill, refresh }: { skill: Skill; refresh: () => void }) {
  const byCrew = !!skill.createdBy;
  return (
    <div className="meta skill-standing">
      <span>{usedLine(skill)}</span>
      {!!skill.suggested && <span title="Runs whose task this skill fitted were pointed to it. A low share opened means its description doesn't say plainly what it's for.">{hitLine(skill)}</span>}
      {byCrew && <span>Written by {skill.createdBy}</span>}
      {byCrew && skill.state === "stale" && <span title="Nobody has used it in a while. If that goes on, it moves to the archive (nothing is deleted)."><Stamp tone="fail">Stale</Stamp></span>}
      {byCrew && skill.pinned && <span title="Pinned: it's never marked stale or archived."><Stamp tone="done">Pinned</Stamp></span>}
      {byCrew && (
        <Button small variant="quiet" icon="pin" aria-pressed={skill.pinned}
          title={skill.pinned ? "Let the curator look at this skill again" : "Keep this skill where it is: never stale, never archived"}
          onClick={() => post("/api/skills/pin", { owner: skill.owner, name: skill.name, pinned: !skill.pinned }, refresh)}>{skill.pinned ? "Unpin" : "Pin"}</Button>
      )}
    </div>
  );
}

// Skills the curator set aside. They're whole in skills/_archive; Restore puts one back.
export function ArchivedSkills({ S, refresh }: { S: CampState; refresh: () => void }) {
  const list = S.archivedSkills ?? [];
  if (!list.length) return null;
  return (
    <div className="wiki-group">
      <SettingsSub>Archived</SettingsSub>
      <SettingsNote>Skills the {w("crew")} wrote that nobody used for a long while. They're kept whole in skills/_archive/, out of every prompt, until you restore them.</SettingsNote>
      <ul className="list">
        {list.map((s, i) => (
          <li key={s.path}>
            <Plate className="rec" no={`ARCHIVED ${String(i + 1).padStart(2, "0")}`} title={`${s.owner}/${s.name}`} stamp={<Stamp>Archived</Stamp>}
              foot={<Button small title="Put this skill back where it was" onClick={() => post("/api/skills/restore", { owner: s.owner, name: s.name }, refresh)}>Restore</Button>}>
              <PlateBody>
                <div className="meta">{s.description || "No description."}</div>
                <div className="meta skill-standing">{s.archived && <span>Archived {ago(s.archived)}</span>}<span>{usedLine(s)}</span>{s.createdBy && <span>Written by {s.createdBy}</span>}</div>
              </PlateBody>
            </Plate>
          </li>
        ))}
      </ul>
    </div>
  );
}

// A whole number you type, saved when you leave the field or press Enter.
function Count({ label, value, min, max, disabled, onSave }: { label: string; value: number; min: number; max: number; disabled?: boolean; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const save = () => {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || n === value) return setText(String(value));
    onSave(Math.min(max, Math.max(min, n)));
  };
  return <Input className="learn-count" type="number" aria-label={label} min={min} max={max} step={1} value={text} disabled={disabled}
    onChange={(ev) => setText(ev.target.value)} onBlur={save} onKeyDown={(ev) => { if (ev.key === "Enter") (ev.target as HTMLInputElement).blur(); }} />;
}

// Settings → Skills: the learning review and the curator. Both only ever propose or set aside.
export function LearningSettings({ S, refresh }: { S: CampState; refresh: () => void }) {
  const l: Learning = S.settings.learning ?? { review: false, every: 10, curator: true, staleDays: 14, archiveDays: 30, everyDays: 7 };
  const [looking, setLooking] = useState(false);
  const [looked, setLooked] = useState<string | null>(null);
  const set = (change: Partial<Learning>) => post("/api/learning", change, refresh);
  const look = async () => {
    setLooking(true);
    try {
      const { pass } = await sendOnce("/api/skills/curate", {}, SAME_TWICE) as { pass: NonNullable<CampState["curator"]> };
      setLooked(pass.archived.length || pass.stale.length
        ? `Looked at ${pass.checked}: ${pass.archived.length} archived, ${pass.stale.length} marked stale.`
        : `Looked at ${pass.checked} ${plural(pass.checked, "skill")}: nothing to move.`);
      refresh();
    } catch (e) { complain(errorText(e)); }
    setLooking(false);
  };
  const last = S.curator;
  return (
    <div className="wiki-group">
      <SettingsSub>Learning</SettingsSub>
      <SettingsNote>How the {w("crew")} gets better at your work between runs. Nothing here changes a memory or a skill by itself: it proposes, and you approve.</SettingsNote>
      <div className="mem-care learn-care">
        <Toggle kind="switch" label="Review long runs for what's worth keeping" checked={l.review} onChange={(ev) => set({ review: ev.target.checked })} />
        <span className="field-hint">
          When a run of at least <Count label="Fewest tool calls for a review" value={l.every} min={2} max={200} disabled={!l.review} onSave={(every) => set({ every })} /> tool calls finishes well, a copy of it is asked whether anything in it is worth remembering or turning into a skill. Work that keeps coming back with no skill for it is pointed out to that review.
          It can only propose: memory lines wait on the Memory page and skills in the Inbox. The copy reads the run's own prompt from the cache, so a review costs a small part of a turn; what they add up to is in Usage.
        </span>
        <Toggle kind="switch" label={`Set aside skills the ${w("crew")} wrote and nobody uses`} checked={l.curator} onChange={(ev) => set({ curator: ev.target.checked })} />
        <span className="field-hint">
          Unused for <Count label="Days until a skill is stale" value={l.staleDays} min={1} max={365} disabled={!l.curator} onSave={(staleDays) => set({ staleDays })} /> days, a skill is marked stale;
          after <Count label="Days until a skill is archived" value={l.archiveDays} min={2} max={730} disabled={!l.curator} onSave={(archiveDays) => set({ archiveDays })} /> it moves to the archive.
          Nothing is deleted, pinned skills stay put, and skills you wrote or installed are never touched.
          It looks every <Count label="Days between looks" value={l.everyDays} min={1} max={90} disabled={!l.curator} onSave={(everyDays) => set({ everyDays })} /> days, when nothing is running, and copies the skills to camp/skill-backups/ first.
        </span>
        <div className="learn-last">
          <span className="meta" role="status">{looked ?? (last ? `Last look ${ago(last.at)}: ${last.checked} ${plural(last.checked, "skill")} checked, ${last.archived.length} archived.` : "It hasn't looked yet.")}</span>
          <Button small disabled={looking} onClick={look}>{looking ? "Looking…" : "Look now"}</Button>
        </div>
      </div>
    </div>
  );
}
