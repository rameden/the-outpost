// Mission control: the crew across the top, your history of conversations on the left, and the
// conversation you're in (with the composer) beside it. An agent's page opens as a drawer over
// it; Settings (with the camp's records) over everything.

import { SHOW_PROC } from "../services/bus.service.ts";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, Dock, EmptyState } from "../parts/parts.tsx";
import { useCampEvents } from "../hooks/useCampEvents.ts";
import { ConnectionLoop } from "../starloop/ConnectionLoop.tsx";
import { DRAWN } from "../starloop/arriving.ts";
import { useCampState } from "../hooks/useCampState.ts";
import { joinCommands, skillCommands } from "../../../src/shared/commands.ts";
import type { AgentTab } from "../components/AgentDrawer.tsx";
import { Composer, type ComposerHandle } from "../components/Composer.tsx";
import { History, HistoryRail } from "../components/History.tsx";
import { TerminalRail } from "../components/TerminalRail.tsx";
import { BrowserStage } from "../browser/BrowserStage.tsx";
import { useBrowserShots } from "../browser/popout.ts";
import { FilesPanel, FilesRail, FilesView, FileViewer } from "../components/Files.tsx";
import { NoteEditor, NotesPanel, NotesRail } from "../components/Notes.tsx";
import { PickToNote } from "../components/PickToNote.tsx";
import { appendToNote, newNote, noteFile, notesNow, keptLine, openNote } from "../stores/notes.store.ts";
import { LayoutFrame, railSide } from "../components/Zones.tsx";
import { Presence } from "../components/Presence.tsx";
import { hear, MENU_BROWSER } from "../services/bus.service.ts";
import { GoalBar } from "../components/GoalBar.tsx";
import { FindingsDock } from "../feed/FindingsDock.tsx";
import { SidePanel } from "../feed/Side.tsx";
import { useSideOpen } from "../feed/side.ts";
import { Palette } from "../components/Palette.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import type { TicketStart } from "../components/JiraPage.tsx";
import type { TicketAt, Tracker } from "../utils/tracker.ts";
import { closeDrafting, closeTicket as closeOutpostTicket, loadTickets, useTickets } from "../stores/tickets.store.ts";
import { runningCount } from "../feed/reducer.ts";
import { cx, setCrewColors } from "../utils/format.ts";
import { wearPack } from "../stores/themes.store.ts";
import { setWords, w } from "../utils/words.ts";
import { Home, WeekCalendar } from "../components/Home.tsx";
import { api, errorText } from "../services/api.service.ts";
import { noteVelocity } from "../services/velocity.service.ts";
import type { History as HistoryData, Project, SendResult } from "../types/camp.ts";
import { draftKeyOf, suggestedDefault, latestLiveRun, usePast, type ActivityTab, type View } from "../feed/conversation.ts";
import { useFeed } from "../feed/store.ts";
import { Crew } from "../components/Crew.tsx";
import { Header } from "../components/Header.tsx";
import { setErrorView } from "../services/report-error.service.ts";
import { OverlayBoundary, ZoneBoundary } from "../components/ErrorBoundary.tsx";
import { StatusLine, tell, complain } from "../components/StatusLine.tsx";
import { Waiting } from "../components/Waiting.tsx";
import { CutOff } from "../components/CutOff.tsx";
import { activityOf } from "../feed/conversation.ts";
import { DefaultProjectHint } from "../components/DefaultProjectHint.tsx";
import type { Address } from "../utils/address.ts";
import { useAddress } from "../hooks/useAddress.ts";
import type { FeedStore } from "../feed/store.ts";
import type { Character, Link, Note, SlackRef, Uploaded } from "../types/camp.ts";
import { ask, ConfirmHost } from "../components/Confirm.tsx";
import { ConversationPane } from "./ConversationPane.tsx";
import { Decorations } from "./Decorations.tsx";
import { useCommands } from "./hooks/useCommands.ts";
import { useFileRoots } from "./hooks/useFileRoots.ts";
import { useJumps } from "./hooks/useJumps.ts";
import { useNavigation } from "./hooks/useNavigation.ts";
import { useNeeds } from "./hooks/useNeeds.ts";
import { placeOf, useOpenPath } from "./hooks/useOpenPath.ts";
import { usePaletteItems } from "./hooks/usePaletteItems.ts";
import { usePanels } from "./hooks/usePanels.ts";
import { useSendContext } from "./hooks/useSendContext.ts";
import { useWorktrees } from "./hooks/useWorktrees.tsx";
import { useGames } from "./hooks/useGames.ts";
import { lazyView, warmLater, warmViews } from "../services/build.service.ts";
import { LazyWait } from "../components/LazyWait.tsx";
import { useKonami } from "../egg/konami.ts";
import { Lines, Skeleton } from "../components/Skeleton.tsx";
import { matches } from "../config/shortcuts.ts";
import { Velocity, useVelocityContext } from "../velocity/Velocity.tsx";
import { useVelocityHands } from "../velocity/useVelocityHands.ts";
import { settingsGroups } from "../settings/sections.ts";

// The big pieces that not every visit opens load when they're first opened, each its own script:
// the terminal (xterm.js is a quarter of the page's code), the browser, Orbit, Settings, the Tickets page and
// the ticket kickoff, and the game. Until
// one arrives (a moment, from this machine) a quiet word shows in its place (components/LazyWait.tsx),
// which has the keyboard when what's coming opens over the page (OverlayBoundary).
const TerminalPanel = lazyView(() => import("../components/Terminal.tsx").then((m) => ({ default: m.TerminalPanel })));
const BrowserPanel = lazyView(() => import("../browser/BrowserPanel.tsx").then((m) => ({ default: m.BrowserPanel })));
const Orbit = lazyView(() => import("../orbit/Orbit.tsx").then((m) => ({ default: m.Orbit })));
const Trail = lazyView(() => import("../trail/Trail.tsx").then((m) => ({ default: m.Trail })));
const Standup = lazyView(() => import("../standup/Standup.tsx").then((m) => ({ default: m.Standup })));
const Settings = lazyView(() => import("../settings/Settings.tsx").then((m) => ({ default: m.Settings })));
const TicketsPage = lazyView(() => import("../components/TicketsPage.tsx").then((m) => ({ default: m.TicketsPage })));
const SlackView = lazyView(() => import("../slack/SlackView.tsx").then((m) => ({ default: m.SlackView })));
const TicketWizard = lazyView(() => import("../components/TicketWizard.tsx").then((m) => ({ default: m.TicketWizard })));
const Barnstorm = lazyView(() => import("../egg/Barnstorm.tsx").then((m) => ({ default: m.Barnstorm })));
const Whiteout = lazyView(() => import("../whiteout/Whiteout.tsx").then((m) => ({ default: m.Whiteout })));

// The pages in the middle other than Today and a conversation, an agent's page, and what opens over
// the page are scripts of their own too, so the page's first script is only what its first screen
// shows. Unlike those above, they're all fetched a moment after the page is drawn (WARM_MS), so
// opening one doesn't wait, or sooner when a command is being typed (warmViews). One opened before
// that shows its heading over grey lines (a page: PageWait) or the wait above (what opens over the page).
const ProjectPage = lazyView(() => import("../components/ProjectPage.tsx").then((m) => ({ default: m.ProjectPage })));
const RatePage = lazyView(() => import("../components/RatePage.tsx").then((m) => ({ default: m.RatePage })));
const MemoryHome = lazyView(() => import("../components/MemoryHome.tsx").then((m) => ({ default: m.MemoryHome })));
const ActivityPage = lazyView(() => import("../components/ActivityPage.tsx").then((m) => ({ default: m.ActivityPage })));
const ProjectsOverview = lazyView(() => import("../components/ProjectsOverview.tsx").then((m) => ({ default: m.ProjectsOverview })));
const AgentDrawer = lazyView(() => import("../components/AgentDrawer.tsx").then((m) => ({ default: m.AgentDrawer })));
const LayoutEditor = lazyView(() => import("../components/LayoutEditor.tsx").then((m) => ({ default: m.LayoutEditor })));
const CrewDialog = lazyView(() => import("../components/CrewDialog.tsx").then((m) => ({ default: m.CrewDialog })));
const ProjectDialog = lazyView(() => import("../components/ProjectDialog.tsx").then((m) => ({ default: m.ProjectDialog })));
const TrackerTicket = lazyView(() => import("../components/JiraPage.tsx").then((m) => ({ default: m.TrackerTicket })));
const OutpostTicketDialog = lazyView(() => import("../components/OutpostTicketDialog.tsx").then((m) => ({ default: m.OutpostTicketDialog })));
const DraftTicketsDialog = lazyView(() => import("../components/DraftTicketsDialog.tsx").then((m) => ({ default: m.DraftTicketsDialog })));
const ShortcutSheet = lazyView(() => import("../components/ShortcutSheet.tsx").then((m) => ({ default: m.ShortcutSheet })));
const ModelPicker = lazyView(() => import("../components/ModelPicker.tsx").then((m) => ({ default: m.ModelPicker })));
warmLater([AgentDrawer, ActivityPage, MemoryHome, ProjectPage, ProjectsOverview, RatePage, ModelPicker, ShortcutSheet,
  CrewDialog, ProjectDialog, OutpostTicketDialog, DraftTicketsDialog, TrackerTicket, LayoutEditor, FileViewer, FilesView, NoteEditor, WeekCalendar]);
const WARM_MS = 2000;
// A page on its way: its heading where the page's own goes, and grey lines under it, so nothing moves when it comes.
function PageWait({ title }: { title: string }) {
  return (
    <div className="feed pc-dock-feed proj-page">
      <header className="proj-head"><div><h2>{title}</h2></div></header>
      <Skeleton label={`Loading ${title}…`}><Lines n={4} /></Skeleton>
    </div>
  );
}

export function App({ store }: { store: FeedStore }) {
  const composer = useRef<ComposerHandle>(null);
  // Where the page is: Settings, the conversation or page in the middle, and the full-screen views (useNavigation.ts).
  const nav = useNavigation(composer);
  const { settings, settingsAt, setSettings, openSettings, setSection, closeSettings, view, setView, orbit, setOrbit, toggleOrbit, closeOrbit, trail, setTrail, trailPick, toggleTrail, closeTrail, mapFull, setMapFull, mapOpen, toggleMap, standup, toggleStandup, closeStandup } = nav;
  // The camp's records (memories, the wiki, the quest log…) come along while something that shows them is open.
  const [palette, setPalette] = useState<{ start: string } | null>(null); // the command palette (below)
  const [keysOpen, setKeysOpen] = useState(false); // the shortcut sheet (?)
  const [paletteTicket, setPaletteTicket] = useState<TicketAt | null>(null); // a Jira or Linear ticket picked in the palette, for the Tickets page to open
  const { S, refresh, patch, stale } = useCampState(!!settings || !!palette || view.kind === "memory" || view.kind === "activity");
  // The skills on disk are / commands too (/pr-review …): the / menu and the palette list them, and the message box sends them (Composer.tsx).
  useEffect(() => { if (S?.installedSkills) joinCommands("skills", skillCommands(S.installedSkills)); }, [S?.installedSkills]);
  // Velocity's talk key, as the outpost has it, for the key rules and the shortcut sheet.
  useEffect(() => noteVelocity(S?.velocity), [S?.velocity]);
  const conn = useCampEvents(store, refresh);

  const [agentId, setAgentId] = useState<string | null>(null);
  const [agentTab, setAgentTab] = useState<AgentTab>("chat"); // remembered from one agent's page to the next
  const closeAgent = useCallback(() => setAgentId(null), []);

  // The model picker opens under whichever model line was clicked (a crew card's, or the drawer's).
  const [picker, setPicker] = useState<{ id: string; left: number; top: number } | null>(null);
  // Shut from inside it (Escape, Cancel, a save), the keyboard goes back to the model line that opened it.
  // (Once it's gone: while it's up, the page behind it takes no focus.)
  const pickerFrom = useRef<HTMLElement | null>(null);
  const pickerBack = useRef<HTMLElement | null>(null);
  const closePicker = useCallback(() => {
    const from = pickerFrom.current, on = document.activeElement;
    pickerFrom.current = null;
    pickerBack.current = from && (!on || on === document.body || on.closest(".model-picker")) ? from : null;
    setPicker(null);
  }, []);
  useEffect(() => {
    if (picker || !pickerBack.current) return;
    const on = document.activeElement; // (a click elsewhere that shut it has taken the keyboard there: leave it)
    if (pickerBack.current.isConnected && (!on || on === document.body)) pickerBack.current.focus({ preventScroll: true });
    pickerBack.current = null;
  }, [picker]);
  const openPicker = useCallback((c: Character, anchor: HTMLElement) => {
    pickerFrom.current = anchor;
    const r = anchor.getBoundingClientRect();
    setPicker((open) => open?.id === c.id ? null : {
      id: c.id,
      left: Math.max(16, Math.min(r.left, innerWidth - 336)),
      top: Math.max(16, Math.min(r.bottom + 6, innerHeight - 400)),
    });
  }, []);
  const picking = picker && S?.characters.find((c) => c.id === picker.id);

  useEffect(() => setErrorView(() => view.kind), [view.kind]); // error reports say which view was open
  // The first time the camp's state is drawn, say so: a page opened by a launch lets itself in then (main.tsx).
  const loaded = !!S;
  useEffect(() => { if (loaded) window.dispatchEvent(new Event(DRAWN)); }, [loaded]);
  // Then, once the page has settled, the views it may open next (above).
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(warmViews, WARM_MS);
    return () => clearTimeout(t);
  }, [loaded]);
  const thread = view.kind === "conversation" ? view.id : null;
  // The feed started over (the camp restarted, or the page was away past its replay): read the open
  // conversation again too, so a run that finished meanwhile shows its ending.
  const resets = useSyncExternalStore(store.subscribe, store.resets);
  const pastRead = usePast(thread, resets);
  const past = pastRead.items;
  const liveRun = useFeed(store, (s) => (thread ? latestLiveRun(s.items, thread) : undefined));
  const conversation = thread ? S?.history.conversations.find((c) => c.id === thread) : undefined;
  // The address bar follows the page, and Back and Forward move it. A conversation the address
  // opened that the camp doesn't have (and isn't about to start) says so, with a way home.
  const goTo = useCallback((a: Address) => { setSettings(a.settings ?? null); if (a.view) setView(a.view); }, [setView]);
  const addressed = useAddress(view, settings, goTo);
  const missing = !!S && !!thread && thread === addressed && !conversation && !liveRun && !S.queued?.some((q) => q.id === thread);
  // From Today, what you send starts in the project picked beside the message box: your default
  // project until you pick another (none, unless you've set one).
  const [homePick, setHomePick] = useState<string | null | undefined>(undefined);
  const homeId = homePick === undefined ? S?.history.defaultProject : homePick ?? undefined;
  const project = S?.history.projects.find((p) => p.id === (view.kind === "new" ? view.project : view.kind === "home" ? homeId : view.kind === "project" ? view.id : conversation?.project));
  // A project's page, or the list of them (also where a deleted project's page lands).
  const page = view.kind === "memory" ? "memory" : view.kind === "activity" ? "activity" : view.kind === "tickets" || view.kind === "slack" || view.kind === "rate" ? view.kind
    : view.kind === "project" && project ? "project" : view.kind === "project" || view.kind === "projects" ? "projects" : null;
  // The ticket kickoff stepper: open, and on which ticket if one was already picked.
  const [wizard, setWizard] = useState<{ ticket?: TicketStart } | null>(null);
  const closeWizard = useCallback(() => setWizard(null), []);
  const [ticketOpen, setTicketOpen] = useState<TicketAt | null>(null); // a conversation's ticket, opened over it
  const closeTicket = useCallback(() => setTicketOpen(null), []);
  // The Outpost's own tickets (tickets.store.ts): read on arriving and on coming back to the window; the camp's change events keep them current between.
  const tickets = useTickets();
  useEffect(() => {
    void loadTickets();
    const again = () => void loadTickets();
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, []);
  const context = useSendContext(view, liveRun, conversation, project);

  // Status: the conversation's figures in place of its thread. Not remembered: a conversation opens on its thread.
  const [statusFor, setStatusFor] = useState<string | null>(null);
  const showStatus = !!conversation && statusFor === conversation.id;

  // The folders attached to where you are, and the panels around the conversation: which are open, the layout
  // they sit in, and focus mode (useFileRoots.ts, usePanels.ts).
  const { fileRoots, hasFiles, setAttached } = useFileRoots(S, project, conversation);
  const panels = usePanels(hasFiles);
  const { toggleTerminal, showTerminal, toggleFiles, showFiles, notesOpen, showNotes, toggleNotes, toggleHistory, leaveBrowserForHistory, browserOpen, browserOut, toggleBrowser, popOutBrowser, layout, setLayout, layoutEditor, setLayoutEditor, closeLayoutEditor, drawnAs, frameLeast, hasNotes, focused, toggleFocus } = panels;
  const running = useFeed(store, runningCount);
  // Today draws what sits under the message box into a place of its own there (Home.tsx).
  const atHome = view.kind === "home" && !!S;
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const onAsk = useCallback((handle: string) => composer.current?.insert(`@${handle} `), []);
  const onMention = useCallback((path: string) => composer.current?.mention(path), []);

  // Keep something in a note: the note open in the panel, or (fresh, or with none open) a new
  // one, which remembers the conversation it came from. The panel opens to show it.
  const noteIt = (said: string, fresh?: boolean) => {
    const text = said.trim();
    if (!text) return;
    const N = notesNow();
    const target = !fresh && hasNotes && notesOpen ? N.notes.find((n) => n.id === N.open) : undefined;
    if (target) appendToNote(target.id, text);
    else newNote({ text, from: conversation ? { conversation: conversation.id, title: conversation.title } : undefined });
    if (hasNotes) showNotes(true);
    tell(store, keptLine(target, hasNotes));
  };

  // ---------- Getting about from the keyboard ----------
  // The command palette (⌘K or ⌘P; Ctrl+K or Ctrl+P), and a file opened over the page from it or from a path in an answer.
  const closePalette = useCallback(() => setPalette(null), []);
  const asks = useFeed(store, (s) => s.asks);

  // Everything that needs you, wherever it is (needs.ts). Having a conversation open marks what's in it as seen.
  const activity = useFeed(store, activityOf);
  const convRunning = !!(conversation && activity[conversation.id]?.running);
  // The Side panel belongs to the conversation it was opened on: it shows there and nowhere else.
  const sideOpen = useSideOpen();
  const sideHere = sideOpen && sideOpen.thread === thread && !page && !missing ? sideOpen : null;
  const { worktrees, mergedPaths, stepLooks, stepChanged, worktreeStep } = useWorktrees(S, conversation, convRunning);
  const { needs, inbox, onSeenAll } = useNeeds(S, conversation, thread, activity, asks.length);
  const { goToNeed, nextDecision, openQuest } = useJumps({ S, store, view, setView, asks });

  // The status menu's "to rate" row: the To rate page, every run still to rate one under another.
  const openRate = () => { setSettings(null); setView({ kind: "rate" }); };

  // A file opened over the page from the palette or from a path in an answer (useOpenPath.ts).
  const { opened, setOpened, closeOpened, openFile, openPath } = useOpenPath(S, store, fileRoots);

  // Today (the logo, and /today).
  const goHome = useCallback(() => { setSettings(null); setView({ kind: "home" }); }, [setView]);
  // One of your notes, picked on Today: the Notes panel opens on it.
  const showNote = (id: string) => {
    openNote(id);
    if (hasNotes) showNotes(true); else { tell(store, "Notes has no zone in your layout yet: pick one for it here."); setLayoutEditor({}); }
  };
  // What each of the page's commands does (useCommands.ts).
  const command = useCommands({ store, composer, refresh, nav, panels, conversation, project, convRunning, adhdOn: !!S?.settings.adhdReplies, velocityOn: !!S?.velocity?.on, here: !!S?.here, hasFiles, asks, needs, nextDecision, goToNeed, noteIt, openPath, goHome, setPalette, setKeysOpen, setWizard });
  // The newest of each, for the listeners and the handlers below that are set up once.
  // Velocity (velocity/): the bar, the talk key and the Outrider's hands on the page. Its button sits in
  // the top bar, or in the top strip of a view over it, and the bar hangs from the button.
  const velocityCtx = useVelocityContext(S);
  const velocitySections = useMemo(() => settingsGroups().flatMap((g) => g.items.map(([id, label]) => ({ id, label }))), [S?.pack]); // eslint-disable-line react-hooks/exhaustive-deps
  const velocityHands = useVelocityHands({ S, command, nav, panels, asks, ctx: velocityCtx, openPath, sections: velocitySections });
  const act = useRef({ command, openPath, toggleFocus, goToNeed, noteIt });
  act.current = { command, openPath, toggleFocus, goToNeed, noteIt };
  useEffect(() => hear((ask) => {
    if (ask.do === "command") act.current.command(ask.name, ask.arg);
    else if (ask.do === "open-activity") { setSettings(null); setView({ kind: "activity", tab: ask.tab }); }
    else if (ask.do === "open-file") { setSettings(null); void act.current.openPath(ask.path, ask.line); } // (Settings steps aside: the file opens over the page)
    else if (ask.do === "open-conversation") { setSettings(null); setView({ kind: "conversation", id: ask.id }); }
    else if (ask.do === "note") act.current.noteIt(ask.text, ask.fresh);
    else if (ask.do === "compose") { if (ask.replyTo) composer.current?.setReply(ask.replyTo, ask.task ?? ""); composer.current?.setText(ask.text); }
    else if (ask.do === "send") void (composer.current?.send(ask.text) ?? Promise.resolve(null)).then((how) => ask.sent?.(how));
  }), []);
  // A crew process's chip in the feed asked for its output: the terminal pane shows it (CrewProcs.tsx).
  useEffect(() => {
    addEventListener(SHOW_PROC, showTerminal);
    return () => removeEventListener(SHOW_PROC, showTerminal);
  }, [showTerminal]);
  // View → Browser in the desktop app's menu: as /browser.
  useEffect(() => {
    const browser = () => act.current.command("browser");
    addEventListener(MENU_BROWSER, browser);
    return () => removeEventListener(MENU_BROWSER, browser);
  }, []);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      // The keys are the shortcut list's (shortcuts.ts), which the shortcut sheet shows.
      if (matches("palette", ev)) { ev.preventDefault(); setPalette((p) => (p ? null : { start: "" })); }
      else if (matches("next", ev)) { ev.preventDefault(); act.current.command("next"); }
      else if (matches("shortcuts", ev) && !document.querySelector(".pc-dialog, .pc-pop")) { ev.preventDefault(); setKeysOpen(true); }
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  const paletteItems = usePaletteItems({ palette, S, inbox, tickets, act, setSettings, openSettings, setView, setAgentId, showNote });
  // Where you are, for the draft kept in the message box.
  const draftKey = draftKeyOf(view);

  // The crew dialog: a new crew member (the + at the end of the crew bar), or one you added being edited.
  const [crewDialog, setCrewDialog] = useState<{ member: Character | null } | null>(null);
  const closeCrewDialog = useCallback(() => setCrewDialog(null), []);
  const addCrew = useCallback(() => setCrewDialog({ member: null }), []);
  const editCrew = useCallback((c: Character) => setCrewDialog({ member: c }), []);
  // Colours of crew members you added, for their cards and messages anywhere on the page.
  useMemo(() => { setCrewColors(S?.characters ?? [], S?.packs, S?.packNamesBefore); setWords(S?.pack, S?.packs); if (S) wearPack(S.pack, S.packs); }, [S?.characters, S?.pack, S?.packs, S?.packNamesBefore]);

  // The project dialog: a new project, or one being edited.
  const [dialog, setDialog] = useState<{ project: Project | null } | null>(null);
  const closeDialog = useCallback(() => setDialog(null), []);
  const onProjectSaved = useCallback((history: HistoryData, id: string) => {
    patch((s) => ({ ...s, history }));
    refresh(); // a folder may have been linked along the way
    setDialog(null);
    setView({ kind: "project", id });
  }, [patch, refresh, setView]);
  const deleteProject = useCallback(async (p: Project) => {
    if (!await ask({ title: `Delete the project "${p.name}"?`, body: "Its conversations move to General. The folder itself isn't touched.", action: "Delete project", danger: true })) return;
    try {
      const r = await api<{ history: HistoryData }>("/api/history", { action: "project.remove", id: p.id });
      patch((s) => ({ ...s, history: r.history }));
      setView({ kind: "projects" });
    } catch (e) { complain(errorText(e)); }
  }, [patch, setView]);

  // The project picker beside the message box, on Today and a new conversation's page, and the default it sets.
  const setDefaultProject = useCallback(async (id: string | undefined) => {
    try {
      const r = await api<{ history: HistoryData }>("/api/history", { action: "project.default", id: id ?? "" });
      patch((s) => ({ ...s, history: r.history }));
      setHomePick(undefined); // Today follows the default again
    } catch (e) { complain(errorText(e)); }
  }, [patch]);
  const picksProject = view.kind === "home" || view.kind === "new";
  const projectPick = useMemo(() => picksProject ? {
    current: project && project.id !== "general" ? project.id : undefined,
    onPick: (id: string | undefined) => view.kind === "home" ? setHomePick(id ?? null) : setView({ kind: "new", project: id }),
    onDefault: (id: string | undefined) => void setDefaultProject(id),
  } : undefined, [picksProject, project?.id, view.kind, setView, setDefaultProject]); // eslint-disable-line react-hooks/exhaustive-deps
  // Most of your conversations are in one project and there's no default: suggest it, on Today and on its own new conversation page.
  const suggested = suggestedDefault(S?.history);
  const suggestHere = suggested && (view.kind === "home" || (view.kind === "new" && view.project === suggested)) ? S?.history.projects.find((p) => p.id === suggested) : undefined;

  // Where you were last talking (a conversation, or a new one): where "Attach to message" on a page takes you back to.
  const talking = useRef<View>({ kind: "new" });
  if (view.kind === "conversation" || view.kind === "new" || view.kind === "all") talking.current = view;
  const attachTicket = (issue: { key: string; summary: string }, tracker?: Tracker) => {
    const to: View = talking.current.kind === "all" ? { kind: "new" } : talking.current;
    composer.current?.attachJira(issue, tracker, draftKeyOf(to)); // with the message you're taken to
    setView(to);
  };
  // The same from the Slack view (slack/SlackView.tsx): a thread, into the message of the conversation you came from or of a new one.
  const attachSlack = (ref: SlackRef, to: View) => { composer.current?.attachSlack(ref, draftKeyOf(to)); setView(to); };

  // The games over the page: Barnstorm, a plane to fly over it (from its row in the ··· menu or the
  // Konami code), and Whiteout, skiing down it under a haze (from its row). Either can be paused
  // and picked up again later: its row is play and pause, and a paused game keeps everything about
  // itself until it's resumed (or landed, from its pill). Only one is on the page at a time:
  // starting or resuming one pauses the other (hooks/useGames.ts).
  const { games, barnstorm: barnstormIs, whiteout: whiteoutIs } = useGames();
  const { barnstorm, whiteout } = games;
  useKonami(barnstormIs.resume); // (the code starts it, and resumes it if it's paused)

  const onReply = useCallback((expId: string, task: string) => composer.current?.setReply(expId, task), []);
  const onExample = useCallback((text: string) => composer.current?.setText(text), []);
  const onAttachLink = useCallback((link: Link) => composer.current?.attachLink(link), []);
  const onInsertNote = useCallback((text: string) => composer.current?.insert(text), []);
  const onAttachNote = useCallback((note: Note) => composer.current?.attachFiles([noteFile(note)]), []);
  const onAttachShot = useCallback((shot: Uploaded) => composer.current?.attachUploaded(shot), []);
  const onSlackBring = useCallback((ref: SlackRef) => composer.current?.attachSlack(ref), []);
  // The camera of the browser in its own window (browser/popout.ts): its pictures come here, to the
  // message box, when there is one on the page.
  useBrowserShots(useCallback((shot) => { const box = composer.current; box?.attachUploaded(shot); return !!box; }, []));
  // The project the Notes panel works for (a ticket is written from its code; ideas are suggested for it): none, outside one.
  const notesProject = useMemo(() => (project && project.id !== "general" ? { id: project.id, name: project.name } : undefined), [project?.id, project?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPickToNote = useCallback((text: string, fresh: boolean) => act.current.noteIt(text, fresh), []);
  const openConversation = useCallback((id: string) => setView({ kind: "conversation", id }), [setView]);

  // What the header, history, the terminal and the message box are handed. Each is the same
  // function from one draw of the page to the next, so those parts (memo'd) are only drawn again
  // when something they show has changed, not every time a word arrives in the feed.
  const onToggleFocus = useCallback(() => act.current.toggleFocus(), []);
  const openLayout = useCallback(() => setLayoutEditor({}), []);
  const openActivity = useCallback((tab: ActivityTab) => { setSettings(null); setView({ kind: "activity", tab }); }, [setView]);
  const openInbox = useCallback(() => openActivity("inbox"), [openActivity]);
  const startTicket = useCallback(() => setWizard({}), []);
  const newProject = useCallback(() => setDialog({ project: null }), []);
  const editProject = useCallback((p: Project) => setDialog({ project: p }), []);
  const setUpTerminal = useCallback(() => openSettings("terminal"), [openSettings]);
  const inAll = view.kind === "all"; // All runs stays put when you send; anywhere else goes to the conversation
  const covered = useRef(false); // a view over the whole page, opened since: a send that lands under it doesn't close it
  covered.current = !!orbit || trail || mapFull || standup;
  const onSent = useCallback((r: SendResult) => { if (!inAll && !covered.current) setView({ kind: "conversation", id: r.thread }); }, [inAll, setView]);

  return (
    <VoiceOn.Provider value={!!S?.voice?.connected}>
      <div className="app">
        <ConnectionLoop conn={conn} />
        <ZoneBoundary name="The top bar">
          <Header S={S} store={store} conn={conn} stale={stale} refresh={refresh} onOpenSettings={openSettings} onOpenActivity={openActivity} onRate={openRate} focused={focused} onToggleFocus={onToggleFocus}
            onOpenLayout={openLayout} browser={browserOpen} browserOut={browserOut} onBrowser={toggleBrowser} inbox={inbox} barnstorm={barnstorm} onBarnstorm={barnstormIs.toggle} whiteout={whiteout} onWhiteout={whiteoutIs.toggle} onHome={goHome} orbit={!!orbit} onOrbit={toggleOrbit} trail={trail} onTrail={toggleTrail} constellation={mapOpen} onConstellation={toggleMap} standup={standup} onStandup={toggleStandup} />
        </ZoneBoundary>
        {/* The layout, and beside it the browser's stage while the browser is open (browser/BrowserStage.tsx). */}
        <div className={browserOpen ? "stage-row staged" : "stage-row"}>
        <LayoutFrame layout={layout} onChange={setLayout} className="zones" stateOf={(z) => z.part === "roster" && atHome ? "hidden" : drawnAs(z.part)} animate>
          {(zone, state, within) => {
            const side = railSide(zone, within); // a closed zone's rail, on its own edge
            switch (zone.part) {
              // Each zone keeps its own trouble: one that can't be drawn says so in its own space,
              // and the rest of the page (the message box above all) carries on.
              case "roster": return (
                <ZoneBoundary name={`The ${w("crew")} bar`}>
                  <Crew S={S} store={store} pickerFor={picker?.id ?? null} onOpenAgent={setAgentId} onOpenPicker={openPicker}
                    onAdd={addCrew} onEdit={editCrew} />
                </ZoneBoundary>
              );
              // (While the browser has the stage the Workspace is its tab, whatever its own switch says: the tab closes the browser to bring it back.)
              case "history": return state === "collapsed" ? <HistoryRail side={side} onShow={browserOpen ? leaveBrowserForHistory : toggleHistory} /> : (
                <ZoneBoundary name="Workspace">
                  <History S={S} store={store} view={view} setView={setView} patch={patch} onHide={toggleHistory} needs={needs} inbox={inbox}
                    onStartTicket={startTicket} onNewProject={newProject} onEditProject={editProject} />
                </ZoneBoundary>
              );
              case "chat": return (
                <main className={cx("mission", sideHere && "side-open", atHome && "at-home")}>
                  {/* Going somewhere else gives it another go: the trouble may be one conversation's. */}
                  <ZoneBoundary name={page ? "This page" : "This conversation"} resetKey={draftKey}>
                  {page === "project" && S && project ? (
                    <Suspense fallback={<PageWait title={project.name} />}><ProjectPage key={project.id} S={S} store={store} project={project} setView={setView} refresh={refresh} patch={patch} onEdit={(p) => setDialog({ project: p })} onDelete={deleteProject} /></Suspense>
                  ) : page === "tickets" && S ? (
                    <Suspense fallback={<LazyWait />}><TicketsPage S={S} onAttach={attachTicket} refresh={refresh} openTicket={paletteTicket} onOpened={() => setPaletteTicket(null)} onStart={(t) => setWizard({ ticket: t })} onKickoff={() => setWizard({})} /></Suspense>
                  ) : page === "slack" && S ? (
                    <Suspense fallback={<LazyWait />}><SlackView S={S} from={talking.current} onAttach={attachSlack} /></Suspense>
                  ) : page === "rate" && S ? (
                    <Suspense fallback={<PageWait title="To rate" />}><RatePage S={S} onOpenConversation={openConversation} /></Suspense>
                  ) : page === "memory" && S && view.kind === "memory" ? (
                    <Suspense fallback={mapFull ? <LazyWait onClose={() => setMapFull(false)} /> : <PageWait title="Memory" />}><MemoryHome S={S} tab={view.tab ?? "member"} member={view.member} page={view.page} setView={setView} refresh={refresh} mapFull={mapFull} onMapFull={setMapFull} onOpenConversation={openConversation} onOpenSettings={() => openSettings("memory")} onOpenInbox={openInbox} /></Suspense>
                  ) : page === "activity" && S && view.kind === "activity" ? (
                    <Suspense fallback={<PageWait title="Activity" />}><ActivityPage S={S} store={store} tab={view.tab ?? "inbox"} setTab={(tab) => setView({ kind: "activity", tab })} refresh={refresh} onOpenSettings={openSettings} setView={setView}
                      needs={needs} inbox={inbox} onSeenAll={onSeenAll} onStartTicket={(t) => setWizard({ ticket: t })} /></Suspense>
                  ) : page === "projects" && S ? (
                    <Suspense fallback={<PageWait title="Projects" />}><ProjectsOverview S={S} setView={setView} onNew={() => setDialog({ project: null })} /></Suspense>
                  ) : view.kind === "home" && !S ? (
                    // Today's page, before the camp has answered: its heading, and nothing to mislead under it.
                    <><div className="conv-head"><h2>Today</h2></div><div className="feed pc-dock-feed" /></>
                  ) : view.kind === "home" && S ? (
                    <Home S={S} setView={setView} onStartTicket={(t) => setWizard({ ticket: t })} onOpenNote={showNote} onOpenMemory={() => setView({ kind: "memory" })}
                      refresh={refresh} needs={needs} inbox={inbox} asks={asks.length} onOpenInbox={openInbox} onOpenSettings={openSettings} onExample={onExample}
                      store={store} below={below} onAsk={onAsk} onOpenAgent={setAgentId} onAddCrew={addCrew} />
                  ) : missing ? (
                    <><div className="conv-head"><h2>No such conversation</h2></div>
                      <div className="feed pc-dock-feed"><div className="empty-feed"><div>There's no conversation at this address. It may have been removed from your history.</div>
                        <Button small onClick={goHome}>Go to Today</Button></div></div></>
                  ) : (
                    <ConversationPane S={S} store={store} view={view} setView={setView} patch={patch} project={project} conversation={conversation} past={pastRead} liveRun={liveRun}
                      showStatus={showStatus} onStatus={setStatusFor} worktrees={worktrees} mergedPaths={mergedPaths} running={convRunning}
                      stepLooks={stepLooks} stepChanged={stepChanged} onShowRepos={showFiles} onReply={onReply} onExample={onExample} onOpenTicket={setTicketOpen} onSlackBring={onSlackBring} />
                  )}
                  </ZoneBoundary>
                  {/* The foot of the pane floats over the thread, which scrolls underneath it (the catalog's Dock): what
                      waits is over the message box, and the box is put away, still mounted, on a page that has none. */}
                  <Dock boxHidden={!!page || missing} composer={
                    <ZoneBoundary name="The message box">
                      <Composer ref={composer} S={S} store={store} refresh={refresh} patch={patch} context={context}
                        onSent={onSent} onFolders={setAttached} draftKey={draftKey} hidden={!!page || missing} projectPick={projectPick} />
                    </ZoneBoundary>}>
                    {/* The message box belongs to conversations: the pages (Projects, a project, Jira, the wiki) don't have one. */}
                    {suggestHere && !page && <DefaultProjectHint key={suggestHere.id} project={suggestHere} onSet={(id) => void setDefaultProject(id)} />}
                    {S && !page && <ZoneBoundary name="Cut off by a restart"><CutOff S={S} refresh={refresh} /></ZoneBoundary>}
                    {S && !page && <ZoneBoundary name="What's waiting"><Waiting S={S} onOpenInbox={openInbox} here={context?.live ?? context?.replyTo} /></ZoneBoundary>}
                    {/* What the page has to say back (nothing to rate, a file it couldn't find, "queued"). All runs shows the ones it records in the feed itself. */}
                    <StatusLine skipFed={inAll} />
                    {view.kind === "conversation" && thread && !page && <GoalBar goal={S?.goals?.find((g) => g.thread === thread)} paused={!!S?.paused} refresh={refresh} />}
                    {/* A conversation's review findings you haven't dealt with yet, kept in sight over the message box. */}
                    {view.kind === "conversation" && !page && !missing && <ZoneBoundary name="Findings"><FindingsDock store={store} view={view} past={past} held={pastRead.held} inRepo={pastRead.inRepo} /></ZoneBoundary>}
                  </Dock>
                  {atHome && <div className="home-below" ref={setBelow} />}
                  {/* Questions asked on the side of this conversation, beside it (feed/Side.tsx). */}
                  {sideHere && <ZoneBoundary name="Side"><SidePanel open={sideHere} live={convRunning ? liveRun : undefined} /></ZoneBoundary>}
                </main>
              );
              case "files": return state === "collapsed"
                ? <FilesRail side={side} onShow={toggleFiles} />
                : <ZoneBoundary name="Files">
                    {/* On a narrow page the panel sits over everything: the rest is dimmed, and a press there closes it (styles/notes.css). */}
                    <div className="files-scrim" aria-hidden="true" onClick={toggleFiles} />
                    <FilesPanel roots={fileRoots} refreshKey={running} away={S?.here === false} onHide={toggleFiles} onMention={onMention} rootExtra={worktreeStep} />
                  </ZoneBoundary>;
              case "notes": return state === "collapsed"
                ? <NotesRail side={side} onShow={toggleNotes} />
                : <ZoneBoundary name="Notes">
                    {/* On a narrow page the panel sits over everything, like Files: a press on the rest closes it. */}
                    <div className="notes-scrim" aria-hidden="true" onClick={toggleNotes} />
                    {/* A page with no message box (Projects, Jira, the wiki) has nowhere to send a note to. */}
                    <NotesPanel onHide={toggleNotes} onInsert={page ? undefined : onInsertNote} onAttach={page ? undefined : onAttachNote} onOpenConversation={openConversation} project={notesProject} />
                  </ZoneBoundary>;
              case "terminal": return state === "collapsed"
                ? <TerminalRail side={side} onShow={toggleTerminal} />
                : <ZoneBoundary name="The terminal"><Suspense fallback={<LazyWait inline hold />}><TerminalPanel project={project?.id} onHide={toggleTerminal} ready={!!S} actions={S?.settings.termActions} onSetUp={setUpTerminal} /></Suspense></ZoneBoundary>;
              default: return (
                <div className="zone-empty">
                  <EmptyState title="Empty zone" action={<Button small onClick={() => setLayoutEditor({ select: zone.id })}>Choose what goes here</Button>} />
                </div>
              );
            }
          }}
        </LayoutFrame>
        {browserOpen && (
          <BrowserStage onClose={toggleBrowser} least={frameLeast}>
            <ZoneBoundary name="The browser"><Suspense fallback={<LazyWait inline />}><BrowserPanel onHide={toggleBrowser} onPopOut={popOutBrowser} onAttach={page ? undefined : onAttachShot} project={project?.id} /></Suspense></ZoneBoundary>
          </BrowserStage>
        )}
        </div>
      </div>
      {/* Orbit takes the whole page, and sits under what opens over the page: an agent's page opens over it, and it stays. */}
      <Presence>{orbit && (
        <OverlayBoundary name="Orbit" onClose={closeOrbit}>
          <Orbit key={orbit} S={S} store={store} demo={orbit === "demo"} onClose={closeOrbit} onOpenAgent={setAgentId} onOpenConversation={openConversation}
            onOpenQuest={(q) => { setOrbit(false); openQuest(q); }} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{trail && (
        <OverlayBoundary name="The trail map" onClose={closeTrail}>
          <Trail S={S} store={store} pick={trailPick} onClose={closeTrail} onOpenQuest={(q) => { setTrail(false); openQuest(q); }} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{standup && (
        <OverlayBoundary name="Standup" onClose={closeStandup}>
          <Standup S={S} onClose={closeStandup} onOpenConnectors={() => { closeStandup(); openSettings("connectors", "jira"); }} onRefreshCamp={refresh} />
        </OverlayBoundary>
      )}</Presence>
      {/* What opens over the page. One that can't be drawn leaves a small dialog to close, not a blank page. */}
      <Presence>{agentId && (
        <OverlayBoundary key={agentId} name={`This ${w("member")}'s page`} onClose={closeAgent}>
          <AgentDrawer agentId={agentId} tab={agentTab} setTab={setAgentTab} S={S} store={store} project={project?.id}
            pickerOpen={!!picker} onOpenPicker={openPicker} onClose={closeAgent} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{settings && (
        <OverlayBoundary name="Settings" onClose={closeSettings}>
          <Settings S={S} section={settings} at={settingsAt} setSection={setSection} refresh={refresh} onAttachLink={onAttachLink} onClose={closeSettings} onOpenActivity={openActivity}
            onAddCrew={addCrew} onEditCrew={editCrew} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{layoutEditor && (
        <OverlayBoundary name="The layout editor" onClose={closeLayoutEditor}>
          <LayoutEditor layout={layout} onChange={setLayout} onClose={closeLayoutEditor} select={layoutEditor.select} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{crewDialog && (
        <OverlayBoundary key={crewDialog.member?.id ?? "new"} name={`The ${w("crew")} dialog`} onClose={closeCrewDialog}>
          <CrewDialog member={crewDialog.member} onClose={closeCrewDialog} onSaved={() => { setCrewDialog(null); refresh(); }} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{dialog && (
        <OverlayBoundary key={dialog.project?.id ?? "new"} name="The project dialog" onClose={closeDialog}>
          <ProjectDialog S={S} project={dialog.project} onClose={closeDialog} onSaved={onProjectSaved} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{ticketOpen && S && (
        <OverlayBoundary key={`${ticketOpen.tracker}:${ticketOpen.key}`} name="This ticket" onClose={closeTicket}>
          <TrackerTicket id={ticketOpen.key} tracker={ticketOpen.tracker} summary="" onClose={closeTicket} onOpen={(key) => setTicketOpen({ key, tracker: ticketOpen.tracker })} />
        </OverlayBoundary>
      )}</Presence>
      {/* An Outpost ticket, and turning a note or a plan into tickets: opened from the Tickets page, a note, a plan card or a conversation. */}
      <Presence>{tickets.showing && S && (
        <OverlayBoundary key={"key" in tickets.showing ? tickets.showing.key : "new"} name="This ticket" onClose={closeOutpostTicket}>
          <OutpostTicketDialog S={S} onAttach={attachTicket} onStart={(t) => setWizard({ ticket: t })} onOpenConversation={openConversation} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{tickets.drafting && S && (
        <OverlayBoundary key={tickets.drafting.text.slice(0, 40)} name="Turning it into tickets" onClose={closeDrafting}>
          <DraftTicketsDialog S={S} ask={tickets.drafting.from || tickets.drafting.kind === "note" || !conversation ? tickets.drafting
            : { ...tickets.drafting, from: { kind: "plan", id: conversation.id, title: conversation.title }, project: tickets.drafting.project ?? conversation.project }}
            onFiled={(made) => tell(store, made.length === 1 ? `Filed ${made[0].key}: ${made[0].title}` : `Filed ${made.length} tickets: ${made[0].key} to ${made.at(-1)!.key}`)} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{wizard && S && (
        <OverlayBoundary key={wizard.ticket?.key ?? "pick"} name="The ticket kickoff" onClose={closeWizard}>
          <TicketWizard S={S} start={wizard.ticket} onClose={closeWizard}
            onStarted={(thread) => { setWizard(null); refresh(); setView({ kind: "conversation", id: thread }); }} />
        </OverlayBoundary>
      )}</Presence>
      <Presence>{palette && (
        <OverlayBoundary name="The command palette" onClose={closePalette}>
          <Palette items={paletteItems} roots={fileRoots} start={palette.start} trackers={{ jira: !!S?.jira?.connected, linear: !!S?.linear?.connected }} onOpenTicket={(t) => { setSettings(null); setView({ kind: "tickets" }); setPaletteTicket(t); }} onOpenFile={openFile} onClose={closePalette} />
        </OverlayBoundary>
      )}</Presence>
      {keysOpen && <OverlayBoundary name="The keyboard shortcuts" onClose={() => setKeysOpen(false)}><ShortcutSheet onClose={() => setKeysOpen(false)} /></OverlayBoundary>}
      <Presence>{opened && (
        <OverlayBoundary key={placeOf(opened)} name="This file" onClose={closeOpened}>
          <FileViewer root={opened.root} rel={opened.rel} line={opened.line} away={S?.here === false} onClose={closeOpened} onMention={(p) => { onMention(p); setOpened(null); }} />
        </OverlayBoundary>
      )}</Presence>
      {picker && picking && S && (
        <OverlayBoundary key={picker.id} name="The model picker" onClose={closePicker}>
          <ModelPicker c={picking} runtime={S.runtime} at={picker} onClose={closePicker} onSaved={() => { closePicker(); refresh(); }} />
        </OverlayBoundary>
      )}
      {/* Text selected in the thread: a small bar beside it, to keep it in a note or have it read aloud. */}
      {!page && <PickToNote active={hasNotes && notesOpen} onAdd={onPickToNote} />}
      <ZoneBoundary name="Velocity"><Velocity S={S} hands={velocityHands} /></ZoneBoundary>
      {/* "Are you sure?", asked from anywhere on the page (ask() in Confirm.tsx). */}
      <ConfirmHost />
      <Decorations store={store} finished={S?.finishedLately} />
      {barnstorm !== "off" && (
        <OverlayBoundary name="Barnstorm" onClose={barnstormIs.end}>
          <Barnstorm paused={barnstorm === "paused"} onPause={barnstormIs.pause} onResume={barnstormIs.resume} onClose={barnstormIs.end} />
        </OverlayBoundary>
      )}
      {whiteout !== "off" && (
        <OverlayBoundary name="Whiteout" onClose={whiteoutIs.end}>
          <Whiteout paused={whiteout === "paused"} onPause={whiteoutIs.pause} onResume={whiteoutIs.resume} onClose={whiteoutIs.end} />
        </OverlayBoundary>
      )}
    </VoiceOn.Provider>
  );
}
