// The label beside Send: which folders the next request uses, and where it works in each.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RepoInfo } from "../types/camp.ts";
import { outsideChoice } from "../utils/workIn.ts";
import { WorkIn } from "./WorkIn.tsx";

afterEach(cleanup);

test("the label beside Send says when a folder isn't being used", () => {
  const r = { link: "web", access: "write", branch: "main", worktrees: [], branches: ["main"] } as RepoInfo;
  const { rerender } = render(<WorkIn repos={[r]} choice={{ web: "none" }} setChoice={() => {}} followUp={false} open={false} onOpen={() => {}} />);
  const label = screen.getByRole("button", { name: "Where to work in web: not used" });
  expect(label.className).toContain("left-out");
  expect(label.title).toMatch(/leaves links\/web out: the crew is given nothing from it/);
  rerender(<WorkIn repos={[r]} choice={{}} setChoice={() => {}} followUp open={false} onOpen={() => {}} without={["web"]} />);
  expect(screen.getByRole("button", { name: "Where to work in web: not used" }).title).toMatch(/This conversation is without links\/web: the crew sees nothing of it here\. Click to bring it in\./);
  rerender(<WorkIn repos={[r]} choice={{}} setChoice={() => {}} followUp={false} open={false} onOpen={() => {}} />);
  expect(screen.getByRole("button", { name: "Where to work in web: main" }).className).not.toContain("left-out");
});

test("the label says when a folder that isn't a repository is left out, and a project with no repository still has a way into the panel", () => {
  const onOpen = vi.fn();
  const { rerender } = render(<WorkIn repos={[]} plain={["notes", "specs"]} choice={{}} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} />);
  fireEvent.click(screen.getByRole("button", { name: "Which of this project's folders to use" }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  rerender(<WorkIn repos={[]} plain={["notes", "specs"]} choice={{ notes: "none" }} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} />);
  expect(screen.getByRole("button", { name: "Folder notes: not used" }).className).toContain("left-out");
  expect(screen.queryByRole("button", { name: "Folder specs: not used" })).toBeNull();
  rerender(<WorkIn repos={[]} plain={["notes"]} choice={{}} setChoice={() => {}} followUp open={false} onOpen={onOpen} without={["notes"]} />);
  expect(screen.getByRole("button", { name: "Folder notes: not used" }).title).toMatch(/This conversation is without links\/notes/);
  // No project, no repository: nothing to show.
  rerender(<WorkIn repos={[]} choice={{}} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} />);
  expect(screen.queryByRole("button")).toBeNull();
});

test("outside a project the label is 'No folder' until one is picked, then only the folders in use", () => {
  const web = { link: "web", access: "write", branch: "main", worktrees: [], branches: ["main"] } as RepoInfo;
  const api = { link: "api", access: "write", branch: "dev", worktrees: [], branches: ["dev"] } as RepoInfo;
  const onOpen = vi.fn();
  const at = (choice: Record<string, string>, more: Partial<Parameters<typeof WorkIn>[0]> = {}) =>
    <WorkIn repos={[web, api]} plain={["notes"]} choice={choice} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} optIn {...more} />;
  const labels = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
  const { rerender } = render(at(outsideChoice({}, ["web", "api", "notes"], [])));
  expect(labels()).toEqual(["Which folders to use: none"]);
  expect(screen.getByRole("button").textContent).toBe("No folder");
  expect(screen.getByRole("button").title).toMatch(/Outside a project the crew is given no linked folder unless you pick one/);
  fireEvent.click(screen.getByRole("button"));
  expect(onOpen).toHaveBeenCalledTimes(1);
  // One picked: it alone is shown, with its branch. A folder that isn't a repository shows by name.
  rerender(at(outsideChoice({ web: "use" }, ["web", "api", "notes"], [])));
  expect(labels()).toEqual(["Where to work in web: main"]);
  rerender(at(outsideChoice({ api: "new:fix-it", notes: "use" }, ["web", "api", "notes"], [])));
  expect(labels()).toEqual(["Folder notes: used", "Where to work in api: fix-it"]);
  // Attached to the message instead: the same.
  rerender(at(outsideChoice({}, ["web", "api", "notes"], ["api"])));
  expect(labels()).toEqual(["Where to work in api: dev"]);
  // A reply: what its conversation has, and nothing else. With nothing, it says so.
  rerender(at({}, { followUp: true, without: ["web", "notes"], working: { api: "camp/fix" } }));
  expect(labels()).toEqual(["Where to work in api: camp/fix"]);
  rerender(at({}, { followUp: true, without: ["web", "api", "notes"] }));
  expect(labels()).toEqual(["Which folders to use: none"]);
  expect(screen.getByRole("button").title).toMatch(/This conversation has no linked folder\. Click to bring one in\./);
});

test("three labels or more fold into one count, which says how many are in use", () => {
  const repo = (link: string, branch: string) => ({ link, access: "write", branch, worktrees: [{ path: `/wt/${link}`, branch: "MP-810" }], branches: [branch] }) as RepoInfo;
  const repos = [repo("web", "main"), repo("api", "dev"), repo("app", "main")];
  const onOpen = vi.fn();
  const at = (choice: Record<string, string>) => <WorkIn repos={repos} plain={["notes"]} choice={choice} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} />;
  const { rerender } = render(at({}));
  const count = () => screen.getByRole("button");
  expect(count().getAttribute("aria-label")).toBe("Folders the next request works in: 4");
  expect(count().textContent).toBe("4");
  expect(count().title).toBe("web: main\napi: dev\napp: main\nnotes\nClick to change.");
  expect(count().className).not.toContain("changed");
  fireEvent.click(count());
  expect(onOpen).toHaveBeenCalledTimes(1);
  // One left out, one in a worktree: the count says so, and is underlined like a label that isn't the linked checkout.
  rerender(at({ api: "none", web: "/wt/web" }));
  expect(count().textContent).toBe("3of 4");
  expect(count().title).toMatch(/^web: MP-810\napi: not used\n/);
  expect(count().className).toContain("changed");
  // Two repositories keep their own labels.
  cleanup();
  render(<WorkIn repos={repos.slice(0, 2)} choice={{}} setChoice={() => {}} followUp={false} open={false} onOpen={onOpen} />);
  expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Where to work in web: main", "Where to work in api: dev"]);
});
