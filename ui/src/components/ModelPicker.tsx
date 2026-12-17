// The model picker for one crew member: model, effort, and how many turns a run may take. It's the
// Parts Catalog's ModelPicker, placed under the button that opened it (the crew bar's model line, or
// the one on a member's page).

import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { Character } from "../types/camp.ts";
import { isAuto } from "../utils/format.ts";
import { useDismiss } from "../hooks/usePopover.ts";
import { useModelList } from "../hooks/useModelList.ts";
import { AUTO_CHOICES, modelGroups } from "./ModelSelect.tsx";
import { ModelPicker as PickerPart, type ModelOption } from "../parts/parts.tsx";

// Auto's three choices, and the one model chooser, live in ModelSelect.tsx.
export { AUTO_CHOICES } from "./ModelSelect.tsx";

export function ModelPicker({ c, runtime, at, onClose, onSaved }: {
  c: Character; runtime: string; at: { left: number; top: number }; onClose: () => void; onSaved: () => void;
}) {
  const { list, error: loadError } = useModelList(runtime);
  const [model, setModel] = useState(c.model);
  const [effort, setEffort] = useState<string>(c.effort);
  const [turns, setTurns] = useState(c.maxTurns);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (loadError) setError(loadError); }, [loadError]);

  useDismiss(true, onClose, box, ".kit-btn, .pc-crewbar__model");
  // Opened, the keyboard is on what's chosen (the first line, until the list arrives), so the arrows start there.
  const listed = !!list;
  useEffect(() => { box.current?.querySelector<HTMLElement>('.pc-picker__list [tabindex="0"]')?.focus({ preventScroll: true }); }, [listed]);

  // The same groups every model chooser lists (ModelSelect.tsx): Auto, Claude, then each connected provider.
  const options = useMemo((): ModelOption[] => modelGroups({ models: list?.models ?? [], auto: true, defaultModel: c.defaultModel, value: model })
    .flatMap((g) => g.options.map((o) => ({ id: o.value, name: g.name && o.label.startsWith(`${g.name} · `) ? o.label.slice(g.name.length + 3) : o.label, provider: g.name || undefined, hint: o.hint }))),
  [list, c.defaultModel, model]);

  const m = list?.models.find((x) => x.id === model);
  const efforts: string[] = m?.efforts ?? [];
  const chosenEffort = efforts.includes(effort) ? effort : ""; // a model that can't do the chosen effort falls back to its own default

  const notes: string[] = [];
  const auto = isAuto(model);
  if (list && auto) {
    notes.push(`Auto chooses the model and effort for each task (${AUTO_CHOICES.find((a) => a.id === model)?.tip ?? AUTO_CHOICES[0].tip}), and can switch part-way when the work calls for it. The run's details say which model it used and why.`);
  } else if (list) {
    if (!efforts.length) notes.push("This model doesn't take an effort setting.");
    if (m?.id.includes("fable")) notes.push("Fable is the most capable model and costs the most; best for hard, long tasks.");
    if (m?.id.includes("haiku")) notes.push("Haiku is the fastest and cheapest; good for quick, simple work.");
    if (m?.price) notes.push(`Price per million tokens: ${m.price} (input / output).`);
    if (!list.live) notes.push("Couldn't reach the Models API, so this shows the current models.");
  }
  if (list) notes.push(`Max turns: one reply and its tool calls is a turn (default ${c.defaultMaxTurns}). Applies from ${c.name}'s next run.`);

  async function save() {
    try {
      // Same as the crew default clears the override, so a later default change still applies.
      const maxTurns = turns === c.defaultMaxTurns ? null : turns;
      await api("/api/agents", { id: c.id, model, effort: chosenEffort || null, maxTurns });
      onSaved();
    } catch (e) { setError(errorText(e)); }
  }
  async function reset() {
    try { await api("/api/agents", { id: c.id, reset: true }); onSaved(); } catch (e) { setError(errorText(e)); }
  }

  // "default" is the model's own effort (Auto's, on Auto): nothing is saved for it.
  const OWN = "default";
  return (
    <div className="model-picker" ref={box} style={{ left: at.left, top: at.top }}>
      <PickerPart label={`${c.name}'s model`} models={options} model={model} loading={!list}
        onModel={(v) => { setModel(v); setError(""); }}
        efforts={efforts.length ? [OWN, ...efforts] : undefined} effort={chosenEffort || OWN}
        onEffort={(e) => { setEffort(e === OWN ? "" : e); setError(""); }}
        maxTurns={turns} onMaxTurns={(n) => { setTurns(n); setError(""); }}
        note={<p className={error ? "pick-note warn" : "pick-note"} role={error ? "alert" : undefined}>{error || notes.join(" ")}</p>}
        onSave={list ? save : undefined} onReset={reset} onCancel={onClose} />
    </div>
  );
}
