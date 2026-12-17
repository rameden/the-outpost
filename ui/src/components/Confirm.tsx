// A question before something that costs something or can't be taken back: what will happen,
// in the page's own dialog, with the button that does it named for what it does. Enter goes
// ahead, Escape (or a click outside) doesn't.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Presence } from "./Presence.tsx";
import { Layer, useModalPart } from "./Dialog.tsx";
import { Confirm as PartConfirm } from "../parts/parts.tsx";

// The catalog's Confirm: Enter goes ahead and Escape is Cancel. The cursor starts on the act, or on
// Cancel when the act is a danger. On the page's one stack, so Tab stays inside it and it's on top of
// whatever asked. busy: the act is under way; ready={false}: it can't go ahead yet (nothing picked).
export function Confirm({ title, children, action, danger, busy, ready, look, onConfirm, onCancel }: {
  title: string; children: ReactNode; action: string; danger?: boolean; busy?: boolean; ready?: boolean; look?: string; onConfirm: () => void; onCancel: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  useModalPart(layer, ".pc-confirm", { onClose: onCancel });
  return (
    <Layer ref={layer} className={look ? `confirm-layer ${look}` : "confirm-layer"}>
      <PartConfirm title={title} action={action} danger={danger} busy={busy} ready={ready} onConfirm={onConfirm} onCancel={onCancel}>{children}</PartConfirm>
    </Layer>
  );
}

// The same question from anywhere, without a dialog of your own to keep: `if (await ask({ … }))`.
// The page has one <ConfirmHost /> (in App) that shows it. A piece of the page drawn on its own,
// with no host (a test of one component) has nobody to ask, and the answer is no.
// more: anything past the one line of body (a list of what goes with it, say).
// look: a class for the question's layer, when what asks has colours of its own (the memory map's night: "con-night").
export type Question = { title: string; body?: string; more?: ReactNode; action: string; danger?: boolean; look?: string };
let host: ((q: Question, done: (yes: boolean) => void) => void) | null = null;
export function ask(q: Question): Promise<boolean> {
  if (!host) return Promise.resolve(false); // no host on the page: nothing was asked, so nothing goes ahead
  return new Promise((resolve) => host!(q, resolve));
}

export function ConfirmHost() {
  const [asked, setAsked] = useState<Question | null>(null);
  const done = useRef<((yes: boolean) => void) | null>(null);
  const answer = useCallback((yes: boolean) => { done.current?.(yes); done.current = null; setAsked(null); }, []);
  useEffect(() => {
    host = (q, resolve) => { done.current?.(false); done.current = resolve; setAsked(q); }; // a second question takes the first one's place
    return () => { host = null; done.current?.(false); done.current = null; };
  }, []);
  const yes = useCallback(() => answer(true), [answer]);
  const no = useCallback(() => answer(false), [answer]);
  return (
    <Presence>{asked && (
      <Confirm title={asked.title} action={asked.action} danger={asked.danger} look={asked.look} onConfirm={yes} onCancel={no}>{asked.body && <p>{asked.body}</p>}{asked.more}</Confirm>
    )}</Presence>
  );
}
