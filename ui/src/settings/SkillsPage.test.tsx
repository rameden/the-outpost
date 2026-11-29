// Settings → Skills: how many proposals wait, and the way to the Inbox to answer them.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Settings } from "./Settings.tsx";
import { camp, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("Settings → Skills says how many proposals are waiting and sends you to the Inbox to answer them", () => {
  const skill = (name: string) => ({ owner: "scribe", name, description: "How to do it", body: "Steps." });
  const onOpenActivity = vi.fn();
  const at = (skills: unknown[], open: typeof onOpenActivity | undefined = onOpenActivity) => {
    cleanup();
    render(<Settings S={{ ...camp(), skills } as unknown as CampState} section="skills" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} onOpenActivity={open} />);
    return screen.getByText(/proposed after/).closest("p") as HTMLElement;
  };
  let note = at([skill("release-notes"), skill("changelog")]);
  expect(note.textContent).toMatch(/Nothing goes live until you approve it\. 2 proposals are waiting\. Answer them in the Inbox$/);
  // The proposals themselves aren't listed here, so there's nothing to approve twice.
  expect(screen.queryByText("How to do it")).toBeNull();
  fireEvent.click(within(note).getByRole("button", { name: "Answer them in the Inbox" }));
  expect(onOpenActivity).toHaveBeenCalledWith("inbox");
  note = at([skill("release-notes")]);
  expect(note.textContent).toMatch(/1 proposal is waiting\. Answer it in the Inbox$/);
  note = at([]);
  expect(note.textContent).toMatch(/Nothing goes live until you approve it\. None is waiting\.$/);
  expect(within(note).queryByRole("button")).toBeNull();
});
