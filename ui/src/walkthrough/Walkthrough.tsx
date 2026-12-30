// The Walkthrough, full screen: a branch's change as a map you step through, over the whole page
// as Orbit and the trail map are. Opened from the walkthrough's card in the conversation (Card.tsx),
// which stays there as the record.
//
// The map (Map.tsx) is the page: a column for each stop, a star for each changed function or
// constant, a line for each use. The panel (Panel.tsx) is the words: the stop you're at, or the
// star you picked. The trail along the bottom is the stops in order. Left and right move between
// stops, P (or Space) plays and pauses, and Escape steps back from a star, then closes the page.
// Play walks the stops in order and stops at the last; what says a stop is finished is play.ts.
// With Narration on, each stop's script is read aloud as Play reaches it, a star lights as its name
// is said and Play waits for the voice (voice.ts); R reads the stop you're at by itself. Whatever
// takes you off the stop being read hushes it at once: another stop, a star, Pause, Escape, closing.
//
// Like the card, it says plainly what's true of what it shows: that the stops weren't checked, that
// the branch has moved on (with Build it again), that uncommitted edits aren't in it, and always
// that the words are a model's reading of the diff.

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../components/Dialog.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { inFront } from "../hooks/useModal.ts";
import { Button, EmptyState, IconButton, Pill, Spinner, Toggle } from "../parts/parts.tsx";
import { errorText } from "../services/api.service.ts";
import { plural } from "../utils/format.ts";
import { Says } from "./Card.tsx";
import { skyOf } from "./layout.ts";
import { SkyMap } from "./Map.tsx";
import { narration } from "./narrate.ts";
import { Panel } from "./Panel.tsx";
import { byTheClock, type Saying } from "./play.ts";
import { keepNarration, narrationKept, narrator, tellingLine, voicesFor, type Telling, type Voices } from "./voice.ts";
import type { WalkAt } from "./walked.ts";
import { buildAgain, useWalk } from "./walks.ts";
import "../styles/walkthrough-page.css";

const sha = (commit: string) => commit.slice(0, 7);

// at: the folder whose branch it walks through. branch: its name, until the camp has answered.
// step: the Push (or Open a PR) the camp offered at the end of the run this walkthrough's card is
// under, as the conversation draws it: the same button, here too. saying: what says a stop is
// finished while playing with narration off (play.ts). voices: who reads with it on, best first,
// when it isn't the outpost's voice and then the browser's (voice.ts).
export function Walkthrough({ at, branch, step, saying = byTheClock, voices, onClose }: {
  at: WalkAt; branch: string; step?: ReactNode; saying?: Saying; voices?: Voices; onClose: () => void;
}) {
  const seen = useWalk(at);
  const s = seen?.status, w = s?.walkthrough;
  const [stopAt, setStop] = useState(0);
  const [pick, setPick] = useState<string | null>(null);
  const [fold, setFold] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [arrived, setArrived] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const keyed = useContext(VoiceOn); // the outpost holds the key its own voice reads with
  const [narrate, setNarrate] = useState(narrationKept);
  const [reading, setReading] = useState(false); // the stop you're at is being read by itself, without Play
  const [telling, setTelling] = useState<Telling | null>(null);

  const last = Math.max(0, (w?.stops.length ?? 1) - 1);
  const stop = Math.min(stopAt, last); // (a walkthrough built again may have fewer stops)
  const sky = useMemo(() => (w ? skyOf(w.stops, w.facts, { fold }) : null), [w, fold]);
  const titles = useMemo(() => w?.stops.map((x) => x.title) ?? [], [w]);
  const picked = pick && sky?.stars.some((x) => x.id === pick) ? pick : null; // (folding can take the picked star away)

  // What a walkthrough built again, or a fold, took away isn't kept to come back later; and a
  // walkthrough that changes under Play ends it, where it would walk on through other stops.
  useEffect(() => { if (pick && !picked) setPick(null); if (stopAt > last) setStop(last); }, [pick, picked, stopAt, last]);
  useEffect(() => { setPlaying(false); setReading(false); }, [w?.id]);

  const go = useCallback((to: number) => {
    if (to < 0 || to > last) return;
    setStop(to); setPick(null); setArrived((n) => n + 1);
  }, [last]);
  // Any move of your own ends Play: it's you walking now.
  const move = useCallback((to: number) => { setPlaying(false); setReading(false); go(to); }, [go]);
  const pickStar = useCallback((id: string | null) => {
    setPlaying(false); setReading(false);
    setPick(id);
    const star = id ? sky?.stars.find((x) => x.id === id) : undefined;
    if (star && star.stop !== stop) { setStop(star.stop); setArrived((n) => n + 1); }
  }, [sky, stop]);
  // Play from where you are; from the last stop, from the first again.
  const play = useCallback(() => {
    if (playing) return setPlaying(false);
    setReading(false);
    setPick(null);
    if (stop >= last) setStop(0);
    setArrived((n) => n + 1);
    setPlaying(true);
  }, [playing, stop, last]);

  // Narration. The map hands over what lights the stars being named (naming); the narrator reads a
  // stop's script as it is now, and says who is reading. It's made again when Narration is switched,
  // so a voice that failed before is tried again.
  const naming = useRef<((stars: readonly string[]) => void) | null>(null);
  const shown = useRef({ w, sky });
  shown.current = { w, sky };
  const voiced = useMemo(() => narrator({
    lines: (i) => { const { w, sky } = shown.current; return w?.stops[i] && sky ? narration(w.stops[i].script, i, sky.stars, w.facts.pieces) : null; },
    light: (stars) => naming.current?.(stars),
    voices: voices ?? voicesFor(keyed),
    tell: setTelling,
  }), [voices, keyed, narrate]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchNarration = (on: boolean) => { keepNarration(on); setNarrate(on); setTelling(null); setReading(false); };
  // Read the stop you're at, by itself; pressed again, stop reading.
  const readStop = useCallback(() => { setPlaying(false); setReading((was) => !was); }, []);

  // Playing: the stop is said, and when it has been the walk moves on, or ends at the last stop.
  // With narration it's said aloud and Play waits for the voice; cut short by something else that
  // took the voice (the microphone opening), Play pauses there.
  useEffect(() => {
    if (!playing) return;
    return (narrate ? voiced : saying)(stop, (cut) => { if (cut || stop >= last) setPlaying(false); else go(stop + 1); });
  }, [playing, stop, last, saying, go, narrate, voiced]);
  useEffect(() => {
    if (!reading) return;
    return voiced(stop, () => setReading(false));
  }, [reading, stop, voiced]);

  // The stop you're at is in sight on the trail, however many there are.
  const trail = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const here = trail.current?.querySelector<HTMLElement>("[aria-current]");
    if (typeof here?.scrollIntoView === "function") here.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [stop]);

  // The keys are the page's while it's the one in front, wherever the keyboard is: a button that goes
  // when it's pressed (a star's Back, a row of the panel) leaves the keyboard on the body, and the
  // arrows must still move. So they're heard on the document, as the stack of overlays hears Escape,
  // and first: Escape with a star picked steps back from it, where the dialog's own would close the page.
  const page = useRef<HTMLDivElement>(null);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || !page.current || !inFront(page.current)) return;
    if (document.querySelector('[role="alertdialog"], .pc-pop')) return; // a menu or a question open over it answers first
    const el = ev.target instanceof Element ? ev.target : null; // (a star is an SVG element: it's a button too)
    // Only somewhere you type keeps a key to itself. (A tick box isn't one: the arrows mean nothing to it.)
    if (el?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
    if (ev.key === "Escape") { ev.preventDefault(); setPlaying(false); setReading(false); if (picked) setPick(null); else onClose(); }
    else if (!w) return;
    else if (ev.key === "ArrowRight") { ev.preventDefault(); move(stop + 1); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); move(stop - 1); }
    else if (ev.repeat) return; // (a key held down plays once)
    else if (ev.key === "p" || ev.key === "P") play();
    else if (ev.key === "r" || ev.key === "R") readStop();
    else if (ev.key === " " && !el?.closest("button, a, input, summary, [role='button']")) { ev.preventDefault(); play(); } // (on a button, Space presses it)
  };
  // A new stop or star is read from its top. And a button that went, or went dead, as it was pressed
  // (a star's Back, Next stop at the last one) doesn't take the keyboard out of the page with it.
  const side = useRef<HTMLElement>(null);
  useEffect(() => {
    if (side.current) side.current.scrollTop = 0;
    const now = document.activeElement as HTMLButtonElement | null;
    if (!now || now === document.body || now.disabled) page.current?.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
  }, [stop, picked]);
  // The keyboard starts on Play, also when the page was open before its walkthrough had been read.
  const ready = !!w;
  useEffect(() => {
    const box = page.current?.closest<HTMLElement>("[tabindex]"), now = document.activeElement;
    if (ready && box && (now === box || now === document.body)) box.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  }, [ready]);
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const on = (ev: KeyboardEvent) => keys.current(ev);
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, []);

  const build = (again: boolean) => {
    setBusy(true); setNote("");
    buildAgain(at, again).catch((e) => setNote(errorText(e))).finally(() => setBusy(false));
  };

  const close = <IconButton icon="x" label="Close the walkthrough" title="Close (Esc)" onClick={onClose} />;
  const frame = (top: ReactNode, body: ReactNode) => createPortal(
    <Dialog className="whole-page" backdropClass="no-veil" label={`Walkthrough of ${w?.branch ?? s?.branch ?? branch}: the change as a map, stop by stop`} onClose={onClose}>
      <div className="walk-page" ref={page}>
        <header className="walk-top">
          <span className="walk-brand">Walkthrough</span>
          {top}
          {close}
        </header>
        {body}
      </div>
    </Dialog>, document.body);

  if (!w || !sky) {
    return frame(<span className="walk-top-title"><h2>{s?.branch ?? branch}</h2></span>, (
      <div className="walk-none">
        {!seen ? <Spinner label="Reading the walkthrough" />
          : s?.state === "building" ? <Spinner label={`Reading the change and writing its stops, for ${sha(s.head)}`} />
          : <EmptyState title="There's no walkthrough to show" action={<Button onClick={onClose}>Close</Button>}>{seen.error ?? s?.error ?? `None is kept for ${s?.branch ?? branch} now. Its card in the conversation can build one.`}</EmptyState>}
      </div>
    ));
  }

  const changed = sky.stars.filter((x) => x.mark === "new" || x.mark === "changed" || x.mark === "removed").length;
  const says = s.state === "building" || s.behind || !!s.error || !w.checked || !!s.uncommitted || !!note;
  return frame(
    <>
      <span className="walk-top-title">
        <h2 title={w.title}>{w.title}</h2>
        <span className="walk-top-meta">
          {w.branch} at {sha(w.head)} · {w.facts.files} {plural(w.facts.files, "file")}, +{w.facts.added} −{w.facts.removed}
          <span aria-live="polite"> · {changed} {plural(changed, "star")} · {sky.stars.length - changed} unchanged · {sky.edges.length} {plural(sky.edges.length, "line")}</span>
        </span>
      </span>
      <Toggle label="Fold tests, types and imports" checked={fold} onChange={(ev) => setFold(ev.target.checked)} />
      <Pill tone={w.checked ? "done" : "plain"} title={w.checked ? "Every name in the words is a piece of the change, and every edit is in one stop or listed as in none" : "The stops didn't pass the check against the diff, and are shown as they came"}>{w.checked ? "Checked against the diff" : "Not checked"}</Pill>
      {step}
    </>,
    <>
      {says && (
        <div className="walk-says">
          <Says s={s} w={w} busy={busy} onBuild={build} />
          {note && <p className="walk-note" role="alert">{note}</p>}
        </div>
      )}
      <div className="walk-main">
        <SkyMap sky={sky} titles={titles} stop={stop} pick={picked} arrived={arrived} naming={naming} onStop={move} onPick={pickStar} />
        <aside className="walk-panel" ref={side} aria-label={picked ? "The piece you picked" : `Stop ${stop + 1} of ${w.stops.length}`}>
          <Panel w={w} sky={sky} stop={stop} pick={picked} onStop={move} onPick={pickStar} />
        </aside>
      </div>
      <footer className="walk-bottom">
        <div className="walk-trail">
          <Button small data-autofocus icon={playing ? "pause" : "play"} aria-pressed={playing} title={playing ? "Pause (P)" : "Walk the stops in order (P)"} onClick={play}>{playing ? "Pause" : "Play"}</Button>
          <Toggle label="Narration" checked={narrate} title="With this on, Play reads each stop aloud and waits for the voice" onChange={(ev) => switchNarration(ev.target.checked)} />
          <IconButton icon={reading ? "stop" : "speaker"} on={reading} label={reading ? "Stop reading" : "Read this stop aloud"} title={reading ? "Stop reading (R)" : "Read this stop aloud (R)"} onClick={readStop} />
          <ol className="walk-ticks" ref={trail} aria-label="The stops, in order">
            {w.stops.map((x, i) => (
              <li key={i} data-walked={i <= stop || undefined}>
                <Button small variant="quiet" className="walk-tick" aria-current={i === stop ? "step" : undefined} title={x.title} onClick={() => move(i)}><b>{i + 1}</b>{x.title}</Button>
              </li>
            ))}
          </ol>
        </div>
        {(narrate || reading || !!telling?.why) && <p className="walk-quiet walk-voice" role="status">{tellingLine(telling, keyed, playing || reading)}</p>}
        <div className="walk-legend-row">
          <span className="walk-quiet">A star's size is the lines changed. A line joins what uses to what's used. A small number beside a star is the other stop it's also in.</span>
          <span className="walk-quiet">A model's reading of the diff. The names are checked against the change; the sentences aren't.</span>
        </div>
      </footer>
    </>,
  );
}
