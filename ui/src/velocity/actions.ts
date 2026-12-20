// Carrying out what Velocity was asked, in the page that heard it: a known command matched here,
// or the actions of the Outrider's reply, in order, through the same handlers a typed /command or
// a click uses (useCommands' command(name, arg), the page's own ways of going places). Then the
// ring, on the control that was used (controls.ts), and the time it took (timings.ts).
//
// The pane commands only switch a pane over. Asked to show one that's already showing (or hide
// one that's hidden), nothing is switched, so "show the terminal" never closes an open terminal.

import { ringControl } from "../parts/parts.tsx";
import { hear } from "../services/bus.service.ts";
import type { VelocityMatch } from "../../../src/shared/velocity.ts";
import type { VelocityAction } from "../types/camp.ts";
import { commandControls, findControl, goControls, hiddenOnly, laterControls } from "./controls.ts";
import { record, type Clock, type Timing } from "./timings.ts";

export type Pane = "files" | "terminal" | "history" | "notes" | "browser" | "focus";
export const PANES: readonly Pane[] = ["files", "terminal", "history", "notes", "browser", "focus"];
export const isPane = (name: string): name is Pane => (PANES as readonly string[]).includes(name);
// Which panes are open. focus: the side panes are showing (focus mode is off), so "hide the side panes" is its hide.
export type Panes = Partial<Record<Pane, boolean>>;

// What the page lends Velocity to act with (App.tsx gives them, the newest each time).
export type PageHands = {
  command: (name: string, arg?: string) => void;
  panes: () => Panes;
  paused: () => boolean;
  // Go to a thing the Outrider named: a conversation, a project, a ticket, a section of Settings, a file, a waiting card.
  go: (to: Extract<VelocityAction, { do: "go" }>["to"], id: string, title: string) => void;
};

const PANE_NAMES: Record<Pane, string> = { files: "files", terminal: "terminal", history: "Workspace", notes: "notes", browser: "browser", focus: "side panes" };
const plural = (p: Pane) => p === "files" || p === "notes" || p === "focus";

// What the page said back while a command ran, in its own words ("Nothing is waiting on you."):
// said is the line, and error whether it said something went wrong.
export type Told = { text: string; error: boolean };
function telling(run: () => void): Told | null {
  let told: Told | null = null;
  const off = hear((a) => { if (a.do === "tell") told = { text: a.text, error: !!a.error }; });
  try { run(); } finally { off(); }
  return told;
}
// And what it says a little later, once a call the command made has answered (a pause, a rating):
// only what went wrong is passed on. Answers a function that stops listening.
export function toldLater(ms: number, f: (t: Told) => void): () => void {
  const off = hear((a) => { if (a.do === "tell" && a.error) { off(); clearTimeout(t); f({ text: a.text, error: true }); } });
  const t = setTimeout(off, ms);
  return () => { clearTimeout(t); off(); };
}

// One command, with what was asked of a pane: it's run unless the pane is already that way.
// Answers the line for the bar and the controls to ring. When the page said something back as it
// ran (there was nothing to rate, nothing waits), that's the line, and told says whether it was trouble.
// later: what the command brings up a while after (the weekly review's viewer), to ring when it comes.
export function runCommand(hands: PageHands, name: string, arg = "", want?: "show" | "hide", fill?: VelocityMatch["fill"]): { line: string; controls: string[]; told?: Told; still?: boolean; later?: string[] } {
  const out = runOnly(hands, name, arg, want, fill);
  if (out.told) return { ...out, line: out.told.text, still: true };
  const later = laterControls(name);
  return later.length ? { ...out, later } : out;
}
function runOnly(hands: PageHands, name: string, arg: string, want: "show" | "hide" | undefined, fill: VelocityMatch["fill"] | undefined): { line: string; controls: string[]; told?: Told; still?: boolean } {
  const controls = commandControls(name);
  if (isPane(name)) {
    const open = !!hands.panes()[name];
    const the = `The ${PANE_NAMES[name]} ${plural(name) ? "are" : "is"}`;
    if (want === "show" && open) return { line: `${the} already showing.`, controls, still: true };
    if (want === "hide" && !open) return { line: name === "focus" ? "Focus mode is already on." : `${the} already hidden.`, controls, still: true };
    const told = telling(() => hands.command(name, arg));
    if (told) return { line: told.text, controls, told };
    const showing = want ? want === "show" : !open;
    if (name === "focus") return { line: showing ? "Brought the side panes back." : "Closed the side panes.", controls };
    return { line: `${showing ? "Showing" : "Hid"} the ${PANE_NAMES[name]}.`, controls };
  }
  const told = telling(() => hands.command(name, arg));
  return { line: lineFor(name, arg, fill), controls, ...(told ? { told } : {}) };
}

// What the bar says a known command did.
function lineFor(name: string, arg: string, fill?: VelocityMatch["fill"]): string {
  const said = fill?.heard || arg;
  switch (name) {
    case "today": return "Opened Today.";
    case "new": return "Started a new conversation.";
    case "orbit": return arg === "demo" ? "Opened Orbit, with a pretend outpost." : "Opened Orbit.";
    case "trail": return "Opened the trail map.";
    case "constellation": return "Opened the constellation.";
    case "standup": return "Opened the standup.";
    case "tickets": return "Opened Tickets.";
    case "ticket": return "Opened the ticket kickoff.";
    case "settings": return arg ? `Opened Settings on ${said}.` : "Opened Settings.";
    case "connectors": return "Opened Settings on Connectors.";
    case "folders": return "Opened Settings on Folders.";
    case "find": return arg ? `Looking for “${arg}”.` : "Opened the palette.";
    case "help": return "Opened the palette on the commands.";
    case "shortcuts": return "Opened the shortcuts.";
    case "memory": return arg ? `Opened ${fill?.kind === "member" ? fill.heard : said}'s memory.` : "Opened Memory.";
    case "wiki": return "Opened the wiki.";
    case "note": return arg ? "Kept that in a new note." : "Started a new note.";
    case "next": return "Brought up the next decision.";
    case "good": return "Rated the last answer good.";
    case "bad": return "Rated the last answer bad.";
    case "week": return arg === "last" ? "Writing last week's review." : "Writing this week's review.";
    case "pause": return "Paused everything.";
    case "resume": return "Carried on.";
    case "layout": return "Opened the layout.";
    case "btw": return "Asked on the side.";
    default: return `Ran /${name}${arg ? ` ${arg}` : ""}.`;
  }
}

// A reply's actions, in order. Answers the controls the last one used (one ring at a time).
export function carryOut(hands: PageHands, actions: readonly VelocityAction[]): string[] {
  let controls: string[] = [];
  for (const a of actions) {
    if (a.do === "command") controls = runCommand(hands, a.name, a.arg ?? "", a.want).controls;
    else if (a.do === "go") { hands.go(a.to, a.id, a.title); controls = goControls(a.to, a.id); }
  }
  return controls;
}

// The ring, on the first of these controls once it's on the page (a view that opens, a card in a
// conversation that's still being drawn), brought into sight if it's off screen. Nothing found in
// a second: the bar itself is rung, so a turn always ends in a ring. A turn that changed nothing
// (still: the pane was already that way, the page said why not, a reply with nothing to do) has
// nothing to wait for, so it rings what's there or the bar on the next frame; so does one with no
// control to ring, and one whose control is in a zone that's hidden (a Workspace row with the side
// panes closed), after a moment for the page to settle. The time is taken as it's drawn.
const WAIT_MS = 1000;
const HIDDEN_MS = 120;
const BAR = ".velocity-host .pc-vbar";
export function ringWhenThere(controls: readonly string[], clock: Clock | null, t: Omit<Timing, "ms" | "at" | "words" | "rung"> | null, onRung?: (done: Timing | null) => void, still = false): () => void {
  let frame = 0, gone = false;
  const began = Date.now();
  const look = () => {
    if (gone) return;
    const el = findControl(controls);
    const waited = Date.now() - began;
    const out = !el && (still || !controls.length || waited > WAIT_MS || (waited > HIDDEN_MS && hiddenOnly(controls))) ? findControl([BAR]) : null;
    if (!el && !out) { frame = requestAnimationFrame(look); return; }
    const target = (el ?? out)!;
    const r = target.getBoundingClientRect();
    if (el && (r.bottom < 0 || r.top > innerHeight)) el.scrollIntoView({ block: "nearest" });
    ringControl(target);
    const done = clock && t ? record(clock, { ...t, rung: el ? hookOf(el, controls) : "bar" }) : null;
    onRung?.(done);
  };
  frame = requestAnimationFrame(look);
  return () => { gone = true; cancelAnimationFrame(frame); };
}
const hookOf = (el: Element, controls: readonly string[]) => el.getAttribute("data-velocity") ?? controls.find((s) => { try { return el.matches(s); } catch { return false; } }) ?? el.tagName.toLowerCase();

// A ring for what a command brings up later: the first of these drawn that wasn't on the page when
// it ran, within ms. Not timed (the bar was rung for that). Answers a function that stops looking.
export function ringOnArrival(controls: readonly string[], ms: number): () => void {
  const had = new Set(controls.flatMap((s) => { try { return [...document.querySelectorAll(s)]; } catch { return []; } }));
  const began = Date.now();
  const look = setInterval(() => {
    for (const s of controls) {
      let els: Element[];
      try { els = [...document.querySelectorAll(s)]; } catch { continue; }
      const el = els.find((e) => !had.has(e) && (e.getBoundingClientRect().width || e.getBoundingClientRect().height));
      if (el) { clearInterval(look); ringControl(el); return; }
    }
    if (Date.now() - began > ms) clearInterval(look);
  }, 100);
  return () => clearInterval(look);
}
