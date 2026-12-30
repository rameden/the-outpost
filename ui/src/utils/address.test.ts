// The page's addresses: where each goes, and that a page's address leads back to it.
import { expect, test } from "vitest";
import { addressOf, placeAt } from "./address.ts";
import type { View } from "../feed/conversation.ts";

test("a page's address leads back to the page", () => {
  const views: View[] = [
    { kind: "home" }, { kind: "all" }, { kind: "new" }, { kind: "new", project: "site" }, { kind: "conversation", id: "t 1/2" },
    { kind: "project", id: "site" }, { kind: "projects" }, { kind: "tickets" }, { kind: "slack" }, { kind: "rate" },
    { kind: "activity" }, { kind: "activity", tab: "jobs" }, { kind: "memory" }, { kind: "memory", tab: "member", member: "scout" },
  ];
  for (const view of views) {
    const [path, search = ""] = addressOf(view).split("?");
    expect(placeAt(path, search && `?${search}`), addressOf(view)).toEqual({ view });
  }
});

test("Settings has an address over whatever page is under it", () => {
  expect(placeAt("/settings/models")).toEqual({ settings: "models" });
  expect(placeAt("/settings/nowhere")).toEqual({ settings: "general" });
});

test("/browser is the browser alone, and nothing under it is an address", () => {
  expect(placeAt("/browser")).toEqual({ browser: true });
  expect(placeAt("/browser/")).toEqual({ browser: true });
  expect(placeAt("/browser/tabs")).toBeNull();
  expect(placeAt("/browser")?.view).toBeUndefined(); // not one of the outpost's pages
});

test("the bare address and anything unknown go nowhere of their own", () => {
  for (const at of ["/", "/cats", "/c", "/p", "/c/a/b", "/rate/now", "/home/a/b/c"]) expect(placeAt(at), at).toBeNull();
});
