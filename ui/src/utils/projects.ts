// The conversations filed under one project: its page lists them, and the projects page counts them.
import type { CampState, Conversation } from "../types/camp.ts";
import { when } from "./format.ts";

export const ofProject = (S: CampState, id: string) => S.history.conversations.filter((c) => c.project === id);

// Done ones go last, newest done first; the rest keep their order (newest first, as the camp sends them).
export function doneLast(list: readonly Conversation[]): Conversation[] {
  const open = list.filter((c) => !c.done);
  const done = list.filter((c) => c.done).sort((a, b) => b.done!.at.localeCompare(a.done!.at));
  return [...open, ...done];
}
// What a done mark says when you point at it.
export const doneSays = (d: NonNullable<Conversation["done"]>) => d.by === "ticket" ? `Done: its ticket closed (${when(d.at)})` : `Marked done ${when(d.at)}`;
