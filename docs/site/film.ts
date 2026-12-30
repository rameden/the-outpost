// The Promo page's opening act: the film Ground to Sky (docs/films/ground-to-sky.html), which the
// page frames with ?embed. Framed so, the film has no controls or captions of its own and plays
// only to the time it's sent. This script pins nothing itself (promo.css does); it
//   lays the film's 16:9 stage out in the pinned screen, and tells the stylesheet where it is;
//   sets the film's time from the scroll, easing after it, with a short run-in when the page opens;
//   writes the film's captions in the page's own type, each drifting up through its time;
//   lifts the page's heading and buttons away as the scroll starts, and shows the way past the film;
//   keeps the film on the page's side, light or dark.
// The film says what it holds when it's ready ({ film: "ready" } with its beats and its captions) and
// takes { film: "seek", t } and { film: "theme", theme }: the end of its own script has the other half.
// The captions written then are also what promo.css goes by to make the act tall, so a film that
// never says it's ready (it didn't load) leaves one screen to scroll past, not ten.
// What it sends is only ever written as text. For a reader who asks for less motion the film stands
// still at its opening frame, nothing is tied to the scroll, and the film's own page (the link in the
// foot) has it with a play button.
// The built page works without this script: the words over the film's first frame.

const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const smooth = (u: number) => u * u * (3 - 2 * u);
const outCubic = (u: number) => 1 - (1 - u) ** 3;

// Where the scroll starts the film: the ground drawn in and you on the trail.
const START = 2.4;
// Where it stops, in seconds after the film's "mark" beat. The last card's roll call brings the crew's
// names in one after another and the last of them is whole at mark + 8.5; at mark + 9.8 the camera
// dives back in for the film's loop. So: just after the last name, well before the dive.
const END_AFTER_MARK = 8.6;
// The film reaches its end this far through the pinned scroll, and holds its last card for the rest,
// so the names can be read before the page moves on.
const REACHED = 0.95;
const RUN_IN_MS = 2600;

type Cap = { a: number; b: number; el: HTMLElement; lines: HTMLElement[]; shown: boolean };
type Ready = { film: "ready"; beats: { mark: number }; caps: { a: number; b: number; eb: string; l: string[] }[] };

const isReady = (m: unknown): m is Ready => {
  const r = m as Partial<Ready> | null;
  return !!r && r.film === "ready" && Number.isFinite(r.beats?.mark) && Array.isArray(r.caps)
    && r.caps.every((c) => Number.isFinite(c?.a) && Number.isFinite(c?.b) && typeof c.eb === "string" && Array.isArray(c.l) && c.l.every((l) => typeof l === "string"));
};

const act = document.querySelector<HTMLElement>("[data-film]"), frame = act?.querySelector("iframe");
const pin = act?.querySelector<HTMLElement>(".pin");
if (act && frame && pin) {
  const root = document.documentElement;
  const part = (sel: string) => act.querySelector<HTMLElement>(sel);
  const hero = part(".hero"), heroTop = part(".hero-top"), heroBottom = part(".hero-bottom"), capsEl = part(".caps"), skip = part(".skip"), played = part(".played");
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const caps: Cap[] = [];
  let end = 0, shown = 0, sent = -1, runIn = still ? 1 : 0, runInAt = 0, last = 0, going = false;

  const tell = (message: object) => frame.contentWindow?.postMessage(message, "*");
  const side = () => tell({ film: "theme", theme: root.dataset.theme ?? null });
  new MutationObserver(side).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  // Where the stage sits: as wide as the pin or as tall, whichever comes first; on a tall screen
  // nearer the top, with the captions under it.
  function layout() {
    const w = pin!.clientWidth, h = pin!.clientHeight, tall = w / h < 1.15;
    const sw = Math.min(w, (h * 16) / 9), sh = (sw * 9) / 16;
    const at = { "--sx": (w - sw) / 2, "--sy": tall ? (h - sh) * 0.36 : (h - sh) / 2, "--sw": sw, "--sh": sh };
    for (const [name, px] of Object.entries(at)) pin!.style.setProperty(name, `${px}px`);
    pin!.classList.toggle("tall", tall);
  }

  function write(from: Ready["caps"]) {
    const names: string[] = [];
    for (const c of from) {
      if (!names.includes(c.eb)) names.push(c.eb);
      const el = document.createElement("div"), eyebrow = document.createElement("p"), n = document.createElement("i");
      el.className = "cap"; eyebrow.className = "eyebrow";
      n.textContent = String(names.indexOf(c.eb) + 1).padStart(2, "0");
      eyebrow.append(n, c.eb);
      const lines = c.l.map((line) => { const b = document.createElement("b"); b.textContent = line; return b; });
      el.append(eyebrow, ...lines);
      capsEl?.append(el);
      caps.push({ a: c.a, b: c.b, el, lines, shown: false });
    }
  }

  // How far the pin has travelled down its section, in pixels and as a share of the whole way.
  const travelled = () => {
    const y = Math.max(0, pin!.getBoundingClientRect().top - act.getBoundingClientRect().top);
    return { y, p: clamp(y / Math.max(1, act.offsetHeight - pin!.offsetHeight)) };
  };

  function draw(t: number, y: number, p: number) {
    // The heading rises and the buttons sink as the scroll starts.
    const up = 1 - smooth(clamp(y / (innerHeight * 0.55)));
    if (hero) hero.style.visibility = up > 0 ? "visible" : "hidden";
    if (up > 0 && heroTop && heroBottom) {
      heroTop.style.transform = `translate3d(0,${-y * 0.55}px,0)`; heroBottom.style.transform = `translate3d(0,${y * 0.3}px,0)`;
      heroTop.style.opacity = heroBottom.style.opacity = String(up);
    }
    if (skip) { skip.style.opacity = String(1 - up); skip.style.pointerEvents = up < 0.8 ? "auto" : "none"; }
    if (played) played.style.transform = `scaleX(${p})`;
    // Each caption comes in line by line, drifts up through its time, and goes.
    for (const c of caps) {
      const on = t > c.a - 0.1 && t < c.b + 0.1;
      if (!on) { if (c.shown) { c.el.style.opacity = "0"; c.shown = false; } continue; }
      c.shown = true;
      c.el.style.opacity = String((1 - smooth(prog(t, c.b - 0.5, c.b))) * (c === caps[0] ? 1 - up : 1));
      c.el.style.transform = `translate3d(0,${26 - 52 * prog(t, c.a, c.b)}px,0)`;
      c.lines.forEach((line, i) => {
        const u = prog(t, c.a + i * 0.14, c.a + i * 0.14 + 0.8);
        line.style.opacity = String(smooth(u)); line.style.transform = `translate3d(0,${(1 - outCubic(u)) * 22}px,0)`;
      });
    }
  }

  // One frame: where the scroll says the film should be, a step towards it, and what's drawn over it.
  // It runs while there is somewhere to get to, and stops.
  function tick(now: number) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    const { y, p } = travelled();
    if (end && runIn < 1) { runInAt ||= now; runIn = Math.min(1, (now - runInAt) / RUN_IN_MS); }
    const target = !end ? 0 : still ? START : START * outCubic(runIn) + clamp(p / REACHED) * (end - START);
    shown = still || Math.abs(target - shown) < 0.001 ? target : shown + (target - shown) * Math.min(1, dt * 7);
    if (end && Math.abs(shown - sent) > 0.0015) { tell({ film: "seek", t: shown }); sent = shown; }
    if (!still) draw(shown, y, p);
    if (shown !== target || (end && runIn < 1)) requestAnimationFrame(tick);
    else { going = false; last = 0; }
  }
  const wake = () => { if (!going) { going = true; requestAnimationFrame(tick); } };

  addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || end || !isReady(e.data)) return;
    end = e.data.beats.mark + END_AFTER_MARK;
    if (!still) write(e.data.caps);
    side(); wake();
  });
  // The film says it's ready as it loads; if that was before this script, asking gets the answer again.
  frame.addEventListener("load", () => tell({ film: "hello" }));
  tell({ film: "hello" });

  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => { layout(); wake(); });
  layout(); wake();
}
