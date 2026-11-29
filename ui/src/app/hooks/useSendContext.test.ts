// What the message box sends follows where you are: a reply in the conversation open, or the
// start of a new one (in that project when there is one).
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { View } from "../../feed/conversation.ts";
import { conv, project } from "../app.fixtures.ts";
import { useSendContext } from "./useSendContext.ts";

afterEach(cleanup);

const ctx = (...a: Parameters<typeof useSendContext>) => renderHook(() => useSendContext(...a)).result.current;
const inConv: View = { kind: "conversation", id: "c1" };

test("in a conversation, a reply goes to the run that is live", () => {
  expect(ctx(inConv, "e9", conv({ expeditions: ["e1", "e2"] }), undefined)).toMatchObject({ replyTo: "e9", live: "e9", placeholder: "Reply in this conversation…" });
});

test("with nothing running, a reply goes to the conversation's last run", () => {
  expect(ctx(inConv, undefined, conv({ expeditions: ["e1", "e2"] }), undefined)).toMatchObject({ replyTo: "e2", live: undefined });
});

test("in a project, the reply knows its folders and the ones the conversation was given, minus those it's without", () => {
  const c = conv({ links: ["web"], workspaces: { api: { path: "/wt/api", branch: "b1" }, old: { path: "/wt/old", branch: "b2" } }, without: ["old"] });
  const r = ctx(inConv, undefined, c, project({ links: ["api"] }))!;
  expect(r.folders).toEqual(["api", "web"]);
  expect(r.working).toEqual({ api: "b1", old: "b2" });
  expect(r.without).toEqual(["old"]);
});

test("outside a project, a reply names no folders", () => {
  expect(ctx(inConv, undefined, conv(), project({ id: "general", links: ["api"] }))).not.toHaveProperty("folders");
  expect(ctx(inConv, undefined, conv(), undefined)).not.toHaveProperty("without");
});

test("on All runs there is nothing to send to", () => {
  expect(ctx({ kind: "all" }, undefined, undefined, undefined)).toBeUndefined();
});

test("a new page in a project starts a conversation there, with that project's folders", () => {
  const r = ctx({ kind: "new", project: "site" }, undefined, undefined, project({ links: ["api"], settings: { workIn: "worktree" } } as never))!;
  expect(r.project).toBe("site");
  expect(r.placeholder).toBe("Start a conversation in The Site…");
  expect(r.folders).toEqual(["api"]);
  expect(r.newWorktree).toBe(true);
});

test("a project's own page also starts a conversation in it", () => {
  expect(ctx({ kind: "home" }, undefined, undefined, project())).toMatchObject({ project: "site" });
});

test("a new page outside a project starts a plain chat", () => {
  const r = ctx({ kind: "new" }, undefined, undefined, project())!;
  expect(r.project).toBeUndefined();
  expect(r.placeholder).toMatch(/^Ask a model anything/);
  expect(r).not.toHaveProperty("folders");
});
