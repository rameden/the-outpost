// Whether Slack can be read from this outpost, and whether a thread may go into a message filed
// under the project you're in (GET /api/slack/status). Asked when the message box first shows and
// when its + menu opens, as a connector's resources are; a paste asks too, when nothing is known yet.
// A failed ask reads as no Slack at all: nothing of Slack's is offered.

import { useSyncExternalStore } from "react";
import { slackState, type SlackState } from "../services/slackmcp.service.ts";

type Known = { project?: string; state: SlackState | null };
let known: Known = { state: null };
let asking = 0;
const heard = new Set<() => void>();
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };
const tell = () => { for (const fn of heard) fn(); };
const set = (next: Known) => { known = next; tell(); };
// Whether this outpost has a Slack entry at all, which no project changes: null until an ask has
// been answered, and an ask that failed leaves what was known. The Workspace's Slack item goes by it.
let there: boolean | null = null;
export const useSlackThere = (): boolean | null => useSyncExternalStore(subscribe, () => there);

// What's known for this project: null until it's been asked.
export const useSlackState = (project?: string): SlackState | null => {
  const now = useSyncExternalStore(subscribe, () => known);
  return now.project === project ? now.state : null;
};

// Ask again. A later ask wins over one still on its way.
export async function loadSlackState(project?: string): Promise<SlackState> {
  const mine = ++asking;
  let state: SlackState;
  try { state = await slackState(project); there = state.state !== "none"; } catch { state = { state: "none" }; }
  if (mine === asking) set({ project, state }); else tell();
  return state;
}

// For tests: back to nothing.
export const resetSlackState = () => { asking++; there = null; set({ state: null }); };
