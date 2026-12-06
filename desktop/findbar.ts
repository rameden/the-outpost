/// <reference lib="dom" />
// The find bar's preload (desktop/find.ts says what the bar is): it runs in the bar's own page,
// never in a window's, and does what the bar does. Typing searches as you go; Return is the next
// match, Shift+Return the previous; Esc closes. What it asks goes to main.ts on FIND_CHANNEL.

import { ipcRenderer } from "electron";
import { countLabel, FIND_CHANNEL, FOUND_CHANNEL, type FindAsk, type FindTell } from "./find.ts";

const ask = (a: FindAsk) => ipcRenderer.send(FIND_CHANNEL, a);

document.addEventListener("DOMContentLoaded", () => {
  const input = document.getElementById("text") as HTMLInputElement;
  const count = document.getElementById("count") as HTMLOutputElement;
  const steps = [document.getElementById("previous"), document.getElementById("next")] as HTMLButtonElement[];
  const able = (on: boolean) => { for (const b of steps) b.disabled = !on; };
  able(false);

  const find = (forward: boolean, fresh: boolean) => {
    const text = input.value;
    if (!text) count.textContent = "";
    able(false);
    ask({ do: "find", text, forward, fresh });
  };

  input.addEventListener("input", () => find(true, true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); if (input.value) find(!e.shiftKey, false); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); ask({ do: "close" }); }
  });
  document.querySelector("form")?.addEventListener("submit", (e) => e.preventDefault());
  steps[0].addEventListener("click", () => { if (input.value) find(false, false); });
  steps[1].addEventListener("click", () => { if (input.value) find(true, false); });
  document.getElementById("close")?.addEventListener("click", () => ask({ do: "close" }));

  ipcRenderer.on(FOUND_CHANNEL, (_e, tell: FindTell) => {
    if (tell.do === "found") {
      count.textContent = countLabel(input.value, tell.active, tell.total);
      able(tell.total > 0);
    } else if (tell.do === "focus") {
      if (tell.text && !input.value) { input.value = tell.text; find(true, true); }
      input.focus();
      input.select();
    }
  });
});
