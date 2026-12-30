// What a run's card in the conversation has of the Walkthrough: the Walk through button, beside the
// Push or Open a PR the camp offered at the end of the run (never in its way: that button stays one
// press), and the walkthrough's own card under the run once it's been asked for. The card's code is
// fetched the first time one is shown (Card.tsx).

import { Suspense, useState, type ReactNode } from "react";
import { ItemBoundary } from "../components/ErrorBoundary.tsx";
import { complain } from "../components/StatusLine.tsx";
import { Bone, Button, Skeleton } from "../parts/parts.tsx";
import { errorText } from "../services/api.service.ts";
import { lazyView } from "../services/build.service.ts";
import { useWalks, walkThrough, type WalkAt } from "./walked.ts";

const Card = lazyView(() => import("./Card.tsx").then((m) => ({ default: m.Card })));

// at: the folder whose branch the step beside it would push or open a pull request for.
export function WalkButton({ thread, after, at }: { thread: string; after: string; at: WalkAt }) {
  const [busy, setBusy] = useState(false);
  const here = useWalks(thread, after).some((w) => w.link === at.link && w.path === at.path);
  if (here) return null; // its card is under this run now: building it again is on the card
  async function go() {
    setBusy(true);
    try { await walkThrough({ thread, after, at }); } catch (e) { complain(errorText(e)); }
    setBusy(false);
  }
  return (
    <Button small disabled={busy} onClick={go} title="Explain this branch before it goes: what the change is for, what to watch for and a line to say. Built once for a commit, then kept">
      {busy ? "Opening…" : "Walk through"}
    </Button>
  );
}

// Under a run's card: the walkthroughs asked for after it. step: the run's offered Push or Open a PR
// and the folder it's for, which that folder's card hands to its full-screen page.
export function WalkCards({ thread, after, step }: { thread: string; after: string; step?: false | { at?: WalkAt; button: ReactNode } }) {
  const walks = useWalks(thread, after);
  if (!walks.length) return null;
  return (
    <>
      {walks.map((w) => (
        <ItemBoundary key={`${w.link}\0${w.path}`}>
          <Suspense fallback={<Skeleton label="Opening the walkthrough"><Bone w="40%" /><Bone w="80%" /></Skeleton>}>
            <Card at={w} branch={w.branch} step={step && step.at?.link === w.link && step.at.path === w.path && step.button} />
          </Suspense>
        </ItemBoundary>
      ))}
    </>
  );
}
