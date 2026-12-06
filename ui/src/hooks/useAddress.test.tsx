// Every page's own address: written as you move about, read back on a reload or by Back and
// Forward, and the bare "/" left to the page you had open last.
import { act, cleanup, render } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { useAddress } from "./useAddress.ts";
import { addressOf, placeAt, type Address } from "../utils/address.ts";
import type { View } from "../feed/conversation.ts";
import type { SettingsSection } from "../settings/sections.ts";

beforeEach(() => { localStorage.clear(); history.replaceState(null, "", "/"); });
afterEach(cleanup);

const ROUND: [View, string][] = [
  [{ kind: "home" }, "/home"],
  [{ kind: "all" }, "/all"],
  [{ kind: "new" }, "/new"],
  [{ kind: "new", project: "site" }, "/p/site/new"],
  [{ kind: "conversation", id: "c-1a2b" }, "/c/c-1a2b"],
  [{ kind: "project", id: "site" }, "/p/site"],
  [{ kind: "projects" }, "/projects"],
  [{ kind: "tickets" }, "/tickets"],
  [{ kind: "activity" }, "/activity"],
  [{ kind: "activity", tab: "inbox" }, "/activity/inbox"],
  [{ kind: "activity", tab: "usage" }, "/activity/usage"],
  [{ kind: "activity", tab: "stats" }, "/activity/stats"],
  [{ kind: "activity", tab: "unasked" }, "/activity/automatic"],
  [{ kind: "activity", tab: "jobs" }, "/activity/jobs"],
  [{ kind: "memory" }, "/memory"],
  [{ kind: "memory", tab: "map" }, "/memory/map"],
  [{ kind: "memory", tab: "wiki" }, "/memory/wiki"],
  [{ kind: "memory", tab: "wiki", page: "camp/wiki/facts/x.md" }, "/memory/wiki?page=camp%2Fwiki%2Ffacts%2Fx.md"],
  [{ kind: "memory", tab: "member", member: "scout" }, "/memory/member/scout"],
  [{ kind: "memory", page: "wiki/a b.md" }, "/memory?page=wiki%2Fa%20b.md"],
];

test("each page has an address, and that address opens the same page", () => {
  for (const [view, at] of ROUND) {
    expect(addressOf(view)).toBe(at);
    const [path, search] = at.split("?");
    expect(placeAt(path, search ? `?${search}` : "")).toEqual({ view });
  }
});

test("an id with odd characters survives the trip", () => {
  const at = addressOf({ kind: "conversation", id: "a/b c?d" });
  expect(at).toBe("/c/a%2Fb%20c%3Fd");
  expect(placeAt(at)).toEqual({ view: { kind: "conversation", id: "a/b c?d" } });
});

test("Settings over a page has its own address; an unknown section opens General", () => {
  expect(addressOf({ kind: "home" }, "models")).toBe("/settings/models");
  expect(placeAt("/settings/models")).toEqual({ settings: "models" });
  expect(placeAt("/settings/nope")).toEqual({ settings: "general" });
  expect(placeAt("/settings")).toEqual({ settings: "general" });
});

test("the bare / and addresses that aren't the page's are left to the page kept last", () => {
  expect(placeAt("/")).toBeNull();
  expect(placeAt("/api/state")).toBeNull();
  expect(placeAt("/c")).toBeNull();
  expect(placeAt("/c/x/y")).toBeNull();
  expect(placeAt("/p/site/other")).toBeNull();
  expect(placeAt("/c/%E0%A4%A")).toBeNull(); // not decodable
  expect(placeAt("/activity/nope")).toEqual({ view: { kind: "activity" } });
  expect(placeAt("/home/")).toEqual({ view: { kind: "home" } }); // a trailing slash is the same page
});

// A stand-in for App: the page it shows, and Settings over it.
let move: (v: View, s?: SettingsSection | null) => void = () => {};
let opened: string | null = null;
function Page({ start }: { start: View }) {
  const [view, setView] = useState(start);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  move = (v, s = null) => { setView(v); setSettings(s); };
  const go = useCallback((p: Address) => { setSettings(p.settings ?? null); if (p.view) setView(p.view); }, []);
  opened = useAddress(view, settings, go);
  return <p data-testid="at">{JSON.stringify({ view, settings })}</p>;
}
const shown = (el: HTMLElement) => JSON.parse(el.textContent!);
const at = () => location.pathname + location.search;
// jsdom's history goes back and forward without telling anyone; a browser sends popstate.
const step = (by: number) => act(() => { history.go(by); });
const popped = () => new Promise<void>((ok) => addEventListener("popstate", () => ok(), { once: true }));

test("the bare / is put right to the page it opened on, in place, and that page is kept for next time", () => {
  render(<Page start={{ kind: "project", id: "site" }} />);
  expect(at()).toBe("/p/site");
  expect(history.length).toBe(1);
  expect(JSON.parse(localStorage.getItem("camp-view")!)).toEqual({ kind: "project", id: "site" });
});

test("moving about adds history; Back and Forward go to the pages they name", async () => {
  const { getByTestId } = render(<Page start={{ kind: "home" }} />);
  const before = history.length;
  act(() => move({ kind: "conversation", id: "c1" }));
  expect(at()).toBe("/c/c1");
  act(() => move({ kind: "activity", tab: "jobs" }));
  expect(at()).toBe("/activity/jobs");
  expect(history.length).toBe(before + 2);

  let p = popped(); step(-1); await act(() => p);
  expect(at()).toBe("/c/c1");
  expect(shown(getByTestId("at")).view).toEqual({ kind: "conversation", id: "c1" });
  expect(opened).toBe("c1"); // the address opened it
  expect(history.length).toBe(before + 2); // going back doesn't add an entry

  p = popped(); step(-1); await act(() => p);
  expect(shown(getByTestId("at")).view).toEqual({ kind: "home" });
  expect(opened).toBeNull();

  p = popped(); step(2); await act(() => p);
  expect(shown(getByTestId("at")).view).toEqual({ kind: "activity", tab: "jobs" });
});

test("opening Settings is one step back; moving between its sections isn't", async () => {
  const { getByTestId } = render(<Page start={{ kind: "tickets" }} />);
  const before = history.length;
  act(() => move({ kind: "tickets" }, "general"));
  act(() => move({ kind: "tickets" }, "models"));
  expect(at()).toBe("/settings/models");
  expect(history.length).toBe(before + 1);
  const p = popped(); step(-1); await act(() => p);
  expect(at()).toBe("/tickets");
  expect(shown(getByTestId("at"))).toEqual({ view: { kind: "tickets" }, settings: null });
});

test("a conversation's address, opened directly, is the one the address opened", () => {
  history.replaceState(null, "", "/c/gone");
  render(<Page start={placeAt(location.pathname)!.view!} />);
  expect(opened).toBe("gone");
  expect(at()).toBe("/c/gone");
});
