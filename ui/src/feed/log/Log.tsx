// A run's (or a quest's) items, read as a log: how the feed draws them, in every look. Quests and
// the lead's own stretches of tool calls are aligned rows, gathered under one head; an approved
// plan is that head ("1 of 3 done"), and its steps nobody has been sent on yet are rows at
// the foot, with the run's total once it's over. The files a run wrote are one Result box under
// everything. What an open step holds is drawn by stepItems, below. Whatever has no form of its
// own here (messages, approvals, notices, a run in the feed's own list…) is handed back to
// `view`, which draws it (NodeView, in Nodes.tsx). The list and its head are the catalog's PlanList:
// with a plan through ../PlanList.tsx, which knows the plan's views, and without one as it is.

import { Fragment, memo, useContext, type ReactNode } from "react";
import { ItemBoundary } from "../../components/ErrorBoundary.tsx";
import { nameNow, plural, took } from "../../utils/format.ts";
import { w } from "../../utils/words.ts";
import { PlanList as LogList } from "../../parts/parts.tsx";
import { BrowsingRow, browsingOf } from "../BrowsingRow.tsx";
import { condense, type Shown, type StepsNode } from "../condense.ts";
import { PlanList } from "../PlanList.tsx";
import { RunOf } from "../context/RunOf.tsx";
import { PlanSteps } from "../context/PlanSteps.tsx";
import type { ExpNode, FeedNode, PlanNode, PlanStep, QuestNode, StepState } from "../reducer.ts";
import { said } from "../said.tsx";
import { ActionLines } from "./ActionLines.tsx";
import { FileLine } from "./FileLine.tsx";
import { OwnRow, whoOf } from "./OwnRow.tsx";
import { ResultBox } from "./ResultBox.tsx";
import { Row } from "./Row.tsx";
import { filesOf, rowStateOf, unsent } from "./derive.ts";

type View = (node: FeedNode) => ReactNode;
// One item as `view` draws it, on its own (ItemBoundary) and drawn again only when it has changed.
// `view` has to be the same function from one draw to the next (Nodes.tsx), or this does nothing.
const Item = memo(function Item({ node, view }: { node: FeedNode; view: View }) {
  return <ItemBoundary>{view(node)}</ItemBoundary>;
});
type RowItem = QuestNode | StepsNode | PlanNode;
type Block = { rows: RowItem[] } | { node: FeedNode };
const isRow = (n: Shown): n is RowItem => n.kind === "quest" || n.kind === "steps" || n.kind === "plan";

// Under an approved plan the log reads as the plan: one block whose rows are the plan's steps in
// the plan's order, each numbered and titled as the plan wrote it, whether someone is on it yet or
// not. What the lead did and noted along the way (its own calls, "Step 4 is ready…") is one row at
// the top of that block, not a row and a line between every two steps. Whatever else came after
// the plan (what the lead said, an approval) follows the block.
type Seg = { plan: PlanNode; lead: FeedNode[]; quests: QuestNode[]; rest: Shown[] };
function segmentsOf(shown: Shown[]): { before: Shown[]; segs: Seg[] } {
  const before: Shown[] = [], segs: Seg[] = [];
  for (const n of shown) {
    const seg = segs.at(-1);
    if (n.kind === "plan") segs.push({ plan: n, lead: [], quests: [], rest: [] });
    else if (!seg) before.push(n);
    else if (n.kind === "quest") seg.quests.push(n);
    else if (n.kind === "steps") seg.lead.push(...n.nodes);
    else if (n.kind === "notice") seg.lead.push(n);
    else seg.rest.push(n);
  }
  return { before, segs };
}
// A plan's rows in the plan's order: the quests sent on its steps, and (for the plan that stands)
// the steps nobody has been sent on. A quest sent on no step comes after them, in the order sent.
type PlanRow = { n: number; quest: QuestNode } | { n: number; step: PlanStep; state: StepState };
function planRowsOf(seg: Seg, stands: boolean): PlanRow[] {
  const rows: PlanRow[] = [...seg.quests.map((quest) => ({ n: quest.step ?? Infinity, quest })), ...(stands ? unsent(seg.plan).map(({ step, state }) => ({ n: step.n, step, state })) : [])];
  return rows.map((r, i) => ({ r, i })).sort((x, y) => x.r.n - y.r.n || x.i - y.i).map(({ r }) => r);
}

// Rows that follow one another are one block of the log; a plan starts a block of its own, since it is that block's head.
function blocksOf(shown: Shown[]): Block[] {
  const out: Block[] = [];
  for (const n of shown) {
    const last = out.at(-1);
    if (!isRow(n)) out.push({ node: n });
    else if (last && "rows" in last && n.kind !== "plan") last.rows.push(n);
    else out.push({ rows: [n] });
  }
  return out;
}

// A stretch whose latest call is one of the browser's keeps the feed's own browsing row under it (BrowsingRow.tsx).
function browsingUnder(steps: StepsNode, running: boolean): ReactNode {
  const on = browsingOf(steps.nodes);
  return on && <BrowsingRow tab={on.tab} who={on.who} running={running} />;
}

// What an open step's row holds, each item on its own, for the row to set one under another
// (LogRow.tsx): a stretch of tool calls is the step's action lines (and the browsing row under them
// when it's on a page), a file is the line of the call that wrote it, and a message is the
// catalog's Message itself, so the row's rail runs down into its ring. Anything else is `view`'s.
export function stepItems(nodes: FeedNode[], live: boolean, view: View, run: ExpNode | null): ReactNode[] {
  const shown = condense(nodes);
  const newest = shown.at(-1);
  return shown.map((n) => {
    if (n.kind === "msg") return said(n);
    if (n.kind === "steps") return <ItemBoundary key={n.id}><ActionLines nodes={n.nodes} now={live && n === newest} view={view} />{browsingUnder(n, live && n === newest)}</ItemBoundary>;
    if (n.kind === "file" && run) return <ItemBoundary key={n.id}><FileLine file={n} /></ItemBoundary>;
    return <Item key={n.id} node={n} view={view} />;
  });
}

export function Log({ nodes, live, view }: { nodes: FeedNode[]; live?: boolean; view: View }) {
  const run = useContext(RunOf);
  const shown = condense(nodes);
  const newest = shown.at(-1);

  // A run's files are its Result box, so at the top of the run they aren't drawn again where they were written.
  const drawn = run ? shown.filter((n) => n.kind !== "file") : shown;

  const top = run?.nodes === nodes; // the top of a run, not the feed's own list of runs
  const plan = drawn.find((n): n is PlanNode => n.kind === "plan");
  const quests = drawn.filter((n) => n.kind === "quest").length;
  const files = top ? filesOf(nodes) : [];
  // The who column is as wide as the longest name in this log, whatever the pack calls them.
  const names = drawn.flatMap((n) => (n.kind === "quest" ? [n.who] : n.kind === "steps" ? [whoOf(n) ?? ""] : [])).map((who) => nameNow(who).length);
  const whoWidth = `${Math.max(0, ...names) + 1}ch`;
  const total = top && run?.end && quests > 0 && (
    <Row state="past" total time="total" seconds={run.end.seconds}
      what={`${quests} ${quests === 1 ? w("quest") : w("quests")}${files.length ? ` · ${files.length} ${plural(files.length, "file")} written` : ""}`} />
  );

  // The rows before any plan, or of a run that has none: in the order they came, a block for each stretch of them.
  const inOrder = (list: Shown[], head: boolean, foot?: ReactNode) => {
    const blocks = blocksOf(list);
    const lastRows = blocks.findLast((b) => "rows" in b);
    const firstRows = blocks.find((b) => "rows" in b);
    return blocks.map((b) => {
      if ("node" in b) return <Item key={b.node.id} node={b.node} view={view} />;
      return (
        <LogList key={`log-${b.rows[0].id}`} label={w("Log")} cap={w("Log")} whoWidth={whoWidth} head={head && b === firstRows}>
          {b.rows.map((r) => (r.kind === "plan" ? null
            : r.kind === "steps" ? <ItemBoundary key={r.id}><OwnRow steps={r} now={live && r === newest} view={view}>{browsingUnder(r, !!live && r === newest)}</OwnRow></ItemBoundary>
              : <Item key={r.id} node={r} view={view} />))}
          {b === lastRows && foot}
        </LogList>
      );
    });
  };

  if (!plan) return <>
    {inOrder(drawn, true, total)}
    {files.length > 0 && <ItemBoundary><ResultBox files={files} /></ItemBoundary>}
  </>;

  const { before, segs } = segmentsOf(drawn);
  return <>
    {inOrder(before, false)}
    {segs.map((seg) => {
      const stands = seg === segs.at(-1);
      const lead: StepsNode = { kind: "steps", id: `lead-${seg.plan.id}`, nodes: seg.lead };
      const leading = !!live && stands && !!newest && (newest.kind === "steps" || newest.kind === "notice");
      return (
        <Fragment key={`log-${seg.plan.id}`}>
          <PlanList plan={seg.plan} whoWidth={whoWidth}>
            <PlanSteps.Provider value={seg.plan}>
              {seg.lead.length > 0 && <ItemBoundary><OwnRow steps={lead} lead now={leading} view={view}>{browsingUnder(lead, leading)}</OwnRow></ItemBoundary>}
              {planRowsOf(seg, stands).map((r) => ("quest" in r
                ? <Item key={r.quest.id} node={r.quest} view={view} />
                : <Row key={`step-${r.step.n}`} state={rowStateOf(r.state)} time={String(r.step.n)} what={r.step.text}
                    says={r.state === "todo" ? (r.step.after?.length ? `after ${plural(r.step.after.length, "step")} ${r.step.after.join(", ")}` : "queued") : r.state === "stopped" ? "cut short" : r.state === "failed" && r.step.left ? "not finished" : undefined} />))}
            </PlanSteps.Provider>
            {stands && total}
          </PlanList>
          {seg.rest.map((n) => <Item key={n.id} node={n as FeedNode} view={view} />)}
        </Fragment>
      );
    })}
    {files.length > 0 && <ItemBoundary><ResultBox files={files} /></ItemBoundary>}
  </>;
}
