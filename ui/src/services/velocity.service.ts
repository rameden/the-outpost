// Velocity: the page's half of its settings. How it's set is the outpost's, kept by its server
// (src/stores/velocity.store.ts, camp/velocity.json): whether it's on, the model its crew member
// thinks on, the talk key, read-back, what a spoken yes may answer, and spoken replies.
//
// Reading it: /api/state carries it under `velocity`, and the page has that whenever the state
// comes, so a change made anywhere (the /velocity command, another window) arrives with the next
// state, which the server's { type: "changed", what: "velocity" } asks for. GET /api/velocity/state
// is the same on its own. Changing it: POST /api/velocity/set with only what changes; the answer is
// the state as it is now, or a refusal with the server's own line.
//
// Both routes answer only on the outpost's own machine (the state's `here`): Velocity works the
// page in front of you, so it's set where that page is.
//
// What it knows of the talk key goes to config/shortcuts.ts (noteVelocity), so the shortcut sheet
// shows it and the dictation key can't be set to it.

import { api } from "./api.service.ts";
import { noteVelocityKey, type Binding } from "../config/shortcuts.ts";
import type { CampState, VelocityReply } from "../types/camp.ts";

export type VelocityState = CampState["velocity"];
export type SpokenKind = VelocityState["spokenYes"][number];
// What may be changed, and nothing else. null for the model or the talk key puts the default back.
export type VelocityChange = Partial<{ on: boolean; model: string | null; talkKey: Binding | null; readBack: boolean; spokenYes: SpokenKind[]; spokenReplies: boolean }>;

// The state as the outpost has it, on its own.
export async function velocityState(): Promise<VelocityState> {
  const s = await api<VelocityState>("/api/velocity/state");
  noteVelocity(s);
  return s;
}

// Change any of it. The answer is the state with the change made; a value the outpost won't take
// is thrown as an ApiError whose message is the server's line, and nothing is kept.
export async function setVelocity(change: VelocityChange): Promise<VelocityState> {
  const r = await api<{ ok: boolean; velocity: VelocityState }>("/api/velocity/set", change);
  noteVelocity(r.velocity);
  return r.velocity;
}

// The state, as it came (with the page's state or from a call here): the talk key is told to the
// key rules. A camp from before Velocity sends none, and the key stays the default.
export function noteVelocity(s: Pick<VelocityState, "talkKey"> | null | undefined): void {
  noteVelocityKey(s?.talkKey);
}

// ---------- A turn: the ask, the read-back's answer, and Esc ----------

// What the page says of itself with an ask: the view showing (and what's open in it), the panes
// open, and Settings' sections with the pack's words. The Outrider reads it as what's on screen.
export type VelocityPage = {
  view: { name: string; conversation?: string; project?: string; section?: string };
  panes: Partial<Record<"files" | "terminal" | "history" | "notes" | "browser" | "focus", boolean>>;
  sections: { id: string; label: string }[];
};

// Ask the Outrider. id: the page's own for this turn, so Esc can cancel it before the answer
// comes. heard: it was spoken (left out, typed). While a read-back waits, a spoken yes, no or
// "change it to…" is the answer to it, with no model in the way.
export const askVelocity = (text: string, id: string, heard: boolean, page: VelocityPage): Promise<VelocityReply> =>
  api<VelocityReply>("/api/velocity/ask", { text, id, heard, ...page }, { timeoutMs: 30_000 });

// The read-back's answer by a click: yes, change (with the new words) or cancel.
export const confirmVelocity = (id: string, action: "yes" | "change" | "cancel", words?: string): Promise<VelocityReply> =>
  api<VelocityReply>("/api/velocity/confirm", { id, action, ...(words !== undefined ? { words } : {}) });

// Esc, or your own click: the turn in flight ends where it is, and a read-back that waits is dropped.
export const cancelVelocity = (id?: string): Promise<{ ok: boolean; cancelled: boolean; dropped: boolean }> =>
  api("/api/velocity/cancel", id ? { id } : {});
