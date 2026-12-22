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

test("a trigger that has had to forget its oldest issues says from when", () => {
  render(<Triggers S={S({ ...trigger({ label: "agent" }), floor: "2026-01-01T00:04:00.000Z" } as ReturnType<typeof trigger>)} refresh={() => {}} />);
  screen.getByText(/one made before .* no longer starts work if it comes to match later\./);
});

test("an item that couldn't be started says so, apart from a check that failed, and what was given up on stays until cleared", () => {
  const t = { ...trigger(), kind: "jira", startError: "Couldn't start APP-1 (try 1 of 3): the queue is full",
    gaveUp: [{ id: "APP-2", title: "Login broken", url: "https://x.atlassian.net/browse/APP-2", at: "2026-12-16T09:00:00.000Z", why: "no worktree could be made" }] };
  render(<Triggers S={S(t as ReturnType<typeof trigger>)} refresh={() => {}} />);
  screen.getByText("Couldn't start APP-1 (try 1 of 3): the queue is full");
  screen.getByText("Couldn't be started, and no longer tried:");
  expect(screen.getByRole("link", { name: "APP-2" }).getAttribute("href")).toBe("https://x.atlassian.net/browse/APP-2");
  screen.getByText(/\(Login broken\), .*: no worktree could be made/);
  screen.getByRole("button", { name: "Clear" });
  expect(screen.queryByText(/Last check failed/)).toBeNull();
});

test("what came from outside the repository is listed on the trigger, with who wrote it, until cleared", () => {
  const t = { ...trigger(), kind: "github-pr", outside: [{ id: "#7~abc", on: "#7", what: "comment", who: "mallory", url: "https://github.com/acme/web/pull/7", at: "2026-12-16T09:00:00.000Z" }, { id: "#8~def", on: "#8", what: "comment", who: "trent", url: "https://github.com/acme/web/pull/8", at: "2026-12-16T09:00:00.000Z", n: 12 }] };
  render(<Triggers S={S(t as unknown as ReturnType<typeof trigger>)} refresh={() => {}} />);
  screen.getByText(/From outside the repository, so not acted on:/);
  expect(screen.getByRole("link", { name: /#7/ }).getAttribute("href")).toBe("https://github.com/acme/web/pull/7");
  screen.getByText(/mallory/);
  screen.getByRole("link", { name: "12 comments on #8" });
  screen.getByText(/, the latest by trent/);
  screen.getByRole("button", { name: "Clear" });
});

test("a ticket a trigger left alone is listed with why, and says where to add whoever wrote it", () => {
  const t = { ...trigger(), kind: "jira", outside: [
    { id: "APP-2", on: "APP-2", what: "ticket", who: "Dana Smith", whoId: "dana-9", why: "Dana Smith created it", url: "https://x.atlassian.net/browse/APP-2", at: "2026-12-16T09:00:00.000Z" },
    { id: "APP-3", on: "APP-3", what: "ticket", who: "", why: "it came to match with no change on record, so Jira doesn't say who made it match", url: "https://x.atlassian.net/browse/APP-3", at: "2026-12-16T09:05:00.000Z" }] };
  render(<Triggers S={S(t as ReturnType<typeof trigger>)} refresh={() => {}} />);
  screen.getByText("Left alone, since only what you and the people you've listed for Jira wrote starts work:");
  expect(screen.getByRole("link", { name: "APP-2" }).getAttribute("href")).toBe("https://x.atlassian.net/browse/APP-2");
  screen.getByText(/: Dana Smith created it, /);
  screen.getByText(/: it came to match with no change on record, so Jira doesn't say who made it match, /);
  screen.getByText(/Ask for one yourself if you want the work\. To have someone's count from now on, add them under Connectors → Jira → Whose tickets count\./);
  screen.getByRole("button", { name: "Clear" });
  expect(screen.queryByText(/From outside the repository/)).toBeNull();
});
