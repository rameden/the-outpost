// The button under a run that sends one next step to one crew member: offered at the end of a turn
// (Nodes.tsx), or when a pull request's checks failed (Checks.tsx).
import { useState } from "react";
import { errorText, refused } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { complain } from "../components/StatusLine.tsx";
import { crewName, leadName } from "../utils/format.ts";
import { Button } from "../parts/parts.tsx";
import type { NextStepOffer } from "./reducer.ts";

// The next step the reply offered, sent with one press: straight to whoever it's for, briefed as
// it was written, with no turn of the lead's to read the yes first (nextstep.service.ts). Gone once
// sent, or once the conversation has moved on (the server says so if the page hadn't caught up).
// passedOn: the offer is a crew member's you wrote to yourself, who said the request was a
// teammate's: the button puts the same request to that teammate, in this conversation.
export function NextStepButton({ next, passedOn }: { next: NextStepOffer; passedOn?: boolean }) {
  const [state, setState] = useState<"idle" | "sending" | "gone">("idle");
  if (state === "gone") return null;
  async function send() {
    setState("sending");
    try { await sendOnce("/api/send", { next: next.id }, CAMP_SAYS); setState("gone"); }
    catch (e) {
      // Only the camp's refusal says it's gone (it was sent already, or the conversation has moved
      // on). With no answer it may not have been taken: the button stays, and pressing it again is
      // the same attempt, so it isn't sent twice.
      setState(refused(e) ? "gone" : "idle");
      complain(errorText(e));
    }
  }
  return (
    <Button small variant="primary" disabled={state === "sending"} onClick={send}
      title={passedOn ? `Send the same request to ${crewName(next.who)}, who steps into this conversation to answer it`
        : `Send this to ${crewName(next.who)} as offered, without another turn of the ${leadName()}'s`}>
      {state === "sending" ? "Sending…" : next.label}
    </Button>
  );
}
