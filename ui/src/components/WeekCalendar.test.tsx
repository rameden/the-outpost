// Your week on Home: Monday to Sunday from the linked Google Calendar, events on the days they
// cover, today marked, and a link only when it's Google Calendar's own.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { CalendarWeek } from "../types/camp.ts";
import { WeekCalendar, daysOf } from "./WeekCalendar.tsx";
import { weekStart } from "../utils/week.ts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const now = new Date(2026, 10, 26, 10, 0); // Thursday 26 November 2026
const week: CalendarWeek = {
  from: "", to: "", timeZone: "Europe/London", more: false, events: [
    { id: "a", title: "Standup", start: new Date(2026, 10, 26, 9, 0).toISOString(), end: new Date(2026, 10, 26, 9, 15).toISOString(), allDay: false, location: null, url: "https://calendar.google.com/event?eid=a", answer: null },
    { id: "b", title: "Offsite", start: "2026-11-27", end: "2026-11-29", allDay: true, location: null, url: null, answer: null },
  ],
};

test("the week starts on Monday, and an all-day event covers each of its days", () => {
  expect(weekStart(now).getDate()).toBe(23);
  const days = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 23 + i));
  expect(daysOf(week.events[1], days)).toEqual(["2026-11-27", "2026-11-28"]);
  expect(daysOf(week.events[0], days)).toEqual(["2026-11-26"]);
});

test("shows the seven days with today marked, and steps to the next week", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(week), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  render(<WeekCalendar now={now} />);
  const today = await screen.findByText("Standup");
  const cell = today.closest("li.home-week-day")!;
  expect(cell.getAttribute("aria-current")).toBe("date");
  // Today stands out; the days before it sit back, and the ones after it don't.
  const cells = [...document.querySelectorAll("li.home-week-day")];
  expect(cells.map((c) => (c.classList.contains("today") ? "today" : c.classList.contains("past") ? "past" : "-"))).toEqual(["past", "past", "past", "today", "-", "-", "-"]);
  // The top bar names the week; the pager between its two arrows says its dates.
  expect(screen.getByRole("heading", { name: "This week" })).toBeTruthy();
  expect(within(screen.getByRole("navigation", { name: "Weeks" })).getByText("11/23 – 11/29")).toBeTruthy();
  expect(today.closest("a")!.getAttribute("href")).toBe("https://calendar.google.com/event?eid=a");
  expect(screen.getAllByText("Offsite")).toHaveLength(2);
  expect(document.querySelectorAll("li.home-week-day")).toHaveLength(7);
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain(encodeURIComponent(new Date(2026, 10, 23).toISOString()));
  fireEvent.click(screen.getByRole("button", { name: "The week after" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(String((fetch.mock.calls[1] as unknown[])[0])).toContain(encodeURIComponent(new Date(2026, 10, 30).toISOString()));
  expect(screen.getByRole("heading", { name: "Next week" })).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Weeks" }).textContent).toBe("11/30 – 12/06");
  fireEvent.click(screen.getByRole("button", { name: "The week before" }));
  expect(screen.getByRole("heading", { name: "This week" })).toBeTruthy();
});

test("the Calendars menu ticks which calendars the week shows, saves each tick, and fetches the week again", async () => {
  let shown = ["me@x", "fam@x"];
  const list = (picked: boolean) => ({ picked, calendars: [
    { id: "me@x", name: "Me", primary: true, shown: shown.includes("me@x") },
    { id: "fam@x", name: "Family", primary: false, shown: shown.includes("fam@x") },
  ] });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/api/gcal/calendars")) {
      if (init?.method === "POST") shown = JSON.parse(String(init.body)).ids ?? ["me@x", "fam@x"];
      return new Response(JSON.stringify(list(init?.method === "POST")), { status: 200 });
    }
    return new Response(JSON.stringify(week), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  render(<WeekCalendar now={now} />);
  await screen.findByText("Standup");
  fireEvent.click(screen.getByRole("button", { name: "Calendars" }));
  const family = await screen.findByRole("checkbox", { name: /Family/ });
  expect((family as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText(/Showing the calendars ticked in Google Calendar/)).toBeTruthy();
  fireEvent.click(family);
  await waitFor(() => expect((screen.getByRole("checkbox", { name: /Family/ }) as HTMLInputElement).checked).toBe(false));
  const post = fetch.mock.calls.find(([u, i]) => String(u).includes("/api/gcal/calendars") && i?.method === "POST")!;
  expect(JSON.parse(String(post[1]!.body))).toEqual({ ids: ["me@x"] });
  await waitFor(() => expect(fetch.mock.calls.filter(([u]) => String(u).includes("/api/gcal/week"))).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Show what Google Calendar shows" }));
  await waitFor(() => expect(fetch.mock.calls.some(([, i]) => i?.method === "POST" && JSON.parse(String(i.body)).ids === null)).toBe(true));
});

test("Escape on the Calendars button shuts its panel, while the list is still being read", async () => {
  // (the keyboard is still on the button then: there is nothing in the panel to take it)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/api/gcal/calendars") ? new Promise<Response>(() => {}) : new Response(JSON.stringify(week), { status: 200 })));
  render(<WeekCalendar now={now} />);
  await screen.findByText("Standup");
  const button = screen.getByRole("button", { name: "Calendars" });
  fireEvent.click(button);
  const panel = screen.getByRole("group", { name: "Calendars the week shows" });
  // (outside the week's frame: its blur makes it the box a fixed panel is placed in and clipped by)
  expect(screen.getByRole("region", { name: "Your week" }).contains(panel)).toBe(false);
  fireEvent.keyDown(button, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "Calendars the week shows" })).toBeNull();
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

test("clicking a day opens it large, with each event in full, and Escape closes it", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(week), { status: 200 })));
  render(<WeekCalendar now={now} />);
  await screen.findByText("Standup");
  fireEvent.click(screen.getByRole("button", { name: /Open Thursday 11\/26\/2026/ }));
  const dialog = screen.getByRole("dialog", { name: /Thursday/ });
  expect(dialog.textContent).toContain("Standup");
  expect(dialog.textContent).toMatch(/9:00\s?AM – 9:15\s?AM/);
  expect(dialog.querySelector("a")!.getAttribute("href")).toBe("https://calendar.google.com/event?eid=a");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Open Monday 11\/23\/2026/ }));
  expect(screen.getByRole("dialog").textContent).toContain("A free day");
});
