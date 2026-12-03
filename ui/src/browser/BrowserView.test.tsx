// The page's input, as BrowserView sends it: a drag let go of off the picture still lets go on the
// page, a composing keyboard's text goes once, keys still down when the focus leaves are let go
// of, and while a crew member drives nothing is kept from the rest of Outpost.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BrowserFrame, BrowserInput } from "../../../src/shared/browser.ts";
import { BrowserView } from "./BrowserView.tsx";
import { frameStore } from "./useBrowser.ts";

let sent: BrowserInput[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/browser/input") sent.push(JSON.parse(String(init!.body)).input);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// A phone-sized tab (375×812 CSS pixels) drawn at its own size in the middle of a 1000×1000 area.
const PHONE: BrowserFrame = { tab: "a", data: "AAAA", width: 750, height: 1624, scale: 2 };
const LEFT = (1000 - 375) / 2, TOP = (1000 - 812) / 2;
function view(o: { locked?: boolean; onEscape?: () => void } = {}) {
  const frames = frameStore();
  frames.set(PHONE);
  render(<BrowserView tab="a" frames={frames} fixed locked={o.locked} onEscape={o.onEscape} />);
  const el = screen.getByRole("application");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON() {} });
  el.setPointerCapture = () => {};
  return el;
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const mouse = () => sent.filter((i) => i.kind === "mouse" && i.type !== "move");

test("a drag let go of in the margin beside the picture lets go on the page, at its edge", async () => {
  const el = view();
  fireEvent.pointerDown(el, { clientX: LEFT + 100, clientY: TOP + 100, button: 0, buttons: 1, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: LEFT - 50, clientY: TOP + 200, buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: LEFT - 50, clientY: TOP + 200, button: 0, pointerId: 1 });
  await settle();
  expect(mouse()).toEqual([
    { kind: "mouse", type: "down", x: 100, y: 100, button: "left", clicks: 1, modifiers: 0 },
    { kind: "mouse", type: "up", x: 0, y: 200, button: "left", clicks: 1, modifiers: 0 },
  ]);
});

test("a press the pointer is taken from lets go on the page; a release with no press sends nothing", async () => {
  const el = view();
  fireEvent.pointerUp(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, pointerId: 1 });
  fireEvent.pointerDown(el, { clientX: LEFT + 10, clientY: TOP + 20, button: 2, buttons: 2, pointerId: 1 });
  fireEvent.pointerCancel(el, { clientX: 2000, clientY: 2000, button: -1, pointerId: 1 });
  fireEvent.lostPointerCapture(el, { pointerId: 1 }); // (after it, as a browser sends: nothing more)
  await settle();
  expect(mouse().map((i) => i.kind === "mouse" && [i.type, i.x, i.y, i.button])).toEqual([["down", 10, 20, "right"], ["up", 375, 812, "right"]]);
});

test("a second button pressed and let go while one is held is sent as its own press and release", async () => {
  const el = view();
  fireEvent.pointerDown(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, buttons: 1, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 2, buttons: 3, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 2, buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, buttons: 0, pointerId: 1 });
  await settle();
  expect(mouse().map((i) => i.kind === "mouse" && `${i.type} ${i.button}`)).toEqual(["down left", "down right", "up right", "up left"]);
});

test("a picture still held from the tab shown before isn't drawn, and a click isn't mapped against it", async () => {
  const frames = frameStore();
  frames.set({ ...PHONE, tab: "b" });
  render(<BrowserView tab="a" frames={frames} fixed />);
  const el = screen.getByRole("application");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON() {} });
  expect(el.querySelector("img")).toBeNull();
  expect(screen.getByText("Waiting for the page…")).toBeTruthy();
  fireEvent.pointerDown(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, buttons: 1, pointerId: 1 });
  await settle();
  expect(mouse()).toEqual([]);
  // This tab's own picture, once it comes, is.
  act(() => frames.set(PHONE));
  expect(el.querySelector("img")).toBeTruthy();
});

test("a composing keyboard's text is sent once, and its keys aren't sent at all", async () => {
  const el = view();
  fireEvent.pointerDown(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: LEFT + 10, clientY: TOP + 10, button: 0, pointerId: 1 });
  const box = screen.getByRole("textbox", { name: "Type into the page" }) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(box);
  await settle();
  sent = [];
  fireEvent.compositionStart(box, { data: "" });
  fireEvent.keyDown(box, { key: "Process", code: "KeyN", keyCode: 229 });
  fireEvent.input(box, { target: { value: "に" } });
  fireEvent.keyDown(box, { key: "Enter", code: "Enter", isComposing: true });
  fireEvent.compositionEnd(box, { data: "日本" });
  fireEvent.input(box, { target: { value: "" } });
  await settle();
  expect(sent).toEqual([{ kind: "text", text: "日本" }]);
  expect(box.value).toBe("");

  // Text that comes without a key or a composition (the emoji picker) is sent as it is.
  fireEvent.input(box, { target: { value: "🙂" } });
  await settle();
  expect(sent.at(-1)).toEqual({ kind: "text", text: "🙂" });
  expect(box.value).toBe("");
});

test("keys still down when the keyboard is given back are let go of on the page", async () => {
  const outside = document.body.appendChild(document.createElement("input"));
  const el = view({ onEscape: () => outside.focus() });
  const box = screen.getByRole("textbox", { name: "Type into the page" }) as HTMLTextAreaElement;
  box.focus();
  fireEvent.keyDown(box, { key: "Shift", code: "ShiftLeft", shiftKey: true });
  fireEvent.keyDown(box, { key: "A", code: "KeyA", shiftKey: true });
  fireEvent.keyUp(box, { key: "A", code: "KeyA", shiftKey: true });
  fireEvent.keyDown(box, { key: "Escape", code: "Escape" });
  await settle();
  expect(document.activeElement).toBe(outside);
  expect(el.contains(document.activeElement)).toBe(false);
  expect(sent.map((i) => i.kind === "key" && `${i.type} ${i.code}`)).toEqual(["down ShiftLeft", "down KeyA", "up KeyA", "up ShiftLeft"]);
  outside.remove();
});

test("while a crew member drives, keys and the wheel are left for the rest of Outpost", async () => {
  const el = view({ locked: true });
  const box = screen.getByRole("textbox", { name: "Type into the page" }) as HTMLTextAreaElement;
  const seen = vi.fn();
  document.addEventListener("keydown", seen);
  const key = new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, bubbles: true, cancelable: true });
  box.dispatchEvent(key);
  const wheel = new WheelEvent("wheel", { deltaY: 100, clientX: LEFT + 10, clientY: TOP + 10, bubbles: true, cancelable: true });
  el.dispatchEvent(wheel);
  document.removeEventListener("keydown", seen);
  await settle();
  expect(key.defaultPrevented).toBe(false);
  expect(seen).toHaveBeenCalled();
  expect(wheel.defaultPrevented).toBe(false);
  expect(sent).toEqual([]);
});
