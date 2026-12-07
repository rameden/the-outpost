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
import { cardsFor, type View } from "./conversation.ts";
import { fixRequest, postRequest, type Finding } from "./Findings.tsx";
import { reviewsIn } from "./findingsDock.ts";
import { worksInRepo, type ExpNode, type FeedNode } from "./reducer.ts";
import { useFeed, type FeedStore } from "./store.ts";
import { Icon } from "../components/bits.tsx";
import { cx, plural } from "../utils/format.ts";
import { w } from "../utils/words.ts";

const LABEL = { blocker: "Must fix", should: "Should fix", nit: "Small" } as const;
const ORDER = { blocker: 0, should: 1, nit: 2 } as const;
const foldKey = (id: string) => `camp-findings-dock:${id}`;

// taken: what's become of it ("sent", "with Engineer", "fixed", "stopped"), or null while it waits on you.
type Row = { key: string; f: Finding; taken: string | null; fixed: boolean };
type Group = { id: string; who: string; emoji: string; rows: Row[] };

export function FindingsDock({ store, view, past }: { store: FeedStore; view: View; past: FeedNode[] }) {
  const live = useFeed(store, (s) => s.items);
  const out = useFeed(store, (s) => s.quests);
  const handled = useHandled();
  const items = useMemo(() => cardsFor(view, live, past), [view, live, past]);
  const reviews = useMemo(() => reviewsIn(items), [items]);
  const running = useMemo(() => new Set(items.flatMap((n) => (n.kind === "exp" && !(n as ExpNode).end ? [(n as ExpNode).expId] : []))), [items]);
  const inRepo = useMemo(() => worksInRepo(items), [items]);

  // The same finding in two reviews is listed once, under the first.
  const groups = useMemo(() => {
    const listed = new Set<string>();
    return reviews.flatMap((r): Group[] => {
      const rows = r.findings.flatMap((f): Row[] => {
        const key = findingKey(f);
        if (listed.has(key)) return [];
        listed.add(key);
        const how = handled[key];
        if (how === "dismissed") return [];
        const crew = r.taken.get(key);
        const state = crew?.state ?? (how === "sent" ? "going" : null);
        if (state && !running.size) return [];
        const taken = !state ? null : state !== "going" ? state : how === "sent" || crew?.by === "asked" ? "sent" : `with ${r.handedTo}`;
        return [{ key, f, taken, fixed: state === "fixed" }];
      }).sort((a, b) => ORDER[a.f.severity] - ORDER[b.f.severity]);
      return rows.length ? [{ id: r.id, who: r.who, emoji: r.emoji, rows }] : [];
    });
  }, [reviews, handled, running]);

  // Ticked or not, by finding: small ones start unticked, as in the review itself.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const ticked = (r: Row) => ticks[r.key] ?? r.f.severity !== "nit";
  const [hint, setHint] = useState("");

  const convo = view.kind === "conversation" ? view.id : "";
  const [foldedAt, setFoldedAt] = useState(convo);
  const [folded, setFolded] = useState(() => storeGet(foldKey(convo)) === "folded");
  if (foldedAt !== convo) { setFoldedAt(convo); setFolded(storeGet(foldKey(convo)) === "folded"); setHint(""); }
  const fold = (f: boolean) => { setFolded(f); if (f) storeSet(foldKey(convo), "folded"); else storeRemove(foldKey(convo)); };

  if (!convo || !groups.length) return null;
  const rows = groups.flatMap((g) => g.rows);
  const open = rows.filter((r) => !r.taken);
  const chosen = open.filter(ticked);
  const unticked = open.filter((r) => !ticked(r));
  const blockers = open.filter((r) => r.f.severity === "blocker").length;
  const shoulds = open.filter((r) => r.f.severity === "should").length;
  const fixed = rows.filter((r) => r.fixed);
  const going = rows.filter((r) => r.taken && !r.fixed && r.taken !== "stopped").length;
  // Who a fix request goes to: whoever is out on this conversation's work, if it's one of them.
  const workers = [...new Set(out.filter((q) => running.has(q.expId)).map((q) => q.who))];
  const to = workers.length === 1 ? workers[0] : `the ${w("crew")}`;

  function send() {
    if (!chosen.length) { setHint("Tick the findings you want fixed first."); return; }
    const list = chosen.map((r) => r.f);
    setHint("Sending…");
    say({ do: "send", text: fixRequest(list), sent: (how: Sent) => {
      if (!how) { setHint("It didn't go: the message box says why."); return; }
      markFindings(list, "sent");
      setHint(how === "now" ? `Sent ${list.length}: ${to} takes ${plural(list.length, "it", "them")} on the next step.` : `Sent ${list.length} as a reply.`);
    } });
  }
  function dismiss() {
    if (!unticked.length) { setHint("Untick the findings you disagree with, then dismiss them."); return; }
    markFindings(unticked.map((r) => r.f), "dismissed");
    setHint(`Dismissed ${unticked.length}: ${plural(unticked.length, "it stays", "they stay")} in the review in the conversation.`);
  }
  function clear() {
    markFindings(fixed.map((r) => r.f), "dismissed");
    setHint("");
  }
  function post() {
    if (!chosen.length) { setHint("Tick the findings to post first."); return; }
    say({ do: "compose", text: postRequest(chosen.map((r) => r.f)) });
    setHint("It's in the message box: read it over, then send.");
  }

  const title = open.length ? `${open.length} open ${plural(open.length, "finding")}`
    : going ? `${going} being fixed` : fixed.length ? `${fixed.length} fixed` : `${rows.length} stopped`;
  return (
    <section className="findings-dock" aria-label="Open review findings">
      <button type="button" className="dock-head" aria-expanded={!folded} onClick={() => fold(!folded)} title={folded ? "Show the findings" : "Fold them to this line"}>
        <Icon name="checklist" />
        <b>{title}</b>
        {blockers > 0 && <span className="pill bad">{blockers} must fix</span>}
        {shoulds > 0 && <span className="pill live">{shoulds} should fix</span>}
        {going > 0 && open.length > 0 && <span className="pill">{going} being fixed</span>}
        {fixed.length > 0 && (open.length > 0 || going > 0) && <span className="pill done">{fixed.length} fixed</span>}
        <span className="dock-from">{groups.length === 1 ? groups[0].who : `${groups.length} reviews`}</span>
        <Icon name={folded ? "chevronUp" : "chevron"} />
      </button>
      {!folded && (
        <div className="dock-body">
          {groups.map((g) => (
            <div key={g.id} className="dock-group" role="group" aria-label={`${g.who}'s review`}>
              {groups.length > 1 && <div className="dock-who"><span aria-hidden="true">{g.emoji}</span> {g.who}</div>}
              <ul>
                {g.rows.map((r) => (
                  <li key={r.key}>
                    <label className={cx("dock-row", r.taken && "sent", r.fixed && "fixed")} title={r.f.detail || r.f.title}>
                      <input type="checkbox" checked={r.fixed || (!r.taken && ticked(r))} disabled={!!r.taken} aria-label={r.fixed ? `Fixed: ${r.f.title}` : `Include: ${r.f.title}`}
                        onChange={(ev) => { setHint(""); setTicks((t) => ({ ...t, [r.key]: ev.target.checked })); }} />
                      <span className={cx("pill", r.f.severity === "blocker" ? "bad" : r.f.severity === "should" && "live")}>{LABEL[r.f.severity]}</span>
                      <span className="dock-title">{r.f.title}</span>
                      {r.taken && <span className={cx("pill", r.fixed && "done")}>{r.taken}</span>}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {(open.length > 0 || fixed.length > 0) && (
            <div className="dock-foot">
              {open.length > 0 && <>
                <button type="button" className="btn small primary" onClick={send} title="Send the ticked findings to be fixed: to whoever is working now, else as a reply">
                  {chosen.length ? `Send ${chosen.length} to ${to}` : `Send to ${to}`}
                </button>
                <button type="button" className="btn small" onClick={dismiss} title="Take the unticked findings off this list. They stay in the review in the conversation.">
                  {unticked.length ? `Dismiss ${unticked.length} unticked` : "Dismiss"}
                </button>
                {inRepo && <button type="button" className="btn small" onClick={post} title="Put a request in the message box to post the ticked findings on the pull request as you">Post on PR</button>}
              </>}
              {fixed.length > 0 && <button type="button" className="btn small" onClick={clear} title="Take the fixed findings off this list. They stay in the review in the conversation.">Clear {fixed.length} fixed</button>}
              {hint && <span className="meta" role="status">{hint}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
