// The one way to choose a model, wherever one is chosen (a conversation, a crew member, a project,
// small jobs). The list is grouped: anything the caller puts first (a default), then Auto, then
// Claude's models, then each connected provider's under its name. A search box narrows it by name
// or id, and it works from the keyboard: type to filter, arrows to move, Enter to pick, Esc to shut.
// What it stores is the option's value, exactly as the <select> it replaces did.
//
// inline: the search and the list are shown as they are (inside a menu of their own, like the
// conversation's model menu). Otherwise a button shows the choice and opens the list under it.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ModelList } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { cx, isAuto } from "../utils/format.ts";

export type Model = ModelList["models"][number];
// A choice of the caller's own, listed first: "Same as the camp", "Claude Haiku (the default)"…
export type ExtraChoice = { value: string; label: string; hint?: string };
type Option = { value: string; label: string; hint?: string; find: string };
type Group = { name: string; options: Option[] };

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

// Every word typed must be found in the option's name, id or group.
export function filterGroups(groups: Group[], query: string): Group[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return groups;
  return groups.map((g) => ({ ...g, options: g.options.filter((o) => words.every((w) => o.find.includes(w))) })).filter((g) => g.options.length);
}

export function ModelSelect({ label, value, onChange, models, auto = false, extras, defaultModel, inline = false, autoFocus = false, disabled = false }: {
  label: string;                       // what it chooses, for the button and the list ("Model", "Scout's model in this project")
  value: string;
  onChange: (value: string) => void;
  models: readonly Model[] | undefined; // undefined while the list is loading
  auto?: boolean;                      // offer Auto's three choices
  extras?: readonly ExtraChoice[];
  defaultModel?: string;               // marked "(default)"
  inline?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const showing = inline || open;
  const loading = !models;

  const groups = useMemo(() => modelGroups({ models: models ?? [], auto, extras, defaultModel, value }), [models, auto, extras, defaultModel, value]);
  const shown = useMemo(() => filterGroups(groups, query), [groups, query]);
  const flat = useMemo(() => shown.flatMap((g) => g.options), [shown]);
  const flatKey = flat.map((o) => o.value).join("\n");
  const current = groups.flatMap((g) => g.options).find((o) => o.value === value);
  const currentName = loading ? "Loading models…" : current?.label ?? friendlyModel(value);

  // On open, and when the list arrives, the highlight starts on what's chosen; while you type, on the first match.
  useEffect(() => {
    if (!showing) return;
    const i = query ? 0 : flat.findIndex((o) => o.value === value);
    setAt(Math.max(0, i));
  }, [showing, query, flatKey, value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (showing) list.current?.querySelector(".active")?.scrollIntoView?.({ block: "nearest" }); }, [showing, at, flatKey]);
  useEffect(() => { if (open) search.current?.focus(); }, [open]);
  // autoFocus: once the list has arrived (the controls wait for it).
  useEffect(() => { if (autoFocus && !loading) (inline ? search.current : button.current)?.focus(); }, [autoFocus, loading]); // eslint-disable-line react-hooks/exhaustive-deps
  // A click anywhere else shuts the list (the inline one belongs to a menu that does this itself).
  useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => { if (!box.current?.contains(ev.target as Node)) shut(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function shut(refocus: boolean) {
    setOpen(false); setQuery("");
    if (refocus) button.current?.focus();
  }
  function pick(o: Option | undefined) {
    if (!o) return;
    onChange(o.value);
    if (!inline) shut(true);
  }
  function openWith(q: string) { setQuery(q); setOpen(true); }

  function onButtonKey(ev: KeyboardEvent<HTMLButtonElement>) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openWith(""); }
    else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { ev.preventDefault(); openWith(ev.key); } // type to filter
  }
  function onSearchKey(ev: KeyboardEvent<HTMLInputElement>) {
    const n = flat.length;
    if (ev.key === "ArrowDown") { ev.preventDefault(); if (n) setAt((i) => (i + 1) % n); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); if (n) setAt((i) => (i - 1 + n) % n); }
    else if (ev.key === "PageDown") { ev.preventDefault(); setAt((i) => Math.min(n - 1, i + 8)); }
    else if (ev.key === "PageUp") { ev.preventDefault(); setAt((i) => Math.max(0, i - 8)); }
    else if ((ev.key === "Home" || ev.key === "End") && (ev.ctrlKey || !query)) { ev.preventDefault(); setAt(ev.key === "Home" ? 0 : Math.max(0, n - 1)); }
    else if (ev.key === "Enter") { ev.preventDefault(); pick(flat[at]); }
    else if (ev.key === "Escape" && !inline) { ev.preventDefault(); ev.stopPropagation(); shut(true); } // only the list shuts, not the menu or dialog it's in
    else if (ev.key === "Tab" && !inline) shut(false);
  }

  let n = -1;
  const panel = showing && (
    <div className={inline ? "model-select-panel inline" : "model-select-panel"}>
      <label className="model-select-search">
        <Icon name="search" />
        <input ref={search} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-label={inline ? label : `Search: ${label}`} aria-activedescendant={flat[at] ? `${id}-${at}` : undefined} disabled={loading || disabled}
          placeholder={loading ? "Loading models…" : "Search by name or id"} value={query} onChange={(ev) => setQuery(ev.target.value)} onKeyDown={onSearchKey} />
      </label>
      <div className="model-select-list" id={`${id}-list`} role="listbox" aria-label={label} ref={list}>
        {shown.map((g, gi) => {
          const head = g.name ? `${id}-g${gi}` : undefined;
          return (
            <div key={g.name || "first"} role="group" aria-labelledby={head} aria-label={head ? undefined : "Choices"}>
              {g.name && <div className="menu-label" id={head} role="presentation">{g.name}</div>}
              {g.options.map((o) => {
                const i = ++n, chosen = o.value === value;
                return (
                  <div key={o.value} id={`${id}-${i}`} role="option" aria-selected={chosen} className={cx("model-select-option", i === at && "active", chosen && "chosen")}
                    onMouseMove={() => setAt(i)} onMouseDown={(ev) => ev.preventDefault()} onClick={() => pick(o)}>
                    <span className="model-select-name">{o.label}</span>
                    {o.hint && <small>{o.hint}</small>}
                    {chosen && <Icon name="check" />}
                  </div>
                );
              })}
            </div>
          );
        })}
        {!loading && !flat.length && <div className="model-select-none">No model matches “{query}”.</div>}
      </div>
    </div>
  );

  if (inline) return <div className="model-select" ref={box}>{panel}</div>;
  return (
    <div className="model-select" ref={box}>
      <button ref={button} type="button" className="model-select-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${currentName}`}
        disabled={loading || disabled} onClick={() => (open ? shut(false) : openWith(""))} onKeyDown={onButtonKey}>
        <span>{currentName}</span><Icon name="chevron" />
      </button>
      {panel}
    </div>
  );
}
