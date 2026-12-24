// Settings → Crew: the crew down the left, as on the Memory page, and for the one picked their model,
// effort and turns, whether they may send helpers, and who they are. Under the list is the way to add
// a member of your own (the crew dialog), and one you added has Edit beside who they are.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorText, storeGet, storeSet } from "../services/api.service.ts";
import { About } from "../components/About.tsx";
import { AvatarCostume } from "../components/Costume.tsx";
import { partCrew, ringOf } from "../components/CrewPicture.tsx";
import { useModelList } from "../hooks/useModelList.ts";
import { useRead } from "../hooks/useRead.ts";
import { tryIt } from "../components/StatusLine.tsx";
import { ModelSelect } from "../components/ModelSelect.tsx";
import { cClass, cx, isAuto } from "../utils/format.ts";
import { modelTitle } from "../utils/modelNames.ts";
import { w, a as an } from "../utils/words.ts";
import type { AgentDetail, CampState, Character } from "../types/camp.ts";
import { Avatar, Banner, Button, type Crew as PartCrew, Input, NavItem, NavList, Select, SettingRow, SettingsActions, SettingsNote, SettingsSub, Toggle } from "../parts/parts.tsx";

function ModelForm({ c, runtime, refresh }: { c: Character; runtime: string; refresh: () => void }) {
  const { list, error: loadError } = useModelList(runtime);
  const [model, setModel] = useState(c.model);
  const [effort, setEffort] = useState<string>(c.effort);
  const [turns, setTurns] = useState(String(c.maxTurns));
  const [note, setNote] = useState("");
  const m = list?.models.find((x) => x.id === model);
  const efforts: string[] = m?.efforts ?? [];
  const chosenEffort = efforts.includes(effort) ? effort : "";
  const dirty = model !== c.model || chosenEffort !== (c.effort === "default" ? "" : c.effort) || turns !== String(c.maxTurns);

  async function save(ev: FormEvent) {
    ev.preventDefault();
    const t = turns.trim();
    const maxTurns = t === "" || Number(t) === c.defaultMaxTurns ? null : Number(t);
    try { await api("/api/agents", { id: c.id, model, effort: chosenEffort || null, maxTurns }); setNote(`Saved. Applies from ${c.name}'s next run.`); refresh(); }
    catch (e) { setNote(errorText(e)); }
  }
  async function reset() {
    try { await api("/api/agents", { id: c.id, reset: true }); setModel(c.defaultModel); setEffort(c.defaultEffort); setTurns(String(c.defaultMaxTurns)); setNote(`Back to the ${w("crew")} defaults.`); refresh(); }
    catch (e) { setNote(errorText(e)); }
  }
  return (
    <form onSubmit={save}>
      <SettingRow label="Model" help={isAuto(model) ? "Auto picks the model and effort for each task, and says which it used and why." : m?.price ? `Per million tokens: ${m.price} (input / output).` : loadError || undefined}>
        <ModelSelect label="Model" value={model} models={list?.models} auto defaultModel={c.defaultModel} onChange={setModel} />
      </SettingRow>
      <SettingRow label="Reasoning effort" help={list && !efforts.length ? "This model doesn't take an effort setting." : "Higher thinks longer and costs more."}>
        <Select aria-label="Effort" value={chosenEffort} disabled={!efforts.length} onChange={(ev) => setEffort(ev.target.value)}>
          <option value="">Model's own default</option>
          {efforts.map((e) => <option key={e} value={e}>{e}{e === c.defaultEffort ? ` (${w("crew")} default)` : ""}</option>)}
        </Select>
      </SettingRow>
      <SettingRow label="Max turns per run" help={`One reply and its tool calls is a turn. ${w("Crew")} default: ${c.defaultMaxTurns}.`}>
        <Input aria-label="Max turns" type="number" min={5} max={200} step={5} value={turns} placeholder={String(c.defaultMaxTurns)} onChange={(ev) => setTurns(ev.target.value)} />
      </SettingRow>
      <SettingsActions>
        <Button small variant="primary" type="submit" disabled={!list || !dirty}>Save</Button>
        <Button small disabled={!c.overridden} onClick={reset}>Reset to defaults</Button>
        <span className="pc-meta" role="status">{note}</span>
      </SettingsActions>
    </form>
  );
}

// One crew member down the left, as on the Memory page's By member rail: their ring (34px), name, and
// the model and turns they run with now. The one picked has a 2px border in their colour.
function RailItem({ c, on, models, onPick }: { c: Character; on: boolean; models?: readonly { id: string; name: string }[]; onPick: (id: string) => void }) {
  const effort = c.effort && c.effort !== "default" ? ` · ${c.effort}` : "";
  // The model by its title, as on the crew bar, whoever makes it: "Opus 5.5 · high", "Gemini 4 Neon".
  const runs = `${modelTitle(c.model, models)}${effort}`;
  const extra = `${c.maxTurns} turns${c.overridden ? " · changed" : ""}`;
  return (
    <NavItem className={cx("set-crew__item", cClass(c.name))} current={on}
      aria-label={`${c.name}: ${runs}, ${extra}`} onClick={() => onPick(c.id)}>
      <Avatar crew={partCrew(c.id)} size={34} className={cClass(c.name) || undefined} {...ringOf(c.id, c.emoji)} over={<AvatarCostume name={c.name} />} />
      <span className="set-crew__text">
        <b>{c.name}</b>
        <small>{runs}</small>
        <small>{extra}</small>
      </span>
    </NavItem>
  );
}

// Settings → Crew is laid out like Memory → By member: the crew down the left, and the one picked on
// the right with their settings in place of their memory.
export function Crew({ S, refresh, onAdd, onEdit }: { S: CampState; refresh: () => void; onAdd?: () => void; onEdit?: (c: Character) => void }) {
  const [id, setId] = useState(() => storeGet("camp-settings-agent") ?? S.characters[0]?.id);
  const c = S.characters.find((x) => x.id === id) ?? S.characters[0];
  // (A read that fails says so and is tried again: it used to leave "Loading…" here for good.)
  const about = useRead(() => api<AgentDetail>(`/api/agent?id=${encodeURIComponent(c.id)}`), [c.id, c.model, c.effort]);
  const detail = about.value;
  const pick = (x: string) => { setId(x); storeSet("camp-settings-agent", x); };
  // The names other providers give their models, for the list (the form on the right reads the same list).
  const { list } = useModelList(S.runtime);
  // Someone added from here is the one shown once they're on the crew: who was here when Add was pressed
  // is kept, and the first new face after it is picked.
  const before = useRef<Set<string> | null>(null);
  const ids = S.characters.map((x) => x.id).join(" ");
  useEffect(() => {
    const added = before.current && S.characters.find((x) => x.custom && !before.current!.has(x.id));
    if (added) { before.current = null; pick(added.id); }
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="set-crew">
      <nav className="set-crew__rail" aria-label={w("Crew")}>
        <h5>{w("Crew")}</h5>
        <NavList>{S.characters.map((x) => <RailItem key={x.id} c={x} on={x.id === c.id} models={list?.models} onPick={pick} />)}</NavList>
        {onAdd && <Button small icon="plus" className="set-crew__add" onClick={() => { before.current = new Set(S.characters.map((x) => x.id)); onAdd(); }}>Add {an("crew")} member</Button>}
      </nav>
      <section className={cx("set-crew__place", cClass(c.name))} aria-label={c.name}>
        {(S.crewLeftOut ?? []).map((m, i) => (
          <p key={i} className="pc-hint" role="note">"{m.id}" in <code>camp/crew.json</code> was left out. {m.why} The entry is still in the file: copy what you want from it, or take it out to stop this note.</p>
        ))}
        <h4 className="set-crew__name">{c.name}</h4>
        <SettingsNote>{c.role}</SettingsNote>
        <SettingsSub>Model</SettingsSub>
        <ModelForm key={`${c.id}-${c.model}-${c.effort}-${c.maxTurns}`} c={c} runtime={S.runtime} refresh={refresh} />
        {c.id !== "quartermaster" && (
          <>
            <SettingsSub>Helpers</SettingsSub>
            <SettingRow label="May send helpers" help={`While it works, ${c.name} can split its ${w("quest")} and send helpers from the ${w("crew")}, several at once. Helpers that change the same repository each get their own worktree. A helper can't send anyone, ask you anything, or write to memory, and the limit on ${w("quests")} at once still holds.`}>
              <Toggle kind="switch" label={c.helpers ? "On" : "Off"} checked={c.helpers} aria-label={`${c.name} may send helpers`}
                onChange={(ev) => { const on = ev.target.checked; void tryIt(() => api("/api/agents", { id: c.id, helpers: on }), refresh); }} />
            </SettingRow>
          </>
        )}
        <SettingsSub>{w("Member")} info</SettingsSub>
        <SettingsNote>{c.custom
          ? `You added this ${w("crew")} member, so their name, icon, role and how they work are yours to change. Their memory and skills grow over time.`
          : `The built-in ${w("crew")}'s names, roles and personalities are set by the app, so they stay the same. Add ${an("crew")} member of your own under the list. Memory and skills grow over time.`}</SettingsNote>
        {c.custom && onEdit && <SettingsActions><Button small onClick={() => onEdit(c)}>Edit {c.name}</Button></SettingsActions>}
        {detail ? <About a={detail} />
          : about.error ? <Banner tone="bad" title={`${c.name}'s details couldn't be read.`} actions={<Button small onClick={about.again}>Try again</Button>}>{about.error}</Banner>
          : <p className="pc-meta">Loading…</p>}
      </section>
    </div>
  );
}
