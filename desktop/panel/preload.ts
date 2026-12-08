/// <reference lib="dom" />
// The panel's preload (desktop/panel/page.ts says what the page is): it runs in the panel's own page
// and draws it. Each state main.ts sends is put in <main> as panelBody() makes it; a click on a
// button sends its data-act back, and main.ts checks it is one it knows. After each drawing it says
// how tall the page is, so the window fits it.

import { ipcRenderer } from "electron";
import { ACT_CHANNEL, SIZE_CHANNEL, STATE_CHANNEL } from "./actions.ts";
import { panelBody } from "./page.ts";
import type { PanelState } from "./state.ts";

document.addEventListener("DOMContentLoaded", () => {
  const main = document.getElementById("panel") as HTMLElement;
  main.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button[data-act]") as HTMLButtonElement | null;
    if (b && !b.disabled) ipcRenderer.send(ACT_CHANNEL, b.dataset.act);
  });
  ipcRenderer.on(STATE_CHANNEL, (_e, s: PanelState) => {
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.act;
    main.innerHTML = panelBody(s);
    if (focused) (main.querySelector(`button[data-act="${CSS.escape(focused)}"]`) as HTMLButtonElement | null)?.focus();
    ipcRenderer.send(SIZE_CHANNEL, Math.ceil(main.getBoundingClientRect().height));
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ipcRenderer.send(ACT_CHANNEL, "panel"); });
  ipcRenderer.send(STATE_CHANNEL); // ready: send the state now
});
