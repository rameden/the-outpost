// What the shell lends Velocity to act with (App.tsx): the page's own command handlers, which panes
// are open, where it is, and the ways of going to a thing the Outrider names. One object for the
// page's life, reading the newest of each through a ref, so the turn in flight never holds a stale one.

import { useMemo, useRef } from "react";
import type { VelocityContext } from "../../../src/shared/velocity.ts";
import type { View } from "../feed/conversation.ts";
import type { OpenAsk } from "../feed/reducer.ts";
import { isSettingsSection, type SettingsSection } from "../settings/sections.ts";
import { showTicket } from "../stores/tickets.store.ts";
import type { VelocityPage } from "../services/velocity.service.ts";
import type { CampState } from "../types/camp.ts";
import type { Navigation } from "../app/hooks/useNavigation.ts";
import type { Panels } from "../app/hooks/usePanels.ts";
import type { Panes } from "./actions.ts";
import type { Hands } from "./turn.ts";

export type ShellNow = {
  S: CampState | null;
  command: (name: string, arg?: string) => void;
  nav: Navigation;
  panels: Panels;
  asks: OpenAsk[];
  ctx: VelocityContext;
  openPath: (raw: string, line?: number) => Promise<void>;
  sections: { id: string; label: string }[];
};

// The known commands that change the page under a full-screen view: it steps aside first, so
// what was asked for is what you see. (The views open over each other by their own commands.)
const UNDER = new Set(["today", "new", "tickets", "memory", "wiki", "next", "week", "find", "help", "note", "notes", "files", "terminal", "history", "browser", "focus"]);

export function useVelocityHands(now: ShellNow): Hands {
  const ref = useRef(now);
  ref.current = now;
  return useMemo<Hands>(() => {
    const clear = () => {
      const { nav } = ref.current;
      nav.setOrbit(false); nav.setTrail(false); nav.setStandup(false); nav.setMapFull(false);
    };
    const panes = (): Panes => {
      const { panels } = ref.current;
      const shown = (p: Parameters<Panels["stateOf"]>[0]) => panels.stateOf(p) === "shown";
      return { files: shown("files"), terminal: shown("terminal"), history: shown("history"), notes: shown("notes"), browser: panels.browserOpen, focus: !panels.focused };
    };
    const page = (): VelocityPage => {
      const { nav, sections } = ref.current;
      const v: View = nav.view;
      const name = nav.settings ? "settings" : nav.orbit ? "orbit" : nav.trail ? "trail" : nav.standup ? "standup" : nav.mapFull ? "constellation" : v.kind;
      return {
        view: {
          name,
          ...(v.kind === "conversation" ? { conversation: v.id } : {}),
          ...(v.kind === "project" ? { project: v.id } : v.kind === "new" && v.project ? { project: v.project } : {}),
          ...(nav.settings ? { section: String(nav.settings) } : {}),
        },
        panes: panes(),
        sections,
      };
    };
    // A waiting card: its conversation, then the card brought into view (it may still be drawing).
    const card = (id: string) => {
      const { S, asks, nav } = ref.current;
      const a = asks.find((x) => x.id === id);
      const conv = a?.expId ? S?.history.conversations.find((c) => c.expeditions.includes(a.expId!)) : undefined;
      clear(); nav.setSettings(null);
      if (conv && !(nav.view.kind === "conversation" && nav.view.id === conv.id) && nav.view.kind !== "all") nav.setView({ kind: "conversation", id: conv.id });
      let tries = 0;
      const look = () => {
        const el = document.getElementById(`ask-${id}`);
        if (!el) { if (tries++ < 30) setTimeout(look, 50); return; }
        el.scrollIntoView({ block: "center" });
      };
      look();
    };
    return {
      command: (name, arg) => { if (UNDER.has(name)) clear(); ref.current.command(name, arg); },
      panes,
      paused: () => !!ref.current.S?.paused,
      ctx: () => ref.current.ctx,
      page,
      go: (to, id, _title) => {
        const { nav } = ref.current;
        switch (to) {
          case "conversation": clear(); nav.setSettings(null); nav.setView({ kind: "conversation", id }); return;
          case "project": clear(); nav.setSettings(null); nav.setView({ kind: "project", id }); return;
          case "ticket": showTicket(id); return;
          case "setting": nav.openSettings(isSettingsSection(id) ? (id as SettingsSection) : undefined); return;
          case "file": nav.setSettings(null); void ref.current.openPath(id); return;
          case "card": card(id); return;
        }
      },
    };
  }, []);
}
