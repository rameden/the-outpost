import { useState } from "react";
import type { PlanIssue, PlanSelection } from "../../../src/shared/chatgpt-plan.ts";
import { messages } from "../services/chatgpt-plan.service.ts";
import { Confirm } from "../components/Confirm.tsx";

export function ManageUsage() {
  return <a className="plan-link" href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage usage</a>;
}

// The picker and the feed must supply the actual selection, never infer billing from a slug.
export function ChatGPTPlanLabel({ enabled, selection }: { enabled: boolean; selection?: PlanSelection }) {
  return enabled && selection?.provider === "chatgpt_plan" ? <span className="pill done">Using ChatGPT plan</span> : null;
}

interface PauseProps {
  enabled: boolean;
  selection: PlanSelection;
  issue: PlanIssue;
  resume: () => Promise<void>;
  // Supply only for a safe checkpoint and a configured Claude Code subscription.
  claudeCode?: { context: string; transfer: () => Promise<void> };
}
export function ChatGPTPlanPaused({ enabled, selection, issue, resume, claudeCode }: PauseProps) {
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<"ready" | "busy" | "failed" | "done">("ready");
  if (!enabled || selection.provider !== "chatgpt_plan") return null;
  const busy = state === "busy" || state === "done";
  const proceed = async (work: () => Promise<void>) => {
    setConfirm(""); setState("busy");
    try { await work(); setState("done"); } catch { setState("failed"); }
  };
  const context = claudeCode?.context.trim();
  return <section className="prov plan-card" aria-label="Paused run">
    <div className="prov-head"><h4>Run paused</h4><ChatGPTPlanLabel enabled={enabled} selection={selection} /></div>
    <p>{messages[issue]} Resume keeps this run on the same ChatGPT account and model.</p>
    <div className="set-actions">
      <button className="btn small primary" type="button" disabled={busy} onClick={() => void proceed(resume)}>Resume</button>
      {context ? <button className="btn small" type="button" disabled={busy} onClick={() => setConfirm(context)}>Continue with Claude Code</button> : null}
      <ManageUsage />
    </div>
    {state === "failed" ? <div role="alert">Could not continue. Check the run before retrying.</div> : null}
    {claudeCode && context && confirm === context ? <Confirm title="Send context to Claude Code?" action="Confirm transfer"
      onCancel={() => setConfirm("")} onConfirm={() => void proceed(claudeCode.transfer)}>
      This continues from the saved checkpoint using your Claude Code subscription. Claude Code will receive: {context}
    </Confirm> : null}
  </section>;
}
