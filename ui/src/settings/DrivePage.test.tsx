// Automatic work: the switches for what the camp does unasked, and Activity's summary of them.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AutomaticPage, AutomaticSummary } from "./DrivePage.tsx";
import { S, camp, page } from "./drive.fixtures.ts";

// A TimeInput is hour, minute and AM/PM parts: what it reads as, and a key pressed on one of them.
const parts = (el: HTMLElement) => ["Hours", "Minutes", "AM or PM"].map((n) => within(el).getByRole("spinbutton", { name: n }).getAttribute("aria-valuetext"));
const press = (el: HTMLElement, part: string, key: string) => fireEvent.keyDown(within(el).getByRole("spinbutton", { name: part }), { key });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("Automatic work: the brief and its time, the retro, the watch on your pull requests, and the trigger that turns feedback into work", async () => {
  const asked = camp({ "/api/home": page(), "/api/drive": { ok: true }, "/api/brief": {}, "/api/retro": {}, "/api/pr-watch": { ok: true }, "/api/triggers": { ok: true } });
  const refresh = vi.fn(), onOpenSection = vi.fn();
  const trigger = { name: "my-prs", kind: "github-pr", link: "web", describe: true, enabled: true, task: "x", created: "", seen: 2 };
  render(<AutomaticPage S={S({ triggers: [trigger, { ...trigger, name: "issues", kind: "github-issue" }] })} refresh={refresh} onOpenSection={onOpenSection} />);
  const row = async (name: string) => (await screen.findByText(name)).closest(".pc-setrow") as HTMLElement;

  const brief = await row("Morning brief");
  expect(parts(within(brief).getByRole("group", { name: "When the morning brief is written" }))).toEqual(["8", "00", "AM"]);
  press(within(brief).getByRole("group", { name: "When the morning brief is written" }), "Hours", "ArrowDown");
  await waitFor(() => expect(asked).toContain('POST /api/drive {"briefAt":"07:00"}'));
  fireEvent.click(within(brief).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"brief":false}'));
  fireEvent.click(within(brief).getByRole("button", { name: "Write one now" }));
  await waitFor(() => expect(asked).toContain("POST /api/brief {}"));

  const retro = await row("Weekly retro");
  expect(retro.textContent).toMatch(/read 12 requests and 4 reviewer comments, and proposed 1 thing to keep/);
  fireEvent.click(within(retro).getByRole("button", { name: "Look them over" }));
  expect(onOpenSection).toHaveBeenLastCalledWith("memory");
  expect(retro.textContent).toMatch(/It drafted a how-to, scribe\/release-notes, for work you kept asking for/);
  fireEvent.click(within(retro).getByRole("button", { name: "Review the draft" }));
  expect(onOpenSection).toHaveBeenLastCalledWith("skills");
  fireEvent.click(within(retro).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"retro":true}'));
  fireEvent.click(within(retro).getByRole("button", { name: "Hold web's now" }));
  await waitFor(() => expect(asked).toContain('POST /api/retro {"id":"p1"}'));

  const debrief = await row("Ticket debrief");
  fireEvent.click(within(debrief).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"debrief":true}'));

  const watch = await row("Your pull requests");
  expect(watch.textContent).toMatch(/2 open\./);
  fireEvent.click(within(watch).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/pr-watch {"on":false}'));

  const work = await row("Feedback on a pull request starts work");
  expect(within(work).getAllByRole("listitem").map((l) => l.textContent)).toEqual([expect.stringContaining("my-prslinks/web · descriptions kept current")]); // only the pull-request ones
  fireEvent.click(within(within(work).getByRole("listitem")).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/triggers {"name":"my-prs","action":"disable"}'));
  fireEvent.click(within(work).getByRole("button", { name: "Turn it on" }));
  await waitFor(() => expect(asked).toContain('POST /api/triggers {"action":"add","trigger":{"name":"my-pull-requests-web","kind":"github-pr","link":"web","describe":false,"project":"p1"}}'));
  fireEvent.click(within(work).getByRole("button", { name: "Scheduled jobs" }));
  expect(onOpenSection).toHaveBeenLastCalledWith("jobs");
  expect(refresh).toHaveBeenCalled();
});

test("Night shift: off until you switch it on, with its hours, a run on request and a line on the last night", async () => {
  const asked = camp({ "/api/home": page(), "/api/drive": { ok: true }, "/api/night": { ok: true } });
  render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const row = (await screen.findByText("Night shift")).closest(".pc-setrow") as HTMLElement;
  // It says plainly what it will and won't do.
  expect(row.textContent).toMatch(/It archives notes nobody has used in 45 days \(90 for a project's notes\): recall still finds them, and you can undo that for 7 days or restore them from a place's Archived fold\./);
  expect(row.textContent).toMatch(/Small changes to memory happen on their own and can be undone for 7 days; the rest wait for you to approve\./);
  expect(row.textContent).toMatch(/at most eight small model calls a night, and waits while your usage limit is used up/);
  expect((within(row).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect(within(row).queryByRole("group", { name: "When the night shift may start" })).toBeNull(); // no hours to set while it's off
  expect(row.textContent).not.toMatch(/Last night shift/);
  fireEvent.click(within(row).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"night":true}'));
  fireEvent.click(within(row).getByRole("button", { name: "Run it now" }));
  await waitFor(() => expect(asked).toContain("POST /api/night {}"));
  // It comes after the ticket debrief, as its own row.
  const titles = [...document.querySelectorAll(".pc-setrow .pc-setrow__label b")].map((b) => b.textContent);
  expect(titles.indexOf("Night shift")).toBe(titles.indexOf("Ticket debrief") + 1);
});

test("Night shift, switched on: its two times can be changed, and the last night is summed up in a line", async () => {
  const on = page();
  const asked = camp({ "/api/home": { ...on, drive: { ...on.drive, night: true, nightFrom: "23:00", nightTo: "05:30" }, lastNight: { day: "2026-11-12", finished: "2026-11-13T02:10:00.000Z", line: "Drafted shorter versions of 2 memories, listed 5 old lines worth a look." } }, "/api/drive": { ok: true } });
  render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const row = (await screen.findByText("Night shift")).closest(".pc-setrow") as HTMLElement;
  expect((within(row).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  const from = within(row).getByRole("group", { name: "When the night shift may start" }), to = within(row).getByRole("group", { name: "When the night shift stops" });
  expect([parts(from), parts(to)]).toEqual([["11", "00", "PM"], ["5", "30", "AM"]]);
  press(from, "Hours", "ArrowDown");
  await waitFor(() => expect(asked).toContain('POST /api/drive {"nightFrom":"22:00"}'));
  press(to, "Minutes", "ArrowDown");
  await waitFor(() => expect(asked).toContain('POST /api/drive {"nightTo":"05:25"}'));
  expect(row.textContent).toMatch(/Last night shift, .+: Drafted shorter versions of 2 memories, listed 5 old lines worth a look\./);
});

test("Nightly restart: off until you switch it on, with its time, when it last came round and why it didn't, and where it can't happen", async () => {
  const asked = camp({ "/api/home": page(), "/api/drive": { ok: true } });
  const { unmount } = render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const find = async () => (await screen.findByText("Nightly restart")).closest(".pc-setrow") as HTMLElement;
  const off = await find();
  expect((within(off).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect(within(off).queryByRole("group", { name: "When the outpost restarts" })).toBeNull();
  expect(off.textContent).toMatch(/It never cuts a run off\./);
  expect(off.textContent).toMatch(/a restart never updates Outpost\./);
  fireEvent.click(within(off).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"restart":true}'));
  const titles = [...document.querySelectorAll(".pc-setrow .pc-setrow__label b")].map((b) => b.textContent);
  expect(titles.indexOf("Nightly restart")).toBe(titles.indexOf("Night shift") + 1);
  unmount();

  const on = page();
  const more = camp({ "/api/home": { ...on, drive: { ...on.drive, restart: true, restartAt: "04:00" }, restart: { back: "yes", last: "2026-11-12T09:00:00.000Z", skipped: { at: "2026-11-13T09:00:00.000Z", why: "a run was going, or waiting for your answer" } } }, "/api/drive": { ok: true } });
  const shown = render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const row = await find();
  const at = within(row).getByRole("group", { name: "When the outpost restarts" });
  expect(parts(at)).toEqual(["4", "00", "AM"]);
  press(at, "Hours", "ArrowUp");
  await waitFor(() => expect(more).toContain('POST /api/drive {"restartAt":"05:00"}'));
  expect(row.textContent).toMatch(/Last restarted .*2026.*\. Not restarted .*2026.*: a run was going, or waiting for your answer\./);
  shown.unmount();

  for (const [back, says] of [["branch", /Not while it runs on a feature branch/], ["no", /Nothing would start it again: it wasn't started from the star chart, or that chart has stopped since/]] as const) {
    camp({ "/api/home": page({ restart: { back } }) });
    const { unmount: gone } = render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
    expect((await find()).textContent).toMatch(says);
    gone();
  }
});

test("Automatic work: each row says what it does in one line, and keeps the rest under How it works, closed until asked for", async () => {
  camp({ "/api/home": page() });
  render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const brief = (await screen.findByText("Morning brief")).closest(".pc-setrow") as HTMLElement;
  expect(within(brief).getByText("Each weekday, where your work stands: what's waiting on you, your tickets and your latest notes.")).toBeTruthy();
  const more = brief.querySelector(".pc-disc") as HTMLElement;
  expect(more.getAttribute("data-open")).toBeNull();
  expect(more.querySelector(".pc-disc__head")!.textContent).toBe("▸How it works");
  expect(more.querySelector(".pc-disc__body")!.textContent).toMatch(/no model is called/);
  // Every row has both: the line, and the longer account.
  const rows = [...document.querySelectorAll(".unasked-page .pc-setrow")];
  expect(rows.map((r) => r.querySelector(".pc-setrow__label b")!.textContent)).toEqual(["Pause everything", "Morning brief", "AI news in the brief", "Weekly retro", "Ticket debrief", "Night shift", "Nightly restart", "Linked folders", "Your pull requests", "Feedback on a pull request starts work"]);
  for (const r of rows) {
    expect(r.querySelector(".pc-setrow__label p")!.textContent!.length).toBeGreaterThan(20);
    expect(r.querySelectorAll(".pc-disc > .pc-disc__head")).toHaveLength(1);
    expect((r.querySelector(".pc-disc__body") as HTMLElement).hidden).toBe(true);
  }
  expect(screen.getByText(/^What the camp does before you ask/).textContent).toMatch(/nothing is kept or sent until you approve it\.$/);
});

test("Pause everything: one switch at the top of Automatic work, and the row says so while it's on", async () => {
  const asked = camp({ "/api/home": page(), "/api/pause": { ok: true } });
  const refresh = vi.fn();
  const { rerender } = render(<AutomaticPage S={S()} refresh={refresh} onOpenSection={vi.fn()} />);
  const row = (await screen.findByText("Pause everything")).closest(".pc-setrow") as HTMLElement;
  expect(row.className).toBe("pc-setrow pause-row");
  expect(row.textContent).toMatch(/scheduled jobs, triggers, queued and chained requests, goals/);
  expect(row.textContent).toMatch(/Work that's already running is left to finish/);
  const off = within(row).getByRole("checkbox", { name: "Running" }) as HTMLInputElement;
  expect(off.checked).toBe(false);
  fireEvent.click(off);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(asked).toContain(`POST /api/pause ${JSON.stringify({ on: true })}`);

  rerender(<AutomaticPage S={S({ paused: { since: "2026-11-13T09:00:00.000Z", reason: "deploying tonight" } })} refresh={refresh} onOpenSection={vi.fn()} />);
  const paused = screen.getByText("Pause everything").closest(".pc-setrow") as HTMLElement;
  expect(paused.className).toBe("pc-setrow pause-row on");
  expect(paused.textContent).toMatch(/Paused since .*2026.* \(deploying tonight\)\. Nothing new starts until you resume\./);
  const on = within(paused).getByRole("checkbox", { name: "Paused" }) as HTMLInputElement;
  expect(on.checked).toBe(true);
  fireEvent.click(on);
  await waitFor(() => expect(asked).toContain(`POST /api/pause ${JSON.stringify({ on: false })}`));
});

test("Linked folders: off until you switch it on, with its time, a catch-up to ask for now, and what the last one came to", async () => {
  const asked = camp({ "/api/home": page(), "/api/drive": { ok: true }, "/api/repos/catch-up": { ok: true, folders: [] } });
  const { unmount } = render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const find = async () => (await screen.findByText("Linked folders")).closest(".pc-setrow") as HTMLElement;
  const off = await find();
  expect((within(off).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect(within(off).queryByRole("group", { name: "When the linked folders are caught up" })).toBeNull();
  expect(off.textContent).toMatch(/Only ever a fast-forward\./);
  expect(off.textContent).not.toMatch(/Last caught up/);
  fireEvent.click(within(off).getByRole("checkbox"));
  await waitFor(() => expect(asked).toContain('POST /api/drive {"catchUp":true}'));
  fireEvent.click(within(off).getByRole("button", { name: "Catch up now" }));
  await waitFor(() => expect(asked).toContain("POST /api/repos/catch-up {}"));
  unmount();

  const on = page();
  camp({ "/api/home": { ...on, drive: { ...on.drive, catchUp: true, catchUpAt: "03:30" }, catchUp: { at: "2026-11-13T09:30:00.000Z", by: "night", line: "Moved links/web forward (3 commits).",
    folders: [{ link: "web", ok: true, said: ["Moved main forward 3 commits, to origin/main: links/web has the new files."] }, { link: "api", ok: true, said: ["main is up to date with origin/main."] }] } } });
  render(<AutomaticPage S={S()} refresh={vi.fn()} onOpenSection={vi.fn()} />);
  const row = await find();
  expect(within(row).getByRole("group", { name: "When the linked folders are caught up" })).toBeTruthy();
  expect(row.textContent).toMatch(/Last caught up .*2026.*, by the clock: Moved links\/web forward \(3 commits\)\./);
  expect(row.textContent).toMatch(/links\/api: main is up to date with origin\/main\./);
});

test("Activity's Automatic work: what's on and what's off, read-only, with the way to its switches in Settings", async () => {
  const on = page();
  on.drive = { ...on.drive, night: true, nightFrom: "02:00", nightTo: "04:30", restart: true, restartAt: "04:00" };
  const asked = camp({ "/api/home": on });
  const onOpen = vi.fn();
  const trigger = { name: "my-prs", kind: "github-pr", link: "web", describe: true, enabled: true, task: "x", created: "", seen: 2 };
  const { unmount } = render(<AutomaticSummary S={S({ triggers: [trigger, { ...trigger, name: "off", enabled: false }, { ...trigger, name: "issues", kind: "github-issue" }] })} onOpen={onOpen} />);
  const list = await screen.findByRole("list", { name: "Automatic work" });
  expect(within(list).getAllByRole("listitem").map((l) => l.textContent)).toEqual([
    "Morning briefOn, at 08:00", "AI news in the briefOff", "Weekly retroOff", "Ticket debriefOff", "Night shiftOn, from 02:00 to 04:30", "Nightly restartOn, at 04:00", "Linked folders caught upOff", "Your pull requestsWatching",
    "Feedback on a pull request starts workOn for 1 repository"]);
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Settings, Automatic work" }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(asked.filter((a) => a.startsWith("POST"))).toEqual([]);
  unmount();

  // With the brief off, its news has no line; nothing watched and no trigger say so.
  const off = page();
  off.drive = { ...off.drive, brief: false };
  camp({ "/api/home": off });
  render(<AutomaticSummary S={S({ settings: { prWatch: false } })} onOpen={onOpen} />);
  const quiet = await screen.findByRole("list", { name: "Automatic work" });
  expect(within(quiet).getAllByRole("listitem").map((l) => l.textContent)).toEqual([
    "Morning briefOff", "Weekly retroOff", "Ticket debriefOff", "Night shiftOff", "Nightly restartOff", "Linked folders caught upOff", "Your pull requestsNot watching", "Feedback on a pull request starts workOff"]);
});
