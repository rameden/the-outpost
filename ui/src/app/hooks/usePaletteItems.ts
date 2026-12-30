// What the command palette (⌘K or ⌘P; Ctrl+K or Ctrl+P) offers: the page's commands, its pages,
// the crew, conversations, projects, Activity's tabs, Settings' sections, tickets, notes and memories.

import { useEffect, useMemo } from "react";
import { activityTabs } from "../../components/activityTabs.ts";
import type { IconName } from "../../components/bits.tsx";
import type { PaletteItem } from "../../components/Palette.tsx";
import { memoryKey, type View } from "../../feed/conversation.ts";
import { pageCommands } from "../../services/bus.service.ts";
import { connectorContextNow, loadConnectorContext, useConnectorContext } from "../../stores/connectorContext.store.ts";
import { settingsGroups, type SettingsSection } from "../../settings/sections.ts";
import { loadNotes, titleOf, useNotes } from "../../stores/notes.store.ts";
import { loadTickets, showTicket, useTickets } from "../../stores/tickets.store.ts";
import type { CampState } from "../../types/camp.ts";
import type { InboxCount } from "../../utils/inbox.ts";

// The page's commands' icons in the palette (focus for the rest).
const COMMAND_ICONS: Record<string, IconName> = {
  new: "plus", next: "check", today: "hub", orbit: "orbit", trail: "trail", constellation: "constellation", standup: "standup", tickets: "flag", slack: "at", ticket: "flag",
  settings: "gear", memory: "layers", wiki: "book", focus: "focus", files: "panelRight", terminal: "terminal", history: "list", notes: "note", note: "note", layout: "layout", browser: "globe",
  shortcuts: "list", walkthrough: "constellation",
};
// The pages you can go to from the palette, as the history sidebar names them.
const PAGES: [string, IconName, View][] = [
  ["Today", "hub", { kind: "home" }], ["All runs", "list", { kind: "all" }], ["Projects", "folder", { kind: "projects" }], ["Tickets", "check", { kind: "tickets" }], ["To rate", "up", { kind: "rate" }],
  ["Activity", "activity", { kind: "activity" }], ["Memory", "layers", { kind: "memory", tab: "member" }], ["Memory: map", "map", { kind: "memory", tab: "map" }], ["Wiki", "book", { kind: "memory", tab: "wiki" }],
];

export type PaletteFor = {
  palette: { start: string } | null; // open, and what it starts with
  S: CampState | null;
  inbox: InboxCount;
  tickets: ReturnType<typeof useTickets>;
  act: { current: { command: (name: string, arg?: string) => void } }; // the newest of the page's command runner
  setSettings: (s: SettingsSection | null) => void;
  openSettings: (s?: SettingsSection) => void;
  setView: (v: View) => void;
  setAgentId: (id: string | null) => void;
  showNote: (id: string) => void;
};

export function usePaletteItems({ palette, S, inbox, tickets, act, setSettings, openSettings, setView, setAgentId, showNote }: PaletteFor) {
  // A connector's prompts: the ones of whoever the message box is talking to (the lead, until it says).
  const context = useConnectorContext();
  const lead = S?.characters[0]?.id;
  useEffect(() => { if (palette) { void loadNotes(); void loadTickets(); const now = connectorContextNow(), who = now.agent ?? lead; if (who) void loadConnectorContext(who, now.project); } }, [!!palette]); // eslint-disable-line react-hooks/exhaustive-deps
  const notes = useNotes();
  return useMemo<PaletteItem[]>(() => !palette || !S ? [] : [
    // help is the palette itself (with "/"), find is typing here, and good/bad need a note's words.
    ...pageCommands().filter((c) => !["help", "find", "good", "bad"].includes(c.name)).map((c): PaletteItem => ({
      id: `do:${c.name}`, group: "Do", icon: c.prompt ? "plug" : c.skill ? "bolt" : COMMAND_ICONS[c.name] ?? "focus", label: c.does, hint: `/${c.name}${c.arg ? ` ${c.arg}` : ""}`, run: () => act.current.command(c.name),
    })),
    ...PAGES.map(([label, icon, to]): PaletteItem => ({ id: `page:${label}`, group: "Pages", icon, label, run: () => { setSettings(null); setView(to); } })),
    ...S.characters.map((c): PaletteItem => ({ id: `crew:${c.id}`, group: "Crew", icon: "users", label: c.name, hint: c.role, run: () => setAgentId(c.id) })),
    ...S.history.conversations.map((c): PaletteItem => ({
      id: `c:${c.id}`, group: "Conversations", icon: "reply", label: c.title, hint: S.history.projects.find((p) => p.id === c.project)?.name, run: () => setView({ kind: "conversation", id: c.id }),
    })),
    ...S.history.projects.filter((p) => p.id !== "general").map((p): PaletteItem => ({
      id: `p:${p.id}`, group: "Projects", icon: "folder", label: p.name, hint: (p.links ?? []).map((l) => `links/${l}`).join(", "), run: () => setView({ kind: "project", id: p.id }),
    })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    ...activityTabs(inbox.total).map((t): PaletteItem => ({ id: `a:${t.id}`, group: "Activity", icon: "activity", label: `Activity: ${t.label}`, hint: typeof t.title === "string" ? t.title : undefined, run: () => setView({ kind: "activity", tab: t.id }) })),
    ...settingsGroups().flatMap((g) => g.items.map(([id, label, icon]): PaletteItem => ({ id: `s:${id}`, group: "Settings", icon, label: `Settings: ${label}`, hint: g.title, run: () => openSettings(id) }))),
    ...tickets.tickets.map((t): PaletteItem => ({ id: `t:${t.key}`, group: "Tickets", icon: "flag", label: `${t.key}: ${t.title}`, hint: "Outpost", run: () => { setSettings(null); setView({ kind: "tickets" }); showTicket(t.key); } })),
    ...notes.notes.map((n): PaletteItem => ({ id: `n:${n.id}`, group: "Notes", icon: "note", label: titleOf(n), hint: "Note", run: () => showNote(n.id) })),
    ...(S.memory ?? []).flatMap((p) => p.lines.map((l, i): PaletteItem => ({
      id: `m:${p.where}:${i}`, group: "Memory", icon: "layers", label: l.text.length > 80 ? `${l.text.slice(0, 80).trimEnd()}…` : l.text, hint: p.name,
      run: () => { setSettings(null); setView({ kind: "memory", tab: "member", member: memoryKey(p.where) }); },
    }))),
  ], [palette, S?.history, S?.memory, S?.characters, tickets.tickets, notes.notes, context.prompts]);
}
