// Where the next request works, as a choice per folder: what's kept, and what goes with the message.
import { expect, test } from "vitest";
import { chosenWorkspaces, goneFrom, leftOut, outsideChoice, outsidePick, usedIn, workingOn } from "./workIn.ts";

test("outside a project nothing is used until it's picked: what's kept, what's sent, and what the picker is shown", () => {
  // A pick there: the linked checkout is asked for by name, and "don't use it" is no pick at all.
  expect([outsidePick(""), outsidePick("none"), outsidePick("new"), outsidePick("/code/web-camp/w1")]).toEqual(["use", "", "new", "/code/web-camp/w1"]);
  // What goes with the message: the folders to use as they are, apart from the ones that get a worktree.
  const picks = { web: "use", api: "new", notes: "use" };
  expect(usedIn(picks)).toEqual(["web", "notes"]);
  expect(chosenWorkspaces(picks)).toEqual({ api: { mode: "new" } });
  expect(leftOut(picks)).toBeUndefined();
  // Your checkout, asked for by name, goes by its path; with no path to give there's nothing to ask for.
  expect(chosenWorkspaces({ web: "" }, () => "/code/web")).toEqual({ web: { mode: "existing", path: "/code/web" } });
  expect(chosenWorkspaces({ web: "" })).toBeUndefined();
  expect(usedIn({ api: "new" })).toBeUndefined();
  // What the picker shows: everything else is "not used", and a folder attached to the message counts as used.
  expect(outsideChoice(picks, ["web", "api", "docs", "notes", "specs"], [])).toEqual({ api: "new", docs: "none", specs: "none" });
  expect(outsideChoice({}, ["web", "docs"], ["docs"])).toEqual({ web: "none" });
  expect(outsideChoice({}, ["web", "docs"], [])).toEqual({ web: "none", docs: "none" });
});

test("a worktree that isn't in the list is never shown as your checkout, and is named as gone", () => {
  const web = { link: "web", access: "write", branch: "main", branches: ["main"], worktrees: [{ path: "/w/web-camp/w1", branch: "fix" }] } as unknown as Parameters<typeof workingOn>[0];
  expect(["", "use", "none", "new", "/w/web-camp/w1", "/w/web-camp/w2"].map((v) => workingOn(web, v))).toEqual(["main", "main", "not used", "new branch", "fix", "worktree gone"]);
  expect(goneFrom({ web: "/w/web-camp/w1" }, [web])).toEqual([]);
  expect(goneFrom({ web: "/w/web-camp/w2", api: "/w/api-camp/w1", docs: "none", notes: "use", site: "new", specs: "" }, [web])).toEqual(["web", "api"]);
});
