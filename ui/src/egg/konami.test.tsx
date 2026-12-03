// The Konami code starts the game from anywhere but the in-app browser's page, whose keys are that page's.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useKonami } from "./konami.ts";

const CODE = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
const type = (at: Element) => { for (const key of CODE) at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); };
afterEach(() => { cleanup(); document.body.innerHTML = ""; });

test("typed into the browser's page, the code is the page's; typed anywhere else, it starts the game", () => {
  const start = vi.fn();
  renderHook(() => useKonami(start));
  const page = document.body.appendChild(Object.assign(document.createElement("div"), { className: "browser-view" }));
  const box = page.appendChild(document.createElement("textarea"));
  type(box);
  expect(start).not.toHaveBeenCalled();
  type(document.body);
  expect(start).toHaveBeenCalledTimes(1);
});
