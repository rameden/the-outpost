// Standup view: full-screen daily standup read from the chosen Jira board's active sprint.
// Goes round the team one person at a time (or all visible teammates together in View All) with
// Waypoints, Open work (one-click Jira assigning with optimistic move and Undo), Parking lot,
// and People & Team groups management.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../components/Dialog.tsx";
import { errorText, statusOf } from "../services/api.service.ts";
import { assignStandupTicket, fetchStandup, saveStandupSettings, undoConflictOf, undoStandupAssign } from "../services/standup.service.ts";
import {
  addParkingTopic,
  createStandupGroup,
  createStandupNote,
  deleteStandupGroup,
  deleteStandupNote,
  emptyStandupDay,
  emptyStandupGroups,
  isStandupNoteEmpty,
  loadStandupDay,
  loadStandupGroups,
  loadStandupNotes,
  markPersonSpoken,
  removeParkingTopic,
  renameStandupGroup,
  reorderStandupGroups,
  restartStandupRound,
  saveStandupDay,
  saveStandupGroups,
  saveStandupNotes,
  setPersonGroup,
  setStandupGroupPinLast,
  syncStandupGroupsOrder,
  todayKey,
  updateStandupNote,
  type StandupDayState,
  type StandupGroupsState,
  type StandupNote,
} from "../stores/standup.store.ts";
import type { CampState, Standup as StandupData, StandupPerson, StandupTicket } from "../types/camp.ts";
import { Banner, Button, EmptyState, IconButton, Input, Toast, Toaster } from "../parts/parts.tsx";
import { cx } from "../utils/format.ts";
import { AllView } from "./AllView.tsx";
import { OpenWork } from "./OpenWork.tsx";
import { ParkingLot } from "./ParkingLot.tsx";
import { PeoplePanel } from "./PeoplePanel.tsx";
import { useOpenWorkWindow } from "./popout.ts";
import { Route } from "./Route.tsx";
import {
  applyGroupOrderToPeople,
  clampStop,
  colorSlot,
  doneEarlierFor,
  formatReadAge,
  formatStandupDate,
  isReadStale,
  moveMemberOnRoute,
  orderPeopleByGroups,
  personRows,
  personSummary,
  routeGroupRuns,
  shortName,
  shuffleGroupedPeople,
  summaryLine,
  type MemberDropTarget,
} from "./standup.ts";
import { Waypoints } from "./Waypoints.tsx";

// Full-screen Standup stylesheet, loaded with the lazy view rather than the main page.
import "../styles/standup-view.css";
import { VelocitySpot } from "../velocity/spot.tsx";

export interface StandupProps {
  S: CampState | null;
  onClose: () => void;
  onOpenConnectors?: () => void;
  onRefreshCamp?: () => void;
  initialAt?: number;
  now?: Date;
}

type LoadKind = "loading" | "ready" | "no-jira" | "no-board" | "no-sprint" | "error";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; data: StandupData; readAt: number; refreshing: boolean; refreshError: string | null }
  | { kind: "no-jira" }
  | { kind: "no-board" }
  | { kind: "no-sprint"; message: string }
  | { kind: "error"; message: string };

type AssignNotice =
  | {
      kind: "assigned";
      key: string;
      personId: string;
      personName: string;
      previousAssignee: string | null;
      pending: boolean;
    }
  | {
      kind: "error";
      key: string;
      action: "assign" | "undo";
      message: string;
    }
  | {
      // Undo refused: the ticket changed hands in Jira after the assign; who has it now (null: nobody).
      kind: "changed";
      key: string;
      currentName: string | null;
    };

// What an assign came to stays, with its Undo, until the next assign or the next person:
// the catalog's Toast goes by itself after its life, so it is given a day.
const TOLD_STAYS = 24 * 60 * 60 * 1000;

function classifyInitialError(err: unknown): Exclude<LoadState, { kind: "loading" | "ready" }> {
  const message = errorText(err);
  const status = statusOf(err);
  if (/jira isn['’]t (linked|connected)|connect jira/i.test(message)) return { kind: "no-jira" };
  if (/pick a jira board|no (standup )?board/i.test(message)) return { kind: "no-board" };
  if (status === 404 || /no active sprint/i.test(message)) return { kind: "no-sprint", message };
  return { kind: "error", message };
}

export function Standup({ S, onClose, onOpenConnectors, onRefreshCamp, initialAt = 0, now }: StandupProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const peopleBtnRef = useRef<HTMLButtonElement>(null);
  const parkRef = useRef<HTMLInputElement>(null);

  const initialSetup: LoadKind | null = S && !S.jira?.connected
    ? "no-jira"
    : S && S.jira?.connected && S.settings?.standup?.boardId == null
      ? "no-board"
      : null;

  const [load, setLoad] = useState<LoadState>(() =>
    initialSetup === "no-jira" ? { kind: "no-jira" } : initialSetup === "no-board" ? { kind: "no-board" } : { kind: "loading" },
  );
  const [at, setAt] = useState(initialAt);
  const [viewAll, setViewAll] = useState(false);
  const [allAssignId, setAllAssignId] = useState<string | null>(null);
  const [epic, setEpic] = useState("All");
  const [parkText, setParkText] = useState("");
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [peopleSaving, setPeopleSaving] = useState(false);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => S?.settings?.standup?.hidden ?? []);
  const [knownNames, setKnownNames] = useState<Map<string, string>>(() => {
    const m = new Map<string, string>();
    for (const p of S?.settings?.standup?.people ?? []) if (p.name) m.set(p.id, p.name);
    return m;
  });
  const [viewNow, setViewNow] = useState<Date>(() => now ?? new Date());
  const [day, setDay] = useState<StandupDayState>(() => loadStandupDay(now ?? new Date()));
  const dayRef = useRef(day);
  dayRef.current = day;
  const boardId = S?.settings?.standup?.boardId ?? null;
  const [notesState, setNotesState] = useState<{ boardId: number | null; notes: StandupNote[] }>(() => ({
    boardId,
    notes: loadStandupNotes(boardId),
  }));
  const [groupsState, setGroupsState] = useState<{ boardId: number | null; state: StandupGroupsState }>(() => ({
    boardId,
    state: loadStandupGroups(boardId),
  }));
  const [fresh, setFresh] = useState<{ key: string; seq: number } | null>(null);
  const [notice, setNotice] = useState<AssignNotice | null>(null);
  // Open work in a window of its own (popout.ts), so a shared standup doesn't show it.
  const openWorkWindow = useOpenWorkWindow();
  const [popBlocked, setPopBlocked] = useState(false);
  const opSeqRef = useRef(0);
  const ticketOpRef = useRef<Map<string, number>>(new Map());
  // Changes to a ticket still waiting for Jira's answer, by ticket: a read that comes back meanwhile
  // may have been taken before the change landed there, so it doesn't speak for these.
  const pendingOpRef = useRef<Map<string, number>>(new Map());
  const settleOp = useCallback((key: string, seq: number) => { if (pendingOpRef.current.get(key) === seq) pendingOpRef.current.delete(key); }, []);
  const noticeOpRef = useRef(0);
  const refreshingRef = useRef(false);
  const mountedRef = useRef(true);
  const timeBaseRef = useRef<{ nowRef: Date | undefined; baseMs: number; realMs: number }>({
    nowRef: now,
    baseMs: (now ?? new Date()).getTime(),
    realMs: Date.now(),
  });
  if (timeBaseRef.current.nowRef !== now) {
    timeBaseRef.current = { nowRef: now, baseMs: (now ?? new Date()).getTime(), realMs: Date.now() };
  }
  const currentTimeMs = useCallback(() => {
    if (!now) return Date.now();
    const { baseMs, realMs } = timeBaseRef.current;
    return baseMs + (Date.now() - realMs);
  }, [now]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Sync hidden list and saved names when CampState updates.
  const campHidden = S?.settings?.standup?.hidden;
  const campPeople = S?.settings?.standup?.people;
  useEffect(() => {
    if (campHidden) setHiddenIds(campHidden);
    if (campPeople?.length) {
      setKnownNames((prev) => {
        const next = new Map(prev);
        for (const p of campPeople) if (p.name) next.set(p.id, p.name);
        return next;
      });
    }
  }, [campHidden, campPeople]);

  // Persist today's standup state (spoken, parking lot) whenever it changes.
  useEffect(() => {
    saveStandupDay(day, currentTimeMs());
  }, [day, currentTimeMs]);

  // Stamp `seen` when the view closes so ROUND_LAPSE_MS runs from close time.
  useEffect(() => {
    return () => { saveStandupDay(dayRef.current, currentTimeMs()); };
  }, [currentTimeMs]);

  // Reload per-board Parking Lot notes whenever the selected Jira board changes.
  useEffect(() => {
    setNotesState((prev) => (prev.boardId === boardId ? prev : { boardId, notes: loadStandupNotes(boardId) }));
  }, [boardId]);

  // Persist per-board Parking Lot notes only against the matching boardId.
  useEffect(() => {
    if (notesState.boardId === boardId) {
      saveStandupNotes(notesState.boardId, notesState.notes);
    }
  }, [notesState, boardId]);

  // Reload per-board Team groups whenever the selected Jira board changes.
  useEffect(() => {
    setGroupsState((prev) => (prev.boardId === boardId ? prev : { boardId, state: loadStandupGroups(boardId) }));
  }, [boardId]);

  // Persist per-board Team groups only against the matching boardId.
  useEffect(() => {
    if (groupsState.boardId === boardId) {
      saveStandupGroups(groupsState.boardId, groupsState.state);
    }
  }, [groupsState, boardId]);

  const loadData = useCallback(async (isRefresh: boolean) => {
    if (initialSetup === "no-jira") { setLoad({ kind: "no-jira" }); return; }
    if (initialSetup === "no-board") { setLoad({ kind: "no-board" }); return; }
    if (isRefresh && refreshingRef.current) return;

    refreshingRef.current = true;
    // What you change while this read is out (or changed just before, with Jira's answer still to
    // come) is newer than what the read can know: those tickets stay as they are here.
    const began = opSeqRef.current;
    const pendingAtStart = new Map(pendingOpRef.current);
    setLoad((prev) => {
      if (isRefresh && prev.kind === "ready") {
        return { ...prev, refreshing: true, refreshError: null };
      }
      return { kind: "loading" };
    });

    try {
      const data = await fetchStandup();
      if (!mountedRef.current) return;
      const stamp = currentTimeMs();
      const nowDate = new Date(stamp);
      setViewNow(nowDate);
      setDay((prev) => (prev.day === todayKey(nowDate) ? prev : emptyStandupDay(nowDate)));
      setKnownNames((prev) => {
        const next = new Map(prev);
        for (const p of data.people) next.set(p.id, p.name);
        return next;
      });
      setAt((prev) => clampStop(prev, data.people.length));
      const newer = (seq: number | undefined, key?: string) => seq !== undefined && (seq > began || (key !== undefined && pendingAtStart.get(key) === seq));
      for (const [key, seq] of ticketOpRef.current) if (!newer(seq, key)) ticketOpRef.current.delete(key);
      const mine = new Set(ticketOpRef.current.keys());
      // The notice (and its Undo) goes with the read unless it's for one of those changes.
      const noticeKept = [...mine].some((key) => ticketOpRef.current.get(key) === noticeOpRef.current);
      if (!noticeKept) {
        noticeOpRef.current = ++opSeqRef.current;
        setFresh(null);
        setNotice(null);
      }
      setLoad((prev) => {
        const kept = prev.kind === "ready" ? prev.data.tickets.filter((t) => mine.has(t.key)) : [];
        const tickets = kept.length ? data.tickets.map((t) => kept.find((k) => k.key === t.key) ?? t) : data.tickets;
        return { kind: "ready", data: kept.length ? { ...data, tickets } : data, readAt: stamp, refreshing: false, refreshError: null };
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setLoad((prev) => {
        if (prev.kind === "ready") {
          return { ...prev, refreshing: false, refreshError: errorText(err) };
        }
        return classifyInitialError(err);
      });
    } finally {
      refreshingRef.current = false;
    }
  }, [initialSetup, currentTimeMs]);

  useEffect(() => {
    let cancelled = false;
    if (initialSetup === "no-jira") { setLoad({ kind: "no-jira" }); return; }
    if (initialSetup === "no-board") { setLoad({ kind: "no-board" }); return; }
    refreshingRef.current = true;
    setLoad({ kind: "loading" });
    fetchStandup().then(
      (data) => {
        if (cancelled) return;
        refreshingRef.current = false;
        const stamp = currentTimeMs();
        setViewNow(new Date(stamp));
        setKnownNames((prev) => {
          const next = new Map(prev);
          for (const p of data.people) next.set(p.id, p.name);
          return next;
        });
        setAt((prev) => clampStop(prev, data.people.length));
        setLoad({ kind: "ready", data, readAt: stamp, refreshing: false, refreshError: null });
      },
      (err) => {
        if (cancelled) return;
        refreshingRef.current = false;
        setLoad(classifyInitialError(err));
      },
    );
    return () => {
      cancelled = true;
      refreshingRef.current = false;
    };
  }, [initialSetup, currentTimeMs]);

  const rawData = load.kind === "ready" ? load.data : null;
  const activeGroups = useMemo(
    () => (groupsState.boardId === boardId ? groupsState.state : emptyStandupGroups()),
    [groupsState, boardId],
  );
  const people = useMemo(
    () => (rawData ? orderPeopleByGroups(rawData.people, activeGroups) : []),
    [rawData, activeGroups],
  );
  const data = useMemo(
    () => (rawData ? { ...rawData, people } : null),
    [rawData, people],
  );
  const lotIndex = people.length;
  const clampedAt = clampStop(at, lotIndex);
  const currentPerson = clampedAt < lotIndex ? people[clampedAt] ?? null : null;

  // Who receives one-click Open work assignments: in per-person view it's the active speaker
  // (null on Parking lot); in View All it defaults to the active speaker (or first visible person)
  // and can be switched right in Open work.
  const assignTarget = useMemo(() => {
    if (!viewAll) return currentPerson;
    if (allAssignId) {
      const picked = people.find((p) => p.id === allAssignId);
      if (picked) return picked;
    }
    return currentPerson ?? people[0] ?? null;
  }, [viewAll, currentPerson, allAssignId, people]);

  // Re-read Jira when returning to the window if the last read is over a minute old.
  const readAt = load.kind === "ready" ? load.readAt : null;
  const isRefreshing = load.kind === "ready" && load.refreshing;
  useEffect(() => {
    if (readAt === null) return;
    const refreshIfStale = () => {
      const nowMs = currentTimeMs();
      const nowDate = new Date(nowMs);
      setViewNow(nowDate);
      setDay((prev) => (prev.day === todayKey(nowDate) ? prev : emptyStandupDay(nowDate)));
      if (refreshingRef.current || isRefreshing) return;
      if (isReadStale(readAt, nowMs)) void loadData(true);
    };
    const onVisible = () => {
      if (!document.hidden) refreshIfStale();
    };
    window.addEventListener("focus", refreshIfStale);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refreshIfStale);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [readAt, isRefreshing, currentTimeMs, loadData]);

  const spokenSet = useMemo(() => new Set(day.spoken), [day.spoken]);
  const spokenCount = useMemo(
    () => people.filter((p) => spokenSet.has(p.id)).length,
    [people, spokenSet],
  );

  const go = useCallback((target: number | "prev" | "next") => {
    if (!data) return;
    const total = data.people.length;
    const next = target === "next"
      ? clampStop(clampedAt + 1, total)
      : target === "prev"
        ? clampStop(clampedAt - 1, total)
        : clampStop(target, total);
    if (viewAll) {
      // Jumping from View All to any stop exits All without falsely marking anyone spoken.
      noticeOpRef.current = ++opSeqRef.current;
      setFresh(null);
      setNotice(null);
      setViewAll(false);
      setAt(next);
      return;
    }
    if (next === clampedAt) return;
    // Moving forward from a person marks them as having spoken; moving back does not.
    if (clampedAt < total && next > clampedAt) {
      const leaving = data.people[clampedAt];
      if (leaving) setDay((prev) => markPersonSpoken(prev, leaving.id));
    }
    noticeOpRef.current = ++opSeqRef.current;
    setFresh(null);
    setNotice(null);
    setAt(next);
  }, [data, clampedAt, viewAll]);

  const handleToggleAll = useCallback(() => {
    setViewAll((wasAll) => {
      if (!wasAll) {
        setAllAssignId(currentPerson?.id ?? people[0]?.id ?? null);
      }
      return !wasAll;
    });
  }, [currentPerson?.id, people]);

  const setTicketAssignee = useCallback((key: string, assignee: string | null) => {
    setLoad((prev) => (prev.kind === "ready" ? {
      ...prev,
      data: {
        ...prev.data,
        tickets: prev.data.tickets.map((t) => (t.key === key ? { ...t, assignee } : t)),
      },
    } : prev));
  }, []);

  const replaceTicket = useCallback((ticket: StandupTicket) => {
    setLoad((prev) => (prev.kind === "ready" ? {
      ...prev,
      data: {
        ...prev.data,
        tickets: prev.data.tickets.map((t) => (t.key === ticket.key ? ticket : t)),
      },
    } : prev));
  }, []);

  const handleAssign = useCallback((key: string) => {
    if (!data || !assignTarget) return;
    const existing = data.tickets.find((t) => t.key === key);
    if (!existing) return;
    const targetId = assignTarget.id;
    const targetName = assignTarget.name;
    const localPrev = existing.assignee;
    const seq = ++opSeqRef.current;
    ticketOpRef.current.set(key, seq);
    pendingOpRef.current.set(key, seq);
    noticeOpRef.current = seq;

    setTicketAssignee(key, targetId);
    setFresh({ key, seq });
    setNotice({
      kind: "assigned",
      key,
      personId: targetId,
      personName: targetName,
      previousAssignee: localPrev,
      pending: true,
    });

    void assignStandupTicket(key, targetId).then(
      (res) => {
        settleOp(key, seq);
        if (ticketOpRef.current.get(key) === seq) replaceTicket(res.ticket);
        if (noticeOpRef.current === seq) {
          setNotice({
            kind: "assigned",
            key,
            personId: targetId,
            personName: targetName,
            previousAssignee: res.previousAssignee,
            pending: false,
          });
        }
      },
      (err) => {
        settleOp(key, seq);
        if (ticketOpRef.current.get(key) === seq) setTicketAssignee(key, localPrev);
        setFresh((prev) => (prev && prev.key === key && prev.seq === seq ? null : prev));
        setNotice({ kind: "error", key, action: "assign", message: errorText(err) });
      },
    );
  }, [data, assignTarget, setTicketAssignee, replaceTicket, settleOp]);

  const handleUndo = useCallback(() => {
    if (!notice || notice.kind !== "assigned" || notice.pending) return;
    const { key, personId, previousAssignee } = notice;
    const seq = ++opSeqRef.current;
    ticketOpRef.current.set(key, seq);
    pendingOpRef.current.set(key, seq);
    noticeOpRef.current = seq;

    setTicketAssignee(key, previousAssignee);
    setFresh((prev) => (prev && prev.key === key ? null : prev));
    setNotice(null);

    // Sends who the assign set (personId): if Jira has someone else now, the camp changes nothing.
    void undoStandupAssign(key, previousAssignee, personId).then(
      (res) => {
        settleOp(key, seq);
        if (ticketOpRef.current.get(key) === seq) replaceTicket(res.ticket);
      },
      (err) => {
        settleOp(key, seq);
        const conflict = undoConflictOf(err);
        if (!conflict) {
          if (ticketOpRef.current.get(key) === seq) setTicketAssignee(key, personId);
          setNotice({ kind: "error", key, action: "undo", message: errorText(err) });
          return;
        }
        // Show the ticket where Jira has it now, and say who that is.
        const current = conflict.current;
        if (ticketOpRef.current.get(key) === seq) setTicketAssignee(key, current?.id ?? null);
        if (current) setKnownNames((prev) => (prev.has(current.id) ? prev : new Map(prev).set(current.id, current.name)));
        setNotice({ kind: "changed", key, currentName: current?.name ?? null });
      },
    );
  }, [notice, setTicketAssignee, replaceTicket, settleOp]);

  const parkTopic = useCallback(() => {
    const clean = parkText.trim();
    if (!clean) return;
    const by = !viewAll && currentPerson ? currentPerson.name : "the team";
    setDay((prev) => addParkingTopic(prev, clean, by));
    setParkText("");
  }, [parkText, viewAll, currentPerson]);

  const removeTopic = useCallback((id: string) => {
    setDay((prev) => removeParkingTopic(prev, id));
  }, []);

  const boardNotes = useMemo(
    () => (notesState.boardId === boardId ? notesState.notes : []),
    [notesState, boardId],
  );
  const boardNoteCount = useMemo(
    () => boardNotes.filter((n) => !isStandupNoteEmpty(n)).length,
    [boardNotes],
  );

  const handleAddBoardNote = useCallback((): string => {
    const { note } = createStandupNote([], {}, new Date(currentTimeMs()));
    setNotesState((prev) => ({
      boardId: prev.boardId,
      notes: [note, ...prev.notes],
    }));
    return note.id;
  }, [currentTimeMs]);

  const handleEditBoardNote = useCallback((id: string, change: { title?: string; text?: string }) => {
    const stamp = new Date(currentTimeMs());
    setNotesState((prev) => ({
      boardId: prev.boardId,
      notes: updateStandupNote(prev.notes, id, change, stamp),
    }));
  }, [currentTimeMs]);

  const handleDeleteBoardNote = useCallback((id: string) => {
    setNotesState((prev) => ({
      boardId: prev.boardId,
      notes: deleteStandupNote(prev.notes, id),
    }));
  }, []);

  const keepFocusAfterGroupChange = useCallback((nextGroups: StandupGroupsState) => {
    if (!rawData || !currentPerson) return;
    const nextOrdered = orderPeopleByGroups(rawData.people, nextGroups);
    const idx = nextOrdered.findIndex((p) => p.id === currentPerson.id);
    if (idx >= 0) setAt(idx);
  }, [rawData, currentPerson]);

  const handleCreateGroup = useCallback((name: string): boolean => {
    const { state: next, group } = createStandupGroup(activeGroups, name);
    if (!group) return false;
    setGroupsState({ boardId, state: next });
    return true;
  }, [activeGroups, boardId]);

  const handleRenameGroup = useCallback((groupId: string, name: string): boolean => {
    const { state: next, renamed } = renameStandupGroup(activeGroups, groupId, name);
    if (!renamed) return false;
    setGroupsState({ boardId, state: next });
    return true;
  }, [activeGroups, boardId]);

  const handleDeleteGroup = useCallback((groupId: string) => {
    const next = deleteStandupGroup(activeGroups, groupId);
    setGroupsState({ boardId, state: next });
    keepFocusAfterGroupChange(next);
  }, [activeGroups, boardId, keepFocusAfterGroupChange]);

  const handleToggleGroupPinLast = useCallback((groupId: string, pinLast: boolean) => {
    const next = setStandupGroupPinLast(activeGroups, groupId, pinLast);
    if (next === activeGroups) return;
    setGroupsState({ boardId, state: next });
    keepFocusAfterGroupChange(next);
  }, [activeGroups, boardId, keepFocusAfterGroupChange]);

  const persistPeople = useCallback(async (
    nextPeople: StandupPerson[],
    nextHidden: string[],
    reloadAfter = false,
    resetToStart = false,
  ) => {
    setPeopleSaving(true);
    setPeopleError(null);
    const keepId = currentPerson?.id ?? null;
    try {
      const saved = await saveStandupSettings({
        people: nextPeople.map((p) => ({ id: p.id, name: p.name })),
        hidden: nextHidden,
      });
      setHiddenIds(saved?.hidden ?? nextHidden);
      setLoad((prev) => (prev.kind === "ready" ? { ...prev, data: { ...prev.data, people: nextPeople } } : prev));
      if (resetToStart && nextPeople.length > 0) {
        setAt(0);
      } else if (keepId) {
        const idx = nextPeople.findIndex((p) => p.id === keepId);
        setAt(idx >= 0 ? idx : clampStop(clampedAt, nextPeople.length));
      } else {
        setAt(nextPeople.length);
      }
      onRefreshCamp?.();
      if (reloadAfter) void loadData(true);
    } catch (err) {
      setPeopleError(errorText(err));
    } finally {
      setPeopleSaving(false);
    }
  }, [currentPerson?.id, clampedAt, onRefreshCamp, loadData]);

  const handleAssignGroup = useCallback((personId: string, groupId: string | null) => {
    if (!data) {
      const next = setPersonGroup(activeGroups, personId, groupId);
      setGroupsState({ boardId, state: next });
      keepFocusAfterGroupChange(next);
      return;
    }
    const { people: nextPeople, groupsState: nextGroups } = moveMemberOnRoute(
      data.people,
      activeGroups,
      personId,
      { kind: "group", groupId },
    );
    setGroupsState({ boardId, state: nextGroups });
    const orderChanged = nextPeople.length !== data.people.length
      || nextPeople.some((p, i) => p.id !== data.people[i]?.id);
    if (orderChanged) {
      setLoad((prev) => (prev.kind === "ready" ? { ...prev, data: { ...prev.data, people: nextPeople } } : prev));
      if (currentPerson) {
        const idx = nextPeople.findIndex((p) => p.id === currentPerson.id);
        if (idx >= 0) setAt(idx);
      }
    } else {
      keepFocusAfterGroupChange(nextGroups);
    }
  }, [data, activeGroups, boardId, currentPerson, keepFocusAfterGroupChange]);

  const handleDropMember = useCallback((memberId: string, target: MemberDropTarget) => {
    if (!data || peopleSaving) return;
    const { people: nextPeople, groupsState: nextGroups } = moveMemberOnRoute(
      data.people,
      activeGroups,
      memberId,
      target,
    );
    const groupsChanged = nextGroups !== activeGroups;
    const orderChanged = nextPeople.length !== data.people.length
      || nextPeople.some((p, i) => p.id !== data.people[i]?.id);
    if (!groupsChanged && !orderChanged) return;
    if (groupsChanged) setGroupsState({ boardId, state: nextGroups });
    if (orderChanged) {
      setLoad((prev) => (prev.kind === "ready" ? { ...prev, data: { ...prev.data, people: nextPeople } } : prev));
      if (currentPerson) {
        const idx = nextPeople.findIndex((p) => p.id === currentPerson.id);
        if (idx >= 0) setAt(idx);
      }
      void persistPeople(nextPeople, hiddenIds);
    } else {
      keepFocusAfterGroupChange(nextGroups);
    }
  }, [data, peopleSaving, activeGroups, boardId, currentPerson, hiddenIds, keepFocusAfterGroupChange, persistPeople]);

  const handleShufflePeople = useCallback(() => {
    if (!data || data.people.length < 2 || peopleSaving) return;
    const next = shuffleGroupedPeople(data.people, activeGroups);
    const visibleGroupIds = routeGroupRuns(next, activeGroups)
      .map((r) => r.id)
      .filter((id): id is string => id !== null);
    const syncedGroups = syncStandupGroupsOrder(activeGroups, visibleGroupIds);
    if (syncedGroups !== activeGroups) {
      setGroupsState({ boardId, state: syncedGroups });
    }
    const resetToStart = currentPerson !== null && day.spoken.length === 0;
    void persistPeople(next, hiddenIds, false, resetToStart);
  }, [data, activeGroups, boardId, peopleSaving, currentPerson, day.spoken.length, hiddenIds, persistPeople]);

  // Start over: nobody has spoken, and the route is back at its first stop.
  const handleStartOver = useCallback(() => {
    noticeOpRef.current = ++opSeqRef.current;
    setFresh(null);
    setNotice(null);
    setDay(restartStandupRound);
    setViewAll(false);
    setAt(0);
  }, []);

  const handleReorderGroup = useCallback((groupId: string, targetGroupId: string, after: boolean) => {
    if (!data) return;
    const nextGroups = reorderStandupGroups(activeGroups, groupId, targetGroupId, after);
    if (nextGroups === activeGroups) return;
    setGroupsState({ boardId, state: nextGroups });
    const nextPeople = applyGroupOrderToPeople(
      data.people,
      nextGroups.groups.map((g) => g.id),
      nextGroups,
    );
    if (nextPeople.every((p, i) => p.id === data.people[i]?.id)) return;
    void persistPeople(nextPeople, hiddenIds);
  }, [data, activeGroups, boardId, hiddenIds, persistPeople]);

  const handleHidePerson = useCallback((person: StandupPerson) => {
    if (!data) return;
    setKnownNames((prev) => new Map(prev).set(person.id, person.name));
    const nextPeople = data.people.filter((p) => p.id !== person.id);
    const nextHidden = hiddenIds.includes(person.id) ? hiddenIds : [...hiddenIds, person.id];
    void persistPeople(nextPeople, nextHidden);
  }, [data, hiddenIds, persistPeople]);

  const handleUnhidePerson = useCallback((id: string) => {
    if (!data) return;
    const nextHidden = hiddenIds.filter((h) => h !== id);
    const name = knownNames.get(id) ?? id;
    const parts = name.trim().split(/\s+/).filter(Boolean);
    const initials = parts.length <= 1
      ? Array.from(parts[0] ?? "?").slice(0, 2).join("").toUpperCase()
      : `${Array.from(parts[0])[0] ?? ""}${Array.from(parts[parts.length - 1])[0] ?? ""}`.toUpperCase();
    const restored: StandupPerson = { id, name, initials: initials || "?" };
    const nextPeople = data.people.some((p) => p.id === id)
      ? data.people
      : orderPeopleByGroups([...data.people, restored], activeGroups);
    void persistPeople(nextPeople, nextHidden, true);
  }, [data, hiddenIds, knownNames, activeGroups, persistPeople]);

  const handleAddPerson = useCallback((person: StandupPerson) => {
    if (!data) return;
    setKnownNames((prev) => new Map(prev).set(person.id, person.name));
    const nextHidden = hiddenIds.filter((h) => h !== person.id);
    const nextPeople = data.people.some((p) => p.id === person.id)
      ? data.people
      : orderPeopleByGroups([...data.people, person], activeGroups);
    void persistPeople(nextPeople, nextHidden);
  }, [data, hiddenIds, activeGroups, persistPeople]);

  const closePeople = useCallback(() => {
    setPeopleOpen(false);
    setPeopleError(null);
    peopleBtnRef.current?.focus();
  }, []);

  const onKey = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    // A key pressed in Open work's own window reaches here too (its panel is drawn through a
    // portal). The arrows and R still work from there; Escape doesn't close the standup.
    const away = (ev.target as Node).ownerDocument !== document;
    if (away && ev.key === "Escape") return;
    if (ev.target instanceof HTMLElement && ev.target.closest("input, textarea, select")) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        if (peopleOpen) closePeople();
        else rootRef.current?.focus();
      }
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      if (peopleOpen) closePeople();
      else onClose();
      return;
    }
    if (peopleOpen) return;
    if (ev.key === "ArrowRight" && !viewAll) {
      ev.preventDefault();
      go("next");
    } else if (ev.key === "ArrowLeft" && !viewAll) {
      ev.preventDefault();
      go("prev");
    } else if ((ev.key === "r" || ev.key === "R") && load.kind === "ready" && !load.refreshing) {
      ev.preventDefault();
      void loadData(true);
    }
  };

  const clearNotice = useCallback(() => setNotice(null), []);
  const clearPopBlocked = useCallback(() => setPopBlocked(false), []);

  const openWorkProps = {
    tickets: data?.tickets ?? [],
    people,
    currentPerson: assignTarget,
    epic,
    onEpicChange: setEpic,
    onAssign: handleAssign,
    onPickPerson: viewAll ? setAllAssignId : undefined,
  };
  // What an assign or an undo came to: said in the corner of the window Open work is in.
  const told = notice && notice.kind === "assigned" ? (
    <Toast
      title={`${notice.key} assigned to ${notice.personName}`}
      action={<Button small variant="quiet" disabled={notice.pending} onClick={handleUndo}>Undo</Button>}
      life={TOLD_STAYS}
      onClose={clearNotice}
    />
  ) : notice && notice.kind === "error" ? (
    <Toast
      tone="bad"
      title={`${notice.action === "undo" ? "Couldn't undo " : "Couldn't assign "}${notice.key}: ${notice.message}`}
      onClose={clearNotice}
    />
  ) : notice && notice.kind === "changed" ? (
    <Toast
      tone="bad"
      title={`Didn't undo ${notice.key}: it changed in Jira since you assigned it. ${notice.currentName ? `${notice.currentName} has it now.` : "Nobody has it now."}`}
      onClose={clearNotice}
    />
  ) : null;

  const prevPerson = clampedAt > 0 ? people[clampedAt - 1] ?? null : null;
  const nextPerson = clampedAt < lotIndex - 1 ? people[clampedAt + 1] ?? null : null;

  const navButtons = (
    <>
      {prevPerson && (
        <Button onClick={() => go("prev")}>
          ← {shortName(prevPerson, people)}
        </Button>
      )}
      {clampedAt < lotIndex ? (
        <Button variant="primary" onClick={() => go("next")}>
          {nextPerson ? `Next · ${shortName(nextPerson, people)} →` : "Parking lot →"}
        </Button>
      ) : (
        <Button variant="primary" onClick={onClose}>
          End standup
        </Button>
      )}
    </>
  );

  const currentRows = useMemo(
    () => (data && currentPerson ? personRows(data.tickets, currentPerson.id, data.columns.length, viewNow) : null),
    [data, currentPerson, viewNow],
  );
  const currentSummary = useMemo(
    () => (data && currentPerson ? personSummary(data.tickets, currentPerson.id, data.columns.length, viewNow) : null),
    [data, currentPerson, viewNow],
  );
  const currentDoneEarlier = useMemo(
    () => (data && currentPerson ? doneEarlierFor(data, currentPerson.id, viewNow) : 0),
    [data, currentPerson, viewNow],
  );

  const returnLabel = currentPerson
    ? `Back to ${shortName(currentPerson, people)}`
    : "Back to Parking lot";

  const readLabel = load.kind === "ready"
    ? load.refreshing
      ? "Refreshing…"
      : load.refreshError
        ? "Last read failed"
        : formatReadAge(load.readAt, viewNow.getTime())
    : "";

  return (
    <Dialog
      className="whole-page"
      backdropClass="no-veil"
      label="Standup: the team's sprint, person by person"
      onClose={onClose}
      onKeyDown={onKey}
    >
      <div className="standup" ref={rootRef} tabIndex={-1} data-autofocus>
        <header className="su-top">
          <div className="su-title">
            <h2>Standup</h2>
            {data ? (
              <span>
                {data.sprint.name} · {formatStandupDate(viewNow)} · {spokenCount} of {people.length} have spoken
              </span>
            ) : (
              <span>{formatStandupDate(viewNow)}</span>
            )}
          </div>
          {readLabel && (
            <span
              className={cx("su-read", load.kind === "ready" && load.refreshError && "su-read-err")}
              role={load.kind === "ready" && load.refreshError ? "alert" : "status"}
            >
              {readLabel}
            </span>
          )}
          <span className="su-top-tools">
            <VelocitySpot compact />{/* Velocity's button, while it's on (velocity/spot.tsx) */}
            {load.kind === "ready" && (
              <>
                <Input
                  ref={parkRef}
                  className="su-park"
                  type="text"
                  value={parkText}
                  placeholder="Park a topic…"
                  aria-label="Park a topic for the parking lot"
                  onChange={(ev) => setParkText(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      parkTopic();
                    }
                  }}
                />
                <Button
                  small
                  icon="refresh"
                  kbd="R"
                  aria-label="Refresh"
                  title="Read Jira again (R)"
                  disabled={load.refreshing}
                  onClick={() => void loadData(true)}
                >
                  Refresh
                </Button>
                <Button
                  ref={peopleBtnRef}
                  small
                  icon="users"
                  aria-expanded={peopleOpen}
                  aria-haspopup="dialog"
                  aria-pressed={peopleOpen}
                  title="Teams on the route, team groups, and order"
                  onClick={() => { setPeopleError(null); setPeopleOpen((o) => !o); }}
                >
                  Teams
                </Button>
                {openWorkWindow.out && (
                  <Button
                    small
                    title="Open work is in a window of its own. Click to put it back here."
                    onClick={openWorkWindow.dock}
                  >
                    Dock Open work
                  </Button>
                )}
              </>
            )}
            <IconButton icon="x" label="Close standup" onClick={onClose} />
          </span>
        </header>

        {load.kind === "ready" && load.refreshError && (
          <Banner
            tone="bad"
            title={`Last read from Jira failed: ${load.refreshError}`}
            actions={<Button small onClick={() => void loadData(true)}>Try again</Button>}
          />
        )}

        {peopleError && !peopleOpen && (
          <Banner
            tone="bad"
            title={`Couldn't save standup order: ${peopleError}`}
            actions={<Button small onClick={() => setPeopleError(null)}>Dismiss</Button>}
          />
        )}

        {peopleOpen && data && (
          <PeoplePanel
            people={people}
            hiddenIds={hiddenIds}
            knownNames={knownNames}
            groupsState={activeGroups}
            saving={peopleSaving}
            error={peopleError}
            onReorderGroup={handleReorderGroup}
            onDropMember={handleDropMember}
            onHide={handleHidePerson}
            onUnhide={handleUnhidePerson}
            onAdd={handleAddPerson}
            onCreateGroup={handleCreateGroup}
            onRenameGroup={handleRenameGroup}
            onDeleteGroup={handleDeleteGroup}
            onToggleGroupPinLast={handleToggleGroupPinLast}
            onAssignGroup={handleAssignGroup}
            onClose={closePeople}
          />
        )}

        {load.kind === "loading" && (
          <div className="su-state" role="status">
            <EmptyState title="Reading the sprint from Jira…">Fetching the active sprint, board columns, and tickets.</EmptyState>
          </div>
        )}

        {load.kind === "no-jira" && (
          <div className="su-state">
            <EmptyState
              title="Jira isn't linked yet"
              action={onOpenConnectors && <Button onClick={onOpenConnectors}>Open Settings → Connectors</Button>}
            >
              Link your Jira account and pick a board in Settings → Connectors to run standup from here.
            </EmptyState>
          </div>
        )}

        {load.kind === "no-board" && (
          <div className="su-state">
            <EmptyState
              title="No standup board picked"
              action={onOpenConnectors && <Button onClick={onOpenConnectors}>Open Settings → Connectors</Button>}
            >
              Pick which Jira board to read the active sprint and columns from in Settings → Connectors.
            </EmptyState>
          </div>
        )}

        {load.kind === "no-sprint" && (
          <div className="su-state">
            <EmptyState
              title="No active sprint on this board"
              action={
                <div className="su-state-actions">
                  <Button onClick={() => void loadData(false)}>Refresh</Button>
                  {onOpenConnectors && <Button onClick={onOpenConnectors}>Open Settings → Connectors</Button>}
                </div>
              }
            >
              {load.message || "Start a sprint in Jira or pick a different board in Settings → Connectors."}
            </EmptyState>
          </div>
        )}

        {load.kind === "error" && (
          <div className="su-state" role="alert">
            <EmptyState
              title="Couldn't read the standup from Jira"
              action={
                <div className="su-state-actions">
                  <Button onClick={() => void loadData(false)}>Try again</Button>
                  {onOpenConnectors && <Button onClick={onOpenConnectors}>Open Settings → Connectors</Button>}
                </div>
              }
            >
              {load.message}
            </EmptyState>
          </div>
        )}

        {data && (
          <>
            <Route
              people={people}
              tickets={data.tickets}
              columnCount={data.columns.length}
              at={clampedAt}
              spoken={spokenSet}
              lotCount={day.lot.length}
              noteCount={boardNoteCount}
              now={viewNow}
              onGo={go}
              onShuffle={handleShufflePeople}
              shuffling={peopleSaving}
              onStartOver={handleStartOver}
              canStartOver={day.spoken.length > 0 || clampedAt > 0}
              groups={activeGroups}
              viewAll={viewAll}
              onToggleAll={handleToggleAll}
            />
            <div className={cx("su-main", openWorkWindow.out && "su-main-wide")}>
              {viewAll ? (
                <AllView
                  data={data}
                  groups={activeGroups}
                  spoken={spokenSet}
                  now={viewNow}
                  freshKey={fresh?.key ?? null}
                  assignTargetId={assignTarget?.id ?? null}
                  onFocusPerson={go}
                  onExitAll={handleToggleAll}
                  returnLabel={returnLabel}
                />
              ) : currentPerson && currentRows && currentSummary ? (
                <section className={cx("su-who", `su-c${colorSlot(clampedAt)}`)} aria-label={currentPerson.name}>
                  <header>
                    <span className="su-badge" aria-hidden="true">{currentPerson.initials}</span>
                    <div className="su-who-id">
                      <h3>{currentPerson.name}</h3>
                      <p>{summaryLine(currentSummary)}</p>
                    </div>
                    <div className="su-right">
                      {navButtons}
                    </div>
                  </header>
                  <Waypoints
                    columns={data.columns}
                    rows={currentRows.rows}
                    doneEarlier={currentDoneEarlier}
                    summary={currentSummary}
                    now={viewNow}
                    freshKey={fresh?.key ?? null}
                  />
                </section>
              ) : (
                <ParkingLot
                  key={boardId ?? "default"}
                  topics={day.lot}
                  onRemove={removeTopic}
                  notes={boardNotes}
                  onAddNote={handleAddBoardNote}
                  onEditNote={handleEditBoardNote}
                  onDeleteNote={handleDeleteBoardNote}
                  navButtons={navButtons}
                />
              )}
              {!openWorkWindow.out && (
                <OpenWork {...openWorkProps} onPopOut={() => setPopBlocked(!openWorkWindow.popOut())} />
              )}
            </div>
            {openWorkWindow.out && openWorkWindow.mount && createPortal(
              <>
                <OpenWork {...openWorkProps} onDock={openWorkWindow.dock} />
                {told && <Toaster>{told}</Toaster>}
              </>,
              openWorkWindow.mount,
            )}
            {!openWorkWindow.out && (told || popBlocked) && (
              <Toaster>
                {told}
                {popBlocked && (
                  <Toast
                    tone="bad"
                    title="This browser wouldn't open a new window. Allow pop-ups for this page and try again."
                    onClose={clearPopBlocked}
                  />
                )}
              </Toaster>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
