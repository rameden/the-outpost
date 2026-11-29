// What the shell's tests share: a conversation, a project and a camp's state with only the parts
// the shell reads, and a way to read what the page said (the lines it adds to the feed).
import { vi } from "vitest";
import type { ComposerHandle } from "../components/Composer.tsx";
import type { FeedStore } from "../feed/store.ts";
import type { CampState, Conversation, Project } from "../types/camp.ts";

export const conv = (o: Partial<Conversation> = {}): Conversation => ({
  id: "c1", title: "First chat", project: "general", created: "2026-01-01T00:00:00.000Z", updated: "2026-01-02T00:00:00.000Z",
  agent: "quartermaster", direct: false, expeditions: ["e1"], status: "done", ...o,
});
export const project = (o: Partial<Project> = {}): Project => ({ id: "site", name: "The Site", ...o }) as Project;
export const camp = (o: Record<string, unknown> = {}): CampState => ({
  links: [], prs: [], queued: [], characters: [], memory: [], history: { projects: [], conversations: [] }, ...o,
}) as unknown as CampState;

// The lines the page has said into the feed so far.
export const said = (store: FeedStore): string[] => store.getState().items.flatMap((n) => (n.kind === "sys" ? [n.text] : []));

// A message box that only counts focus and keeps what it was given.
export const fakeComposer = () => {
  const handle = { focus: vi.fn(), setText: vi.fn() };
  return { ref: { current: handle as unknown as ComposerHandle }, handle };
};
