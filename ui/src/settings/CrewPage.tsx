// Settings → Crew: the crew down the left, as on the Memory page, and for the one picked their model,
// effort and turns, whether they may send helpers, and who they are.
import { useEffect, useState, type FormEvent } from "react";
import { api, errorText, storeGet, storeSet } from "../services/api.service.ts";
import { About } from "../components/About.tsx";
import { AvatarCostume } from "../components/Costume.tsx";
import { CrewPicture } from "../components/CrewPicture.tsx";
import { useModelList } from "../hooks/useModelList.ts";
import { ModelSelect } from "../components/ModelSelect.tsx";
import { cClass, cx, isAuto } from "../utils/format.ts";
import { friendlyModel } from "../utils/modelNames.ts";
import { w } from "../utils/words.ts";
import type { AgentDetail, CampState, Character } from "../types/camp.ts";
import { Button, Input, NavItem, NavList, Select, Toggle } from "../parts/parts.tsx";
import { Row } from "./Row.tsx";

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
      <Row label="Model" help={isAuto(model) ? "Auto picks the model and effort for each task, and says which it used and why." : m?.price ? `Per million tokens: ${m.price} (input / output).` : loadError || undefined}>
        <ModelSelect label="Model" value={model} models={list?.models} auto defaultModel={c.defaultModel} onChange={setModel} />
      </Row>
      <Row label="Reasoning effort" help={list && !efforts.length ? "This model doesn't take an effort setting." : "Higher thinks longer and costs more."}>
        <Select aria-label="Effort" value={chosenEffort} disabled={!efforts.length} onChange={(ev) => setEffort(ev.target.value)}>
          <option value="">Model's own default</option>
          {efforts.map((e) => <option key={e} value={e}>{e}{e === c.defaultEffort ? ` (${w("crew")} default)` : ""}</option>)}
        </Select>
      </Row>
      <Row label="Max turns per run" help={`One reply and its tool calls is a turn. ${w("Crew")} default: ${c.defaultMaxTurns}.`}>
        <Input aria-label="Max turns" type="number" min={5} max={200} step={5} value={turns} placeholder={String(c.defaultMaxTurns)} onChange={(ev) => setTurns(ev.target.value)} />
      </Row>
      <div className="set-actions">
        <Button small variant="primary" type="submit" disabled={!list || !dirty}>Save</Button>
        <Button small disabled={!c.overridden} onClick={reset}>Reset to defaults</Button>
        <span className="meta">{note}</span>
      </div>
    </form>
  );
}

// One crew member down the left, as on the Memory page's By member rail: their avatar, name, and
// the model and turns they run with now.
function RailItem({ c, on, onPick }: { c: Character; on: boolean; onPick: (id: string) => void }) {
  const effort = c.effort && c.effort !== "default" ? ` · ${c.effort}` : "";
  const runs = `${friendlyModel(c.model).replace(/^Claude /, "")}${effort}`; // the rail is narrow: "Opus 5.5 · high"
  const extra = `${c.maxTurns} turns${c.overridden ? " · changed" : ""}`;
  return (
    <NavItem className={cx("set-rail-item", cClass(c.name))} current={on}
      aria-label={`${c.name}: ${runs}, ${extra}`} onClick={() => onPick(c.id)}>
      <span className="avatar" aria-hidden="true"><CrewPicture id={c.id} emoji={c.emoji} /><AvatarCostume name={c.name} /></span>
      <span className="mem-rail-text">
        <b>{c.name}</b>
        <small>{runs}</small>
        <small>{extra}</small>
      </span>
    </NavItem>
  );
}

// Settings → Crew is laid out like Memory → By member (the same rail and classes): the crew down the
// left, and the one picked on the right with their settings in place of their memory.
export function Crew({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [id, setId] = useState(() => storeGet("camp-settings-agent") ?? S.characters[0]?.id);
  const c = S.characters.find((x) => x.id === id) ?? S.characters[0];
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  useEffect(() => {
    let gone = false;
    setDetail(null);
    api<AgentDetail>(`/api/agent?id=${encodeURIComponent(c.id)}`).then((d) => { if (!gone) setDetail(d); }, () => {});
    return () => { gone = true; };
  }, [c.id, c.model, c.effort]);
  const pick = (x: string) => { setId(x); storeSet("camp-settings-agent", x); };
  return (
    <div className="mem-crew set-crew">
      <nav className="mem-rail" aria-label={w("Crew")}>
        <h5 className="mem-rail-head">{w("Crew")}</h5>
        <NavList>{S.characters.map((x) => <RailItem key={x.id} c={x} on={x.id === c.id} onPick={pick} />)}</NavList>
      </nav>
      <div className="mem-crew-view">
        <section className={cx("mem-place", cClass(c.name))} aria-label={c.name}>
          <div className="mem-place-head"><h4>{c.emoji} {c.name}</h4></div>
          <p className="set-note">{c.role}</p>
          <h4 className="set-sub">Model</h4>
          <ModelForm key={`${c.id}-${c.model}-${c.effort}-${c.maxTurns}`} c={c} runtime={S.runtime} refresh={refresh} />
          {c.id !== "quartermaster" && (
            <>
              <h4 className="set-sub">Helpers</h4>
              <Row label="May send helpers" help={`While it works, ${c.name} can split its ${w("quest")} and send helpers from the ${w("crew")}, several at once. Helpers that change the same repository each get their own worktree. A helper can't send anyone, ask you anything, or write to memory, and the limit on ${w("quests")} at once still holds.`}>
                <Toggle kind="switch" label={c.helpers ? "On" : "Off"} checked={c.helpers} aria-label={`${c.name} may send helpers`}
                  onChange={async (ev) => { try { await api("/api/agents", { id: c.id, helpers: ev.target.checked }); refresh(); } catch { /* the switch shows what was kept */ } }} />
              </Row>
            </>
          )}
          <h4 className="set-sub">{w("Member")} info</h4>
          <p className="set-note">{c.custom
            ? `You added this ${w("crew")} member. Change their name, role and how they work with the pencil on their card in the ${w("crew")} panel. Their memory and skills grow over time.`
            : `The built-in ${w("crew")}'s names, roles and personalities are set by the app, so they stay the same. Add your own ${w("crew")} member with + in the ${w("crew")} panel. Memory and skills grow over time.`}</p>
          {detail ? <About a={detail} /> : <div className="meta">Loading…</div>}
        </section>
      </div>
    </div>
  );
}
