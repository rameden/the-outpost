// Pure rules for the Standup view (standup.ts) and daily browser state (standup.store.ts):
// row order, days in status, blocked, needs work, Done cut-off, month-first dates, and daily rollover.

import { afterEach, describe, expect, test } from "vitest";
import {
  addParkingTopic,
  clearStandupDay,
  clearStandupGroups,
  clearStandupNotes,
  createStandupGroup,
  createStandupNote,
  deleteStandupGroup,
  deleteStandupNote,
  emptyStandupGroups,
  GROUP_PALETTE_SIZE,
  isStandupNoteEmpty,
  loadStandupDay,
  loadStandupGroups,
  loadStandupNotes,
  markPersonSpoken,
  moveStandupGroup,
  removeParkingTopic,
  renameStandupGroup,
  reorderStandupGroups,
  restartStandupRound,
  ROUND_LAPSE_MS,
  saveStandupDay,
  saveStandupGroups,
  saveStandupNotes,
  setPersonGroup,
  setStandupGroupPinLast,
  standupGroupsKey,
  standupNotesKey,
  SUGGESTED_STANDUP_GROUPS,
  syncStandupGroupsOrder,
  todayKey,
  updateStandupNote,
} from "../stores/standup.store.ts";
import { FIVE_COLUMNS, FIXTURE_PEOPLE, STANDUP_NOW, THREE_COLUMNS, makeStandup, makeTicket } from "./standup.fixtures.ts";
import {
  applyGroupOrderToPeople,
  columnTone,
  daysInStatus,
  doneEarlierFor,
  formatReadAge,
  formatStandupDate,
  hasGroupedPeople,
  isDoneEarlier,
  isReadStale,
  lastWorkingDayStart,
  moveGroupRun,
  moveMemberOnRoute,
  movePersonWithinGroup,
  openWorkEpics,
  openWorkRows,
  openWorkTickets,
  orderPeopleByGroups,
  personRows,
  personSummary,
  reorderGroupRun,
  routeGroupRuns,
  shortName,
  shuffleGroupedPeople,
  shuffleOrder,
  summaryLine,
  teamSummary,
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
  test("formats month-first dates, read age, ticket marks, and disambiguated short names", () => {
    expect(formatStandupDate(STANDUP_NOW)).toBe("Fri 12/11/2026");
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

  test("persists spoken and parking lot for today, ignores legacy clock fields, and resets on a new day", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");
    saveStandupDay(day, STANDUP_NOW.getTime());

    // A reload a few minutes on is the same round.
    const sameDay = loadStandupDay(new Date(STANDUP_NOW.getTime() + 5 * 60 * 1000));
    expect(sameDay.spoken).toEqual(["acc-ra"]);
    expect(sameDay.lot).toHaveLength(1);
    expect(sameDay.lot[0].text).toBe("Holiday on-call");

    // Legacy saved state that still has clock fields loads safely and drops them.
    localStorage.setItem("camp-standup-day", JSON.stringify({
      day: todayKey(STANDUP_NOW),
      spoken: ["acc-ra"],
      secs: { "acc-ra": 95 },
      total: 180,
      lot: [{ id: "lot-1", text: "Legacy topic", by: "Kira Wu" }],
      seen: STANDUP_NOW.getTime(),
    }));
    const fromLegacy = loadStandupDay(new Date(STANDUP_NOW.getTime() + 60_000));
    expect(fromLegacy).toEqual({
      day: todayKey(STANDUP_NOW),
      spoken: ["acc-ra"],
      lot: [{ id: "lot-1", text: "Legacy topic", by: "Kira Wu" }],
    });
    expect("secs" in fromLegacy).toBe(false);
    expect("total" in fromLegacy).toBe(false);

    const afterRemove = removeParkingTopic(sameDay, sameDay.lot[0].id);
    expect(afterRemove.lot).toHaveLength(0);

    // Next calendar day starts clean.
    const nextDay = loadStandupDay(new Date(2026, 11, 12, 9, 0, 0));
    expect(nextDay.spoken).toEqual([]);
    expect(nextDay.lot).toEqual([]);
  });

  test("starts a new round once the view has been closed a while, keeping the parking lot", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");
    saveStandupDay(day, STANDUP_NOW.getTime());

    const atLimit = loadStandupDay(new Date(STANDUP_NOW.getTime() + ROUND_LAPSE_MS));
    expect(atLimit.spoken).toEqual(["acc-ra"]);

    const later = loadStandupDay(new Date(STANDUP_NOW.getTime() + ROUND_LAPSE_MS + 1000));
    expect(later.spoken).toEqual([]);
    expect(later.lot.map((t) => t.text)).toEqual(["Holiday on-call"]);

    // State saved before the view kept a time has no round to carry on.
    localStorage.setItem("camp-standup-day", JSON.stringify({ ...day, seen: undefined }));
    expect(loadStandupDay(STANDUP_NOW).spoken).toEqual([]);
    expect(loadStandupDay(STANDUP_NOW).lot).toHaveLength(1);
  });

  test("Start over clears who has spoken while keeping the parking lot", () => {
    let day = loadStandupDay(STANDUP_NOW);
    day = markPersonSpoken(day, "acc-ra");
    day = addParkingTopic(day, "Holiday on-call", "Kira Wu");

    const again = restartStandupRound(day);
    expect(again.spoken).toEqual([]);
    expect(again.lot).toHaveLength(1);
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

// Deterministic LCG PRNG for seeded shuffle tests.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("per-board team groups store", () => {
  test("keys storage per board, isolates boards, picks palette colours by index, and supports create/rename/assign/delete", () => {
    expect(standupGroupsKey(6982)).toBe("camp-standup-groups-6982");
    expect(standupGroupsKey(null)).toBe("camp-standup-groups-default");
    expect(standupGroupsKey(undefined)).toBe("camp-standup-groups-default");
    expect(SUGGESTED_STANDUP_GROUPS).toEqual(["Engineers", "QA", "UX", "Exec"]);

    let st = emptyStandupGroups();
    const gEng = createStandupGroup(st, "Engineers", "g-eng");
    st = gEng.state;
    const gQa = createStandupGroup(st, "QA", "g-qa");
    st = gQa.state;
    const gUx = createStandupGroup(st, "UX", "g-ux");
    st = gUx.state;

    // Default colours picked from the fixed palette by index (0, 1, 2).
    expect(st.groups.map((g) => [g.name, g.color])).toEqual([
      ["Engineers", 0],
      ["QA", 1],
      ["UX", 2],
    ]);

    // Rejects blank and case-insensitive duplicates.
    expect(createStandupGroup(st, "   ").group).toBeNull();
    expect(createStandupGroup(st, "engineers").group).toBeNull();

    // One group per member: reassigning moves the member cleanly.
    st = setPersonGroup(st, "acc-ra", "g-eng");
    st = setPersonGroup(st, "acc-da", "g-qa");
    st = setPersonGroup(st, "acc-ra", "g-ux");
    expect(st.members).toEqual({ "acc-ra": "g-ux", "acc-da": "g-qa" });

    // Rename preserves members, colour, and pinLast; allows case-only rename on self, rejects collision with another group.
    const renamed = renameStandupGroup(st, "g-qa", "Quality");
    expect(renamed.renamed).toBe(true);
    st = renamed.state;
    expect(st.groups.find((g) => g.id === "g-qa")).toEqual({ id: "g-qa", name: "Quality", color: 1, pinLast: false });
    expect(renameStandupGroup(st, "g-qa", "quality").renamed).toBe(true);
    expect(renameStandupGroup(st, "g-qa", "engineers").renamed).toBe(false);
    expect(renameStandupGroup(st, "g-qa", "  ").renamed).toBe(false);

    // Persists per board and isolates other boards.
    saveStandupGroups(10, st);
    const b20 = createStandupGroup(emptyStandupGroups(), "Platform", "g-plat").state;
    saveStandupGroups(20, b20);
    expect(loadStandupGroups(10)).toEqual(st);
    expect(loadStandupGroups(20).groups.map((g) => g.name)).toEqual(["Platform"]);

    // Deleting a group moves its members back to Ungrouped without touching other groups.
    const afterDelete = deleteStandupGroup(st, "g-ux");
    expect(afterDelete.groups.map((g) => g.id)).toEqual(["g-eng", "g-qa"]);
    expect(afterDelete.members).toEqual({ "acc-da": "g-qa" });

    // Creating a new group after deletion reuses the freed palette slot (2) instead of colliding.
    const gOps = createStandupGroup(afterDelete, "Ops", "g-ops");
    expect(gOps.group?.color).toBe(2);
    expect(gOps.group!.color).toBeLessThan(GROUP_PALETTE_SIZE);

    clearStandupGroups(10);
    expect(loadStandupGroups(10)).toEqual(emptyStandupGroups());
    expect(loadStandupGroups(20).groups).toHaveLength(1);
  });

  test("sanitizes malformed localStorage payloads and removes empty state on save", () => {
    saveStandupGroups(10, emptyStandupGroups());
    expect(localStorage.getItem(standupGroupsKey(10))).toBeNull();

    localStorage.setItem(standupGroupsKey(10), JSON.stringify({
      groups: [
        null,
        { id: "", name: "Bad", color: 0 },
        { id: "g1", name: "Engineers", color: 999 },
        { id: "g1", name: "DupId", color: 1 },
        { id: "g2", name: "engineers", color: 2 },
        { id: "g3", name: "QA", color: 3 },
      ],
      members: {
        "acc-ra": "g1",
        "acc-da": "missing-group",
        "acc-kw": 42,
      },
    }));

    const loaded = loadStandupGroups(10);
    expect(loaded).toEqual({
      groups: [
        { id: "g1", name: "Engineers", color: 0, pinLast: false },
        { id: "g3", name: "QA", color: 3, pinLast: false },
      ],
      members: { "acc-ra": "g1" },
    });

    localStorage.setItem(standupGroupsKey(10), "{broken");
    expect(loadStandupGroups(10)).toEqual(emptyStandupGroups());
  });

  test("defaults Exec (case-insensitive, trimmed) to pinLast=true on create and legacy load, while preserving explicit saved overrides", () => {
    let st = emptyStandupGroups();
    const gEng = createStandupGroup(st, "Engineers", "g-eng");
    expect(gEng.group?.pinLast).toBe(false);
    st = gEng.state;

    const gExec = createStandupGroup(st, "  exec  ", "g-exec");
    expect(gExec.group).toMatchObject({ id: "g-exec", name: "exec", pinLast: true });
    st = gExec.state;

    // Explicit toggle off persists and survives reload without silently reverting to true.
    st = setStandupGroupPinLast(st, "g-exec", false);
    st = setStandupGroupPinLast(st, "g-eng", true);
    saveStandupGroups(10, st);
    expect(loadStandupGroups(10).groups).toEqual([
      { id: "g-eng", name: "Engineers", color: 0, pinLast: true },
      { id: "g-exec", name: "exec", color: 1, pinLast: false },
    ]);

    // Renaming a group does not silently change its pinLast setting.
    const renamed = renameStandupGroup(st, "g-eng", "Platform");
    expect(renamed.state.groups.find((g) => g.id === "g-eng")?.pinLast).toBe(true);

    // Old saved data without pinLast: non-Exec defaults to false, existing Exec defaults to true.
    localStorage.setItem(standupGroupsKey(20), JSON.stringify({
      groups: [
        { id: "old-eng", name: "Engineers", color: 0 },
        { id: "old-qa", name: "QA", color: 1 },
        { id: "old-exec", name: "EXEC", color: 2 },
      ],
      members: { "acc-ra": "old-eng", "acc-da": "old-exec" },
    }));
    const migrated = loadStandupGroups(20);
    expect(migrated.groups).toEqual([
      { id: "old-eng", name: "Engineers", color: 0, pinLast: false },
      { id: "old-qa", name: "QA", color: 1, pinLast: false },
      { id: "old-exec", name: "EXEC", color: 2, pinLast: true },
    ]);
    expect(migrated.members).toEqual({ "acc-ra": "old-eng", "acc-da": "old-exec" });
  });
});

describe("grouped ordering, grouped shuffle, and group-safe manual reorder", () => {
  const six = FIXTURE_PEOPLE.slice(0, 6); // ra, da, kw, kg, ny, st

  function sampleGroups() {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "UX", "g-ux").state;
    // Deliberately interleaved assignments across `six`, plus one hidden member in `members`
    st = setPersonGroup(st, "acc-ra", "g-eng");
    st = setPersonGroup(st, "acc-kw", "g-eng");
    st = setPersonGroup(st, "acc-da", "g-qa");
    st = setPersonGroup(st, "acc-st", "g-qa");
    st = setPersonGroup(st, "acc-eb", "g-ux"); // hidden: NOT in `six`
    // acc-kg and acc-ny remain Ungrouped
    return st;
  }

  test("orderPeopleByGroups makes every group contiguous and places Ungrouped at the end", () => {
    const groups = sampleGroups();
    const ordered = orderPeopleByGroups(six, groups);
    expect(ordered.map((p) => p.id)).toEqual([
      "acc-ra", "acc-kw", // Engineers (first seen at index 0)
      "acc-da", "acc-st", // QA (first seen at index 1)
      "acc-kg", "acc-ny", // Ungrouped at the end
    ]);

    const runs = routeGroupRuns(ordered, groups);
    expect(runs.map((r) => ({ id: r.id, name: r.name, color: r.color, start: r.start, end: r.end }))).toEqual([
      { id: "g-eng", name: "Engineers", color: 0, start: 0, end: 1 },
      { id: "g-qa", name: "QA", color: 1, start: 2, end: 3 },
      { id: null, name: "Ungrouped", color: null, start: 4, end: 5 },
    ]);

    // When nobody visible is grouped, order is unchanged and hasGroupedPeople is false.
    const onlyHiddenGrouped = setPersonGroup(
      createStandupGroup(emptyStandupGroups(), "UX", "g-ux").state,
      "acc-eb",
      "g-ux",
    );
    expect(hasGroupedPeople(six, onlyHiddenGrouped)).toBe(false);
    expect(orderPeopleByGroups(six, onlyHiddenGrouped).map((p) => p.id)).toEqual(six.map((p) => p.id));
  });

  test("shuffleGroupedPeople shuffles both group order and members within each group while keeping every group contiguous and Ungrouped at the end", () => {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "UX", "g-ux").state;
    // 9 visible people: 3 Engineers, 2 QA, 2 UX, 2 Ungrouped + 1 hidden Engineer (acc-eb)
    const visible = FIXTURE_PEOPLE.slice(0, 9);
    for (const id of ["acc-ra", "acc-da", "acc-kw", "acc-eb"]) st = setPersonGroup(st, id, "g-eng");
    for (const id of ["acc-kg", "acc-ny"]) st = setPersonGroup(st, id, "g-qa");
    for (const id of ["acc-st", "acc-ss"]) st = setPersonGroup(st, id, "g-ux");
    // acc-jp, acc-ml are Ungrouped

    const snapshot = visible.map((p) => p.id);
    const seenGroupOrders = new Set<string>();
    const seenEngOrders = new Set<string>();
    const seenUngroupedOrders = new Set<string>();

    for (let seed = 1; seed <= 25; seed++) {
      const shuffled = shuffleGroupedPeople(visible, st, seededRandom(seed));

      // Same visible people, hidden person never leaked in, input untouched.
      expect(shuffled).toHaveLength(visible.length);
      expect(shuffled.map((p) => p.id).sort()).toEqual([...snapshot].sort());
      expect(shuffled.some((p) => p.id === "acc-eb")).toBe(false);

      // Every group appears in exactly ONE contiguous run, and Ungrouped is always last.
      const runs = routeGroupRuns(shuffled, st);
      expect(runs).toHaveLength(4);
      expect(runs.map((r) => r.id).slice(0, 3).sort()).toEqual(["g-eng", "g-qa", "g-ux"]);
      expect(runs[3].id).toBeNull();
      expect(runs[3].people.map((p) => p.id).sort()).toEqual(["acc-jp", "acc-ml"]);

      seenGroupOrders.add(runs.slice(0, 3).map((r) => r.id).join(","));
      seenEngOrders.add(runs.find((r) => r.id === "g-eng")!.people.map((p) => p.id).join(","));
      seenUngroupedOrders.add(runs[3].people.map((p) => p.id).join(","));
    }

    // Confirmed both group order and intra-group member order (including Ungrouped) actually vary across seeds.
    expect(seenGroupOrders.size).toBeGreaterThan(1);
    expect(seenEngOrders.size).toBeGreaterThan(1);
    expect(seenUngroupedOrders.size).toBeGreaterThan(1);
    expect(visible.map((p) => p.id)).toEqual(snapshot);

    // Deterministic with the same seed.
    const a = shuffleGroupedPeople(visible, st, seededRandom(42));
    const b = shuffleGroupedPeople(visible, st, seededRandom(42));
    expect(a.map((p) => p.id)).toEqual(b.map((p) => p.id));

    // When no one is grouped, matches plain shuffleOrder with the same random source.
    expect(shuffleGroupedPeople(visible, emptyStandupGroups(), seededRandom(7)).map((p) => p.id))
      .toEqual(shuffleOrder(visible, seededRandom(7)).map((p) => p.id));
  });

  test("shuffleGroupedPeople keeps a locked group at its exact slot index (start, middle, or end) while shuffling unlocked groups and all members", () => {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "Exec", "g-exec").state; // defaults to pinLast=true (locked)

    // 9 visible people: Eng (kw, kg), QA (ny, st), Ungrouped (ss, jp, ml), Exec (ra, da) + hidden Exec (eb)
    const visible = FIXTURE_PEOPLE.slice(0, 9);
    for (const id of ["acc-ra", "acc-da", "acc-eb"]) st = setPersonGroup(st, id, "g-exec");
    for (const id of ["acc-kw", "acc-kg"]) st = setPersonGroup(st, id, "g-eng");
    for (const id of ["acc-ny", "acc-st"]) st = setPersonGroup(st, id, "g-qa");

    // Case 1: Exec locked at the END (slot 3): [Eng, QA, Ungrouped, Exec(L)].
    const execAtEnd = applyGroupOrderToPeople(visible, ["g-eng", "g-qa", "g-exec"], st);
    expect(routeGroupRuns(execAtEnd, st).map((r) => r.id)).toEqual(["g-eng", "g-qa", null, "g-exec"]);

    const seenUnlockedAtEnd = new Set<string>();
    const seenExecMembers = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const shuffled = shuffleGroupedPeople(execAtEnd, st, seededRandom(seed * 2654435761));
      expect(shuffled).toHaveLength(visible.length);
      expect(shuffled.some((p) => p.id === "acc-eb")).toBe(false);
      const runs = routeGroupRuns(shuffled, st);
      expect(runs.map((r) => r.id).slice(2)).toEqual([null, "g-exec"]);
      expect(runs.slice(0, 2).map((r) => r.id).sort()).toEqual(["g-eng", "g-qa"]);
      expect(orderPeopleByGroups(shuffled, st).map((p) => p.id)).toEqual(shuffled.map((p) => p.id));
      seenUnlockedAtEnd.add(runs.slice(0, 2).map((r) => r.id).join(","));
      seenExecMembers.add(runs[3].people.map((p) => p.id).join(","));
    }
    expect(seenUnlockedAtEnd.size).toBe(2);
    expect(seenExecMembers.size).toBe(2);

    // Case 2: Exec dragged to the START (slot 0): [Exec(L), Eng, QA, Ungrouped].
    const execAtStart = applyGroupOrderToPeople(visible, ["g-exec", "g-eng", "g-qa"], st);
    expect(routeGroupRuns(execAtStart, st).map((r) => r.id)).toEqual(["g-exec", "g-eng", "g-qa", null]);

    const seenUnlockedAtStart = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const shuffled = shuffleGroupedPeople(execAtStart, st, seededRandom(seed * 2654435761));
      const runs = routeGroupRuns(shuffled, st);
      expect(runs[0].id).toBe("g-exec");
      expect(runs[3].id).toBeNull();
      expect(runs.slice(1, 3).map((r) => r.id).sort()).toEqual(["g-eng", "g-qa"]);
      seenUnlockedAtStart.add(runs.slice(1, 3).map((r) => r.id).join(","));
    }
    expect(seenUnlockedAtStart.size).toBe(2);

    // Case 3: Exec dragged to the MIDDLE (slot 1): [Eng, Exec(L), QA, Ungrouped].
    const execInMiddle = applyGroupOrderToPeople(visible, ["g-eng", "g-exec", "g-qa"], st);
    expect(routeGroupRuns(execInMiddle, st).map((r) => r.id)).toEqual(["g-eng", "g-exec", "g-qa", null]);

    const seenMiddleSlots = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const shuffled = shuffleGroupedPeople(execInMiddle, st, seededRandom(seed * 2654435761));
      const runs = routeGroupRuns(shuffled, st);
      expect(runs[1].id).toBe("g-exec"); // stays locked at slot 1
      expect(runs[3].id).toBeNull(); // Ungrouped stays in last free slot
      expect([runs[0].id, runs[2].id].sort()).toEqual(["g-eng", "g-qa"]);
      seenMiddleSlots.add(`${runs[0].id},${runs[2].id}`);
    }
    expect(seenMiddleSlots.size).toBe(2);
  });

  test("shuffleGroupedPeople supports multiple locked groups and all-locked groups while still shuffling members inside every group", () => {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "Leadership", "g-lead").state;
    st = createStandupGroup(st, "UX", "g-ux").state;
    st = createStandupGroup(st, "Exec", "g-exec").state; // locked by default
    st = setStandupGroupPinLast(st, "g-lead", true);

    // 10 visible people across 5 groups (2 each): [Eng, Lead(L), QA, UX, Exec(L)] -> no Ungrouped.
    const visible = FIXTURE_PEOPLE.slice(0, 10);
    st = setPersonGroup(st, "acc-ra", "g-eng");
    st = setPersonGroup(st, "acc-da", "g-eng");
    st = setPersonGroup(st, "acc-kw", "g-lead");
    st = setPersonGroup(st, "acc-kg", "g-lead");
    st = setPersonGroup(st, "acc-ny", "g-qa");
    st = setPersonGroup(st, "acc-st", "g-qa");
    st = setPersonGroup(st, "acc-ss", "g-ux");
    st = setPersonGroup(st, "acc-jp", "g-ux");
    st = setPersonGroup(st, "acc-ml", "g-exec");
    st = setPersonGroup(st, "acc-tc", "g-exec");

    const ordered = applyGroupOrderToPeople(visible, ["g-eng", "g-lead", "g-qa", "g-ux", "g-exec"], st);
    expect(routeGroupRuns(ordered, st).map((r) => r.id)).toEqual(["g-eng", "g-lead", "g-qa", "g-ux", "g-exec"]);

    const seenUnlocked = new Set<string>();
    const seenLeadMembers = new Set<string>();
    const seenExecMembers = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const shuffled = shuffleGroupedPeople(ordered, st, seededRandom(seed * 2654435761));
      const runs = routeGroupRuns(shuffled, st);
      expect(runs[1].id).toBe("g-lead");
      expect(runs[4].id).toBe("g-exec");
      expect([runs[0].id, runs[2].id, runs[3].id].sort()).toEqual(["g-eng", "g-qa", "g-ux"]);
      seenUnlocked.add(`${runs[0].id},${runs[2].id},${runs[3].id}`);
      seenLeadMembers.add(runs[1].people.map((p) => p.id).join(","));
      seenExecMembers.add(runs[4].people.map((p) => p.id).join(","));
    }
    expect(seenUnlocked.size).toBeGreaterThan(2);
    expect(seenLeadMembers.size).toBe(2);
    expect(seenExecMembers.size).toBe(2);

    // All groups locked: every group keeps its exact slot index, members still shuffle inside each.
    let allLocked = st;
    for (const g of allLocked.groups) allLocked = setStandupGroupPinLast(allLocked, g.id, true);
    const seenEngMembers = new Set<string>();
    for (let seed = 1; seed <= 25; seed++) {
      const shuffled = shuffleGroupedPeople(ordered, allLocked, seededRandom(seed * 2654435761));
      const runs = routeGroupRuns(shuffled, allLocked);
      expect(runs.map((r) => r.id)).toEqual(["g-eng", "g-lead", "g-qa", "g-ux", "g-exec"]);
      seenEngMembers.add(runs[0].people.map((p) => p.id).join(","));
    }
    expect(seenEngMembers.size).toBe(2);

    // Drag-reordering a locked group still works freely, and subsequent shuffles keep its new slot.
    const moved = reorderGroupRun(ordered, "g-exec", "g-eng", false, st);
    expect(routeGroupRuns(moved, st).map((r) => r.id)).toEqual(["g-exec", "g-eng", "g-lead", "g-qa", "g-ux"]);
    for (let seed = 1; seed <= 20; seed++) {
      const reshuffled = shuffleGroupedPeople(moved, st, seededRandom(seed));
      const runs = routeGroupRuns(reshuffled, st);
      expect(runs[0].id).toBe("g-exec");
      expect(runs[2].id).toBe("g-lead");
    }
  });

  test("store group reordering and syncStandupGroupsOrder keep empty groups in place", () => {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "UX", "g-ux").state; // empty on route
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "Exec", "g-exec").state;

    // Drag Exec before Engineers.
    const dragged = reorderStandupGroups(st, "g-exec", "g-eng", false);
    expect(dragged.groups.map((g) => g.id)).toEqual(["g-exec", "g-eng", "g-ux", "g-qa"]);

    // Move UX down one step.
    const stepped = moveStandupGroup(dragged, "g-ux", 1);
    expect(stepped.groups.map((g) => g.id)).toEqual(["g-exec", "g-eng", "g-qa", "g-ux"]);
    // Out-of-bounds move is a no-op.
    expect(moveStandupGroup(stepped, "g-exec", -1)).toBe(stepped);

    // Sync visible order [g-qa, g-eng, g-exec] while keeping empty g-ux at slot 1.
    const synced = syncStandupGroupsOrder(st, ["g-qa", "g-eng", "g-exec"]);
    expect(synced.groups.map((g) => g.id)).toEqual(["g-qa", "g-ux", "g-eng", "g-exec"]);
  });

  test("moveMemberOnRoute moves members across teams, between specific members, to/from Ungrouped, and into empty teams", () => {
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = createStandupGroup(st, "Exec", "g-exec").state; // empty initially, locked
    st = setPersonGroup(st, "acc-ra", "g-eng");
    st = setPersonGroup(st, "acc-kw", "g-eng");
    st = setPersonGroup(st, "acc-da", "g-qa");
    st = setPersonGroup(st, "acc-st", "g-qa");
    // acc-kg, acc-ny are Ungrouped
    const ordered = orderPeopleByGroups(six, st); // [ra, kw (eng), da, st (qa), kg, ny (ung)]

    // Drop Ryley between Dana and Sam (after Dana) in QA.
    const movedBetween = moveMemberOnRoute(ordered, st, "acc-ra", { kind: "member", personId: "acc-da", after: true });
    expect(movedBetween.groupsState.members["acc-ra"]).toBe("g-qa");
    expect(movedBetween.people.map((p) => p.id)).toEqual([
      "acc-kw", "acc-da", "acc-ra", "acc-st", "acc-kg", "acc-ny",
    ]);

    // Drop Sam before Dana within the same team (QA).
    const sameTeam = moveMemberOnRoute(movedBetween.people, movedBetween.groupsState, "acc-st", {
      kind: "member",
      personId: "acc-da",
      after: false,
    });
    expect(sameTeam.people.map((p) => p.id)).toEqual([
      "acc-kw", "acc-st", "acc-da", "acc-ra", "acc-kg", "acc-ny",
    ]);

    // Drop Ryley onto Ungrouped bucket.
    const toUngrouped = moveMemberOnRoute(sameTeam.people, sameTeam.groupsState, "acc-ra", {
      kind: "group",
      groupId: null,
    });
    expect(toUngrouped.groupsState.members["acc-ra"]).toBeUndefined();
    expect(toUngrouped.people.map((p) => p.id)).toEqual([
      "acc-kw", "acc-st", "acc-da", "acc-kg", "acc-ny", "acc-ra",
    ]);

    // Drop Ungrouped Kenji onto empty locked Exec: places Exec at the end (after Ungrouped).
    const toEmptyExec = moveMemberOnRoute(toUngrouped.people, toUngrouped.groupsState, "acc-kg", {
      kind: "group",
      groupId: "g-exec",
    });
    expect(toEmptyExec.groupsState.members["acc-kg"]).toBe("g-exec");
    expect(routeGroupRuns(toEmptyExec.people, toEmptyExec.groupsState).map((r) => r.id)).toEqual([
      "g-eng", "g-qa", null, "g-exec",
    ]);
  });

  test("movePersonWithinGroup blocks cross-group moves and moveGroupRun reorders whole named groups ahead of Ungrouped", () => {
    const groups = sampleGroups();
    const ordered = orderPeopleByGroups(six, groups); // [ra, kw (eng), da, st (qa), kg, ny (ungrouped)]

    // Within Engineers: swap kw up.
    expect(movePersonWithinGroup(ordered, 1, -1, groups).map((p) => p.id)).toEqual([
      "acc-kw", "acc-ra", "acc-da", "acc-st", "acc-kg", "acc-ny",
    ]);
    // Crossing boundary (kw down into QA) is a no-op so contiguity cannot break.
    expect(movePersonWithinGroup(ordered, 1, 1, groups).map((p) => p.id)).toEqual(ordered.map((p) => p.id));
    // Within Ungrouped: swap ny up.
    expect(movePersonWithinGroup(ordered, 5, -1, groups).map((p) => p.id)).toEqual([
      "acc-ra", "acc-kw", "acc-da", "acc-st", "acc-ny", "acc-kg",
    ]);

    // Move QA group above Engineers; Ungrouped stays at the end.
    const qaFirst = moveGroupRun(ordered, "g-qa", -1, groups);
    expect(qaFirst.map((p) => p.id)).toEqual([
      "acc-da", "acc-st", "acc-ra", "acc-kw", "acc-kg", "acc-ny",
    ]);
    // Moving QA further up is a no-op.
    expect(moveGroupRun(qaFirst, "g-qa", -1, groups).map((p) => p.id)).toEqual(qaFirst.map((p) => p.id));
  });

  test("teamSummary aggregates in-flight, blocked, and up-next counts across visible people only", () => {
    const data = makeStandup();
    const subset = data.people.slice(0, 2); // Ryley + Dana
    const agg = teamSummary(data.tickets, subset, data.columns.length, STANDUP_NOW);
    const s0 = personSummary(data.tickets, subset[0].id, data.columns.length, STANDUP_NOW);
    const s1 = personSummary(data.tickets, subset[1].id, data.columns.length, STANDUP_NOW);
    expect(agg.inFlight).toBe(s0.inFlight + s1.inFlight);
    expect(agg.blocked).toBe(s0.blocked + s1.blocked);
    expect(agg.upNext).toBe(s0.upNext + s1.upNext);
  });
});
