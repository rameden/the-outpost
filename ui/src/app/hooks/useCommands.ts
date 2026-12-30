// One place for everything a typed /command, the palette, or a shortcut can ask for: what each of
// the page's commands in the registry (src/shared/commands.ts) does. The type makes sure none is left out.

import type { Dispatch, RefObject, SetStateAction } from "react";
import { busyProblem, type Handlers } from "../../../../src/shared/commands.ts";
import type { ComposerHandle } from "../../components/Composer.tsx";
import type { TicketStart } from "../../components/JiraPage.tsx";
import { tell } from "../../components/StatusLine.tsx";
import type { OpenAsk } from "../../feed/reducer.ts";
import { openSide } from "../../feed/side.ts";
import type { FeedStore } from "../../feed/store.ts";
import { api, errorText } from "../../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../../services/sendonce.service.ts";
import { pageCommand } from "../../services/bus.service.ts";
import { isSettingsSection } from "../../settings/sections.ts";
import { newNote } from "../../stores/notes.store.ts";
import type { Conversation, Project } from "../../types/camp.ts";
import type { Need } from "../../utils/needs.ts";
import { fillWords } from "../../utils/words.ts";
import { walkThrough } from "../../walkthrough/walked.ts";
import type { Navigation } from "./useNavigation.ts";
import type { Panels } from "./usePanels.ts";

export type CommandsFor = {
  store: FeedStore;
  composer: RefObject<ComposerHandle | null>;
  refresh: () => void;
  nav: Navigation;
  panels: Panels;
  conversation: Conversation | undefined;
  project: Project | undefined;
  convRunning: boolean; // the conversation has a run out right now
  adhdOn: boolean; // ADHD-style replies are on (Settings → General): what /adhd on its own switches from
  velocityOn: boolean; // Velocity is on: what /velocity on its own switches from
  here: boolean; // the page is open on the outpost's own machine, the only place Velocity is switched
  hasFiles: boolean;
  asks: OpenAsk[];
  needs: Need[];
  nextDecision: (inConversation?: string) => void;
  goToNeed: (n: Need) => void;
  noteIt: (said: string, fresh?: boolean) => void;
  openPath: (raw: string, line?: number) => Promise<void>;
  goHome: () => void;
  setPalette: Dispatch<SetStateAction<{ start: string } | null>>;
  setKeysOpen: (on: boolean) => void;
  setWizard: (w: { ticket?: TicketStart } | null) => void;
};

export function useCommands({ store, composer, refresh, nav, panels, conversation, project, convRunning, adhdOn, velocityOn, here, hasFiles, asks, needs, nextDecision, goToNeed, noteIt, openPath, goHome, setPalette, setKeysOpen, setWizard }: CommandsFor) {
  const { setSettings, openSettings, setView, setOrbit, setTrail, setTrailPick, setMapFull, openMap, setStandup } = nav;
  const { hasNotes, showNotes, toggleNotes, toggleFiles, toggleTerminal, toggleHistory, toggleFocus, setLayoutEditor, toggleBrowser } = panels;

  // /good and /bad: rate the latest finished answer in this conversation.
  const rate = async (rating: "up" | "down", note?: string) => {
    const id = conversation?.status !== "running" ? conversation?.expeditions.at(-1) : conversation.expeditions.at(-2);
    if (!id) return tell(store, "There's no finished answer here to rate yet.");
    try { await api("/api/feedback", { id, rating, note: note || undefined }); tell(store, `Rated ${rating === "up" ? "good" : "bad"}${note ? `: ${note}` : ""}`); }
    catch (e) { tell(store, errorText(e), true); }
  };

  // /pause and /resume: everything in this outpost waits (what's running finishes), or starts again.
  // The weekly review, counted afresh and opened where files are read (camp/reviews/<week>.md).
  const weekReview = async (arg: string) => {
    try {
      const { path } = await sendOnce<{ path: string }>("/api/week", { arg: arg.trim() }, SAME_TWICE);
      await openPath(path);
    } catch (e) { tell(store, `Couldn't write the weekly review: ${(e as Error).message}`, true); }
  };
  // /prstudy [weekly | off]: the project's merged pull requests' review comments, read for rules (prstudy.service.ts).
  // What it puts forward waits on the Memory page, which opens when there's something there.
  const prStudy = async (arg: string) => {
    if (!project || project.id === "general") return tell(store, "PR study works on a project: open one whose folder is a GitHub repository.");
    const a = arg.trim().toLowerCase();
    if (a && a !== "weekly" && a !== "off") return tell(store, "Usage: /prstudy [weekly | off]");
    if (!a) tell(store, `Reading the review comments on ${project.name}'s merged pull requests…`);
    try {
      const r = await sendOnce<{ says: string; proposed?: number }>("/api/project/pr-study", { id: project.id, ...(a ? { weekly: a === "weekly" ? "on" : "off" } : {}) }, a ? SAME_TWICE : {});
      tell(store, r.says.split("\n")[0]);
      if (r.proposed) { setSettings(null); setView({ kind: "memory" }); }
    } catch (e) { tell(store, errorText(e), true); }
  };
  const pauseAll = (on: boolean, reason?: string) => api("/api/pause", { on, ...(reason ? { reason } : {}) }).then(
    () => { tell(store, on ? "Paused: nothing new starts until you resume. What's running finishes." : "Resumed: jobs, triggers and queued work start again."); refresh(); },
    (e) => tell(store, errorText(e), true));

  // /adhd [on | off]: ADHD-style replies (Settings → General); on its own it switches them over.
  const adhd = (arg: string) => {
    const a = arg.trim().toLowerCase();
    if (a && a !== "on" && a !== "off") return tell(store, "/adhd on, /adhd off, or /adhd on its own to switch.");
    const on = a ? a === "on" : !adhdOn;
    api("/api/adhd-replies", { on }).then(
      () => { tell(store, on ? "ADHD-style replies are on, from the next run." : "ADHD-style replies are off, from the next run."); refresh(); },
      (e) => tell(store, errorText(e), true));
  };

  // /velocity [on | off]: Velocity, and with it its crew member; on its own it switches it over.
  // Only on the outpost's own machine (the server refuses it from anywhere else): Velocity works the page in front of you.
  const velocity = (arg: string) => {
    const a = arg.trim().toLowerCase();
    if (a && a !== "on" && a !== "off") return tell(store, "/velocity on, /velocity off, or /velocity on its own to switch.");
    if (!here) return tell(store, fillWords("Velocity is turned on and off on the {camp}'s own machine: open this page in a browser there."));
    const on = a ? a === "on" : !velocityOn;
    api<{ velocity: { crew: { name: string } } }>("/api/velocity/set", { on }).then(
      (r) => { tell(store, fillWords(on ? `Velocity is on: the ${r.velocity.crew.name} has joined the {crew}.` : `Velocity is off: the ${r.velocity.crew.name} has left the {crew}.`)); refresh(); },
      (e) => tell(store, errorText(e), true));
  };

  const notesZone = () => { tell(store, "Notes has no zone in your layout yet: pick one for it here."); setLayoutEditor({}); };
  const commands: Handlers<"ui"> = {
    help: () => setPalette({ start: "/" }),
    shortcuts: () => setKeysOpen(true),
    today: () => goHome(),
    orbit: (arg) => { setTrail(false); setMapFull(false); setStandup(false); setOrbit(arg.trim().toLowerCase() === "demo" ? "demo" : "live"); },
    trail: (arg) => { setOrbit(false); setMapFull(false); setStandup(false); setTrailPick(arg.trim() || undefined); setTrail(true); },
    standup: () => { setOrbit(false); setTrail(false); setMapFull(false); setStandup(true); },
    new: () => setView(project && project.id !== "general" ? { kind: "new", project: project.id } : { kind: "new" }),
    focus: () => toggleFocus(),
    files: () => { if (hasFiles) toggleFiles(); else tell(store, "No folder is attached here, so there are no files to show."); },
    terminal: () => toggleTerminal(),
    history: () => toggleHistory(),
    notes: () => { if (hasNotes) toggleNotes(); else notesZone(); },
    browser: () => toggleBrowser(), // the stage beside the layout (browser/BrowserStage.tsx)
    note: (arg) => { if (arg.trim()) noteIt(arg, true); else { newNote(); if (hasNotes) showNotes(true); } },
    find: (arg) => setPalette({ start: arg }),
    next: () => { if (asks.length || !needs.length) nextDecision(); else goToNeed(needs[0]); },
    good: (arg) => void rate("up", arg),
    bad: (arg) => void rate("down", arg),
    layout: () => setLayoutEditor({}),
    settings: (arg) => { const s = arg.trim().toLowerCase(); openSettings(isSettingsSection(s) ? s : undefined); },
    connectors: (arg) => openSettings("connectors", arg.trim()), // (with a tile's id, from a way in that means one: that tile is open)
    folders: () => openSettings("folders"),
    tickets: () => { setSettings(null); setView({ kind: "tickets" }); },
    slack: () => { setSettings(null); setView({ kind: "slack" }); },
    memory: (arg) => { setSettings(null); setView(arg.trim() ? { kind: "memory", tab: "member", member: arg.trim() } : { kind: "memory" }); },
    wiki: () => { setSettings(null); setView({ kind: "memory", tab: "wiki" }); },
    constellation: () => openMap(),
    ticket: () => setWizard({}),
    // The message box reads what's typed after /goal itself (goal.ts): from the palette, it starts there.
    goal: (arg) => composer.current?.setText(`/goal ${arg}`),
    // So does /parallel: the names and the brief are typed there (parallel.ts).
    parallel: (arg) => composer.current?.setText(`/parallel ${arg}`),
    pause: (arg) => void pauseAll(true, arg.trim()),
    resume: () => void pauseAll(false),
    adhd: (arg) => adhd(arg),
    velocity: (arg) => velocity(arg),
    // A side question: the Side panel opens on this conversation and asks it (feed/Side.tsx).
    btw: (arg) => { if (conversation) openSide(conversation.id, arg); else tell(store, "A side question is about a conversation: open one, or send a message first."); },
    // The conversation's own branch, explained: its card goes under the latest run (walkthrough/walked.ts).
    walkthrough: (arg) => {
      if (!conversation) return tell(store, "A walkthrough explains the branch a conversation's work is on: open one that has made commits.");
      walkThrough({ thread: conversation.id, folder: arg.trim().replace(/^links\//, "").replace(/\/$/, "") || undefined }).catch((e) => tell(store, errorText(e), true));
    },
    week: (arg) => void weekReview(arg),
    prstudy: (arg) => void prStudy(arg),
  };
  const command = (name: string, arg?: string) => {
    const c = pageCommand(name);
    // A connector's prompt, or a skill, goes in the message box, where what it's for is typed and it's sent (Composer.tsx).
    if (c?.prompt || c?.skill) return composer.current?.setText(`/${c.name} ${arg ?? ""}`);
    const run = c && (commands as Record<string, (arg: string) => unknown>)[c.name];
    if (!c || !run) return;
    const busy = busyProblem(c, convRunning, fillWords);
    if (busy) return tell(store, busy);
    run(arg ?? "");
  };
  return command;
}
