// Which model you're talking to, for a conversation outside any project: a quiet label beside
// the message box that opens a short menu: the default, then each provider (Auto, Claude, each
// one you've connected) as a label that opens to show its models. The group holding what's
// chosen starts open. Outside a project a message with no @ is a plain chat with that model, and
// nobody from the crew is involved. The choice goes with the message and stays with the
// conversation: replies keep it until you pick another, or go back to the default.
//
// If you @ someone, it's the model they answer on for that conversation. Crew the Quartermaster
// sends out on quests keep the models they're set to.

import type { CampState } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { useModelList } from "../hooks/useModelList.ts";
import { ModelMenu, modelGroups } from "./ModelSelect.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { autoName, isAuto } from "../utils/format.ts";
import { usePopover } from "../hooks/usePopover.ts";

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
      {open && <ModelMenu label="Model for this conversation" value={now} loading={!list} className="chat-model-menu"
        groups={modelGroups({ models: list?.models ?? [], auto: true, extras: [{ value: "", label: "Default model" }], value: now })}
        onPick={(v) => { onPick(v || null); setOpen(false); }} />}
    </span>
  );
}
