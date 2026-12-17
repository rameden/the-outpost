// Which model you're talking to, for a conversation outside any project: a quiet label beside
// the message box that opens the Parts Catalog's ModelPicker over it: the default, then each
// provider (Auto, Claude, each one you've connected) as a label that opens to show its models. The
// group holding what's chosen starts open. Outside a project a message with no @ is a plain chat with that model, and
// nobody from the crew is involved. The choice goes with the message and stays with the
// conversation: replies keep it until you pick another, or go back to the default.
//
// If you @ someone, it's the model they answer on for that conversation. Crew the Quartermaster
// sends out on quests keep the models they're set to.

import { useEffect, useMemo, useRef, useState } from "react";
import type { CampState } from "../types/camp.ts";
import { useModelList } from "../hooks/useModelList.ts";
import { modelGroups, modelOptions } from "./ModelSelect.tsx";
import { Button, ModelPicker, Popover } from "../parts/parts.tsx";
import { friendlyModel } from "../utils/modelNames.ts";
import { autoName, cx, isAuto } from "../utils/format.ts";

import { w } from "../utils/words.ts";
// picked: what you've chosen for the next message (undefined: nothing yet; null: back to their own).
// standing: what the conversation already runs on, if you picked one before.
export function ChatModel({ S, picked, standing, onPick }: {
  S: CampState; picked: string | null | undefined; standing?: string; onPick: (model: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const connected = (S.providers ?? []).filter((p) => p.connected).map((p) => p.id).join(",");
  const { list } = useModelList(`${S.runtime}|${connected}`);

  const now = picked === undefined ? standing ?? "" : picked ?? "";
  const info = list?.models.find((m) => m.id === now);
  const name = !now ? "Default model" : isAuto(now) ? autoName(now) : info ? `${info.provider ? `${info.provider} · ` : ""}${friendlyModel(info.id, info.name, list?.models)}` : now;
  const changed = picked !== undefined && (picked ?? "") !== (standing ?? "");
  const options = useMemo(() => modelOptions(modelGroups({ models: list?.models ?? [], auto: true, extras: [{ value: "", label: "Default model" }], value: now })), [list, now]);
  // The picker is in the catalog's Popover, over the label and kept inside the window; the keyboard goes
  // to what's chosen (the first line, when that's folded away), so the arrows start from there. Escape
  // or a pick gives the focus back to the label; a press somewhere else leaves it where it went.
  const button = useRef<HTMLButtonElement>(null), picker = useRef<HTMLDivElement>(null);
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
  return (
    <span className="model-pick">
      <Button ref={button} variant="quiet" small icon="cpu" className={cx("composer-label", now && "changed")} aria-haspopup="dialog" aria-expanded={open} aria-label={`Model for this conversation: ${name}`}
        title={now ? `This conversation is answered by ${name}${changed ? ", from this message on" : ""}. Click to change.` : `A message with no @ goes straight to the ${w("camp")}'s default model (Claude Sonnet). Click to pick another for this conversation.`}
        onClick={() => setOpen((o) => !o)} onKeyDown={(ev) => { if (open && ev.key === "Escape") { ev.stopPropagation(); shut(true); } }}><b>{name}</b></Button>
      <Popover open={open} anchor={button} placement="top-start" initialFocus={false} closeOnPick={false} onClose={(why) => shut(why !== "outside")}>
        <div ref={picker}>
          <ModelPicker label="Model for this conversation" models={options} model={now} loading={!list} onModel={(v) => { onPick(v || null); shut(true); }} />
        </div>
      </Popover>
    </span>
  );
}
