import { fillWords } from "../utils/words.ts";
import type { Moment } from "../visitors/visit.ts";
import { commandsOn, findCommand, isJoined, isSkill, parseSlash, type BusyPolicy, type Category, type JoinedPrompt, type JoinedSkill, type SurfaceCommand } from "../../../src/shared/commands.ts";

// A few things one part of the page asks of another that sits far from it in the tree: an
// answer's file path asking for the file viewer, a worktree's row putting text in the message
// box, a typed /command or the command palette asking for a panel. Said here, heard in App
// (and, for a line the page says back to you, in the status line by the message box).

export type Ask =
  | { do: "open-file"; path: string; line?: number }        // a path as the crew wrote it (links/…, or inside an attached folder)
  | { do: "compose"; text: string; replyTo?: string; task?: string } // put this in the message box (as a reply to a run, named by its request)
  | { do: "send"; text: string; sent?: (how: Sent) => void } // send this for you, past the message box: to the working run now, else as a reply
  | { do: "open-conversation"; id: string }                 // go to a conversation (a memory line's origin, say)
  | { do: "command"; name: string; arg?: string }           // /new, /focus, /good…
  | { do: "open-activity"; tab: "usage" }                   // show a tab of Activity (the message box's meter links to Usage)
  | { do: "note"; text: string; fresh?: boolean }           // keep this in a note: the one that's open, or (fresh) a new one
  | { do: "tell"; text: string; error?: boolean; inFeed?: boolean };          // a line back to you, shown by the message box (StatusLine); inFeed: All runs shows it too

// How a message sent for you went: "now" told the working run (the crew reads it on their next step),
// "sent" went as a new request (no run was working), null didn't go (the message box says why).
export type Sent = "now" | "sent" | null;

const NAME = "camp:ask";
export const say = (ask: Ask) => window.dispatchEvent(new CustomEvent<Ask>(NAME, { detail: ask }));
export function hear(fn: (ask: Ask) => void): () => void {
  const on = (ev: Event) => fn((ev as CustomEvent<Ask>).detail);
  window.addEventListener(NAME, on);
  return () => window.removeEventListener(NAME, on);
}

// The commands you can type at the start of a message (and find in the command palette): the
// page's share of the one registry (src/shared/commands.ts), which the terminal's /help reads too. What
// each does is App.tsx's command(). arg is what it takes, as the / menu shows it ("[demo]"); brief is
// the few words the / menu puts beside it, does the whole sentence (the palette, /help).
// prompt: a connector's prompt (connectorContext.store.ts joins them), which the message box fills in and sends.
// skill: a skill on disk (App.tsx joins them), which the message box sends as a request that follows it.
export type PageCommand = { name: string; aliases: readonly string[]; arg?: string; brief: string; does: string; category: Category; busy: BusyPolicy; prompt?: JoinedPrompt; skill?: JoinedSkill };
const page = (c: SurfaceCommand): PageCommand => ({ name: c.name, aliases: c.aliases, arg: c.args, get brief() { return fillWords(c.brief ?? c.description); }, get does() { return fillWords(c.description); }, category: c.category, busy: c.busy, ...(isJoined(c) ? { prompt: c.prompt } : {}), ...(isSkill(c) ? { skill: c.skill } : {}) });
// Asked for each time: the connectors' prompts come and go.
export const pageCommands = (): PageCommand[] => commandsOn("ui").map(page);
// "/good nice work" → { name: "good", arg: "nice work" }; an alias gives the command's own name;
// anything that isn't one of ours (a path, a word we don't know) → null, and goes to the crew.
export function parseCommand(text: string): { name: string; arg: string } | null {
  const p = parseSlash(text, "ui");
  return p && "command" in p ? { name: p.command.name, arg: p.arg } : null;
}
// A command by name or alias, hidden ones too (connectors), for the busy policy.
export const pageCommand = (name: string): PageCommand | undefined => { const c = findCommand(name, "ui"); return c && page(c); };

// An expedition just finished well (said by camp.service.ts as the event arrives, not for old ones played
// back). Decorations listen for it: New Year throws a burst of confetti.
export const RUN_DONE = "camp:run-done";
// An expedition ended, however it ended, played back or not: the detail is its id, status and reply.
// A dialog waiting on a run it started listens for its own (useScribeDraft.ts).
export const RUN_ENDED = "camp:run-ended";
export type RunEnded = { id: string; status: string; text: string };
// A worktree changed by a click (a commit, a push, a pull request): every place showing it looks again.
export const REPO_CHANGED = "camp:repo-changed";
export const sayRepoChanged = (path: string) => window.dispatchEvent(new CustomEvent<{ path: string }>(REPO_CHANGED, { detail: { path } }));
// A crew member opened a page in the outpost's browser (browser_open): the conversation's row under
// their step takes a fresh picture (feed/BrowsingRow.tsx). Nothing opens by itself.
export const CREW_BROWSING = "camp:crew-browsing";
// "Open the browser", asked from the conversation: the browser shows itself (usePanels).
export const OPEN_BROWSER = "camp:open-browser";
// View → Browser in the desktop app's menu (desktop/menu.ts, BROWSER_EVENT, fired by its preload): as /browser.
export const MENU_BROWSER = "outpost:menu-browser";

// A side thread changed (a side question was asked, answered or added to its conversation): the Side panel reads it again.
export const SIDE_CHANGED = "camp:side-changed";
// A walkthrough started building or ended (in this tab or another): every card on show reads where its own stands again (walkthrough/walks.ts).
export const WALK_CHANGED = "camp:walk-changed";
// A pull request's checks being watched moved on or came out, or a run started or ended: the rows under the runs are read again (feed/checks.ts).
export const CHECKS_CHANGED = "camp:checks-changed";

// Something happened in the camp that a decoration's visitor may drop by about (a Moment,
// visitors/visit.ts), as its detail. Said by camp.service.ts as
// events arrive, never for old ones played back.
export const MOMENT = "camp:moment";
export const sayMoment = (moment: Moment) => window.dispatchEvent(new CustomEvent(MOMENT, { detail: moment }));

// The feed's chip asks for a process's tab; the pane may not be on the page yet, so the ask is kept
// until it is. PROCS_CHANGED: a "process" event came in (camp.service.ts), so the list is asked for again.
export const SHOW_PROC = "camp:show-proc";
export const PROCS_CHANGED = "camp:procs-changed";
let wanted: string | null = null;
export function showProc(id: string) {
  wanted = id;
  window.dispatchEvent(new CustomEvent<string>(SHOW_PROC, { detail: id }));
}
export const takeWanted = () => { const id = wanted; wanted = null; return id; };
