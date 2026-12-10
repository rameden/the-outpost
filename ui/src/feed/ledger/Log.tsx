// The Ledger look's form of a run's (or a quest's) items: the same items Nodes.tsx draws, read
// as a log. Quests and the lead's own stretches of tool calls are aligned rows, gathered under
// one head; an approved plan is that head ("plan · 1 of 3 done"), and its steps nobody has been
// sent on yet are rows at the foot, with the run's total once it's over. The files a run wrote
// are one Result box under everything. Inside an open step, a stretch of tool calls is the
// step's action lines, and one that's on a page in the browser keeps the feed's browsing row
// under it. Whatever has no form of its own here (messages, approvals, notices, a
// run in the feed's own list…) is handed back to `view`, which draws it as the feed does today.

import { useContext, type CSSProperties, type ReactNode } from "react";
import { ItemBoundary } from "../../components/ErrorBoundary.tsx";
import { nameNow, plural, took } from "../../utils/format.ts";
import { w } from "../../utils/words.ts";
import { BrowsingRow, browsingOf } from "../BrowsingRow.tsx";
import { condense, type Shown, type StepsNode } from "../condense.ts";
import { RunOf } from "../context/RunOf.tsx";
import type { FeedNode, PlanNode, QuestNode } from "../reducer.ts";
import { ActionLines } from "./ActionLines.tsx";
import { FileLine } from "./FileLine.tsx";
import { InStep } from "./InStep.tsx";
import { LogHead } from "./LogHead.tsx";
import { OwnRow, whoOf } from "./OwnRow.tsx";
import { ResultBox } from "./ResultBox.tsx";
import { Row } from "./Row.tsx";
import { filesOf, rowStateOf, unsent } from "./derive.ts";

type View = (node: FeedNode) => ReactNode;
type RowItem = QuestNode | StepsNode | PlanNode;
type Block = { rows: RowItem[] } | { node: FeedNode };
const isRow = (n: Shown): n is RowItem => n.kind === "quest" || n.kind === "steps" || n.kind === "plan";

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

const SAYS_UNSENT = { queued: "queued", stopped: "cut short" } as const;

export function Log({ nodes, live, view }: { nodes: FeedNode[]; live?: boolean; view: View }) {
  const run = useContext(RunOf);
  const inStep = useContext(InStep);
  const shown = condense(nodes);
  const newest = shown.at(-1);
  // Inside a step, a file is the line of the call that wrote it.
  if (inStep) return <>{shown.map((n) => (
    <ItemBoundary key={n.id}>
      {n.kind === "steps" ? <><ActionLines nodes={n.nodes} now={live && n === newest} view={view} />{browsingUnder(n, !!live && n === newest)}</>
        : n.kind === "file" && run ? <FileLine file={n} /> : view(n)}
    </ItemBoundary>
  ))}</>;

  // A run's files are its Result box, so at the top of the run they aren't drawn again where they were written.
  const drawn = run ? shown.filter((n) => n.kind !== "file") : shown;

  const top = run?.nodes === nodes; // the top of a run, not the feed's own list of runs
  const blocks = blocksOf(drawn);
  const plan = drawn.find((n): n is PlanNode => n.kind === "plan");
  const lastRows = blocks.findLast((b) => "rows" in b);
  const firstRows = blocks.find((b) => "rows" in b);
  const quests = drawn.filter((n) => n.kind === "quest").length;
  const files = top ? filesOf(nodes) : [];
  // The who column is as wide as the longest name in this log, whatever the pack calls them.
  const names = drawn.flatMap((n) => (n.kind === "quest" ? [n.who] : n.kind === "steps" ? [whoOf(n) ?? ""] : [])).map((who) => nameNow(who).length);
  const whoWidth = { "--lg-who": `${Math.max(0, ...names) + 1}ch` } as CSSProperties;
  const waiting = plan ? unsent(plan) : [];
  let turn = 0; // which of the steps still to come this is: the first is "next", the rest "then"

  return <>
    {blocks.map((b) => {
      if ("node" in b) return <ItemBoundary key={b.node.id}>{view(b.node)}</ItemBoundary>;
      const head = b.rows[0].kind === "plan" ? b.rows[0] : null;
      return (
        <div key={`log-${b.rows[0].id}`} className="lg" role="group" aria-label={w("Log")} style={whoWidth}>
          {head ? <ItemBoundary>{view(head)}</ItemBoundary> : b === firstRows && !plan ? <LogHead /> : null}
          {b.rows.map((r) => (r.kind === "plan" ? null : (
            <ItemBoundary key={r.id}>{r.kind === "steps" ? <OwnRow steps={r} now={live && r === newest} view={view}>{browsingUnder(r, !!live && r === newest)}</OwnRow> : view(r)}</ItemBoundary>
          )))}
          {b === lastRows && waiting.map(({ step, state }) => (
            <Row key={`step-${step.n}`} state={rowStateOf(state)} time={state === "todo" ? (turn++ === 0 ? "next" : "then") : undefined}
              what={<>{step.text}<span className="quest-step" title={`Step ${step.n} of the plan`}>Step {step.n}</span></>}
              says={state === "todo" ? SAYS_UNSENT.queued : state === "stopped" ? SAYS_UNSENT.stopped : undefined} />
          ))}
          {b === lastRows && top && run?.end && quests > 0 && (
            <Row state="past" className="total" time="total" seconds={run.end.seconds}
              what={`${quests} ${quests === 1 ? w("quest") : w("quests")}${files.length ? ` · ${files.length} ${plural(files.length, "file")} written` : ""}`} />
          )}
        </div>
      );
    })}
    {files.length > 0 && <ItemBoundary><ResultBox files={files} view={view} /></ItemBoundary>}
  </>;
}
