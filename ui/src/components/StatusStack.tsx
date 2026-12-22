// What's going on in this conversation, in one card above the message box: the plan of the run
// that's working and how far it's got, the quests out on it, and the messages queued behind it.
// Each queued message can be changed, said to the run now instead, or taken off.
//
// It's there only when there's something to show, and it folds to its one header line (kept per
// conversation, in this browser). It never takes the focus or opens anything unless you ask.

import { useMemo, useState } from "react";
import { api, errorText, refused, storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { findNodes, stepState, type ExpNode, type PlanNode } from "../feed/reducer.ts";
import { StatusStack as StatusStackPart, type Crew as PartCrew } from "../parts/parts.tsx";
import type { CampState } from "../types/camp.ts";
import { crewId } from "../utils/format.ts";
import { wordsNow } from "../utils/words.ts";
import { heldNote } from "../utils/held.ts";

type Queued = CampState["queued"][number];

// The messages queued one after another behind a run: the one that waits for it, the one that
// waits for that, and so on. (A request chained to something else isn't in this line.)
export function queueBehind(queued: Queued[] | undefined, run: string | null | undefined): Queued[] {
  const line: Queued[] = [];
  if (!run) return line;
  for (let end = run, seen = new Set<string>(); !seen.has(end); ) {
    seen.add(end);
    const next = (queued ?? []).find((q) => q.after === end);
    if (!next) break;
    line.push(next);
    end = next.id;
  }
  return line;
}

const stackKey = (draftKey?: string) => `camp-stack:${draftKey ?? ""}`;
// The six the catalog has a line mark for; anyone else keeps their emoji.
const SIX = new Set(["quartermaster", "scout", "scribe", "artificer", "warden", "wizard"]);

// The card itself is the catalog's StatusStack: this reads the run's plan, its quests and the queue behind
// it, keeps the fold per conversation, and does what a queued row's buttons ask.
// anchor: the run the queue lines up behind (the one working, else the conversation's latest).
// live: the run that's working now, if one is.
export function StatusStack({ S, store, anchor, live, draftKey, refresh }: {
  S: CampState | null; store: FeedStore; anchor?: string | null; live?: string | null; draftKey?: string; refresh: () => void;
}) {
  const items = useFeed(store, (s) => s.items);
  const out = useFeed(store, (s) => s.quests);
  const queue = useMemo(() => queueBehind(S?.queued, anchor), [S?.queued, anchor]);
  const plan = useMemo(() => {
    if (!live) return null;
    const run = items.find((n): n is ExpNode => n.kind === "exp" && n.expId === live) ?? findNodes(items, "exp").find((n) => n.expId === live);
    return run ? (findNodes(run.nodes, "plan").at(-1) as PlanNode | undefined) ?? null : null;
  }, [items, live]);
  const quests = useMemo(() => (live ? out.filter((q) => q.expId === live) : []), [out, live]);
  // A queued row that's being changed, steered or taken off waits (busy), and says why a press failed.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const fold = (f: boolean) => { if (f) storeSet(stackKey(draftKey), "folded"); else storeRemove(stackKey(draftKey)); };
  const said = (q: Queued) => q.text ?? q.task ?? q.label;
  const act = async (q: Queued, fn: () => Promise<unknown>) => {
    setBusy((b) => new Set(b).add(q.id)); setErrors((e) => ({ ...e, [q.id]: "" }));
    try { await fn(); refresh(); return true; }
    // (Turned down: the row may be gone already, said or started from another window. The list is read again.)
    catch (e) { setErrors((all) => ({ ...all, [q.id]: errorText(e) })); if (refused(e)) refresh(); return false; }
    finally { setBusy((b) => { const next = new Set(b); next.delete(q.id); return next; }); }
  };

  return (
    // Folded or open is kept per conversation, in this browser: the card is made again when you move to another one.
    <StatusStackPart key={draftKey ?? ""} words={wordsNow()} live={!!live}
      defaultFolded={storeGet(stackKey(draftKey)) === "folded"} onFold={fold}
      steps={(plan?.steps ?? []).map((s) => ({ text: s.text, state: stepState(s, plan?.ended) }))}
      quests={quests.map((q) => {
        const id = crewId(q.who);
        return { crew: id && SIX.has(id) ? id as PartCrew : undefined, emoji: q.emoji, who: q.who, line: q.line || q.brief, waiting: q.waiting };
      })}
      queued={queue.map((q) => ({ id: q.id, text: said(q), held: q.held ? heldNote(q.held, "gone") : undefined, fixed: q.text === undefined, busy: busy.has(q.id), error: errors[q.id] }))}
      onEdit={(i, text) => act(queue[i], () => api("/api/queue/edit", { id: queue[i].id, text }))}
      onCancel={(i) => setErrors((e) => ({ ...e, [queue[i].id]: "" }))}
      // Said to the working run now, and so no longer waiting behind it.
      // One step at the camp (said, and off the queue), so a press that got no answer can't be said twice.
      onSteer={(i) => void act(queue[i], () => sendOnce("/api/queue/steer", { id: queue[i].id, run: live }, CAMP_SAYS))}
      onRemove={(i) => void act(queue[i], () => sendOnce("/api/stop", { id: queue[i].id }, CAMP_SAYS))}
      onRelease={(i) => void act(queue[i], () => sendOnce("/api/queue/release", { id: queue[i].id }, CAMP_SAYS))} />
  );
}
