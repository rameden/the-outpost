// The "where to work" panel: a card for each folder, with a switch for whether it's used and, for a
// git repository, where in it the crew works. Your checkout's branch is switched from behind its
// name, and worktrees are found or made from behind theirs; and what git says when it refuses is shown, not swallowed.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { RepoInfo } from "../types/camp.ts";
import { chosenWorkspaces, leftOut, outOnReply, outsideChoice, replyPick, usedIn, workingOn } from "../utils/workIn.ts";
import { WorkIn } from "./WorkIn.tsx";
import { BranchPicker, WorkOptions } from "./WorkOptions.tsx";

beforeAll(() => BranchPicker.preload()); // fetched as the panel opens: here it's in hand before a branch's name is pressed
afterEach(cleanup);
const wt = (branch: string) => ({ path: `/w/web-quests/${branch.replace("/", "-")}`, branch });
const repo = { link: "web", branch: "main", access: "write", worktrees: [wt("camp/fix-nav")], branches: ["main", "mp-544", "camp/fix-nav", "release", "mp-601"] } as unknown as RepoInfo;

// The panel, read as text: each card's name and switch, then its rows (the chosen one ticked), or the line it shows instead.
function panel() {
  return [...document.querySelectorAll(".pc-workcard")].map((c) => {
    const sw = c.querySelector<HTMLInputElement>('[role="switch"]');
    const rows = [...c.querySelectorAll('[role="radiogroup"] > div > [role="radio"], .work-fixed, .pc-workcard__note')].map((r) =>
      r.matches(".work-fixed") ? [...r.children].map((e) => e.textContent).join(" ")
        : r.matches(".pc-workcard__note") ? r.textContent
        : r.textContent!.trim() + (r.getAttribute("aria-checked") === "true" ? " ✓" : ""));
    return [`${c.getAttribute("aria-label")}${sw ? (sw.checked ? " (on)" : " (off)") : ""}`, ...rows].join(" | ");
  });
}
const switchOf = (link: string) => screen.getByRole("switch", { name: `Use ${link}` });

function show(onBranch = vi.fn(async () => {}), r: RepoInfo = repo, locked = false) {
  const onPick = vi.fn();
  render(<WorkOptions repos={[r]} choice={{}} locked={locked} onPick={onPick} onBranch={onBranch} />);
  fireEvent.click(screen.getByRole("button", { name: `Switch the branch of your checkout of web (now ${r.branch})` }));
  const box = screen.getByLabelText("Switch or create a branch in web") as HTMLInputElement;
  return { onBranch, onPick, box };
}
const branches = () => within(screen.getByRole("menu", { name: "Branches of web" })).getAllByRole("menuitem").map((b) => b.textContent);

test("your checkout's branch is switched from behind its name, out of the way until you open it", () => {
  render(<WorkOptions repos={[repo]} choice={{}} locked={false} onPick={() => {}} onBranch={async () => {}} />);
  expect(panel()).toEqual(["web | Branch ✓ | Worktree"]);
  expect(screen.queryByLabelText("Switch or create a branch in web")).toBeNull();
  const name = screen.getByRole("button", { name: "Switch the branch of your checkout of web (now main)" });
  fireEvent.click(name);
  expect(name.getAttribute("aria-expanded")).toBe("true");
  const box = screen.getByLabelText("Switch or create a branch in web");
  expect(document.activeElement).toBe(box);
  expect(branches()).toEqual(["mp-544", "release", "mp-601"]); // not the one you're on, nor one that's in a worktree
  expect(screen.getByText(/Switches your own checkout now/)).toBeTruthy();
  fireEvent.keyDown(box, { key: "Escape" });
  expect(screen.queryByLabelText("Switch or create a branch in web")).toBeNull();
});

test("typing in the branch box narrows the branches, and offers to make one that isn't there", () => {
  const { box } = show();
  fireEvent.change(box, { target: { value: "mp" } });
  expect(branches()).toEqual(["Create mpA new branch from main", "mp-544", "mp-601"]);
  fireEvent.change(box, { target: { value: "mp-544" } });
  expect(branches()).toEqual(["mp-544"]); // it exists: nothing to create
});

test("pick a branch to switch to it; a name that isn't there makes the branch", async () => {
  const { onBranch, box } = show();
  fireEvent.click(screen.getByRole("menuitem", { name: "mp-544" }));
  expect(onBranch).toHaveBeenLastCalledWith("web", "mp-544", false);
  expect((await screen.findByRole("status")).textContent).toBe("Switched to mp-544.");

  fireEvent.change(box, { target: { value: "  mp-777-new  " } });
  fireEvent.click(screen.getByRole("menuitem", { name: /^Create mp-777-new/ }));
  expect(onBranch).toHaveBeenLastCalledWith("web", "mp-777-new", true);
  await waitFor(() => expect(box.value).toBe(""));
  expect(screen.getByRole("status").textContent).toBe("Made mp-777-new and switched to it.");
});

test("Enter does what you typed: that branch if there is one, a new one if there isn't", async () => {
  const { onBranch, box } = show();
  fireEvent.change(box, { target: { value: "release" } });
  fireEvent.submit(box.closest("form")!);
  expect(onBranch).toHaveBeenLastCalledWith("web", "release", false);
  await waitFor(() => expect(box.disabled).toBe(false)); // it's busy until git has answered
  fireEvent.change(box, { target: { value: "mp" } }); // part of two names, the whole of none: it's a new branch
  fireEvent.submit(box.closest("form")!);
  expect(onBranch).toHaveBeenLastCalledWith("web", "mp", true);
  await waitFor(() => expect(box.disabled).toBe(false));
  const calls = onBranch.mock.calls.length;
  fireEvent.change(box, { target: { value: "camp/fix-nav" } }); // checked out in a worktree: can't be here too
  fireEvent.submit(box.closest("form")!);
  fireEvent.change(box, { target: { value: "main" } });         // where you already are
  fireEvent.submit(box.closest("form")!);
  expect(onBranch.mock.calls.length).toBe(calls);
  expect(screen.getByText("You're on that branch.")).toBeTruthy();
});

test("when git refuses, it says why, and what you typed stays", async () => {
  const { box } = show(vi.fn(async () => { throw new Error("Your local changes to the following files would be overwritten by checkout: src/app.ts"); }));
  fireEvent.change(box, { target: { value: "rel" } });
  fireEvent.click(screen.getByRole("menuitem", { name: "release" }));
  expect((await screen.findByRole("alert")).textContent).toContain("would be overwritten by checkout: src/app.ts");
  expect(box.value).toBe("rel");
});

const picks = () => within(screen.getByRole("menu", { name: "Worktrees of web" })).getAllByRole("menuitemradio").map((b) => b.textContent + (b.getAttribute("aria-checked") === "true" ? " ✓" : ""));

test("worktrees are picked from behind the name beside \"Worktree\", like branches: found by typing, the chosen one first", () => {
  const many = { ...repo, worktrees: ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((n) => wt(`guild/q10${n}`)) } as unknown as RepoInfo;
  const onPick = vi.fn();
  render(<WorkOptions repos={[many]} choice={{ web: "/w/web-quests/guild-q10e" }} locked={false} onPick={onPick} onBranch={async () => {}} />);
  expect(panel()).toEqual(["web | Branch | Worktree ✓"]);
  expect(screen.queryByRole("menu", { name: "Worktrees of web" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pick or make a worktree of web (now guild/q10e)" }));
  expect(picks()).toEqual(["New worktreeA new branch from main, named for the request", "guild/q10e ✓", "guild/q10a", "guild/q10b", "guild/q10c", "guild/q10d", "guild/q10f", "guild/q10g", "guild/q10h"]);
  expect(screen.getByText("1 more: type to narrow them down.")).toBeTruthy();
  const box = screen.getByLabelText("Find a worktree of web, or name a new one");
  expect(document.activeElement).toBe(box);
  fireEvent.change(box, { target: { value: "q10b" } });
  expect(picks()).toEqual(["Create q10bA new worktree and branch from main", "guild/q10b"]);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "guild/q10b" }));
  expect(onPick).toHaveBeenLastCalledWith("web", "/w/web-quests/guild-q10b");
  expect(screen.queryByRole("menu", { name: "Worktrees of web" })).toBeNull(); // picked: the box closes
});

test("typing a name that isn't a worktree makes a new one by that name; Enter picks a worktree by its branch", () => {
  const onPick = vi.fn();
  render(<WorkOptions repos={[repo]} choice={{}} locked={false} onPick={onPick} onBranch={async () => {}} />);
  const open = () => fireEvent.click(screen.getByRole("button", { name: /^Pick or make a worktree of web/ }));
  open();
  const box = () => screen.getByLabelText("Find a worktree of web, or name a new one");
  fireEvent.change(box(), { target: { value: "mp-777-login" } });
  expect(picks()).toEqual(["Create mp-777-loginA new worktree and branch from main"]);
  fireEvent.submit(box());
  expect(onPick).toHaveBeenLastCalledWith("web", "new:mp-777-login");
  open();
  fireEvent.change(box(), { target: { value: "release" } }); // a branch already: the new one gets the next free name
  expect(screen.getByText("release is a branch already, so the new one is release-2")).toBeTruthy();
  fireEvent.change(box(), { target: { value: "camp/fix-nav" } }); // that's a worktree's branch: Enter picks it
  expect(picks()).toEqual(["camp/fix-nav"]);
  fireEvent.submit(box());
  expect(onPick).toHaveBeenLastCalledWith("web", "/w/web-quests/camp-fix-nav");
  // Clicking "Worktree" itself is a new one, named for the request.
  fireEvent.click(screen.getByRole("radio", { name: "Worktree" }));
  expect(onPick).toHaveBeenLastCalledWith("web", "new");
});

test("a read-only folder can't have a new worktree, but one it has can be picked", () => {
  const ro = { ...repo, access: "read" } as unknown as RepoInfo;
  const onPick = vi.fn();
  render(<WorkOptions repos={[ro]} choice={{}} locked={false} onPick={onPick} onBranch={async () => {}} />);
  fireEvent.click(screen.getByRole("radio", { name: "Worktree" })); // nothing to make: it opens the box
  expect(onPick).not.toHaveBeenCalled();
  expect(picks()).toEqual(["camp/fix-nav"]);
  fireEvent.change(screen.getByLabelText("Find a worktree of web"), { target: { value: "nope" } });
  expect(screen.getByText("No worktree matches that.")).toBeTruthy();
});

test("on a follow-up there are no choices it can't make: where it works is said once, and your checkout's branch can still be switched", () => {
  const { onBranch } = show(undefined, repo, true);
  expect(screen.queryByRole("radio")).toBeNull();
  expect(panel()).toEqual(["web (on) | Branch main"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "release" }));
  expect(onBranch).toHaveBeenLastCalledWith("web", "release", false);
});

test("without a way to switch (a read of the choices only), the branch is just named", () => {
  render(<WorkOptions repos={[repo]} choice={{}} locked={false} onPick={() => {}} />);
  expect(screen.queryByRole("button", { name: /Switch the branch/ })).toBeNull();
  expect(screen.getByText("main")).toBeTruthy();
});

test("a new worktree can be given its branch's name (starting work from a ticket does)", () => {
  expect(chosenWorkspaces({ web: "new", api: "new:MP-544-open-button", docs: "/code/docs-camp/x" })).toEqual({
    web: { mode: "new" }, api: { mode: "new", branch: "MP-544-open-button" }, docs: { mode: "existing", path: "/code/docs-camp/x" },
  });
  expect(chosenWorkspaces({})).toBeUndefined();
  const r = { link: "web", access: "write", branch: "main", worktrees: [], branches: ["main"] } as RepoInfo;
  expect(workingOn(r, "new:MP-544-open-button")).toBe("MP-544-open-button");
  expect(workingOn(r, "new")).toBe("new branch");
  expect(workingOn(r, "")).toBe("main");
  // In the panel it's "Worktree", chosen, saying which branch.
  render(<WorkOptions repos={[r]} choice={{ web: "new:MP-544-open-button" }} locked={false} onPick={() => {}} />);
  expect(panel()).toEqual(["web | Branch | Worktree ✓"]);
  expect(screen.getByText("MP-544-open-button")).toBeTruthy();
});

test("a project's folder can be switched off for a conversation, and back on where it was working", () => {
  const r = { link: "web", access: "write", branch: "main", worktrees: [], branches: ["main"] } as RepoInfo;
  expect(leftOut({ web: "none", api: "new" })).toEqual(["web"]);
  expect(leftOut({ api: "new" })).toBeUndefined();
  expect(chosenWorkspaces({ web: "none", api: "new" })).toEqual({ api: { mode: "new" } }); // no worktree for a folder that's out
  expect(chosenWorkspaces({ web: "none" })).toBeUndefined();
  expect(workingOn(r, "none")).toBe("not used");

  const onPick = vi.fn();
  const { rerender } = render(<WorkOptions repos={[r]} choice={{ web: "new" }} locked={false} onPick={onPick} canLeaveOut />);
  expect(panel()).toEqual(["web (on) | Branch | Worktree ✓"]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "none");
  rerender(<WorkOptions repos={[r]} choice={{ web: "none" }} locked={false} onPick={onPick} canLeaveOut />);
  expect(panel()).toEqual(["web (off) | Not used: the crew is given nothing from it."]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "new"); // back where it was
  // Outside a project's own folders, with nothing to leave out, there's no switch.
  rerender(<WorkOptions repos={[r]} choice={{}} locked={false} onPick={onPick} />);
  expect(screen.queryByRole("switch")).toBeNull();
  // A reply in a conversation that's without it: shown as it is, and it can be brought in.
  rerender(<WorkOptions repos={[r]} choice={{}} locked onPick={onPick} without={["web"]} />);
  expect(panel()).toEqual(["web (off) | Not part of this conversation. Turn it on to bring it in."]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "");
});

test("many worktrees stay folded; one button leaves every folder out; a folder that isn't a repository can be switched off too", () => {
  const wt = (n: number) => ({ path: `/code/web-camp/w${n}`, branch: `camp/w${n}`, head: "abc", main: false });
  const web = { link: "web", access: "write", branch: "main", worktrees: Array.from({ length: 20 }, (_, i) => wt(i)), branches: ["main"] } as RepoInfo;
  const api = { link: "api", access: "read", branch: "dev", worktrees: [], branches: ["dev"] } as RepoInfo;
  const onPick = vi.fn(), onPickAll = vi.fn();
  const { rerender } = render(<WorkOptions repos={[web, api]} plain={["notes"]} choice={{}} locked={false} onPick={onPick} onPickAll={onPickAll} canLeaveOut />);
  expect(panel()).toEqual([
    "web (on) | Branch ✓ | Worktree", // all 20 behind one name
    "api (on) | Branch ✓",           // read-only, and no worktrees: no row
    "notes (on) | Used as it is (not a git repository, so no branch to pick).",
  ]);
  expect(within(screen.getByRole("group", { name: "api" })).getByText("read-only")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use none" }));
  expect(onPickAll).toHaveBeenCalledWith("none");
  fireEvent.click(switchOf("notes"));
  expect(onPick).toHaveBeenCalledWith("notes", "none");

  // Everything left out: the button brings them back.
  rerender(<WorkOptions repos={[web, api]} plain={["notes"]} choice={{ web: "none", api: "none", notes: "none" }} locked={false} onPick={onPick} onPickAll={onPickAll} canLeaveOut />);
  fireEvent.click(screen.getByRole("button", { name: "Use all" }));
  expect(onPickAll).toHaveBeenLastCalledWith("");
  // Nothing to leave out: no button, no plain folders.
  rerender(<WorkOptions repos={[web]} plain={["notes"]} choice={{}} locked={false} onPick={onPick} onPickAll={onPickAll} />);
  expect(screen.queryByRole("button", { name: /^Use (none|all)$/ })).toBeNull();
  expect(screen.queryByRole("group", { name: "notes" })).toBeNull();
});

test("outside a project every folder starts switched off; switching one on uses your checkout", () => {
  const wt = (n: number) => ({ path: `/code/web-camp/w${n}`, branch: `camp/w${n}`, head: "abc", main: false });
  const web = { link: "web", access: "write", branch: "main", worktrees: [wt(1)], branches: ["main", "next"] } as RepoInfo;
  const api = { link: "api", access: "read", branch: "dev", worktrees: [], branches: ["dev"] } as RepoInfo;
  const every = ["web", "api", "notes"];
  const onPick = vi.fn(), onPickAll = vi.fn();
  const at = (picks: Record<string, string>, locked = false, without?: string[]) =>
    <WorkOptions repos={[web, api]} plain={["notes"]} choice={locked ? {} : outsideChoice(picks, every, [])} locked={locked} without={without} onPick={onPick} onPickAll={onPickAll} onBranch={async () => {}} canLeaveOut optIn />;
  const { rerender } = render(at({}));
  expect(panel()).toEqual(["web (off)", "api (off)", "notes (off)"]); // off says it all: no line repeated under each
  expect(screen.queryByText(/Where to work|Outside a project/)).toBeNull(); // no heading or explanation: the switches say it
  expect(screen.queryByRole("button", { name: "Use none" })).toBeNull(); // nothing in use: nothing to take out
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "");
  fireEvent.click(switchOf("notes"));
  expect(onPick).toHaveBeenLastCalledWith("notes", "");

  // Two in use: each can be switched off again, and one button takes out both.
  rerender(at({ web: "use", notes: "use" }));
  expect(panel()).toEqual([
    "web (on) | Branch ✓ | Worktree",
    "api (off)",
    "notes (on) | Used as it is (not a git repository, so no branch to pick)."]);
  const all = screen.getByRole("button", { name: "Use none" });
  expect(all.title).toBe("Take out the 2 in use: the crew is given nothing from them");
  fireEvent.click(all);
  expect(onPickAll).toHaveBeenLastCalledWith("none");
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "none");

  // A reply: what the conversation has is shown as it is. Where it works can't change; what it's given can.
  rerender(at({}, true, ["api", "notes"]));
  expect(panel()).toEqual(["web (on) | Branch main", "api (off)", "notes (off)"]);
});

test("on a reply a folder can be taken out of the conversation, or brought in, and the pick can be taken back", () => {
  // What a click keeps, given whether the conversation is without the folder as things stand.
  expect(replyPick("none", false)).toBe("none");               // in, and taken out
  expect(replyPick("", false)).toBe("");                       // …and put back: no pick
  expect(replyPick("/code/web-camp/w1", false)).toBe("");      // (its worktree's own row puts it back too)
  expect(replyPick("", true)).toBe("use");                     // out, and brought in
  expect(replyPick("none", true)).toBe("");                    // …and left out again: no pick
  expect(outOnReply({}, ["web"], "web")).toBe(true);
  expect(outOnReply({ web: "use" }, ["web"], "web")).toBe(false);
  expect(outOnReply({ api: "none" }, ["web"], "api")).toBe(true);
  expect(outOnReply({}, ["web"], "api")).toBe(false);
  // What goes with the reply.
  expect([leftOut({ api: "none", web: "use" }), usedIn({ api: "none", web: "use" })]).toEqual([["api"], ["web"]]);
  expect(chosenWorkspaces({ api: "none", web: "use" })).toBeUndefined(); // never a new place to work

  const wt = (n: number) => ({ path: `/code/web-camp/w${n}`, branch: `camp/w${n}`, head: "abc", main: false });
  const web = { link: "web", access: "write", branch: "main", worktrees: [wt(1), wt(2)], branches: ["main"] } as RepoInfo;
  const api = { link: "api", access: "write", branch: "dev", worktrees: [], branches: ["dev"] } as RepoInfo;
  const onPick = vi.fn(), onPickAll = vi.fn();
  // A project's conversation, working in web's worktree camp/w2 and in api's linked checkout; it was started without notes.
  const at = (choice: Record<string, string>) =>
    <WorkOptions repos={[web, api]} plain={["notes"]} choice={choice} locked without={["notes"]} working={{ web: "camp/w2" }} onPick={onPick} onPickAll={onPickAll} canLeaveOut />;
  const { rerender } = render(at({}));
  expect(panel()).toEqual([
    "web (on) | Its own worktree camp/w2", // where it's working, said once: only out is on offer
    "api (on) | Branch dev",
    "notes (off) | Not part of this conversation. Turn it on to bring it in."]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "none");
  fireEvent.click(switchOf("notes"));
  expect(onPick).toHaveBeenLastCalledWith("notes", "");
  fireEvent.click(screen.getByRole("button", { name: "Use none" }));
  expect(onPickAll).toHaveBeenLastCalledWith("none");

  // With those picked: web is out, notes is in, and each can be put back the way it was.
  rerender(at({ web: "none", notes: "use" }));
  expect(panel()).toEqual([
    "web (off) | Taken out from this message on: the crew is given nothing from it.",
    "api (on) | Branch dev",
    "notes (on) | Used as it is (not a git repository, so no branch to pick)."]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "/code/web-camp/w2");
  // A repository that's out, but worked in a worktree before: bringing it in picks that worktree up again.
  cleanup();
  render(<WorkOptions repos={[web]} choice={{}} locked without={["web"]} working={{ web: "camp/w2" }} onPick={onPick} canLeaveOut />);
  expect(panel()).toEqual(["web (off) | Not part of this conversation. Turn it on to bring it in."]);
  fireEvent.click(switchOf("web"));
  expect(onPick).toHaveBeenLastCalledWith("web", "/code/web-camp/w2");
  cleanup();
  render(<WorkOptions repos={[web]} choice={{ web: "use" }} locked without={["web"]} working={{ web: "camp/w2" }} onPick={onPick} canLeaveOut />);
  expect(panel()).toEqual(["web (on) | Its own worktree camp/w2"]);

  // Beside Send: what the reply will leave the conversation with.
  cleanup();
  const label = (choice: Record<string, string>) => {
    cleanup();
    render(<WorkIn repos={[web, api]} plain={["notes"]} choice={choice} followUp open={false} onOpen={() => {}} without={["notes"]} working={{ web: "camp/w2" }} />);
    return screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
  };
  expect(label({})).toEqual(["Folders this conversation works in: 2 of 3"]); // three labels fold into a count
  expect(screen.getByRole("button").title).toBe("web: camp/w2\napi: dev\nnotes: not used\nClick to change.");
  expect(label({ web: "none", notes: "use" })).toEqual(["Where to work in web: not used", "Where to work in api: dev"]);
  expect(screen.getByRole("button", { name: "Where to work in web: not used" }).title).toMatch(/From this message on, links\/web is out of this conversation/);
});

test("folded, a card shows its name and what it's on, and opens for its choices one at a time", () => {
  const web = { link: "web", access: "write", branch: "main", worktrees: [{ path: "/wt/web", branch: "MP-810" }], branches: ["main"] } as RepoInfo;
  const api = { link: "api", access: "write", branch: "dev", worktrees: [], branches: ["dev"] } as RepoInfo;
  render(<WorkOptions fold locked={false} repos={[web, api]} plain={["notes"]} choice={{ web: "/wt/web", notes: "none" }} onPick={() => {}} canLeaveOut />);
  const heads = () => screen.getAllByRole("button", { expanded: false }).map((b) => b.textContent);
  expect(heads()).toEqual(["webMP-810", "apidev", "notesnot used"]);
  expect(screen.queryByRole("radiogroup")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^api/ }));
  expect(screen.getByRole("radiogroup").getAttribute("aria-label")).toBe("Where to work in api");
  fireEvent.click(screen.getByRole("button", { name: /^web/ }));
  expect(screen.getAllByRole("radiogroup").map((g) => g.getAttribute("aria-label"))).toEqual(["Where to work in web"]);
  expect(screen.getAllByRole("switch")).toHaveLength(3); // used or not is still one click away, folded or open
});
