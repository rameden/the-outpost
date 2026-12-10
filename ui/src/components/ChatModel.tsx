// Which model you're talking to, for a conversation outside any project: a quiet label beside
// the message box that opens a short menu: the default, then each provider (Auto, Claude, each
// one you've connected) as a label that opens to show its models. The group holding what's
// chosen starts open. Outside a project a message with no @ is a plain chat with that model, and
// nobody from the crew is involved. The choice goes with the message and stays with the
// conversation: replies keep it until you pick another, or go back to the default.
//
// If you @ someone, it's the model they answer on for that conversation. Crew the Quartermaster
// sends out on quests keep the models they're set to.

import { useState } from "react";
import type { CampState } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { useModelList } from "../hooks/useModelList.ts";
import { modelGroups } from "./ModelSelect.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { autoName, cx, isAuto } from "../utils/format.ts";
import { inWindow, usePopover } from "../hooks/usePopover.ts";

import { w } from "../utils/words.ts";
// picked: what you've chosen for the next message (undefined: nothing yet; null: back to their own).
// standing: what the conversation already runs on, if you picked one before.
export function ChatModel({ S, picked, standing, onPick }: {
  S: CampState; picked: string | null | undefined; standing?: string; onPick: (model: string | null) => void;
}) {
  const { open, setOpen, box } = usePopover();
  const connected = (S.providers ?? []).filter((p) => p.connected).map((p) => p.id).join(",");
  const { list } = useModelList(`${S.runtime}|${connected}`);

  const now = picked === undefined ? standing ?? "" : picked ?? "";
  const info = list?.models.find((m) => m.id === now);
  const name = !now ? "Default model" : isAuto(now) ? autoName(now) : info ? `${info.provider ? `${info.provider} · ` : ""}${friendlyModel(info.id, info.name, list?.models)}` : now;
  const changed = picked !== undefined && (picked ?? "") !== (standing ?? "");
  return (
    <span className="model-pick" ref={box}>
      <button type="button" className={now ? "work-btn changed" : "work-btn"} aria-haspopup="menu" aria-expanded={open} aria-label={`Model for this conversation: ${name}`}
        title={now ? `This conversation is answered by ${name}${changed ? ", from this message on" : ""}. Click to change.` : `A message with no @ goes straight to the ${w("camp")}'s default model (Claude Sonnet). Click to pick another for this conversation.`}
        onClick={() => setOpen((o) => !o)}><Icon name="cpu" /><b>{name}</b></button>
      {open && <ModelMenu now={now} models={list?.models} onPick={(v) => { onPick(v || null); setOpen(false); }} />}
    </span>
  );
}

function ModelMenu({ now, models, onPick }: {
  now: string; models: Parameters<typeof modelGroups>[0]["models"] | undefined; onPick: (value: string) => void;
}) {
  // The first group is the default (and a chosen model that's no longer listed); the rest fold.
  const [first, ...groups] = modelGroups({ models: models ?? [], auto: true, extras: [{ value: "", label: "Default model" }], value: now });
  // The group holding what's chosen starts open (even if the list arrives after the menu opens); a click flips any.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const toggle = (g: string) => setFlipped((s) => { const n = new Set(s); if (!n.delete(g)) n.add(g); return n; });
  const item = (o: { value: string; label: string }, group = "") => (
    <button key={o.value} type="button" role="menuitemradio" aria-checked={o.value === now} className={cx("model-menu-item", o.value === now && "chosen")} onClick={() => onPick(o.value)}>
      <span>{group && o.label.startsWith(`${group} · `) ? o.label.slice(group.length + 3) : o.label}</span>{o.value === now && <Icon name="check" />}
    </button>
  );
  return (
    <div className="popover model-menu chat-model-menu" ref={inWindow} role="menu" aria-label="Model for this conversation">
      {first.options.map((o) => item(o))}
      {!models && <div className="model-menu-wait">Loading models…</div>}
      {groups.map((g) => {
        const isOpen = flipped.has(g.name) !== g.options.some((o) => o.value === now);
        return (
          <div key={g.name} className="model-menu-group">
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
