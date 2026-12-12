// Pure rules for the Standup view (standup.ts) and daily browser state (standup.store.ts):
// row order, days in status, blocked, needs work, Done cut-off, month-first dates, and daily rollover.

import { afterEach, describe, expect, test } from "vitest";
import {
  addParkingTopic,
  clearStandupDay,
  clearStandupNotes,
  createStandupNote,
  deleteStandupNote,
  isStandupNoteEmpty,
  loadStandupDay,
  restartStandupRound,
  ROUND_LAPSE_MS,
  todayKey,
  loadStandupNotes,
  markPersonSpoken,
  removeParkingTopic,
  saveStandupDay,
  saveStandupNotes,
  standupNotesKey,
  tickStandupClocks,
  updateStandupNote,
} from "../stores/standup.store.ts";
import { FIVE_COLUMNS, STANDUP_NOW, THREE_COLUMNS, makeStandup, makeTicket } from "./standup.fixtures.ts";
import {
  columnTone,
  daysInStatus,
  doneEarlierFor,
  formatClock,
  formatReadAge,
  formatStandupDate,
  isDoneEarlier,
  isReadStale,
  lastWorkingDayStart,
  openWorkEpics,
  openWorkRows,
  openWorkTickets,
  personRows,
  personSummary,
  shortName,
  shuffleOrder,
  summaryLine,
  ticketMark,
  trackLabel,
} from "./standup.ts";

afterEach(() => {
  clearStandupDay();
  localStorage.clear();
});

describe("row order", () => {
  test("orders flagged first, then furthest along in-flight, then first column, then recent Done", () => {
    const recent = new Date(STANDUP_NOW.getTime() - 2 * 3_600_000).toISOString();
    const tickets = [
      makeTicket({ key: "MP-1", summary: "Done recent", column: 4, assignee: "u1", since: recent }),
      makeTicket({ key: "MP-2", summary: "To Do", column: 0, assignee: "u1", since: recent }),
      makeTicket({ key: "MP-3", summary: "In Progress", column: 1, assignee: "u1", since: recent }),
      makeTicket({ key: "MP-4", summary: "QA", column: 2, assignee: "u1", since: recent }),
      makeTicket({ key: "MP-5", summary: "Deploy ready", column: 3, assignee: "u1", since: recent }),
      makeTicket({ key: "MP-6", summary: "Flagged in progress", column: 1, assignee: "u1", since: recent, flagged: true, flagNote: "Waiting on API" }),
    ];

    const { rows } = personRows(tickets, "u1", FIVE_COLUMNS.length, STANDUP_NOW);
    expect(rows.map((t) => t.key)).toEqual(["MP-6", "MP-5", "MP-4", "MP-3", "MP-2", "MP-1"]);
  });

  test("works on boards with any number of columns (not hard-coded to five)", () => {
    const recent = new Date(STANDUP_NOW.getTime() - 3_600_000).toISOString();
    const tickets = [
      makeTicket({ key: "A-1", summary: "Done", column: 2, assignee: "u1", since: recent }),
      makeTicket({ key: "A-2", summary: "To Do", column: 0, assignee: "u1", since: recent }),
      makeTicket({ key: "A-3", summary: "In Progress", column: 1, assignee: "u1", since: recent }),
      makeTicket({ key: "A-4", summary: "Blocked To Do", column: 0, assignee: "u1", since: recent, flagged: true }),
    ];

    const { rows } = personRows(tickets, "u1", THREE_COLUMNS.length, STANDUP_NOW);
    expect(rows.map((t) => t.key)).toEqual(["A-4", "A-3", "A-2", "A-1"]);
    expect(columnTone(0, THREE_COLUMNS)).toBe("todo");
    expect(columnTone(1, THREE_COLUMNS)).toBe("prog");
    expect(columnTone(2, THREE_COLUMNS)).toBe("done");
  });
});

describe("days in status and track labels", () => {
  test("counts whole days since the last status change", () => {
    const threeAndHalfDaysAgo = new Date(STANDUP_NOW.getTime() - (3 * 24 + 14) * 3_600_000).toISOString();
    const fiveHoursAgo = new Date(STANDUP_NOW.getTime() - 5 * 3_600_000).toISOString();
    const future = new Date(STANDUP_NOW.getTime() + 3_600_000).toISOString();

    expect(daysInStatus(threeAndHalfDaysAgo, STANDUP_NOW)).toBe(3);
    expect(daysInStatus(fiveHoursAgo, STANDUP_NOW)).toBe(0);
    expect(daysInStatus(future, STANDUP_NOW)).toBe(0);
    expect(daysInStatus("", STANDUP_NOW)).toBeNull();
    expect(daysInStatus("not-a-date", STANDUP_NOW)).toBeNull();
  });

  test("labels first column 'not started', last column 'done', and middle columns by days", () => {
    const threeDaysAgo = new Date(STANDUP_NOW.getTime() - 3 * 86_400_000 - 1000).toISOString();
    const twoHoursAgo = new Date(STANDUP_NOW.getTime() - 2 * 3_600_000).toISOString();

    expect(trackLabel(makeTicket({ key: "T-1", summary: "a", column: 0, since: threeDaysAgo }), 5, STANDUP_NOW)).toBe("not started");
    expect(trackLabel(makeTicket({ key: "T-2", summary: "b", column: 2, since: threeDaysAgo }), 5, STANDUP_NOW)).toBe("3 d here");
    expect(trackLabel(makeTicket({ key: "T-3", summary: "c", column: 1, since: twoHoursAgo }), 5, STANDUP_NOW)).toBe("today");
    expect(trackLabel(makeTicket({ key: "T-4", summary: "d", column: 4, since: threeDaysAgo }), 5, STANDUP_NOW)).toBe("done");
    expect(trackLabel(makeTicket({ key: "T-5", summary: "e", column: 1, since: "" }), 5, STANDUP_NOW)).toBe("");
  });
});

describe("blocked and needs work", () => {
  test("counts blocked strictly by Jira flag and needsWork by zero tickets in the first column", () => {
    const tickets = [
      makeTicket({ key: "B-1", summary: "Flagged", column: 1, assignee: "u1", flagged: true, flagNote: "Blocked on QA env" }),
      makeTicket({ key: "B-2", summary: "QA", column: 2, assignee: "u1" }),
      makeTicket({ key: "B-3", summary: "Small todo", column: 0, assignee: "u2", points: 0.5 }),
    ];

    const s1 = personSummary(tickets, "u1", 5, STANDUP_NOW);
    expect(s1).toEqual({ inFlight: 2, blocked: 1, upNext: 0, needsWork: true });
    expect(summaryLine(s1)).toBe("2 in flight · 1 blocked · nothing up next");

    // One small ticket in the first column is enough to not need work.
    const s2 = personSummary(tickets, "u2", 5, STANDUP_NOW);
    expect(s2).toEqual({ inFlight: 0, blocked: 0, upNext: 1, needsWork: false });
    expect(summaryLine(s2)).toBe("0 in flight · 1 up next");

    // Person with zero tickets needs work.
    const s3 = personSummary(tickets, "u-empty", 5, STANDUP_NOW);
    expect(s3).toEqual({ inFlight: 0, blocked: 0, upNext: 0, needsWork: true });
    expect(summaryLine(s3)).toBe("0 in flight · nothing up next");
  });
});

describe("Done cut-off (previous weekday in local time)", () => {
  test("rolls back to Friday on Monday and Sunday, and one day on Tue–Sat", () => {
    // Monday Dec 14, 2026 → Friday Dec 11, 2026 00:00 local
    const mon = lastWorkingDayStart(new Date(2026, 11, 14, 10, 0, 0));
    expect([mon.getFullYear(), mon.getMonth(), mon.getDate(), mon.getHours()]).toEqual([2026, 11, 11, 0]);

    // Sunday Dec 13, 2026 → Friday Dec 11, 2026 00:00 local
    const sun = lastWorkingDayStart(new Date(2026, 11, 13, 15, 0, 0));
    expect([sun.getFullYear(), sun.getMonth(), sun.getDate(), sun.getHours()]).toEqual([2026, 11, 11, 0]);

    // Friday Dec 11, 2026 → Thursday Dec 10, 2026 00:00 local
    const fri = lastWorkingDayStart(STANDUP_NOW);
    expect([fri.getFullYear(), fri.getMonth(), fri.getDate(), fri.getHours()]).toEqual([2026, 11, 10, 0]);
  });

  test("excludes Done tickets from before the last working day and counts them in doneEarlier", () => {
    const justBeforeCutoff = new Date(2026, 11, 9, 23, 59, 0).toISOString();
    const atCutoff = new Date(2026, 11, 10, 0, 0, 0).toISOString();
    const todayDone = new Date(2026, 11, 11, 8, 0, 0).toISOString();

    const oldDone = makeTicket({ key: "D-1", summary: "Old done", column: 4, assignee: "u1", since: justBeforeCutoff });
    const edgeDone = makeTicket({ key: "D-2", summary: "Boundary done", column: 4, assignee: "u1", since: atCutoff });
    const newDone = makeTicket({ key: "D-3", summary: "Today done", column: 4, assignee: "u1", since: todayDone });
    const oldInProgress = makeTicket({ key: "D-4", summary: "Long in progress", column: 1, assignee: "u1", since: justBeforeCutoff });

    expect(isDoneEarlier(oldDone, 5, STANDUP_NOW)).toBe(true);
    expect(isDoneEarlier(edgeDone, 5, STANDUP_NOW)).toBe(false);
    expect(isDoneEarlier(newDone, 5, STANDUP_NOW)).toBe(false);
    expect(isDoneEarlier(oldInProgress, 5, STANDUP_NOW)).toBe(false);

    const { rows, doneEarlier } = personRows([oldDone, edgeDone, newDone, oldInProgress], "u1", 5, STANDUP_NOW);
    expect(rows.map((t) => t.key)).toEqual(["D-4", "D-2", "D-3"]);
    expect(doneEarlier).toBe(1);

    const standup = makeStandup({ tickets: [oldDone, edgeDone, newDone], doneEarlier: { u1: 1 } });
    expect(doneEarlierFor(standup, "u1", STANDUP_NOW)).toBe(1);
  });
});

describe("formatting, names, open work, and daily store", () => {
  test("formats month-first dates, clocks, read age, ticket marks, and disambiguated short names", () => {
    expect(formatStandupDate(STANDUP_NOW)).toBe("Fri 12/11/2026");
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(167)).toBe("02:47");
    expect(formatReadAge(1_000_000, 1_030_000)).toBe("Read from Jira just now");
    expect(formatReadAge(1_000_000, 1_180_000)).toBe("Read from Jira 3 min ago");
    expect(isReadStale(null, 2_000_000)).toBe(false);
    expect(isReadStale(1_000_000, 1_059_999)).toBe(false);
    expect(isReadStale(1_000_000, 1_060_000)).toBe(false);
    expect(isReadStale(1_000_000, 1_060_001)).toBe(true);
    expect(ticketMark("Story")).toBe("story");
    expect(ticketMark("Bug")).toBe("bug");
    expect(ticketMark("Sub-task")).toBe("task");

    const people = [
      { id: "1", name: "Alex Chen", initials: "AC" },
      { id: "2", name: "Alex Rivera", initials: "AR" },
      { id: "3", name: "Kira Wu", initials: "KW" },
    ];
    expect(shortName(people[0], people)).toBe("Alex C.");
    expect(shortName(people[1], people)).toBe("Alex R.");
    expect(shortName(people[2], people)).toBe("Kira");
  });

  test("filters open work by epic and lists distinct epics", () => {
    const s = makeStandup();
    expect(openWorkEpics(s.tickets)).toEqual([
      "All",
      "Design Compliance",
      "Skills Library",
      "Mira Artifacts",
      "Integrations",
      "Mira Studio",
    ]);
    const design = openWorkTickets(s.tickets, "Design Compliance");
    expect(design.every((t) => t.assignee === null && t.epic?.name === "Design Compliance")).toBe(true);
    expect(design.length).toBe(3);
  });

  test("groups open-work sub-tasks directly under their parent Story and preserves order", () => {
    const epicStudio = { key: "MP-10", name: "Mira Studio" };
    const epicDesign = { key: "MP-11", name: "Design Compliance" };
    const tickets = [
      // Sub-task appearing before its parent still groups beneath it
      makeTicket({ key: "MP-901", type: "Sub-task", summary: "First child of 900", assignee: null, epic: null, parent: "MP-900" }),
      // Assigned parent Story (not in Open work)
      makeTicket({ key: "MP-800", summary: "Assigned story", assignee: "acc-ra", epic: epicStudio }),
      // Top-level Story A (in Open work)
      makeTicket({ key: "MP-900", summary: "Story A", assignee: null, epic: epicStudio }),
      // Orphan sub-task whose parent MP-800 is assigned (not in Open work)
      makeTicket({ key: "MP-801", type: "Sub-task", summary: "Orphan of assigned story", assignee: null, epic: null, parent: "MP-800" }),
      // Top-level Story B
      makeTicket({ key: "MP-910", summary: "Story B", assignee: null, epic: epicDesign }),
      // Second sub-task of Story A (interleaved after Story B)
      makeTicket({ key: "MP-902", type: "Sub-task", summary: "Second child of 900", assignee: null, epic: null, parent: "MP-900", flagged: true, flagNote: "Waiting on spec" }),
      // Orphan sub-task whose parent is out of the sprint altogether
      makeTicket({ key: "MP-777", type: "Sub-task", summary: "Orphan of done/out-of-sprint story", assignee: null, epic: null, parent: "MP-700" }),
    ];

    const all = openWorkRows(tickets, "All");
    expect(all.map((r) => ({ key: r.ticket.key, indented: r.indented, orphanParent: r.orphanParent }))).toEqual([
      { key: "MP-900", indented: false, orphanParent: null },
      { key: "MP-901", indented: true, orphanParent: null },
      { key: "MP-902", indented: true, orphanParent: null },
      { key: "MP-801", indented: false, orphanParent: "MP-800" },
      { key: "MP-910", indented: false, orphanParent: null },
      { key: "MP-777", indented: false, orphanParent: "MP-700" },
    ]);

    // Filtering by a parent's epic keeps its indented sub-tasks grouped beneath it.
    const studioOnly = openWorkRows(tickets, "Mira Studio");
    expect(studioOnly.map((r) => ({ key: r.ticket.key, indented: r.indented }))).toEqual([
      { key: "MP-900", indented: false },
      { key: "MP-901", indented: true },
      { key: "MP-902", indented: true },
    ]);

    // Sub-tasks do not contribute epic filter chips even if epic is present on a malformed payload.
    const withStaleEpic = [
      ...tickets,
      makeTicket({ key: "MP-903", type: "Sub-task", summary: "Stale epic on subtask", assignee: null, epic: { key: "MP-99", name: "Ghost Epic" }, parent: "MP-700" }),
    ];
    expect(openWorkEpics(withStaleEpic)).toEqual(["All", "Mira Studio", "Design Compliance"]);
  });

  test("persists spoken, clocks, and parking lot for today and resets on a new day", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = tickStandupClocks(day, "acc-ra", STANDUP_NOW);
    day = tickStandupClocks(day, "acc-ra", STANDUP_NOW);
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");
    saveStandupDay(day, STANDUP_NOW.getTime());

    // A reload a few minutes on is the same round.
    const sameDay = loadStandupDay(new Date(STANDUP_NOW.getTime() + 5 * 60 * 1000));
    expect(sameDay.spoken).toEqual(["acc-ra"]);
    expect(sameDay.total).toBe(2);
    expect(sameDay.secs["acc-ra"]).toBe(2);
    expect(sameDay.lot).toHaveLength(1);
    expect(sameDay.lot[0].text).toBe("Holiday on-call");

    const afterRemove = removeParkingTopic(sameDay, sameDay.lot[0].id);
    expect(afterRemove.lot).toHaveLength(0);

    // Next calendar day starts clean.
    const nextDay = loadStandupDay(new Date(2026, 11, 12, 9, 0, 0));
    expect(nextDay.spoken).toEqual([]);
    expect(nextDay.total).toBe(0);
    expect(nextDay.lot).toEqual([]);
  });

  test("starts a new round once the view has been closed a while, keeping the parking lot", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = tickStandupClocks(day, "acc-ra", STANDUP_NOW);
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");
    saveStandupDay(day, STANDUP_NOW.getTime());

    const atLimit = loadStandupDay(new Date(STANDUP_NOW.getTime() + ROUND_LAPSE_MS));
    expect(atLimit.spoken).toEqual(["acc-ra"]);

    const later = loadStandupDay(new Date(STANDUP_NOW.getTime() + ROUND_LAPSE_MS + 1000));
    expect(later.spoken).toEqual([]);
    expect(later.secs).toEqual({});
    expect(later.total).toBe(0);
    expect(later.lot.map((t) => t.text)).toEqual(["Holiday on-call"]);

    // State saved before the view kept a time has no round to carry on.
    localStorage.setItem("camp-standup-day", JSON.stringify({ ...day, seen: undefined }));
    expect(loadStandupDay(STANDUP_NOW).spoken).toEqual([]);
    expect(loadStandupDay(STANDUP_NOW).lot).toHaveLength(1);
  });

  test("Start over clears the round, and a tick past midnight starts the new day", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = tickStandupClocks(day, "acc-ra", STANDUP_NOW);
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");

    const again = restartStandupRound(day);
    expect(again.spoken).toEqual([]);
    expect(again.secs).toEqual({});
    expect(again.total).toBe(0);
    expect(again.lot).toHaveLength(1);

    const tomorrow = new Date(STANDUP_NOW.getTime() + 24 * 60 * 60 * 1000);
    const rolled = tickStandupClocks(day, "acc-ra", tomorrow);
    expect(rolled).toEqual({ day: todayKey(tomorrow), spoken: [], secs: {}, total: 0, lot: [] });
  });
});

describe("shuffleOrder (Fisher-Yates)", () => {
  test("shuffles deterministically with an injectable random source without mutating input", () => {
    const input = ["A", "B", "C", "D"];
    const snapshot = [...input];

    // random() => 0 always picks j = 0:
    // i=3: swap(3,0) -> [D,B,C,A]; i=2: swap(2,0) -> [C,B,D,A]; i=1: swap(1,0) -> [B,C,D,A]
    expect(shuffleOrder(input, () => 0)).toEqual(["B", "C", "D", "A"]);
    // random() near 1 picks j = i every time (identity order).
    expect(shuffleOrder(input, () => 0.999999)).toEqual(["A", "B", "C", "D"]);

    // Fixed sequence of random draws.
    const seq = [0.25, 0.5, 0]; // i=3 -> j=1; i=2 -> j=1; i=1 -> j=0
    let idx = 0;
    expect(shuffleOrder(input, () => seq[idx++] ?? 0)).toEqual(["C", "A", "D", "B"]);

    // Original array is untouched.
    expect(input).toEqual(snapshot);
  });

  test("handles empty, single-element, and out-of-range random values safely", () => {
    let calls = 0;
    const countRandom = () => { calls++; return 0.5; };
    expect(shuffleOrder([], countRandom)).toEqual([]);
    expect(shuffleOrder(["only"], countRandom)).toEqual(["only"]);
    expect(calls).toBe(0);

    // Clamps NaN, negative, and >= 1 random values without producing undefined entries.
    const weird = [Number.NaN, -5, 1, 2];
    let i = 0;
    const result = shuffleOrder(["A", "B", "C", "D", "E"], () => weird[i++] ?? 0);
    expect(result).toHaveLength(5);
    expect([...result].sort()).toEqual(["A", "B", "C", "D", "E"]);
  });
});

describe("per-board Parking Lot notes store", () => {
  test("keys storage per Jira board, isolates boards, and supports create, edit, delete", () => {
    expect(standupNotesKey(6982)).toBe("camp-standup-notes-6982");
    expect(standupNotesKey(null)).toBe("camp-standup-notes-default");
    expect(standupNotesKey(undefined)).toBe("camp-standup-notes-default");

    const t1 = new Date("2026-12-11T09:00:00.000Z");
    const t2 = new Date("2026-12-11T09:05:00.000Z");
    const t3 = new Date("2026-12-11T09:10:00.000Z");

    const first = createStandupNote([], { title: "Release freeze", text: "- [ ] Confirm QA sign-off" }, t1);
    const second = createStandupNote(first.notes, { title: "On-call handoff", text: "Dana covers Friday" }, t2);
    saveStandupNotes(10, second.notes);

    // Board 20 has its own separate notes.
    const board20 = createStandupNote([], { title: "Board 20 retro", text: "Different board" }, t1);
    saveStandupNotes(20, board20.notes);

    expect(loadStandupNotes(10).map((n) => n.title)).toEqual(["On-call handoff", "Release freeze"]);
    expect(loadStandupNotes(20).map((n) => n.title)).toEqual(["Board 20 retro"]);

    // Editing updates timestamp and moves the edited note to the top.
    const edited = updateStandupNote(loadStandupNotes(10), first.note.id, { text: "- [x] Confirm QA sign-off" }, t3);
    saveStandupNotes(10, edited);
    expect(loadStandupNotes(10).map((n) => n.title)).toEqual(["Release freeze", "On-call handoff"]);
    expect(loadStandupNotes(10)[0].text).toBe("- [x] Confirm QA sign-off");

    // Deleting removes only that note; clearing removes the board's key.
    const afterDelete = deleteStandupNote(loadStandupNotes(10), second.note.id);
    saveStandupNotes(10, afterDelete);
    expect(loadStandupNotes(10).map((n) => n.title)).toEqual(["Release freeze"]);
    expect(loadStandupNotes(20).map((n) => n.title)).toEqual(["Board 20 retro"]);

    clearStandupNotes(10);
    expect(loadStandupNotes(10)).toEqual([]);
    expect(loadStandupNotes(20)).toHaveLength(1);
  });

  test("omits blank notes on save and ignores malformed localStorage entries on load", () => {
    const empty = createStandupNote([], {}, STANDUP_NOW);
    expect(isStandupNoteEmpty(empty.note)).toBe(true);
    saveStandupNotes(10, empty.notes);
    expect(localStorage.getItem(standupNotesKey(10))).toBeNull();

    localStorage.setItem(standupNotesKey(10), JSON.stringify([
      null,
      { id: "", title: "No id", text: "bad" },
      { id: "n1", title: "   ", text: "   " },
      { id: "n2", title: "Valid note", text: "Body", created: "2026-12-10T00:00:00.000Z", updated: "2026-12-11T00:00:00.000Z" },
      { id: "n2", title: "Duplicate id", text: "Ignored" },
    ]));
    const loaded = loadStandupNotes(10);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].title).toBe("Valid note");

    localStorage.setItem(standupNotesKey(10), "{not valid json");
    expect(loadStandupNotes(10)).toEqual([]);
  });
});
