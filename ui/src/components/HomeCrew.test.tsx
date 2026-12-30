import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { crewSpots, HomeCrew } from "./HomeCrew.tsx";
import type { CampState } from "../types/camp.ts";

afterEach(cleanup);
const member = (id: string, name: string) => ({ id, name, role: `${name}'s work`, emoji: "" });
const S = { characters: [member("quartermaster", "Quartermaster"), member("scout", "Scout"), member("c_1", "Piper")] } as unknown as CampState;

test("every crew member has a star: the ring asks them, the name opens their page", () => {
  const onAsk = vi.fn(), onOpenAgent = vi.fn(), onAdd = vi.fn();
  render(<HomeCrew S={S} onAsk={onAsk} onOpenAgent={onOpenAgent} onAdd={onAdd} />);
  expect(within(screen.getByRole("list", { name: "The crew" })).getAllByRole("listitem").length).toBe(3);
  fireEvent.click(screen.getByRole("button", { name: "Ask Scout" }));
  expect(onAsk).toHaveBeenCalledWith(expect.stringMatching(/scout/i));
  fireEvent.click(screen.getByRole("button", { name: "Piper" }));
  expect(onOpenAgent).toHaveBeenCalledWith("c_1");
  fireEvent.click(screen.getByRole("button", { name: "Add a crew member" }));
  expect(onAdd).toHaveBeenCalledTimes(1);
});

test("members you added take the spare spots, and more than there are go in a row underneath", () => {
  const { at, row } = crewSpots(["quartermaster", ...Array.from({ length: 7 }, (_, i) => `c_${i}`)].map((id) => ({ id })));
  expect(at.size).toBe(6);
  expect(row).toEqual(["c_5", "c_6"]);
  expect(new Set([...at.values()].map(String)).size).toBe(6); // nobody stands on anybody
});
