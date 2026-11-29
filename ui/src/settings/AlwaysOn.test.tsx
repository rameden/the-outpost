// Who follows a skill always: the ticks under an installed skill.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { AlwaysOn } from "./AlwaysOn.tsx";

const calls: { url: string; body?: any }[] = [];
beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    return new Response(JSON.stringify({}), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = {
  characters: [{ id: "quartermaster", name: "Quartermaster", emoji: "🎒", role: "Plans" }, { id: "scout", name: "Scout", emoji: "🔭", role: "Researches." }, { id: "artificer", name: "Artificer", emoji: "🔧", role: "Builds." }],
} as unknown as CampState;

test("a skill can be set always on for the crew members who can use it", async () => {
  const refresh = vi.fn();
  const skill = { owner: "shared", name: "plain-words", description: "d", path: "skills/shared/plain-words/SKILL.md", commands: [], alwaysFor: ["scout"] };
  const { rerender } = render(<AlwaysOn S={S} skill={skill} refresh={refresh} />);
  const group = screen.getByRole("group", { name: "Who always follows plain-words" });
  const boxes = within(group).getAllByRole("checkbox") as HTMLInputElement[];
  expect(boxes.map((b) => b.checked)).toEqual([false, true, false]); // everyone can use a shared skill; the Scout always does
  fireEvent.click(boxes[2]);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ url: "/api/skills/always", body: { owner: "shared", name: "plain-words", agents: ["scout", "artificer"] } });
  fireEvent.click(boxes[1]);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(calls.at(-1)!.body.agents).toEqual([]);
  // A crew member's own skill: only they are offered.
  rerender(<AlwaysOn S={S} skill={{ ...skill, owner: "scout", alwaysFor: [] }} refresh={refresh} />);
  expect(within(screen.getByRole("group", { name: "Who always follows plain-words" })).getAllByRole("checkbox").length).toBe(1);
});
