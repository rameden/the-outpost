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
import type { CampState } from "../types/camp.ts";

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
