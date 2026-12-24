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

test("someone in the file who couldn't be taken on is named, with why", async () => {
  const s = { ...S(), crewLeftOut: [{ id: "surveyor", why: "The Surveyor has the handle @surveyor now, and goes on with its memory and history." }] } as unknown as CampState;
  render(<Settings S={s} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  expect(screen.getByRole("note").textContent).toBe(`"surveyor" in camp/crew.json was left out. The Surveyor has the handle @surveyor now, and goes on with its memory and history. The entry is still in the file: copy what you want from it, or take it out to stop this note.`);
  await screen.findByText("Calm.");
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

test("a member's details that can't be read say so and are read again, by themselves and on Try again", async () => {
  vi.useFakeTimers();
  let down = true;
  let asked = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (path.startsWith("/api/agent?")) { asked++; return down ? new Response(JSON.stringify({ error: "The outpost is restarting." }), { status: 503 }) : new Response(JSON.stringify(detail("quartermaster"))); }
    return new Response(JSON.stringify(path === "/api/models" ? { models: [] } : { ok: true }));
  }));
  try {
    render(<Settings S={S()} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Quartermaster's details couldn't be read.");
    expect(screen.getByRole("alert").textContent).toContain("The outpost is restarting.");
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(asked).toBe(2); // by itself
    down = false;
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(asked).toBe(3);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Calm.")).toBeTruthy();
  } finally { vi.useRealTimers(); }
});

test("a change to May send helpers that fails says so", async () => {
  const { hear } = await import("../services/bus.service.ts");
  const told: string[] = [];
  const off = hear((ask) => { if (ask.do === "tell") told.push(ask.text); });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) =>
    init?.body ? new Response(JSON.stringify({ error: "The roster couldn't be saved." }), { status: 500 }) : new Response(JSON.stringify(path.startsWith("/api/agent?") ? detail("scout") : { models: [] }))));
  render(<Settings S={S()} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Crew" })).getAllByRole("button")[1]);
  await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Scout may send helpers" })); });
  await vi.waitFor(() => expect(told).toEqual(["The roster couldn't be saved."]));
  off();
});

test("the list names each model by its title, and someone added from under it is the one shown next", async () => {
  const onAdd = vi.fn(), onEdit = vi.fn();
  const crew = [member("quartermaster", "Quartermaster", { model: "auto:balanced", effort: "default" }), member("scout", "Scout", { model: "openai:gpt-6.2-astra-healthcare", effort: "high" }),
    member("scribe", "Scribe", { model: "gemini:gemini-4-neon", effort: "default" })];
  const view = (characters: unknown[]) => <Settings S={{ ...camp(), characters } as unknown as CampState} section="crew" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} onAddCrew={onAdd} onEditCrew={onEdit} />;
  const { rerender } = render(view(crew));
  const rail = screen.getByRole("navigation", { name: "Crew" });
  expect(within(rail).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
    "Quartermaster: Auto · Balanced, 40 turns", "Scout: GPT-6.2 Astra Healthcare · high, 40 turns", "Scribe: Gemini 4 Neon, 40 turns", null,
  ]);
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull(); // the camp's own aren't yours to change
  await screen.findByText("Calm.");

  await act(async () => { fireEvent.click(within(rail).getByRole("button", { name: "Add a crew member" })); });
  expect(onAdd).toHaveBeenCalledTimes(1);
  // They're on the crew when the state comes round again: theirs is the page shown, with Edit on it.
  const clerk = member("clerk", "Clerk", { custom: true, role: "Changelogs." });
  await act(async () => { rerender(view([...crew, clerk])); });
  expect(screen.getByRole("region", { name: "Clerk" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit Clerk" }));
  expect(onEdit).toHaveBeenCalledWith(clerk);
  await screen.findAllByText("Calm.");
});
