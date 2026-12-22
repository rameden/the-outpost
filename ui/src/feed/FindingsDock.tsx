// The findings dock: every review finding in this conversation you haven't dealt with yet, kept
// over the message box so it doesn't scroll away while the crew keeps talking. Grouped by the
// review it came from, must-fix first; tick the ones to fix and send them, or untick the ones you
// disagree with and dismiss them. A finding that's being seen to stays, marked, while the work goes
// on: one you sent (from here or the review), one a later request named, or one whose review the
// crew handed on by itself (the lead sending the Engineer to fix what the Warden found). Once that
// work is done (the one sent to fix it came back, the reviewer's next review no longer lists it, or
// the run asked to fix it finished) it's ticked off as fixed. Rows the crew took on leave once
// nothing in the conversation is running, or when you clear the fixed ones, so a conversation
// opened again later doesn't bring back findings that were dealt with. It folds to its one header
// line (kept per conversation), and isn't there at all when there's nothing left.

import { useMemo, useState } from "react";
import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { say, type Sent } from "../services/bus.service.ts";
import { findingKey, markFindings, useHandled } from "../stores/findings.store.ts";
import { FindingsDock as FindingsDockPart, type FindingsGroup } from "../parts/parts.tsx";
import { cardsFor, type View } from "./conversation.ts";
import { fixRequest, postRequest, type Finding } from "./Findings.tsx";
import { findingsNow, reviewsIn, runningIn } from "./findingsDock.ts";
import { worksInRepo, type FeedNode } from "./reducer.ts";
import type { Held } from "./past.ts";
import { useFeed, type FeedStore } from "./store.ts";
import { plural } from "../utils/format.ts";
import { wordsNow } from "../utils/words.ts";

const foldKey = (id: string) => `camp-findings-dock:${id}`;

// The dock itself is the catalog's FindingsDock (it keeps the ticks, sorts must-fix first and counts the
// head): this reads the conversation's reviews, says what's become of each finding, and does what its
// buttons ask.
// It reads the runs on the page: a long conversation's older runs aren't there until they're
// loaded (past.ts), so a review in one of those isn't listed until then. held: what `past` was made
// from, which says where its runs sit (cardsFor). inRepo: the camp's word that one of the
// conversation's runs, here or not, had a repository to work in.
export function FindingsDock({ store, view, past, held, inRepo: anyRun }: { store: FeedStore; view: View; past: FeedNode[]; held?: Held | null; inRepo?: boolean }) {
  const live = useFeed(store, (s) => s.items);
  const out = useFeed(store, (s) => s.quests);
  const handled = useHandled();
  const items = useMemo(() => cardsFor(view, live, past, held), [view, live, past, held]);
  const reviews = useMemo(() => reviewsIn(items), [items]);
  const running = useMemo(() => runningIn(items), [items]);
  const inRepo = useMemo(() => worksInRepo(items) || !!anyRun, [items, anyRun]);
  const now = useMemo(() => findingsNow(reviews, handled, running.size > 0), [reviews, handled, running]);

  // The same finding in two reviews is listed once, under the first. byKey: each row's finding, for the buttons.
  const { groups, byKey } = useMemo(() => {
    const listed = new Set<string>(), byKey = new Map<string, Finding>();
    const groups = reviews.flatMap((r): FindingsGroup[] => {
      const findings = r.findings.flatMap((f): FindingsGroup["findings"] => {
        const key = findingKey(f);
        if (listed.has(key)) return [];
        listed.add(key);
        if (handled[key] === "dismissed") return [];
        const at = now.get(key);
        if (at && !running.size) return [];
        byKey.set(key, f);
        // taken: what's become of it ("sent", "with Engineer", "fixed", "stopped"), or nothing while it waits on you.
        return [{ id: key, severity: f.severity, title: f.title, detail: f.detail || f.title, taken: at?.label || undefined, fixed: !!at?.fixed }];
      });
      return findings.length ? [{ id: r.id, who: r.who, findings }] : [];
    });
    return { groups, byKey };
  }, [reviews, handled, running, now]);

  const [hint, setHint] = useState("");
  const convo = view.kind === "conversation" ? view.id : "";
  const [hintAt, setHintAt] = useState(convo);
  if (hintAt !== convo) { setHintAt(convo); setHint(""); }
  const fold = (f: boolean) => { if (f) storeSet(foldKey(convo), "folded"); else storeRemove(foldKey(convo)); };

  if (!convo || !groups.length) return null;
  const the = (ids: string[]) => ids.flatMap((id) => byKey.get(id) ?? []);
  // Who a fix request goes to: whoever is out on this conversation's work, if it's one of them.
  const workers = [...new Set(out.filter((q) => running.has(q.expId)).map((q) => q.who))];
  const words = wordsNow();
  const to = workers.length === 1 ? workers[0] : `the ${words.crew}`;

  function send(ids: string[]) {
    const list = the(ids);
    setHint("Sending…");
    say({ do: "send", text: fixRequest(list), sent: (how: Sent) => {
      if (!how) { setHint("It didn't go: the message box says why."); return; }
      markFindings(list, "sent");
      setHint(how === "now" ? `Sent ${list.length}: ${to} takes ${plural(list.length, "it", "them")} on the next step.` : `Sent ${list.length} as a reply.`);
    } });
  }
  function dismiss(ids: string[]) {
    markFindings(the(ids), "dismissed");
    setHint(`Dismissed ${ids.length}: ${plural(ids.length, "it stays", "they stay")} in the review in the conversation.`);
  }
  function clear(ids: string[]) {
    markFindings(the(ids), "dismissed");
    setHint("");
  }
  function post(ids: string[]) {
    say({ do: "compose", text: postRequest(the(ids)) });
    setHint("It's in the message box: read it over, then send.");
  }

  return (
    // Folded or open is kept per conversation: the dock is made again when you move to another one.
    <FindingsDockPart key={convo} groups={groups} to={to} words={words} hint={hint || undefined} sending={hint === "Sending…"}
      defaultFolded={storeGet(foldKey(convo)) === "folded"} onFold={fold} onTick={() => setHint("")}
      onSend={send} onDismiss={dismiss} onClear={clear} onPost={inRepo ? post : undefined} />
  );
}
