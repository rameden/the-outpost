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
//
// One of Outpost's own wallpapers moves. Once its still has faded in, the scene it was drawn from
// (docs/brand/wallpapers/scenes.js, which is bundled in here) is played on a canvas over it,
// starting from the still itself, so nothing jumps. It plays only while the frame is showing, at
// the pace frameGap allows, and not at all for somebody who has asked for less motion; if a scene
// fails, its still is what's left.

import { ipcRenderer } from "electron";
import { ACT_CHANNEL, PICTURE_CHANNEL, SIZE_CHANNEL, STATE_CHANNEL } from "./actions.ts";
import "../../docs/brand/wallpapers/scenes.js";
import { clockOf, FADE_MS, frameGap, kioskView, KIOSK_SIZE, type View } from "./kiosk.ts";
import { frameLight, panelBody } from "./page.ts";
import type { PanelState } from "./state.ts";

// What scenes.js leaves on globalThis: the scenes that move, and a player of one on a canvas.
type Wallpapers = { LIVE: string[]; play(name: string, canvas: HTMLCanvasElement): { frame(seconds: number): void } };
const wallpapers = (globalThis as { OutpostWallpapers?: Wallpapers }).OutpostWallpapers;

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
    // The moving picture: one at a time. A new picture stops the last one's where it stands (it
    // fades out like that), and its own starts when its still is fully in.
    let playing = 0;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const play = (art: HTMLElement, scene: string) => {
      const run = ++playing;
      const canvas = art.querySelector("canvas") as HTMLCanvasElement;
      // The still's shape (it covers the frame, as the still does), at the screen's own pixels.
      const scale = Math.min(2, Math.max(art.clientWidth / KIOSK_SIZE.width, art.clientHeight / KIOSK_SIZE.height) * devicePixelRatio) || 1;
      canvas.width = Math.round(KIOSK_SIZE.width * scale);
      canvas.height = Math.round(KIOSK_SIZE.height * scale);
      const player = wallpapers!.play(scene, canvas);
      // What a frame costs: the time its drawing took here, or, when the picture is painted
      // without the graphics card and so after this returns, how late that made the next turn.
      let seconds = 0, last = 0, drawMs = 0, took = 0, drew = false;
      const step = (now: number) => {
        if (run !== playing) return;
        requestAnimationFrame(step);
        if (drew) { drawMs += (Math.max(took, now - last - 17) - drawMs) / 8; drew = false; }
        if (view !== "frame" || document.hidden || still.matches) { last = 0; return; }
        if (last && now - last < frameGap(drawMs) - 4) return;
        if (last) seconds += Math.min(0.25, (now - last) / 1000);
        last = now;
        const began = performance.now();
        try { player.frame(seconds); } catch { playing++; canvas.classList.remove("on"); return; }
        took = performance.now() - began;
        drew = true;
        canvas.classList.add("on");
      };
      requestAnimationFrame(step);
    };
    ipcRenderer.on(PICTURE_CHANNEL, (_e, url: unknown, scene: unknown) => {
      if (typeof url !== "string" || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return;
      const back = arts[1 - front];
      back.style.backgroundImage = `url("${url}")`;
      back.querySelector("canvas")?.classList.remove("on");
      back.classList.add("on");
      arts[front].classList.remove("on");
      front = 1 - front;
      const run = ++playing;
      if (typeof scene === "string" && wallpapers?.LIVE.includes(scene)) setTimeout(() => { if (run === playing) play(back, scene); }, FADE_MS + 200);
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
