// Settings → Crew: the crew down a rail, and the one picked with their model, helpers and who they are.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Settings } from "./Settings.tsx";
import { camp } from "./settings.fixtures.tsx";
import type { CampState } from "../types/camp.ts";
import { PACK_MARKS } from "../config/marks.tsx";
import { wearPack } from "../stores/themes.store.ts";

const posts: { path: string; body: unknown }[] = [];
const member = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, name, emoji: "", role: `${name}'s role.`, model: "claude-sonnet-4-5", effort: "medium", maxTurns: 40,
  defaultModel: "claude-sonnet-4-5", defaultEffort: "medium", defaultMaxTurns: 40, overridden: false, helpers: false, custom: false, ...over,
});
const detail = (id: string) => ({
  id, stats: { runs: 12, successRate: 90, cost: 1.5, avgSeconds: 70, lastActive: null },
  personality: "Calm.", handles: "Plans.", notFor: "Code.", model: "Sonnet", effort: "medium", overridden: false,
  defaultModel: "Sonnet", defaultEffort: "medium", aliases: [], tools: ["Read"], skills: [],
});

beforeEach(() => {
  posts.length = 0;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.body) posts.push({ path, body: JSON.parse(String(init.body)) });
    const body = path.startsWith("/api/agent?") ? detail(new URL(path, "http://x").searchParams.get("id")!)
      : path === "/api/models" ? { models: [{ id: "claude-sonnet-4-5", name: "Sonnet", efforts: ["low", "medium", "high"] }] }
      : { ok: true };
    return new Response(JSON.stringify(body), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = () => ({ ...camp(), characters: [member("quartermaster", "Quartermaster"), member("scout", "Scout")] }) as unknown as CampState;

test("the crew down a rail; picking one shows their page, with helpers for all but the lead", async () => {
  render(<Settings S={S()} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const rail = screen.getByRole("navigation", { name: "Crew" });
  const items = within(rail).getAllByRole("button");
  expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Quartermaster: Sonnet 4.5 · medium, 40 turns", "Scout: Sonnet 4.5 · medium, 40 turns"]);
  expect(items[0].getAttribute("aria-current")).toBe("true");
  expect(screen.getByRole("region", { name: "Quartermaster" })).toBeTruthy();
  expect(screen.queryByText("May send helpers")).toBeNull();
  await screen.findByText("Calm."); // their About, once read

  await act(async () => { fireEvent.click(items[1]); });
  expect(within(rail).getAllByRole("button")[1].getAttribute("aria-current")).toBe("true");
  expect(screen.getByRole("region", { name: "Scout" })).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Scout may send helpers" })); });
  expect(posts.at(-1)).toEqual({ path: "/api/agents", body: { id: "scout", helpers: true } });
});

test("Save is off until something changes, and says when it applies", async () => {
  render(<Settings S={S()} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const save = await screen.findByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Reset to defaults" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Max turns" }), { target: { value: "60" } });
  expect(save.disabled).toBe(false);
  await act(async () => { fireEvent.click(save); });
  expect(posts.at(-1)).toEqual({ path: "/api/agents", body: { id: "quartermaster", model: "claude-sonnet-4-5", effort: "medium", maxTurns: 60 } });
  expect(screen.getByText("Saved. Applies from Quartermaster's next run.").getAttribute("role")).toBe("status");
});

test("while Velocity is on its crew member is in the rail by the pack's drawing of them, not their emoji", () => {
  wearPack("lab", [{ id: "lab" }]);
  try {
    const on = { ...S(), characters: [...S().characters, member("outrider", "Lab Assistant", { emoji: "🥼", velocity: true })] } as unknown as CampState;
    render(<Settings S={on} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
    const item = within(screen.getByRole("navigation", { name: "Crew" })).getByRole("button", { name: /^Lab Assistant:/ });
    const ring = item.querySelector(".pc-avatar")!;
    expect(ring.getAttribute("data-crew")).toBe("outrider");
    expect(ring.querySelector(".pc-avatar__mark")?.innerHTML).toBe(renderToStaticMarkup(<svg>{PACK_MARKS.lab!.outrider}</svg>).replace(/^<svg>|<\/svg>$/g, ""));
    expect(ring.textContent).not.toContain("🥼");
  } finally { wearPack(undefined); }
});
