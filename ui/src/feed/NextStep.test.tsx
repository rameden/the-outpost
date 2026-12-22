// @vitest-environment jsdom
// The strip under a conversation's title, when git gives no answer about its worktree: it says it
// couldn't find out, never that nothing has changed, and doesn't offer to remove what it can't see.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextStep, WorkStrip } from "./NextStep.tsx";
import { api } from "../services/api.service.ts";

vi.mock("../services/api.service.ts", async (orig) => ({ ...(await orig<typeof import("../services/api.service.ts")>()), api: vi.fn() }));
const asked = vi.mocked(api);
const read = (over = {}) => ({ branch: "outpost/x", changed: 0, commits: 0, exists: true, ahead: 0, ...over });
const ws = { link: "app", path: "/w/app", branch: "outpost/x", created: true };
const common = { running: false, status: "done", title: "A title" };

beforeEach(() => { asked.mockReset(); });
afterEach(cleanup);

test("a look that fails says it couldn't find out, and Look again asks once more", async () => {
  asked.mockRejectedValueOnce(new Error("git status had no answer in 60 s")).mockResolvedValue(read() as never);
  render(<NextStep ws={ws} {...common} />);
  expect(screen.queryByText("Nothing has changed here yet.")).toBeNull(); // not looked at yet
  await screen.findByText("Couldn't find out what has changed here.");
  expect(screen.queryByText("Nothing has changed here yet.")).toBeNull();
  expect(screen.queryByText(/Remove the worktree/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Look again" }));
  await screen.findByText("Nothing has changed here yet.");
  expect(screen.queryByRole("button", { name: "Look again" })).toBeNull();
});

test("a merged pull request's worktree isn't offered for removal while what's in it isn't known", async () => {
  asked.mockRejectedValue(new Error("no answer"));
  const pr = { path: ws.path, number: 7, url: "https://example.test/7", branch: "outpost/x", state: "MERGED", failing: 0, comments: 0, pending: 0 } as never;
  render(<NextStep ws={ws} pr={pr} {...common} />);
  await screen.findByText("Pull request #7 was merged. Couldn't find out what has changed here.");
  expect(screen.queryByText(/Remove the worktree/)).toBeNull();
});

test("of several worktrees, the one that couldn't be read comes before those with nothing in them", async () => {
  asked.mockImplementation((async (path: string) => { if (path.includes("link=lib")) throw new Error("no answer"); return read(); }) as never);
  render(<WorkStrip worktrees={[ws, { ...ws, link: "lib", path: "/w/lib" }]} prs={[]} {...common} onShowRepos={() => {}} />);
  await waitFor(() => expect(screen.getByText("Couldn't find out what has changed here.")).toBeTruthy());
});

const open7 = (over = {}) => ({ conversation: "c1", link: "app", path: ws.path, branch: "outpost/x", number: 7, url: "https://example.test/7", title: "T", state: "OPEN", failing: 0, pending: 0, comments: 1, review: null, conflicts: false, checked: "", attention: true, ...over }) as never;

test("an open pull request keeps its strip when its worktree is gone; one that has ended doesn't", async () => {
  asked.mockResolvedValue(read({ exists: false, branch: "" }) as never);
  const { rerender, container } = render(<NextStep ws={ws} pr={open7()} {...common} />);
  await screen.findByText("Pull request #7: 1 comment.");
  await waitFor(() => expect(asked).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Bring in feedback" })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("button", { name: "More" })).toBeNull()); // no folder to remove, commit or push from
  rerender(<NextStep ws={ws} pr={open7({ state: "CLOSED" })} {...common} />);
  await waitFor(() => expect(container.innerHTML).toBe(""));
});

test("a pull request the conversation has moved on from has a line of its own while there's something new on it", async () => {
  asked.mockImplementation((async (path: string) => read({ exists: !path.includes("x%237") })) as never);
  const past = { path: "/w/x#7" }, strip = (pr: never) => <WorkStrip conversation="c1" worktrees={[ws]} prs={[pr]} {...common} onShowRepos={() => {}} />;
  const { rerender } = render(strip(open7(past)));
  await screen.findByText("Pull request #7: 1 comment.");
  expect(screen.getByRole("button", { name: "Bring in feedback" })).toBeTruthy();
  await screen.findByText("Nothing has changed here yet."); // the worktree it's in now, as ever
  rerender(strip(open7({ ...past, attention: false })));
  expect(screen.queryByText(/Pull request #7/)).toBeNull();
  rerender(strip(open7({ ...past, conversation: "another" })));
  expect(screen.queryByText(/Pull request #7/)).toBeNull();
});
