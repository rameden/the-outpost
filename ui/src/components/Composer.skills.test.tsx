// The skills on disk as /commands in the message box: listed with the page's commands, and sent as a request
// to the skill's owner that names its SKILL.md (or to the @name you put before it), with what you
// typed after it as the task.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { StatusLine } from "./StatusLine.tsx";
import { pageCommand, pageCommands } from "../services/bus.service.ts";
import { joinCommands, skillCommands } from "../../../src/shared/commands.ts";

const asked: { url: string; body?: any }[] = [];
const json = (v: unknown) => Promise.resolve(new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } }));

beforeEach(() => {
  asked.length = 0;
  localStorage.clear();
  forgetModelLists();
  joinCommands("skills", skillCommands([
    { owner: "warden", name: "pr-review", description: "Review a pull request.", path: "skills/warden/pr-review/SKILL.md" },
    { owner: "shared", name: "commit-message", description: "Use whenever you commit.", path: "skills/shared/commit-message/SKILL.md" },
  ]));
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    asked.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.startsWith("/api/mcp/context")) return json({ resources: [], prompts: [] });
    if (url === "/api/send") return json({ ok: true, id: "run1", position: 0, attached: 0, thread: "t1" });
    return json(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); joinCommands("skills", []); });

const S = { characters: [{ id: "quartermaster", name: "Quartermaster", emoji: "🧭", role: "lead" }, { id: "scout", name: "Scout", emoji: "🔭", role: "scout" }, { id: "warden", name: "Warden", emoji: "🛡", role: "warden" }],
  links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;

function setup() {
  const ref = createRef<ComposerHandle>();
  const view = render(<><StatusLine /><Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…" }} draftKey="new:" /></>);
  const write = (text: string) => act(() => ref.current!.setText(text));
  const submit = () => fireEvent.submit(view.container.querySelector("form.composer-form")!);
  return { write, submit, container: view.container };
}
const sends = () => asked.filter((a) => a.url === "/api/send").map((a) => a.body);

test("a skill is a page command of its own kind, listed with the rest", () => {
  expect(pageCommands().filter((c) => c.category === "Skills").map((c) => c.name)).toEqual(["pr-review", "commit-message"]);
  expect(pageCommand("pr-review")?.skill).toEqual({ owner: "warden", name: "pr-review", path: "skills/warden/pr-review/SKILL.md" });
  expect(pageCommand("warden:pr-review")?.name).toBe("pr-review");
  expect(pageCommand("pr-review")?.category).toBe("Skills");
});

test("/pr-review goes to the Warden as a request naming the skill, with what follows it as the task", async () => {
  const { write, submit } = setup();
  write("/pr-review #812, the retry change");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(sends()[0].text).toBe("@warden Use the pr-review skill: open skills/warden/pr-review/SKILL.md and follow it.\n\n#812, the retry change");
});

test("a shared skill goes to whoever you're talking to, and an @name before a skill sends it to them", async () => {
  const { write, submit } = setup();
  write("/commit-message");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(sends()[0].text).toBe("Use the commit-message skill: open skills/shared/commit-message/SKILL.md and follow it.");
  write("@scout /pr-review the docs PR");
  submit();
  await waitFor(() => expect(sends()).toHaveLength(2));
  expect(sends()[1].text).toBe("@scout Use the pr-review skill: open skills/warden/pr-review/SKILL.md and follow it.\n\nthe docs PR");
});
