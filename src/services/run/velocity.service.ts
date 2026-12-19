// Velocity: the voice mode where you hold a key, say what you want, and a crew member of its own
// works the app for you. This is its switch: what's kept of how it's set (stores/velocity.store.ts),
// as the page gets it, and a change to it. Turning it on puts its crew member with the crew
// (crew.service.ts, seatOutrider), and turning it off takes them out again; either way the page is
// told, so the crew it shows follows without a reload.

import { emit } from "./events.service.js";
import { SPOKEN_YES, TALK_KEY, keepVelocity, velocitySettings, type VelocityChange } from "../../stores/velocity.store.js";
import { outriderNow, seatOutrider } from "../crew/crew.service.js";
import { listModels } from "../../providers/models.provider.js";
import { SMALL_MODEL } from "../../providers/small.provider.js";
import { fixable } from "../../utils/errors.js";

// What the page may know of it: the settings as kept, and beside them what a default comes to.
// modelNow: the model its crew member thinks on (the one chosen, or the smallest Claude model).
// kinds: every kind of card a spoken yes could be let answer (spokenYes is the ones it is).
// crew: its crew member as the pack that's on calls them, whether or not Velocity is on.
export function velocityState() {
  const s = velocitySettings();
  const who = outriderNow();
  return { ...s, modelNow: s.model ?? SMALL_MODEL, defaultModel: SMALL_MODEL, defaultTalkKey: TALK_KEY, kinds: [...SPOKEN_YES], crew: { id: who.id, name: who.name, emoji: who.emoji } };
}
export type VelocityState = ReturnType<typeof velocityState>;

// Change how it's set: any of { on, model, talkKey, readBack, spokenYes, spokenReplies }, and only
// what's named changes. A model has to be one the outpost can use. Answers the state as it is now.
export async function setVelocity(change: VelocityChange): Promise<VelocityState> {
  const model = typeof change.model === "string" ? change.model.trim() : "";
  if (model && !(await listModels()).models.some((m) => m.id === model)) throw fixable(`There's no model called "${model.slice(0, 60)}" here. Choose one from the list.`);
  const next = keepVelocity(change);
  seatOutrider(next.on);
  emit({ type: "changed", what: "velocity" });
  return velocityState();
}
