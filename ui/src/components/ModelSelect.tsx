// The one way to choose a model, wherever one is chosen (a conversation, a crew member, a project,
// small jobs): a short list, the Parts Catalog's ModelPicker. Anything the caller puts first (a default) is listed as it is; then
// Auto, Claude, and each connected provider is a label that opens to show its models, and the
// group holding what's chosen starts open. It works from the keyboard: arrows to move, Right and
// Left to open and fold a provider, Enter to pick, Esc to shut. What it stores is the option's
// value, exactly as the select box it replaced did.
//
// ModelSelect is a field's button that opens the picker under it. The conversation's model label
// (ChatModel.tsx) and a crew member's picker (ModelPicker.tsx) list the same groups in the same part:
// modelOptions turns the groups into its rows.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ModelList } from "../types/camp.ts";
import { Button, Icon, ModelPicker, Popover, type ModelOption } from "../parts/parts.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { isAuto } from "../utils/format.ts";

export type Model = ModelList["models"][number];
// A choice of the caller's own, listed first: "Same as the camp", "Claude Haiku (the default)"…
export type ExtraChoice = { value: string; label: string; hint?: string };
export type Option = { value: string; label: string; hint?: string; find: string };
export type Group = { name: string; options: Option[] };

// Auto picks a model (and effort) for each task. Balanced is what choosing Auto means unless you say otherwise.
export const AUTO_CHOICES = [
  { id: "auto:balanced", tip: "weighs the odds of finishing against cost and time" },
  { id: "auto:economy", tip: "the cheapest model expected to do the task well" },
  { id: "auto:quality", tip: "the model most likely to finish, whatever it costs" },
];

// The groups, in order. A value that's set but no longer listed is shown with the caller's own
// choices, for what it is, so the list never claims something else is chosen.
export function modelGroups({ models, auto, extras = [], defaultModel, value }: {
  models: readonly Model[]; auto?: boolean; extras?: readonly ExtraChoice[]; defaultModel?: string; value?: string;
}): Group[] {
  const opt = (value: string, label: string, hint?: string, group = ""): Option => ({ value, label, hint, find: `${label} ${value} ${group}`.toLowerCase() });
  const model = (m: Model, group: string) => opt(m.id, `${friendlyModel(m.id, m.name, models)}${m.id === defaultModel ? " (default)" : ""}`, [m.id, m.price, m.free && "free"].filter(Boolean).join(" · "), group);
  const groups: Group[] = [];
  const first = extras.map((e) => opt(e.value, e.label, e.hint));
  const listed = (v: string) => first.some((o) => o.value === v) || (auto && isAuto(v)) || models.some((m) => m.id === v);
  if (value && !listed(value)) first.push(opt(value, `${friendlyModel(value)} (not available right now)`, value));
  if (first.length) groups.push({ name: "", options: first });
  if (auto) groups.push({ name: "Auto", options: AUTO_CHOICES.map((a) => opt(a.id, `${friendlyModel(a.id)}${a.id === "auto:balanced" ? " (recommended)" : ""}`, a.tip, "Auto")) });
  const claude = models.filter((m) => !m.provider);
  if (claude.length) groups.push({ name: "Claude", options: claude.map((m) => model(m, "Claude Anthropic")) });
  for (const p of [...new Set(models.filter((m) => m.provider).map((m) => m.provider!))]) {
    groups.push({ name: p, options: models.filter((m) => m.provider === p).map((m) => model(m, p)) });
  }
  return groups;
}

// The groups as the catalog's ModelPicker takes them: a row per choice, under its group's name (the caller's
// own choices, in the unnamed first group, are listed over the groups). A name is said without its
// provider, which the group it's under already says.
export const modelOptions = (groups: readonly Group[]): ModelOption[] => groups.flatMap((g) => g.options.map((o) => ({
  id: o.value, name: g.name && o.label.startsWith(`${g.name} · `) ? o.label.slice(g.name.length + 3) : o.label, provider: g.name || undefined, hint: o.hint,
})));

// The field: a button that names what's chosen and opens the Parts Catalog's ModelPicker under it. The keys
// are the picker's (arrows to move, Right and Left to open and fold a provider, Home and End), with
// PageUp and PageDown for Home and End; Enter picks, Esc shuts only the picker, and Tab leaves it shut.
export function ModelSelect({ label, value, onChange, models, auto = false, extras, defaultModel, autoFocus = false, disabled = false }: {
  label: string;                       // what it chooses, for the button and the menu ("Model", "Scout's model in this project")
  value: string;
  onChange: (value: string) => void;
  models: readonly Model[] | undefined; // undefined while the list is loading
  auto?: boolean;                      // offer Auto's three choices
  extras?: readonly ExtraChoice[];
  defaultModel?: string;               // marked "(default)"
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const loading = !models;

  const groups = useMemo(() => modelGroups({ models: models ?? [], auto, extras, defaultModel, value }), [models, auto, extras, defaultModel, value]);
  const options = useMemo(() => modelOptions(groups), [groups]);
  const current = groups.flatMap((g) => g.options).find((o) => o.value === value);
  const currentName = loading ? "Loading models…" : current?.label ?? friendlyModel(value);

  // autoFocus: once the list has arrived (the button waits for it).
  useEffect(() => { if (autoFocus && !loading) button.current?.focus(); }, [autoFocus, loading]);
  // Opened, the focus goes to what's chosen (or the first line), so the arrows start from there.
  useEffect(() => {
    if (!open) return;
    const at = picker.current?.querySelector<HTMLElement>('.pc-picker__list [tabindex="0"]');
    at?.focus({ preventScroll: true });
    at?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  function shut(refocus: boolean) {
    setOpen(false);
    if (refocus) button.current?.focus();
  }
  function onButtonKey(ev: KeyboardEvent<HTMLButtonElement>) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); setOpen(true); }
  }
  function onPickerKey(ev: KeyboardEvent<HTMLDivElement>) {
    if (ev.key === "PageUp" || ev.key === "PageDown") {
      ev.preventDefault();
      const lines = [...(picker.current?.querySelectorAll<HTMLButtonElement>(".pc-picker__list button") ?? [])];
      (ev.key === "PageUp" ? lines[0] : lines.at(-1))?.focus();
    } else if (ev.key === "Tab") shut(false);
  }

  return (
    <div className="model-select">
      <Button ref={button} className="model-select-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${currentName}`}
        disabled={loading || disabled} onClick={() => setOpen((o) => !o)} onKeyDown={onButtonKey}>
        <span>{currentName}</span><Icon name="chevron" />
      </Button>
      <Popover open={open} anchor={button} placement="bottom-start" matchWidth className="model-select-pop" initialFocus={false} closeOnPick={false} onClose={(why) => shut(why !== "outside")}>
        <div ref={picker} onKeyDown={onPickerKey}>
          <ModelPicker label={label} models={options} model={value} onModel={(v) => { onChange(v); shut(true); }} />
        </div>
      </Popover>
    </div>
  );
}
