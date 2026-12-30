// For tests of Settings and its pages: a fetch that notes what was posted, a camp's state with the
// settings the pages read, and Settings opened at a section.
import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Settings } from "./Settings.tsx";
import type { SettingsSection } from "./sections.ts";

export const posts: { path: string; body: unknown }[] = [];
// For beforeEach; the test file's afterEach unstubs it.
export function stubPosts() {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.body) posts.push({ path, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: true, models: [], live: false }), { status: 200 });
  }));
}

export const camp = (over: Partial<CampState["settings"]> = {}) => ({
  characters: [], skills: [], installedSkills: [], wiki: [], connectors: [], links: [], inbox: [],
  parallel: 3, budgetUsd: null, runtime: "api", login: null, sandbox: { on: false, available: true },
  settings: {
    approval: "safe", allow: ["npm run build"], exact: ["npm test -- --watch=false"], allowedIn: [], deny: ["git push*"], askAlways: [], reviewer: false, allowHosts: [], defaultAllow: ["ls", "git status"],
    questsAtOnce: 4, questsMax: 16, parallelMax: 8, selfEdit: false, campHooks: [], pickUp: "on",
    phone: { topicSet: false, server: "", approve: null, on: false }, runtimeLocked: null, outpost: "Home", ...over,
  },
}) as unknown as CampState;

// at: the tile of the section a way in means, open on arrival.
export function show(section: SettingsSection, S = camp(), at?: string) {
  const refresh = vi.fn();
  const setSection = vi.fn();
  const onClose = vi.fn();
  render(<Settings S={S} section={section} at={at} setSection={setSection} refresh={refresh} onAttachLink={() => {}} onClose={onClose} />);
  return { refresh, setSection, onClose };
}
