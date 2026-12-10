// A plan that's waiting for your answer, as numbered rows in its box: the number, the step, and
// under it whatever the plan wrote beneath that step. The box, its buttons and what they do are
// the approval card's own (AskCard.tsx). A plan with nothing numbered in it is shown as written.

import { planRows } from "./derive.ts";

export function PlanRows({ body }: { body: string }) {
  const plan = planRows(body);
  if (!plan) return <div className="ask-body">{body}</div>;
  return (
    <div className="lg-plan">
      {plan.before && <p className="lg-plan-note">{plan.before}</p>}
      <ol>
        {plan.rows.map((r, i) => (
          <li key={i} className="lg-plan-row">
            <span className="lg-plan-n" aria-hidden="true">{r.n}</span>
            <span className="lg-plan-text">{r.text}{r.more.length > 0 && <span className="lg-plan-more">{r.more.join("\n")}</span>}</span>
          </li>
        ))}
      </ol>
      {plan.after && <p className="lg-plan-note">{plan.after}</p>}
    </div>
  );
}
