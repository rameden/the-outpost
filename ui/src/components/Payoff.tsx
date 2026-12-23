// "Is it paying off?", on a project's page: over the last month, what the checking around the
// work (reviews, second opinions, sending a failed check back) turned up, what it used, and how
// the project's pull requests went. Counted from the camp's own record. It's here so you can
// switch off what isn't earning its keep.

import { guessNote } from "../../../src/shared/guess.ts";
import { useEffect, useState } from "react";
import { api } from "../services/api.service.ts";
import { leadName, money, plural, moneyShort } from "../utils/format.ts";
import type { Payoff } from "../types/camp.ts";
import { SpecTable } from "../parts/parts.tsx";

import { a as an } from "../utils/words.ts";
const SMALL = "Small jobs";
// One line per thing, in plain words: what it was used for, what came of it, what it used.
export function payoffRows(p: Payoff): { what: string; came: string; cost: number | null; guessed?: number }[] {
  const rows: { what: string; came: string; cost: number | null; guessed?: number }[] = [];
  const u = p.usage;
  if (u.work.runs) rows.push({ what: "The work itself", came: `${u.work.runs} ${plural(u.work.runs, "run")} across ${p.conversations} ${plural(p.conversations, "conversation")}`, cost: u.work.cost, guessed: u.work.guessed });
  if (p.reviews.asked || u.review.runs) {
    const r = p.reviews;
    rows.push({ what: "Reviews you asked for", cost: u.review.cost, guessed: u.review.guessed,
      came: !r.asked ? "none finished" : `${r.asked} ${plural(r.asked, "review")}: ${r.findings} ${plural(r.findings, "finding")}${r.blockers ? ` (${r.blockers} must fix)` : ""}` +
        `${r.sentBack ? `, sent back to be fixed ${r.sentBack === 1 ? "once" : `${r.sentBack} times`}` : r.findings ? ", none sent back" : ""}${r.clean ? `; ${r.clean} found nothing` : ""}` });
  }
  if (p.opinions || u.opinion.runs) rows.push({ what: "Second opinions", came: `${p.opinions} asked for`, cost: u.opinion.cost, guessed: u.opinion.guessed });
  if (p.fixups) rows.push({ what: "Failed checks sent back", came: `${p.fixups} ${plural(p.fixups, "time")} ${an("crew")} member was sent back to fix what its change broke`, cost: u.fixup.cost, guessed: u.fixup.guessed });
  if (u.feedback.runs || p.prs.feedbackRounds) rows.push({ what: "Pull request feedback", came: `${p.prs.feedbackRounds} ${plural(p.prs.feedbackRounds, "round")} brought in and answered`, cost: u.feedback.cost, guessed: u.feedback.guessed });
  if (u.chronicle.runs) rows.push({ what: "Chronicles", came: `${u.chronicle.runs} written`, cost: u.chronicle.cost, guessed: u.chronicle.guessed });
  if (u.small?.runs) rows.push({ what: SMALL, came: `${u.small.runs} done: titles, descriptions, notes and the like`, cost: u.small.cost, guessed: u.small.guessed });
  if (p.prs.seen) {
    const h = p.prs.medianHoursToPr;
    const took = h === null ? "" : h < 1 ? ", typically under an hour from the first message to the pull request" : h < 48 ? `, typically about ${Math.round(h)} ${plural(Math.round(h), "hour")} from the first message to the pull request` : `, typically about ${Math.round(h / 24)} days from the first message to the pull request`;
    rows.push({ what: "Pull requests", came: `${p.prs.seen} opened, ${p.prs.merged} merged, ${p.prs.open} still open${took}`, cost: null });
  }
  if (p.ratings.up || p.ratings.down) rows.push({ what: "Your ratings", came: `${p.ratings.up} good, ${p.ratings.down} not what you wanted`, cost: null });
  return rows;
}

export function PayoffSection({ project, reloadKey, estimated }: { project: { id: string }; reloadKey: string; estimated: boolean }) {
  const [p, setP] = useState<Payoff | null>(null);
  useEffect(() => {
    let current = true;
    api<Payoff>(`/api/project/payoff?id=${encodeURIComponent(project.id)}`).then((d) => { if (current) setP(d); }, () => { if (current) setP(null); });
    return () => { current = false; };
  }, [project.id, reloadKey]);
  if (!p?.usage) return null;
  const rows = payoffRows(p);
  if (rows.filter((r) => r.what !== SMALL).length < 2) return null; // only the work itself: nothing to weigh yet
  return (
    <section>
      <div className="section-label">Is it paying off? · last {p.days} days</div>
      <SpecTable columns={[{ key: "what", label: "What", rowHead: true }, { key: "came", label: "What came of it" }, { key: "cost", label: "Used", num: true }]}
        rows={rows.map((r) => ({ what: r.what, came: r.came, cost: r.cost === null ? "" : moneyShort(r.cost, r.guessed) }))} />
      {p.total > 0 && (
        <p className="meta">{p.checkingShare}% of this project's usage went on checking the work (reviews, second opinions, sent-back checks){estimated ? "; amounts are estimates at API prices" : ""}.{p.guessed ? ` The total ${guessNote(money(p.guessed))}.` : ""}
          A review the {leadName()} runs by itself counts under the work. If the checking rarely finds anything, it can be turned down in Settings or in this project's own defaults.</p>
      )}
    </section>
  );
}
