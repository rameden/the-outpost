/// <reference lib="dom" />
// The panel's preload (desktop/panel/page.ts says what the page is): it runs in the panel's own page
// and draws it. Each state main.ts sends is put in <main> as panelBody() makes it; a click on a
// button sends its data-act back, and main.ts checks it is one it knows. After each drawing it says
// how tall the page is, so the window fits it.
//
// On the kiosk's screen (the page's <body class="kiosk">) the window is the screen's size instead
// and Escape doesn't hide it. And it runs the picture frame (kiosk.ts): its clock is set every second
// from the local time, apart from the state; each picture main.ts sends fades in over the last; a
// tap on the frame shows the dashboard, the dashboard's Ambient goes back, and so does a minute
// untouched (kioskView).

import { ipcRenderer } from "electron";
import { ACT_CHANNEL, PICTURE_CHANNEL, SIZE_CHANNEL, STATE_CHANNEL } from "./actions.ts";
import { clockOf, kioskView, type View } from "./kiosk.ts";
import { frameLight, panelBody } from "./page.ts";
import type { PanelState } from "./state.ts";

document.addEventListener("DOMContentLoaded", () => {
  const main = document.getElementById("panel") as HTMLElement;
  const kiosk = document.body.classList.contains("kiosk");
  const hour12 = !!new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;

  let state: PanelState | null = null;
  let view: View = "frame";
  let touched = Date.now();

  const show = (v: View) => {
    view = v;
    document.body.classList.toggle("framed", v === "frame");
  };
  const tick = () => {
    const c = clockOf(new Date(), hour12);
    for (const el of document.querySelectorAll<HTMLElement>("[data-clock]")) {
      const v = c[el.dataset.clock as keyof typeof c] ?? "";
      if (el.textContent !== v) el.textContent = v;
    }
    const next = kioskView({ view, idleMs: Date.now() - touched, asking: !!state?.asking, doing: !!state?.doing });
    if (next !== view) show(next);
  };

  if (kiosk) {
    const frame = document.getElementById("frame") as HTMLElement;
    const light = document.getElementById("frame-light") as HTMLElement;
    const arts = [...frame.querySelectorAll<HTMLElement>(".art")];
    let front = 0;
    // Any touch keeps the dashboard up; a tap on the frame brings it.
    document.addEventListener("pointerdown", () => { touched = Date.now(); }, { capture: true });
    frame.addEventListener("click", () => { touched = Date.now(); show("dashboard"); });
    ipcRenderer.on(PICTURE_CHANNEL, (_e, url: unknown) => {
      if (typeof url !== "string" || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return;
      const back = arts[1 - front];
      back.style.backgroundImage = `url("${url}")`;
      back.classList.add("on");
      arts[front].classList.remove("on");
      front = 1 - front;
    });
    ipcRenderer.on(STATE_CHANNEL, (_e, s: PanelState) => { light.innerHTML = frameLight(s); });
    show("frame");
    tick();
    setInterval(tick, 1_000);
  }

  main.addEventListener("click", (e) => {
    if (kiosk && (e.target as HTMLElement).closest("button[data-view]")) { show("frame"); return; }
    const b = (e.target as HTMLElement).closest("button[data-act]") as HTMLButtonElement | null;
    if (b && !b.disabled) ipcRenderer.send(ACT_CHANNEL, b.dataset.act);
  });
  ipcRenderer.on(STATE_CHANNEL, (_e, s: PanelState) => {
    state = s;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.act;
    main.innerHTML = panelBody(s, { kiosk });
    if (kiosk) tick();
    if (focused) (main.querySelector(`button[data-act="${CSS.escape(focused)}"]`) as HTMLButtonElement | null)?.focus();
    if (!kiosk) ipcRenderer.send(SIZE_CHANNEL, Math.ceil(main.getBoundingClientRect().height));
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ipcRenderer.send(ACT_CHANNEL, kiosk ? "cancel" : "panel"); });
  ipcRenderer.send(STATE_CHANNEL); // ready: send the state (and, on the kiosk, the picture) now
});
