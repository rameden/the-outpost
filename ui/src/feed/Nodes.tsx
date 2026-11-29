// What a run or a quest holds, drawn item by item: the crew's messages and tool calls, the quests
// sent out, the plan, approvals, files and notices. A run and a quest draw their own items with
// Nodes, so the tree goes as deep as the quests do.

import { memo, useContext, useState } from "react";
import { ItemBoundary } from "../components/ErrorBoundary.tsx";
import { autoName, cClass, cx, emojiNow, nameNow, plural, shortModel, shown } from "../utils/format.ts";
import { Markdown } from "../components/Markdown.tsx";
import { AskCard } from "./AskCard.tsx";
import { FileCard } from "./FileCard.tsx";
import { Detail } from "./context/Detail.tsx";
import { condense, summarize, type StepsNode } from "./condense.ts";
import type { FeedNode } from "./reducer.ts";
import { ExpeditionCard } from "./ExpeditionCard.tsx";
import { QuestCard } from "./QuestCard.tsx";
import { PlanList } from "./PlanList.tsx";

export type OnReply = (expId: string, task: string) => void;

// Each item is drawn on its own: one that can't be (a reply the page fails to lay out) leaves a
// line saying so, and everything around it stays.
// Condensed (the default) folds the behind-the-scenes lines into one per stretch (condense.ts);
// detailed shows every one (context/Detail.tsx). live: the run or quest these are in is still
// going, so the newest stretch says what it's doing right now.
export const Nodes = ({ nodes, onReply, live }: { nodes: FeedNode[]; onReply: OnReply; live?: boolean }) => {
  const detail = useContext(Detail);
  if (detail === "detailed") return <>{nodes.map((n) => <ItemBoundary key={n.id}><NodeView node={n} onReply={onReply} /></ItemBoundary>)}</>;
  const shown = condense(nodes);
  return <>{shown.map((n, i) => (
    <ItemBoundary key={n.id}>
      {n.kind === "steps" ? <Steps steps={n} onReply={onReply} now={live && i === shown.length - 1} /> : <NodeView node={n} onReply={onReply} />}
    </ItemBoundary>
  ))}</>;
};

// A stretch of behind-the-scenes work as one line, which opens to every call in it.
const Steps = memo(function Steps({ steps, onReply, now }: { steps: StepsNode; onReply: OnReply; now?: boolean }) {
  const [open, setOpen] = useState(false);
  const sum = summarize(steps.nodes);
  const n = steps.nodes.length;
  return (
    <div className={cx("steps", open && "open", now && "now")}>
      <button type="button" className="steps-head" aria-expanded={open} title={open ? "Hide these steps" : "Show every step"} onClick={() => setOpen((o) => !o)}>
        <span className="steps-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className="steps-text">{sum.text}</span>
        {sum.allowed > 0 && <span className="steps-tag">{sum.allowed} approved</span>}
        {sum.declined > 0 && <span className="steps-tag bad">{sum.declined} declined</span>}
        <span className="steps-count">{n} {plural(n, "step")}{sum.who.length > 1 ? ` · ${sum.who.map(nameNow).join(", ")}` : ""}</span>
        {now && !open && sum.last && <code className="steps-last" title={sum.last}>{sum.last}</code>}
      </button>
      {open && <div className="steps-body">{steps.nodes.map((x) => <ItemBoundary key={x.id}><NodeView node={x} onReply={onReply} /></ItemBoundary>)}</div>}
    </div>
  );
});

const NodeView = memo(function NodeView({ node, onReply }: { node: FeedNode; onReply: OnReply }) {
  switch (node.kind) {
    case "exp": return <ExpeditionCard exp={node} onReply={onReply} />;
    case "quest": return <QuestCard quest={node} onReply={onReply} />;
    case "ask": return <AskCard ask={node} />;
    case "plan": return <PlanList plan={node} />;
    case "msg":
      return (
        <div className={cx("msg", cClass(node.who))}>
          <div className="avatar" aria-hidden="true">{emojiNow(node.who, node.emoji)}</div>
          <div style={{ minWidth: 0 }}>
            <div className="msg-who">{nameNow(node.who)}</div>
            {/* Text arriving as it's written is shown plain, then formatted once it's whole. */}
            {node.streaming ? <div className="md streaming">{node.text}</div> : <Markdown text={node.text} />}
          </div>
        </div>
      );
    case "tool": return <div className={cx("tool", cClass(node.who))}><b>{node.tool}</b><code title={node.input}>{node.input}</code></div>;
    case "file": return <FileCard file={node} />;
    case "notice": return <div className="notice">{shown(node.kept ?? node.text)}</div>;
    case "route": return (
      <div className="notice route" title={`${autoName(node.choice)}: ${node.reason}`}>
        🧭 {nameNow(node.who)} {node.switched ? "switched to" : "is on"} <b>{shortModel(node.model)}{node.effort ? ` · ${node.effort}` : ""}</b> ({autoName(node.choice)}). {node.reason}
      </div>
    );
    case "sys": return <div className="sys">{shown(node.text)}</div>;
    case "steer": return <div className="steer-msg"><small>You, while it was working</small>{node.text}</div>;
  }
});
