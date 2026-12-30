// One aligned row of the log: time, who, what, how it stands, how long it took, and a mark. It is
// the catalog's QuestRow; this says who went in the pack's name for them and in their colour (one
// of the seven by name, someone you added by their own colour class). A row that opens is a button
// that says whether it's open; one that can't (a step nobody has been sent on, the run's total) is
// plain.

import type { ReactNode } from "react";
import { QuestRow, type Crew } from "../../parts/parts.tsx";
import { cClass, crewId, nameNow } from "../../utils/format.ts";
import type { RowState } from "./derive.ts";

export type RowProps = {
  state: RowState;
  time?: string;        // as it's shown: "9:54 PM", or the step's number under a plan
  who?: string;
  what: ReactNode;
  tags?: ReactNode;     // the chips after the words: which step, a helper, where it works
  says?: string;        // how it stands, in words. Done is said for screen readers only: the tick shows it.
  seconds?: number;
  open?: boolean;
  onToggle?: () => void;
  title?: string;
  id?: string;
  total?: boolean;      // the run's total, at the foot
  aside?: ReactNode;    // a control of the row's own beside it, outside the button (a failed step's retry)
  brief?: ReactNode;    // what it was sent with, at the top of the open row
  procs?: ReactNode;    // its background processes, in the open row
  under?: ReactNode;    // the lines under the row, open or not: what it's doing now, the page it's on
  children?: ReactNode; // what the open row shows
};

export function Row({ who, what, ...row }: RowProps) {
  const crew = crewId(who) as Crew | undefined;
  return <QuestRow {...row} what={<span className="lg-what">{what}</span>} who={who ? nameNow(who) : ""} crew={crew} crewClass={crew ? undefined : cClass(who) || undefined} />;
}
