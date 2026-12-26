// An approval card: a plan, a shell command, a new job, a connector call, a question, or a
// review to post, or a pull request description to put up, on GitHub as you.
// The buttons post the answer; the card closes when the camp confirms it (an "answered" event),
// so it also closes when you answer from the terminal or your phone.

import { memo, useState, type ReactNode } from "react";
import { errorText } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { OPEN_BROWSER } from "../services/bus.service.ts";
import { AskCard as AskCardPart, Button, LinkButton } from "../parts/parts.tsx";
import { shown, when } from "../utils/format.ts";
import { ASK_LABELS, REPLACE_LATER, REPLACE_START, START_LATER, askOutcome } from "./asks.ts";
import type { AskNode } from "./reducer.ts";
import { turnIntoTickets } from "../stores/tickets.store.ts";
import { complain } from "../components/StatusLine.tsx";
import { w, wordsNow } from "../utils/words.ts";
import { crewName } from "../utils/format.ts";
import { aboutTime, readStepEstimate, type StepEstimate } from "../../../src/shared/forecast.ts";

// What a plan's card says under each of the Engineer's steps: what one of their quests usually
// takes (the camp works it out from the quest log; no other step has one, and there's no total).
// Only a step whose numbers read as numbers gets a line: the feed is replayed from a file.
function stepTimes(estimates: StepEstimate[] | undefined): Record<number, ReactNode> | undefined {
  const shown = (estimates ?? []).flatMap((e) => readStepEstimate(e) ?? []);
  if (!shown.length) return undefined;
  const whose = crewName("artificer");
  return Object.fromEntries(shown.map((e) => [e.n, (
    <span title={`What one of the ${whose}'s ${w("quests")} usually takes${e.from === "project" ? " in this project" : ""}, going by their last ${e.quests}: the middle, and the range half of them fell in.`}>
      Usual time: {aboutTime(e.seconds)}
    </span>
  )]));
}

// The card is the catalog's AskCard: its buttons, its boxes and what may be typed in them are the part's.
// This posts the answer, and keeps what the page knows that the part doesn't: a plan already waiting to
// start in this conversation, how a card ended without you, and a plan held for later.
export const AskCard = memo(function AskCard({ ask }: { ask: AskNode }) {
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);
  // Approving a plan when its conversation already has one waiting to start: which approve you
  // pressed, while the card asks whether this plan replaces the waiting one or joins it.
  const [choosing, setChoosing] = useState<"start" | "later" | null>(null);
  const kind = ask.askKind;
  const resolved = ask.outcome !== null;
  // Kept as it was worked out, except how it ended without your answer ("not answered (the camp was restarted)"): that names the pack's words, so it's worked out again.
  const outcome = ask.ended ? askOutcome(kind, "", ask.ended) : ask.outcome;

  async function answer(value: string) {
    setSending(true);
    try { await sendOnce("/api/answer", { id: ask.askId, answer: value }, CAMP_SAYS); }
    catch (e) { setSending(false); complain(errorText(e)); }
  }
  const earlier = ask.waiting ?? [];
  // The part's answers go as they are, but for a plan approved while another waits: that one asks first.
  const decide = (value: string) => {
    if (kind === "plan" && earlier.length && (value === "" || value === START_LATER)) setChoosing(value === START_LATER ? "later" : "start");
    else void answer(value);
  };
  // A plan held for later, started now: it carries on this conversation, already approved.
  async function start() {
    setStarting(true);
    try { await sendOnce("/api/send", { start: ask.askId }, CAMP_SAYS); }
    catch (e) { setStarting(false); complain(errorText(e)); }
  }
  const waiting = !!ask.held && !ask.started && !ask.aside; // approved, and waiting for you to start it
  const times = kind === "plan" ? stepTimes(ask.estimates) : undefined;

  return (
    <AskCardPart id={`ask-${ask.askId}`} kind={kind} words={wordsNow()} title={shown(ask.title).replace(/^\S+\s+/, "")} body={ask.body}
      plain={ask.plain ? ask.plain.split("\n").map((line): [string, string] => { const at = line.indexOf(":"); return [line.slice(0, at), line.slice(at + 1).trim()]; }) : undefined}
      like={ask.like ?? undefined}
      stepNotes={times}
      // An approved plan is shown as the live list under this card: its own wording folds away.
      written={ask.listed}
      // A command that's been answered is a record, and a run can have dozens: each folds to one
      // line (what you said, and the start of the command) that opens to the whole card.
      folded={!ask.listed && (kind === "shell" || kind === "tool")}
      note={<>
        {ASK_LABELS[kind]?.note ?? ""}
        {/* Whose the times are, and that they don't add up to one for the plan. */}
        {times && <> Each time is what one of the {crewName("artificer")}'s {w("quests")} usually takes, from the {w("quest")} log. There's no total for the plan.</>}
        {/* The page they're asking about: the card never opens the browser by itself, so it has the way to it. */}
        {kind === "browser" && <> <LinkButton inherit onClick={() => window.dispatchEvent(new Event(OPEN_BROWSER))}>Open the browser</LinkButton></>}
      </>}
      outcome={!resolved ? undefined : ask.started ? "▶ Plan approved, and started" : ask.aside === "replaced" ? "↺ Set aside: a newer plan took its place" : ask.aside === "removed" ? "✕ Removed from Ready to start" : outcome}
      held={waiting} onStart={start}
      // (Once answered, only a held plan's Start is left to wait on.)
      sending={resolved ? starting : sending}
      // A plan's steps can be tracked as Outpost tickets, approved or not (the app files them under this conversation).
      onTickets={() => turnIntoTickets({ text: ask.body, kind: "plan" })}
      onAnswer={decide}
      question={kind === "plan" && choosing ? {
        text: earlier.length === 1
          ? `This conversation already has a plan waiting to start (approved ${when(earlier[0].held)}). Does this one update it, or is it a new plan?`
          : `This conversation already has ${earlier.length} plans waiting to start. Does this one replace them, or is it a new plan?`,
        actions: <>
          <Button variant="primary" disabled={sending} onClick={() => void answer(choosing === "later" ? REPLACE_LATER : REPLACE_START)}
            title="The waiting plan comes off Ready to start, and this one takes its place">{earlier.length === 1 ? "Update the waiting plan" : "Replace them"}</Button>
          <Button disabled={sending} onClick={() => void answer(choosing === "later" ? START_LATER : "")}
            title="Keep the waiting plan as it is, and add this one">Keep both</Button>
          <Button disabled={sending} onClick={() => setChoosing(null)}>Back</Button>
        </>,
      } : undefined} />
  );
});
