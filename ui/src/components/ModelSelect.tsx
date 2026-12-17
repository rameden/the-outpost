// The one way to choose a model, wherever one is chosen (a conversation, a crew member, a project,
// small jobs): a short menu. Anything the caller puts first (a default) is listed as it is; then
// Auto, Claude, and each connected provider is a label that opens to show its models, and the
// group holding what's chosen starts open. It works from the keyboard: arrows to move, Right and
// Left to open and fold a provider, Enter to pick, Esc to shut. What it stores is the option's
// value, exactly as the <select> it replaces did.
//
// ModelSelect is a field's button that opens the menu, ModelMenu, under it. The conversation's model
// label (ChatModel.tsx) and a crew member's picker (ModelPicker.tsx) list the same groups in the Parts
// Catalog's ModelPicker: modelOptions turns the groups into its rows.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ModelList } from "../types/camp.ts";
import type { ModelOption } from "../parts/parts.tsx";
import { Icon } from "./bits.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { cx, isAuto } from "../utils/format.ts";
import { inWindow } from "../hooks/usePopover.ts";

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

// The menu itself. label names it for a screen reader; className places it (it opens above or below its button).
export function ModelMenu({ label, groups, value, loading = false, className, onPick, onEscape, onTab }: {
  label: string;
  groups: readonly Group[];   // from modelGroups: the first, unnamed group is listed as it is; the rest fold
  value: string;
  loading?: boolean;
  className?: string;
  onPick: (value: string) => void;
  onEscape?: () => void;      // Esc shuts only this menu (left out, whatever holds it handles Esc)
  onTab?: () => void;
}) {
  const first = groups[0] && !groups[0].name ? groups[0] : undefined;
  const folding = first ? groups.slice(1) : groups;
  // The group holding what's chosen starts open (even if the list arrives after the menu opens); a click flips any.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const toggle = (g: string, open?: boolean) => setFlipped((s) => {
    const n = new Set(s), holds = folding.find((x) => x.name === g)?.options.some((o) => o.value === value) ?? false;
    if (open === undefined ? !n.delete(g) : open !== holds) n.add(g); else n.delete(g);
    return n;
  });
  const menu = useRef<HTMLDivElement | null>(null);
  const place = useCallback((el: HTMLDivElement | null) => { menu.current = el; inWindow(el); }, []);
  // Opened, the focus goes to what's chosen (or the first line), so the arrows start from there.
  useEffect(() => {
    const el = menu.current;
    (el?.querySelector<HTMLElement>('[aria-checked="true"]') ?? el?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    el?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, []);

  function onKey(ev: KeyboardEvent<HTMLDivElement>) {
    const lines = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = lines.indexOf(document.activeElement as HTMLButtonElement);
    const to = (n: number) => { if (lines.length) lines[(n + lines.length) % lines.length].focus(); };
    const head = (document.activeElement as HTMLElement | null)?.closest(".model-menu-group")?.getAttribute("data-group");
    if (ev.key === "ArrowDown") { ev.preventDefault(); to(i + 1); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); to(i < 0 ? -1 : i - 1); }
    else if (ev.key === "Home" || ev.key === "PageUp") { ev.preventDefault(); to(0); }
    else if (ev.key === "End" || ev.key === "PageDown") { ev.preventDefault(); to(-1); }
    else if ((ev.key === "ArrowRight" || ev.key === "ArrowLeft") && head) {
      ev.preventDefault();
      toggle(head, ev.key === "ArrowRight");
      if (ev.key === "ArrowLeft") [...(menu.current?.querySelectorAll<HTMLElement>(".model-menu-group") ?? [])].find((g) => g.dataset.group === head)?.querySelector<HTMLElement>(".model-menu-head")?.focus();
    }
    else if (ev.key === "Escape" && onEscape) { ev.preventDefault(); ev.stopPropagation(); onEscape(); }
    else if (ev.key === "Tab" && onTab) onTab();
  }

  const item = (o: Option, group = "") => (
    <button key={o.value} type="button" role="menuitemradio" aria-checked={o.value === value} title={o.hint} className={cx("model-menu-item", o.value === value && "chosen")} onClick={() => onPick(o.value)}>
      <span>{group && o.label.startsWith(`${group} · `) ? o.label.slice(group.length + 3) : o.label}</span>{o.value === value && <Icon name="check" />}
    </button>
  );
  return (
    <div className={cx("popover model-menu", className)} ref={place} role="menu" aria-label={label} onKeyDown={onKey}>
      {first?.options.map((o) => item(o))}
      {loading && <div className="model-menu-wait">Loading models…</div>}
      {folding.map((g) => {
        const isOpen = flipped.has(g.name) !== g.options.some((o) => o.value === value);
        return (
          <div key={g.name} className="model-menu-group" data-group={g.name}>
            <button type="button" className="model-menu-head" aria-expanded={isOpen} onClick={() => toggle(g.name)}>
              <Icon name={isOpen ? "chevron" : "chevronRight"} /><span>{g.name}</span>
            </button>
            {isOpen && <div role="group" aria-label={g.name}>{g.options.map((o) => item(o, g.name))}</div>}
          </div>
        );
      })}
    </div>
  );
}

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
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const loading = !models;

  const groups = useMemo(() => modelGroups({ models: models ?? [], auto, extras, defaultModel, value }), [models, auto, extras, defaultModel, value]);
  const current = groups.flatMap((g) => g.options).find((o) => o.value === value);
  const currentName = loading ? "Loading models…" : current?.label ?? friendlyModel(value);

  // autoFocus: once the list has arrived (the button waits for it).
  useEffect(() => { if (autoFocus && !loading) button.current?.focus(); }, [autoFocus, loading]);
  // A click anywhere else shuts the menu.
  useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => { if (!box.current?.contains(ev.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function shut(refocus: boolean) {
    setOpen(false);
    if (refocus) button.current?.focus();
  }
  function onButtonKey(ev: KeyboardEvent<HTMLButtonElement>) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); setOpen(true); }
  }

  return (
    <div className="model-select" ref={box}>
      <button ref={button} type="button" className="model-select-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${currentName}`}
        disabled={loading || disabled} onClick={() => setOpen((o) => !o)} onKeyDown={onButtonKey}>
        <span>{currentName}</span><Icon name="chevron" />
      </button>
      {open && <ModelMenu label={label} groups={groups} value={value} className="model-select-menu"
        onPick={(v) => { onChange(v); shut(true); }} onEscape={() => shut(true)} onTab={() => shut(false)} />}
    </div>
  );
}
