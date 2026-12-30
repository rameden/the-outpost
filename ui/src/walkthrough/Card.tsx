// A walkthrough's card in the conversation, under the run it was asked for after. A small change
// (one stop: shared/walkthrough.ts, walkSize) gets a small map of its stars, what changed, the
// pieces with their file and line, what to watch for, a line to say and one question to check
// yourself. A larger one gets its stops in order, each opening to its words: its map is the
// full-screen page (Walkthrough.tsx). Open the map, in the head of either card, opens that page
// over the app; a larger one asked for from this page opens it by itself once it's built, unless
// you're in the middle of something, and the card stays in the conversation as the record.
//
// The card says plainly what's true of what it shows: that it's still being built, that the build
// came to nothing, that its stops didn't pass the check (and on what), that the branch has moved on
// since, that uncommitted edits aren't in it, and always that the words are a model's reading of
// the diff. Where a walkthrough stands is read by walks.ts, which hears when a build ends.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { piecesOf, type Stop, type WalkStatus, type Walkthrough } from "../../../src/shared/walkthrough.ts";
import { Banner, Bone, Button, Disclosure, LinkButton, Plate, Skeleton, Spinner } from "../parts/parts.tsx";
import { OverlayBoundary } from "../components/ErrorBoundary.tsx";
import { inFront } from "../hooks/useModal.ts";
import { errorText } from "../services/api.service.ts";
import { lazyView } from "../services/build.service.ts";
import { plural, shortModel, when } from "../utils/format.ts";
import { skyOf, starRadius, type Sky, type Star } from "./layout.ts";
import { SmallMap } from "./SmallMap.tsx";
import type { WalkAt } from "./walked.ts";
import { buildAgain, loadWalk, stopWalk, useWalk, wantsMap } from "./walks.ts";
import "../styles/walkthrough.css";

const Page = lazyView(() => import("./Walkthrough.tsx").then((m) => ({ default: m.Walkthrough })));

// Whether the page is yours to cover just now: nothing else is open over it, and you aren't part-way through typing something.
function free(): boolean {
  if (!inFront(document.body) || document.querySelector('[role="dialog"], [role="alertdialog"]')) return false; // (a game's haze covers the page too)
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.matches("input, textarea, select, [contenteditable]")) return true;
  return !("value" in el ? String((el as HTMLInputElement).value) : el.textContent ?? "").trim();
}

// The words name functions as `name()`, and anything else that's code between backticks: both are set as code.
const CODE = /(`[^`\n]+`|[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(\))/g;
export function Words({ text }: { text: string }) {
  return <>{text.split(CODE).map((part, i) => (i % 2 ? <code key={i}>{part.replace(/^`|`$/g, "")}</code> : part))}</>;
}

const sha = (commit: string) => commit.slice(0, 7);
const PIECES_SHOWN = 8;

// One stop's changed pieces, as the map draws them: the same mark, its name, where it is and how much of it changed.
function Pieces({ stars }: { stars: readonly Star[] }) {
  const changed = stars.filter((s) => s.mark === "new" || s.mark === "changed" || s.mark === "removed");
  const shown = changed.slice(0, PIECES_SHOWN), rest = changed.length - shown.length;
  if (!shown.length) return null;
  return (
    <ul className="walk-pieces" aria-label="What changed, and where">
      {shown.map((s) => (
        <li key={s.id} className="walk-piece">
          <svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true">
            {s.fold ? [[-5, 3], [5, 3], [0, -5]].map(([x, y]) => <circle key={`${x},${y}`} className={`walk-star walk-star--${s.mark}`} cx={10 + x} cy={10 + y} r={3.6} />)
              : <circle className={`walk-star walk-star--${s.mark}`} cx={10} cy={10} r={Math.max(4, Math.min(8, starRadius(s) * 0.6))} />}
          </svg>
          <code>{s.name}</code>
          <span className="walk-where" title={s.file || undefined}>{s.file ? `${s.file}${s.line ? `:${s.line}` : ""}` : ""}</span>
          <span className="walk-lines">{s.mark === "new" && !s.fold ? "new · " : s.mark === "removed" ? "removed · " : ""}+{s.added} −{s.removed}</span>
        </li>
      ))}
      {rest > 0 && <li className="walk-quiet">and {rest} more</li>}
    </ul>
  );
}

// What a stop says, whichever card it's on: what it's for, what to watch for, the line to say, and
// the question with its answer behind a press.
export function StopWords({ stop, say }: { stop: Stop; say: boolean }) {
  return (
    <>
      <p className="walk-words"><Words text={stop.words} /></p>
      {stop.watch.length > 0 && (
        <div>
          <h4 className="walk-head">Watch for</h4>
          <ul className="walk-watch">{stop.watch.map((x, i) => <li key={i}><Words text={x} /></li>)}</ul>
        </div>
      )}
      {say && (
        <div>
          <h4 className="walk-head">A line to say</h4>
          <p className="walk-say">{stop.say}</p>
        </div>
      )}
      <div>
        <h4 className="walk-head">Check yourself</h4>
        <Disclosure summary={<Words text={stop.check.q} />}><Words text={stop.check.a} /></Disclosure>
      </div>
    </>
  );
}

export function NotInStop({ w }: { w: Walkthrough }) {
  if (!w.notInStop.length) return null;
  return (
    <div>
      <h4 className="walk-head">Not in a stop</h4>
      <ul className="walk-rest">{w.notInStop.map((n) => <li key={n.file}><code>{n.file}</code>: {n.note}</li>)}</ul>
    </div>
  );
}

// A small change: one stop, with its map on top.
function Small({ w, sky }: { w: Walkthrough; sky: Sky }) {
  const stop = w.stops[0];
  return (
    <div className="walk-one">
      <SmallMap sky={sky} stop={0} />
      <Pieces stars={sky.stars.filter((s) => s.stop === 0)} />
      <StopWords stop={stop} say />
      <NotInStop w={w} />
    </div>
  );
}

// A larger change: its stops in order, each with its title and its line to say, opening to its
// words. Its map is the full-screen page.
function Large({ w }: { w: Walkthrough }) {
  return (
    <>
      <ol className="walk-stops" aria-label="The stops, in order">
        {w.stops.map((stop, i) => {
          const pieces = piecesOf(stop, w.facts).length;
          return (
            <li key={i}>
              <Disclosure meta={`${pieces} ${plural(pieces, "piece")}`} summary={<span className="walk-stop-sum"><b>{i + 1}. {stop.title}</b><span>{stop.say}</span></span>}>
                <div className="walk-stop"><StopWords stop={stop} say={false} /></div>
              </Disclosure>
            </li>
          );
        })}
      </ol>
      <NotInStop w={w} />
    </>
  );
}

// What's true of the walkthrough shown, said above it.
export function Says({ s, w, busy, onBuild }: { s: WalkStatus; w: Walkthrough; busy: boolean; onBuild: (again: boolean) => void }) {
  const building = s.state === "building";
  const again = (anew: boolean, words: string) => <Button small disabled={busy || building} onClick={() => onBuild(anew)}>{words}</Button>;
  return (
    <>
      {building && <div className="walk-wait"><Spinner label={`Building it again for ${sha(s.head)}, the branch's newest commit`} /></div>}
      {s.behind && !building && (
        <Banner live={false} title="Behind the branch." actions={again(false, "Build it again")}>
          This explains {sha(w.head)}. {w.branch} is at {sha(s.head)} now, and what was committed since isn't in it.
        </Banner>
      )}
      {s.error && !building && (
        <Banner live={false} tone="bad" title="Building it again came to nothing." actions={s.behind ? undefined : again(true, "Try again")}>{s.error}</Banner>
      )}
      {!w.checked && (
        <Banner live={false} tone="wait" title="Not checked." actions={s.behind ? undefined : again(true, "Build it again")}>
          These stops didn't pass the check against the diff, so they're shown as they came.
        </Banner>
      )}
      {!w.checked && w.failed.length > 0 && (
        <Disclosure summary={`What the check found (${w.failed.length})`}>
          <ul className="walk-failed">{w.failed.map((f, i) => <li key={i}><Words text={f} /></li>)}</ul>
        </Disclosure>
      )}
      {!!s.uncommitted && (
        <p className="walk-note">{s.uncommitted} uncommitted {plural(s.uncommitted, "file")} {s.uncommitted === 1 ? "isn't" : "aren't"} in it: a walkthrough explains what's committed.</p>
      )}
    </>
  );
}

/** at: the folder whose branch it walks through. branch: its name, for what's said before the camp
 *  answers. step: the Push or Open a PR the camp offered for this folder at the end of the run the
 *  card is under, as the conversation draws it: the page has the same button. */
export function Card({ at, branch, step }: { at: WalkAt; branch: string; step?: ReactNode }) {
  const seen = useWalk(at);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [map, setMap] = useState(false);
  const s = seen?.status, w = s?.walkthrough;
  const sky = useMemo(() => (w ? skyOf(w.stops, w.facts) : null), [w]);
  const small = !!w && w.size === "card" && w.stops.length === 1;
  // A larger change, asked for from this page a moment ago: its map opens once it's here. Not on an
  // earlier commit's, shown while the one asked for is built. And asked once: a small one uses the ask up too.
  const ready = !!w && s?.state !== "building" && !s?.behind;
  useEffect(() => { if (ready && wantsMap(at) && !small && free()) setMap(true); }, [ready, w?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (what: () => Promise<unknown>) => {
    setBusy(true); setNote("");
    try { await what(); } catch (e) { setNote(errorText(e)); }
    setBusy(false);
  };
  const build = (again: boolean) => void act(() => buildAgain(at, again));
  const frame = (o: { title: ReactNode; status?: "run" | "wait" | "done" | "fail" | "idle"; label?: string; action?: ReactNode; foot?: ReactNode; children: ReactNode }) => (
    <Plate className="walk" no="Walkthrough" title={o.title} status={o.status} statusLabel={o.label} action={o.action} foot={o.foot}>
      <div className="walk-body">{o.children}{note && <p className="walk-note" role="alert">{note}</p>}</div>
      {map && ( // (not held on its way out, as an overlay drawn in place is: it's drawn on the body, where that wouldn't reach it)
        <OverlayBoundary name="The walkthrough" onClose={() => setMap(false)}>
          <Page at={at} branch={branch} step={step} onClose={() => setMap(false)} />
        </OverlayBoundary>
      )}
    </Plate>
  );

  if (!seen) return frame({ title: branch, children: <Skeleton label="Reading the walkthrough"><Bone w="60%" /><Bone w="90%" /><Bone w="75%" /></Skeleton> });
  // No answer about the folder at all: its worktree is gone, or the camp didn't answer.
  if (!s) {
    return frame({ title: branch, status: "fail", label: "Not read", children: <>
      <p className="walk-note">{seen.error}</p>
      <div><Button small disabled={busy} onClick={() => void act(() => loadWalk(at))}>Look again</Button></div>
    </> });
  }
  if (!w) {
    if (s.state === "building") {
      return frame({ title: s.branch, status: "run", label: "Building", children: (
        <div className="walk-wait">
          <Spinner label={`Reading the change and writing its stops, for ${sha(s.head)}`} />
          <LinkButton onClick={() => void act(() => stopWalk(at))}>Stop</LinkButton>
        </div>
      ) });
    }
    if (s.state === "failed") {
      return frame({ title: s.branch, status: "fail", label: "Not built", children: (
        <Banner live={false} tone="bad" title="The walkthrough wasn't built." actions={<Button small disabled={busy} onClick={() => build(false)}>Try again</Button>}>{s.error}</Banner>
      ) });
    }
    return frame({ title: s.branch, status: "idle", label: "Not built", children: <>
      <p className="walk-note">No walkthrough of {s.branch} is kept for {sha(s.head)}.</p>
      <div><Button small disabled={busy} onClick={() => build(false)}>Build it</Button></div>
    </> });
  }

  const first = w.took.firstFailed?.length ?? 0;
  const took = [`Built ${when(w.built)}`, shortModel(w.took.model), `${w.stops.length} ${plural(w.stops.length, "stop")}`, `${w.facts.files} ${plural(w.facts.files, "file")}, +${w.facts.added} −${w.facts.removed}`].filter(Boolean).join(" · ");
  return frame({
    title: w.title, status: !w.checked ? "wait" : s.state === "building" ? "run" : "done",
    label: !w.checked ? "Not checked" : s.state === "building" ? "Building again" : "Checked against the diff",
    action: <Button small icon="constellation" title="The change as a map you step through, over the whole page" onClick={() => setMap(true)}>Open the map</Button>,
    foot: (
      <div className="walk-foot">
        <span className="walk-quiet">A model's reading of the diff. The names are checked against the change; the sentences aren't.</span>
        <span className="walk-quiet">{w.branch} at {sha(w.head)} · {took}</span>
        {w.checked && first > 0 && <span className="walk-quiet">This is the model's second answer: its first failed the check on {first} {plural(first, "point")}.</span>}
      </div>
    ),
    children: <>
      <Says s={s} w={w} busy={busy} onBuild={build} />
      {small && sky ? <Small w={w} sky={sky} /> : <Large w={w} />}
    </>,
  });
}
