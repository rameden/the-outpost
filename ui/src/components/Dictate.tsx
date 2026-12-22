// Dictation in the message box (services/dictation.service.ts does the listening): the key you
// hold or tap, the mic button, the waveform and the time beside it in the box's foot while it
// listens, what's under the box before it can: who hears you, before the first time, or the short
// setup, when the outpost has no key for the provider it would use; and the snackbar over the box
// on what went wrong and what to do next.
//
// The words go in at the cursor through the box's own insert, so they're one step to undo and the
// markdown styling carries on. They're never sent: that stays your Enter.
//
// The words belong to the conversation they were spoken in. Leaving it, by any way (another
// conversation, a page with no message box, the box going away), ends the listen as letting go
// does: the microphone goes off at once, and what was said is still written down. If the box
// shows that conversation when the words arrive, they go in at the cursor; if it shows another,
// they're added to the draft kept for the one you spoke in, and a line says so; if that
// conversation is gone, they're dropped, and a line says that. (The page being hidden or closed is
// the service's to notice.)
//
// A clip whose request failed is kept (the service's keptClip): the snackbar offers to try it
// again or discard it, and stays until you choose.
//
// Where the outpost's provider has live words, the words so far show dimmed in the box while you
// talk, where they'll land (the box's own hear: they're drawn there, never written into the
// message), and go in for good, by that same insert, when you let go.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Button, LinkButton, Spinner, TalkButton, Toast, Waveform } from "../parts/parts.tsx";
import { dictateKey, dictateOver, holdEnded, matches, useDictateKey } from "../config/shortcuts.ts";
import { dictateMode } from "../stores/prefs.store.ts";
import { say } from "../services/bus.service.ts";
import { TROUBLE_MS, agree, cancel, dictation, discard, dismiss, fit, heard, keptClip, keyPlace, level, note as tell, onDictation, onHeard, onKept, onLevel, start, stop, support, switchTo, switchToMachine, tryAgain, type Setup } from "../services/dictation.service.ts";
import { storeGet, storeSet } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { sizeText } from "../services/listenmachine.service.ts";
import type { MessageInputHandle } from "./MessageInput.tsx";

// The waveform across the foot's gap, and the time beside it: how loud each tenth of a second was,
// the newest at the right, running off to the left. It's a full row of quiet dashes from the start.
// Drawn apart from the box: the level changes many times a second.
// still: the listen is over and its clip is with the camp. The dashes stand, and a spinner takes the time's place.
const DASHES = 160, EVERY = 100;
const IDLE: ReturnType<typeof dictation> = { state: "idle" };
function Wave({ still }: { still: boolean }) {
  const now = useSyncExternalStore(onLevel, level);
  const [past, setPast] = useState<number[]>(() => new Array<number>(DASHES - 1).fill(0));
  const [seconds, setSeconds] = useState(0);
  const peak = useRef(0); // the loudest since the last dash, so a short sound between two isn't missed
  useEffect(() => onLevel(() => { peak.current = Math.max(peak.current, level()); }), []);
  useEffect(() => {
    if (still) return;
    const began = Date.now() - seconds * 1000;
    const tick = setInterval(() => {
      const loud = Math.max(peak.current, level());
      peak.current = 0;
      setPast((was) => [...was.slice(1), loud]);
      setSeconds(Math.floor((Date.now() - began) / 1000));
    }, EVERY);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
  return (
    <>
      <Waveform levels={[...past, still ? 0 : now]} still={still} />
      {still ? <Spinner label="" /> : <span>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>}
    </>
  );
}

// The setup, in place of listening: what the outpost would hear you with can't. For a provider with
// no key: connect one (said where: it's done on the outpost's own machine), use another the outpost
// already holds a key for, or dictate on this machine with the model the outpost would fetch, named
// with its size (not offered where the outpost can't run one, or says nothing of one). With the
// machine chosen and its model not here: only that, and how to get it. With nobody chosen (the
// outpost's record of the choice can't be read): why, and the ways to choose again, with no talk of keys.
// onMachine answers "settings" when the model is on its way and Settings → Voice is where to watch it.
function SetupNote({ setup, onUse, onMachine }: { setup: Setup; onUse: (id: string) => Promise<void>; onMachine: () => Promise<"heard" | "settings" | ""> }) {
  const [switching, setSwitching] = useState("");
  const { chosen, others, machine } = setup, place = keyPlace(chosen.id);
  const here = chosen.id === "machine", lost = !!setup.unread;
  const why = chosen.reason || (here ? "The model on this machine isn't ready." : `This outpost has no ${chosen.name} key.`); // (the camp's line may already say where a key goes)
  const use = (id: string) => { setSwitching(id); void onUse(id).finally(() => setSwitching("")); };
  const voice = () => say({ do: "command", name: "settings", arg: "voice" });
  const local = () => { setSwitching("machine"); void onMachine().then((went) => { if (went === "settings") voice(); }).finally(() => setSwitching("")); };
  // The model the machine would use, and where it stands: here, on its way, or still to fetch.
  const model = machine && machine.state !== "unavailable" ? machine.models.find((m) => m.id === machine.model) ?? machine.models[0] : undefined;
  const coming = !!model && !!machine?.fetch && !machine.fetch.failed && machine.fetch.model === model.id;
  const fetchIt = model && !model.fetched && !coming;
  const machineButton = model && (
    <Button small variant={here ? "primary" : undefined} disabled={!!switching} onClick={fetchIt || model.fetched ? local : voice}>
      {switching === "machine" ? (fetchIt ? "Starting the download…" : "Switching to this machine…") : fetchIt ? `Download ${model.name} (${sizeText(model.bytes)})` : model.fetched && !here ? "Use this machine" : "Open Settings → Voice"}
    </Button>
  );
  return (
    <div className="composer-setup" role="group" aria-label="Set up dictation">
      <b>Set up dictation</b>
      {lost ? <p>{why}</p> : here ? (
        <p>{why}{coming ? " Settings → Voice shows how far it's got." : fetchIt ? ` It's a ${sizeText(model.bytes)} download, fetched once, and nothing you say leaves this machine.` : ""}</p>
      ) : (
        <p>
          {why} {why.includes(place.label) ? "Keys are connected" : `A key is connected in ${place.label},`} on the outpost's own machine.
          {chosen.id === "gemini" && " Gemini has a free tier, so a key need not cost money."}
        </p>
      )}
      {others.length > 0 && <p>{lost ? "Choose a provider this outpost holds a key for." : "Or use a provider this outpost already holds a key for."}</p>}
      {!here && model && (
        <p>
          Or dictate on this machine, with no key: nothing you say leaves it.{" "}
          {model.fetched ? `${model.name} is already here.` : coming ? `${model.name} is on its way.` : `${model.name} is a ${sizeText(model.bytes)} download, fetched once.`} {machine!.languages}
        </p>
      )}
      {setup.error && <p className="composer-setup__error" role="alert">{setup.error}</p>}
      <div className="composer-setup__actions">
        {lost ? <Button small variant={others.length ? "outline" : "primary"} disabled={!!switching} onClick={voice}>Open Settings → Voice</Button>
          : here ? machineButton ?? <Button small variant="primary" disabled={!!switching} onClick={voice}>Open Settings → Voice</Button>
          : <Button small variant={others.length ? "outline" : "primary"} disabled={!!switching} onClick={() => say({ do: "command", name: "settings", arg: place.section })}>Open {place.label}</Button>}
        {others.map((p) => <Button key={p.id} small disabled={!!switching} onClick={() => use(p.id)}>{switching === p.id ? `Switching to ${p.name}…` : `Use ${p.name}`}</Button>)}
        {!here && machineButton}
        <Button small variant="quiet" disabled={!!switching} onClick={dismiss}>Not now</Button>
      </div>
    </div>
  );
}

// Where the message box is: the conversation (or page) it's showing, by the key its draft is
// kept under (Composer.tsx's draftKey), whether it's put away (a page with no message box), and
// the camp's state, to know a conversation that's gone.
export type DictateAt = { draftKey?: string; hidden?: boolean; S?: CampState | null };

// Whether the place a draft key names is gone: a conversation or a project the camp no longer has.
// Only what's surely gone: a conversation that's running or queued and not yet in the history is
// still there, and with no state to go by nothing is.
export function placeGone(key: string | undefined, S: CampState | null | undefined): boolean {
  if (!key) return true; // nowhere a draft is kept
  if (!S) return false;
  if (key.startsWith("c:")) {
    const id = key.slice(2);
    return !S.history?.conversations?.some((c) => c.id === id) && !S.running?.some((w) => w.id === id) && !S.queued?.some((q) => q.id === id);
  }
  if (key.startsWith("p:")) return !S.history?.projects?.some((p) => p.id === key.slice(2));
  return false;
}
// box: the message box the words go into. where: the place the box is showing.
// What comes back is for Composer.tsx to place: keyDown (true: the key was dictation's), the mic
// button for the box's foot, the waveform for the foot's gap beside it, what goes under the box
// and the snackbar for over it.
export function useDictate(box: RefObject<MessageInputHandle | null>, where: DictateAt = {}): { keyDown: (ev: KeyboardEvent<HTMLElement>) => boolean; talk: ReactNode; listening: ReactNode; note: ReactNode; problem: ReactNode } {
  // A listen of Velocity's is the Velocity bar's to draw (velocity/), not the box's: here it's as if there were none.
  const all = useSyncExternalStore(onDictation, dictation);
  const d = all.velocity ? IDLE : all;
  const kept = useSyncExternalStore(onKept, () => keptClip());
  const key = useDictateKey(); // the key as it is now, and whether it's held or tapped
  const at = useRef<[number, number] | null>(null); // where the cursor was when the listen began
  const here = useRef(where); // the place as it is now, for words that arrive later
  here.current = where;

  // The words, for the place they were spoken in (`spoken`: its draft key then).
  const land = (spoken: string | undefined, said: string) => {
    const el = box.current, now = here.current;
    if (el && now.draftKey === spoken) {
      // The box shows that place: at the cursor. If you've left the box meanwhile, they go where
      // the cursor was. A box that's put away takes them without taking the keyboard.
      if (document.activeElement !== el.el) {
        if (!now.hidden) el.focus();
        const spot = at.current, len = el.value.length;
        if (spot) el.setSelectionRange(Math.min(spot[0], len), Math.min(spot[1], len));
      }
      const text = el.value;
      return el.insert(fit(text.slice(0, el.selectionStart), said, text.slice(el.selectionEnd)));
    }
    // You've moved on. The box in front of you is another conversation's: nothing is typed into
    // it and the keyboard stays where it is.
    if (placeGone(spoken, now.S)) return tell({ what: "elsewhere", line: "Your words were dropped. The conversation you said them in is gone." });
    // All of them, whatever the draft already held: nothing that was said is cut. If the browser
    // won't keep the draft (its store is full, or it's a private window), they're shown instead.
    const name = `camp-draft:${spoken}`, draft = storeGet(name) ?? "", whole = draft + fit(draft, said, "");
    storeSet(name, whole);
    if (storeGet(name) !== whole) return tell({ what: "elsewhere", line: `Your words couldn't be put in the draft where you said them. Here they are: ${said}`, keep: true });
    tell({ what: "elsewhere", line: "Your words are in the draft where you said them. Go back there to find them in the message box." });
  };
  // Where words spoken now will go: here, as it is at this moment.
  const into = () => { const spoken = here.current.draftKey; return (said: string) => land(spoken, said); };
  // Whether the box is on screen at the place it's at now, asked later: the microphone opens for
  // nothing else (a press, a yes or a switch may be answered after you've left).
  const onScreen = () => { const spoken = here.current.draftKey; return () => !!box.current && here.current.draftKey === spoken && !here.current.hidden; };
  const begin = (by: "key" | "tap" | "button") => {
    const el = box.current;
    at.current = el ? [el.selectionStart, el.selectionEnd] : null;
    void start(by, into(), el?.el, { here: onScreen() });
  };

  // Leaving: another conversation, a page with no message box, or the box going away for good.
  // The box's own listen ends as letting go ends it (the microphone is off before anything else
  // happens); Velocity's isn't the box's to end.
  // What could start a listen later goes too: who hears you waiting for a yes, the setup, and a
  // switch or a download begun from it (each gives up once its note is put away).
  useEffect(() => () => {
    const now = dictation();
    if (now.velocity) return;
    if (now.state === "listening" || now.state === "asking") void stop();
    else if (now.tell || now.setup) dismiss();
  }, [where.draftKey, !!where.hidden]);

  // A live listen's words so far, dimmed in the box where they'll land: at the cursor, or where
  // it was if you've left the box. Not through React: they change several times a second, and
  // they're the box's to draw, not the message's to hold.
  useEffect(() => {
    const show = () => {
      const el = box.current, words = dictation().velocity ? "" : heard();
      if (!el) return;
      const away = document.activeElement !== el.el;
      if (!away) at.current = [el.selectionStart, el.selectionEnd];
      el.hear(words ? (before, after) => fit(before, words, after) : null, away ? at.current ?? undefined : undefined);
    };
    const off = onHeard(show);
    return () => { off(); box.current?.hear(null); };
  }, [box]);

  // Letting go of the key ends a listen it started held, wherever the keyboard is by then; so does
  // the window losing the keyboard, since the key coming up would never be heard. While there's a
  // listen the key is dictation's wherever it's pressed: held, its repeats type nothing; in tap
  // mode the next press ends a listen that a tap or the button started. Esc throws a listen away,
  // and is nothing else's while there is one (it doesn't also close a menu or a pane).
  useEffect(() => {
    const held = () => dictation().state !== "idle" && dictation().by === "key" && !dictation().velocity;
    // (The key itself may still be down, repeating: it types nothing until it comes up.)
    const up = (ev: globalThis.KeyboardEvent) => { if (held() && dictateOver(ev)) { holdEnded(ev, dictateKey()); void stop(); } };
    const away = () => { if (held()) void stop(); };
    const down = (ev: globalThis.KeyboardEvent) => {
      const now = dictation();
      if (now.velocity) return; // Velocity's: its own listener has the keys
      if (ev.key === "Escape" && now.state !== "idle") {
        ev.preventDefault();
        ev.stopPropagation();
        return cancel();
      }
      if (now.state === "idle" || !matches("dictate", ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat || now.by === "key" || dictateMode.get() !== "tap") return;
      if (now.state === "listening") void stop();
      else if (now.state === "asking") cancel();
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", away);
    document.addEventListener("keydown", down, true);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", away);
      document.removeEventListener("keydown", down, true);
    };
  }, []);

  // The key, pressed in the box with nothing on: it starts a listen, held or tapped as Settings has it.
  const keyDown = (ev: KeyboardEvent<HTMLElement>) => {
    if (!matches("dictate", ev)) return false;
    ev.preventDefault();
    if (!ev.repeat) begin(dictateMode.get() === "tap" ? "tap" : "key");
    return true;
  };

  // The button: press to start, press again to stop (while the microphone is still opening, to call it off).
  const press = () => {
    if (dictation().velocity && dictation().state !== "idle") return; // Velocity is listening: not the box's to end
    const now = dictation().state;
    if (now === "idle") begin("button");
    else if (now === "listening") void stop();
    else if (now === "asking") cancel();
  };
  const cant = support();
  // How this listen ends: the key held is let go; the key tapped or the button is pressed again.
  const how = `${d.by === "key" ? "Let go" : d.by === "tap" ? `Press ${key.label} again` : "Press the mic again"} to put your words in the box. Esc throws them away.`;
  const talk = (
    <TalkButton title={d.state === "listening" ? how : undefined} listening={d.state === "listening" || d.state === "asking"} busy={d.state === "sending"} off={cant?.line} keys={key.label} tap={key.tap}
      onMouseDown={(ev) => ev.preventDefault() /* the keyboard stays in the box */} onClick={press} />
  );

  // The waveform says it's listening, and the mic's tooltip how to end it. A screen reader is told
  // (and not read the dimmed words of a live listen as they change: it hears them once they're in).
  const listening = d.state === "listening" || d.state === "sending"
    ? <><span className="pc-sr" role="status">{d.state === "listening" ? `Listening. ${how}` : "Writing down what you said…"}</span><Wave still={d.state === "sending"} /></>
    : d.state === "asking" ? <span className="pc-sr" role="status">Opening the microphone…</span>
    : undefined;

  const note = d.tell ? (
    <div className="composer-note" role="status">
      {d.where ?? `Your voice goes to ${d.tell} to be turned into text.`} Outpost keeps none of the sound.{" "}
      <LinkButton inherit icon={false} onClick={() => void agree(into(), box.current?.el, onScreen())}>Use the microphone</LinkButton>{" "}
      <LinkButton inherit icon={false} onClick={dismiss}>Not now</LinkButton>
    </div>
  ) : d.setup ? (
    <SetupNote setup={d.setup} onUse={(id) => switchTo(id, into(), box.current?.el, onScreen())} onMachine={() => switchToMachine(into(), box.current?.el, onScreen())} />
  ) : null;

  // What went wrong, floating over the box: its first sentence, then the rest. It goes when it's
  // closed, after ten seconds, or when the mic is tried again (all three are the service's).
  // Nothing heard is no failure, so it's said plainly; nor is a line on where the words went.
  // A clip that's kept takes its place and stays until it's tried again or discarded (closing it
  // discards it): what went wrong, how long the clip is, and the two ways on.
  const line = kept?.line ?? d.trouble?.line ?? "", cut = line.search(/[.!?]\s/) + 1;
  const what = cut ? line.slice(0, cut) : line, more = cut ? line.slice(cut).trim() : "";
  const length = kept ? (kept.seconds < 60 ? `${kept.seconds} s` : `${Math.floor(kept.seconds / 60)} min ${kept.seconds % 60} s`) : "";
  // Someone else would hear a kept clip now than when it was said: it's asked first, with the
  // line on where your voice would go, as before any first listen with them.
  const keptNote = kept ? `What you said (${length}) is kept until you ${kept.ask ? "send it" : "try again"} or discard it.` : "";
  const problem = kept?.ask ? (
    <div className="composer-snack">
      <Toast tone="bad" title={`${kept.ask.name === "this machine" ? "This machine" : kept.ask.name} would hear this now.`} onClose={() => discard()}
        action={<>
          <Button small variant="primary" disabled={kept.trying || all.state !== "idle"} onClick={() => void tryAgain(false, { agree: true })}>{kept.trying ? "Sending…" : `Send to ${kept.ask.name}`}</Button>
          <Button small variant="quiet" onClick={() => discard()}>Discard</Button>
        </>}>
        You said it when someone else was chosen to hear you. {kept.ask.where} {keptNote}
      </Toast>
    </div>
  ) : kept ? (
    <div className="composer-snack">
      <Toast tone="bad" title={what} onClose={() => discard()}
        action={<>
          <Button small variant="primary" disabled={kept.trying || all.state !== "idle"} onClick={() => void tryAgain()}>{kept.trying ? "Trying again…" : "Try again"}</Button>
          <Button small variant="quiet" onClick={() => discard()}>Discard</Button>
        </>}>
        {more} {keptNote}
      </Toast>
    </div>
  ) : d.trouble ? (
    <div className="composer-snack">
      <Toast tone={d.trouble.what === "nothing" || d.trouble.what === "elsewhere" ? "info" : "bad"} title={what} life={d.trouble.keep ? 24 * 3600_000 : TROUBLE_MS} onClose={dismiss}>{more}</Toast>
    </div>
  ) : null;

  return { keyDown, talk, listening, note, problem };
}
