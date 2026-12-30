// The meter at the message box's edge: hidden until it's turned on, what it shows on the
// subscription and on an API key, and where it turns amber and red.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { ComposerMeter, meterFigures, meterLevel, resetAt, ringLimit, tightest, type MeterConversation } from "./ComposerMeter.tsx";
import { showMeter } from "../stores/prefs.store.ts";
import { hear } from "../services/bus.service.ts";

// The meter says a reset's time alone when it's today and with its date otherwise, by the real
// clock: the clock is held at NOW, so what's "today" here doesn't depend on when or where this runs.
// Times are made and read in the machine's own zone, so the zone doesn't matter either.
const NOW = new Date(2026, 11, 9, 13, 0).getTime();
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const at = (h: number, m: number, day = 9) => new Date(2026, 11, day, h, m).getTime();
const limit = (type: string, label: string, utilization: number | undefined, resetsAt?: number, status = "allowed") => ({ type, label, status, utilization, resetsAt, seen: NOW });
const plan = (limits: unknown[]) => ({ runtime: "claude-code", limits, quests: [], budgetUsd: null }) as unknown as CampState;
const chat = (tokens: number, window?: number, model = "claude-fable-5-2"): MeterConversation =>
  ({ context: { tokens, model, ...(window ? { window } : {}) }, expeditions: ["run-1"], project: "general" });
// The limit's ring is the outer one, the context's the inner.
const arc = (key: string) => document.querySelector(key === "context" ? ".pc-meter__arc--inner" : ".pc-meter__arc:not(.pc-meter__arc--inner)");
const used = (key: string) => arc(key)?.querySelector(".pc-meter__used")?.getAttribute("stroke-dasharray");
const middle = () => document.querySelector(".pc-meter__num");
const label = () => screen.getByRole("button", { name: /^Context and limits/ }).getAttribute("aria-label");

test("it's off until you turn it on, and goes again when you turn it off", () => {
  const S = plan([limit("five_hour", "5-hour limit", 0.72, at(15, 40))]);
  render(<ComposerMeter S={S} conversation={chat(340_000, 1_000_000)} />);
  expect(screen.queryByRole("button", { name: /^Context and limits/ })).toBeNull();
  fireEvent(window, new Event("camp:pref")); // nothing was chosen: still off
  expect(screen.queryByRole("button", { name: /^Context and limits/ })).toBeNull();
  cleanup();
  showMeter.set(true);
  render(<ComposerMeter S={S} conversation={chat(340_000, 1_000_000)} />);
  expect(label()).toMatch(/Context 34%.*5-hour limit 72%, resets 3:40 PM/);
  // The same reset read the day after: it's no longer "today", so its date is with it.
  vi.setSystemTime(at(1, 0, 10));
  cleanup();
  render(<ComposerMeter S={S} conversation={chat(340_000, 1_000_000)} />);
  expect(label()).toMatch(/5-hour limit 72%, resets 12\/09 3:40 PM$/);
  cleanup();
  showMeter.set(false);
  render(<ComposerMeter S={S} conversation={chat(340_000, 1_000_000)} />);
  expect(screen.queryByRole("button", { name: /^Context and limits/ })).toBeNull();
});

test("with nothing to show yet, it shows nothing", () => {
  showMeter.set(true);
  const { container } = render(<ComposerMeter S={plan([limit("five_hour", "5-hour limit", undefined)])} />);
  expect(container.innerHTML).toBe("");
});

test("amber from 80%, red from 95%", () => {
  expect([0, 0.5, 0.799, 0.8, 0.9, 0.949, 0.95, 1, 1.4].map(meterLevel)).toEqual(["", "", "", "warn", "warn", "warn", "full", "full", "full"]);
  expect(meterLevel(null)).toBe("");
  showMeter.set(true);
  render(<ComposerMeter S={plan([limit("five_hour", "5-hour limit", 0.96)])} conversation={chat(800_000, 1_000_000)} />);
  expect(arc("context")?.getAttribute("data-level")).toBe("warn");
  expect(arc("limit")?.getAttribute("data-level")).toBe("full");
  expect(used("context")).toBe("80 100");
  cleanup();
  render(<ComposerMeter S={plan([limit("five_hour", "5-hour limit", 0.79)])} conversation={chat(190_000, 200_000)} />);
  expect(arc("context")?.getAttribute("data-level")).toBe("full");
  expect(arc("limit")?.getAttribute("data-level")).toBe("ok");
});

test("a model whose window isn't known shows its token count in words, with no ring and no colour", () => {
  showMeter.set(true);
  render(<ComposerMeter S={plan([])} conversation={chat(68_200, undefined, "deepseek:deepseek-chat")} />);
  expect(document.querySelector(".pc-meter__fig")?.textContent).toBe("Context 68.2k");
  expect(document.querySelector(".pc-meter__ring")).toBeNull();
  cleanup();
  // Beside a limit that has one: the limit's ring, and the context's words next to it.
  render(<ComposerMeter S={plan([limit("seven_day", "weekly limit", 0.4)])} conversation={chat(68_200, undefined, "deepseek:deepseek-chat")} />);
  expect(arc("limit")).not.toBeNull();
  expect(arc("context")).toBeNull();
  expect(document.querySelector(".pc-meter__fig")?.textContent).toBe("Context 68.2k");
});

test("the limit is the outer ring, the context the inner, and the middle says the fuller of them", () => {
  showMeter.set(true);
  render(<ComposerMeter S={plan([limit("seven_day", "weekly limit", 0.75)])} conversation={chat(50_000, 1_000_000)} />);
  expect(arc("limit")?.querySelector("circle")?.getAttribute("r")).toBe("12.5");
  expect(arc("context")?.querySelector("circle")?.getAttribute("r")).toBe("9");
  expect(middle()?.textContent).toBe("75");
  expect(middle()?.getAttribute("data-level")).toBe("ok");
  cleanup();
  render(<ComposerMeter S={plan([limit("seven_day", "weekly limit", 0.75)])} conversation={chat(880_000, 1_000_000)} />);
  expect(middle()?.textContent).toBe("88");
  expect(middle()?.getAttribute("data-level")).toBe("warn");
  cleanup();
  // A used-up limit reads 100, and an empty context draws its track and no arc.
  render(<ComposerMeter S={plan([limit("five_hour", "5-hour limit", 0.2, undefined, "rejected")])} conversation={chat(0, 1_000_000)} />);
  expect(middle()?.textContent).toBe("100");
  expect(used("context")).toBeUndefined();
  expect(arc("context")?.querySelector(".pc-meter__track")).not.toBeNull();
});

test("the tightest limit is the one nearest to used up; a used-up one counts as full", () => {
  const limits = [limit("five_hour", "5-hour limit", 0.3, at(15, 40)), limit("seven_day", "weekly limit", 0.86, at(9, 0, 14)), limit("seven_day_opus", "weekly Opus limit", undefined)];
  expect(tightest(limits as never)?.type).toBe("seven_day");
  expect(meterFigures(plan(limits), undefined, NOW)[0].short).toBe("Weekly limit 86%, resets 12/14 9:00 AM");
  expect(tightest([...limits, limit("five_hour", "5-hour limit", 0.2, undefined, "rejected")] as never)?.status).toBe("rejected");
  expect(resetAt(at(15, 40), NOW)).toBe("3:40 PM");
});

test("the ring is the weekly limit, however full one model's own or the 5-hour one is; the rest are in the hover", () => {
  const limits = [limit("five_hour", "5-hour limit", 0.7), limit("seven_day", "weekly limit", 0.6), limit("model:Fable", "weekly Fable limit", 1, undefined, "rejected")];
  showMeter.set(true);
  render(<ComposerMeter S={plan(limits)} conversation={chat(90_000, 1_000_000)} />);
  expect(used("limit")).toBe("60 100");
  expect(arc("limit")?.getAttribute("data-level")).toBe("ok");
  expect(middle()?.textContent).toBe("60");
  expect(label()).toMatch(/Weekly limit 60%$/);
  expect(meterFigures(plan(limits)).at(-1)!.lines).toEqual(["5-hour limit: 70% used.", "Weekly limit: 60% used.", "Weekly Fable limit: used up."]);
  // The weekly figure isn't known yet: the 5-hour one, and still not Fable's.
  expect(ringLimit([limits[0], limits[2]] as never)?.type).toBe("five_hour");
  cleanup();
  // Only Fable's is known: named in words, with no ring to be taken for the plan's.
  render(<ComposerMeter S={plan([limits[2]])} />);
  expect(document.querySelector(".pc-meter__ring")).toBeNull();
  expect(document.querySelector(".pc-meter__fig")?.textContent).toBe("Weekly Fable limit 100%");
});

test("on an API key it's the latest run's spend against the budget, the project's own when it has one", () => {
  const S = { runtime: "api", limits: [], budgetUsd: 5, history: { projects: [{ id: "site", settings: { budgetUsd: 2 } }] },
    quests: [{ expedition: "run-1", cost: 1.5 }, { expedition: "run-1", cost: 0.4 }, { expedition: "run-0", cost: 9 }] } as unknown as CampState;
  expect(meterFigures(S, chat(10_000, 1_000_000)).map((f) => f.short)).toEqual(["Context 1%", "Budget $1.90 of $5.00"]);
  const inProject = meterFigures(S, { ...chat(10_000, 1_000_000), project: "site" })[1];
  expect(inProject.short).toBe("Budget $1.90 of $2.00");
  expect(meterLevel(inProject.fraction)).toBe("full");
  expect(meterFigures({ ...S, budgetUsd: null } as CampState, chat(10_000, 1_000_000)).map((f) => f.key)).toEqual(["context"]);
});

test("hovering shows both in full, with a link that opens Usage", () => {
  showMeter.set(true);
  const asked: unknown[] = [];
  const stop = hear((ask) => { asked.push(ask); });
  render(<ComposerMeter S={plan([limit("five_hour", "5-hour limit", 0.72), limit("seven_day", "weekly limit", 0.4)])} conversation={chat(340_000, 1_000_000)} />);
  const button = screen.getByRole("button", { name: /^Context and limits/ });
  expect(screen.queryByRole("group", { name: "Context and limits" })).toBeNull();
  fireEvent.mouseEnter(button.parentElement!);
  const tip = screen.getByRole("group", { name: "Context and limits" });
  expect(tip.textContent).toContain("Context: 340.0k of 1M tokens (34%) at the end of the last run, on fable-5-2.");
  expect(tip.textContent).toContain("5-hour limit: 72% used.");
  expect(tip.textContent).toContain("Weekly limit: 40% used.");
  fireEvent.click(screen.getByRole("button", { name: "Open Usage" }));
  expect(asked).toEqual([{ do: "open-activity", tab: "usage" }]);
  expect(screen.queryByRole("group", { name: "Context and limits" })).toBeNull();
  stop();
});
