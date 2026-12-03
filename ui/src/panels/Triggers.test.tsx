// The triggers list: a Linear trigger's pill says what it watches, its own parts over the camp's filter.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Triggers } from "./Triggers.tsx";

afterEach(cleanup);

const trigger = (linear?: Record<string, string>) => ({ name: "agent-issues", kind: "linear", task: "Fix it.", enabled: true, created: "2026-12-01T00:00:00.000Z", seen: 0, ...(linear ? { linear } : {}) });
const S = (t: ReturnType<typeof trigger>, filter = { team: "", state: "", assignee: "anyone", label: "" }) =>
  ({ triggers: [t], links: [], linear: { connected: true, filter } }) as unknown as CampState;

test("a trigger that sets only a label keeps the camp's assignee, and says so", () => {
  render(<Triggers S={S(trigger({ label: "agent" }))} refresh={() => {}} />);
  screen.getByText("Linear: anyone's, in every team, not done, labelled “agent”");
  screen.getByText(/An issue starts work once, when it comes to match: a new one, or an older one that gets the label, state or assignee later\./);
});

test("a trigger with no filter of its own says it's the camp's", () => {
  render(<Triggers S={S(trigger(), { team: "eng", state: "", assignee: "me", label: "" })} refresh={() => {}} />);
  screen.getByText("Linear: assigned to me, in ENG, not done (your filter)");
});
