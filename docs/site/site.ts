// The Tour's and the Promo page's script: the part both have, bundled into each page by
// scripts/site-build.ts. It asks for nothing (the app serves the Tour under a policy that lets a
// script make no request: SPLASH_CSP, ui-files.service.ts).
//
// It keeps the look: light or dark and one of five palettes, under the app's own keys, so a page
// opens looking like the outpost you came from and a change in either shows in both.
// What only one page does is in a file of its own, added after this one for that page: dressing.ts
// (the Tour: the outpost's name and pack, the pack picker, the chapter rail) and film.ts (the Promo
// page's opening film). A page is built to work without any of them, in light.

const root = document.documentElement;
const all = <E extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<E>(sel)];
const kept = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* it lasts until the page is closed */ } };

// ---------- The look ----------
// "camp-theme" is light, dark, or nothing for the system's; "camp-palette" is the light side's colours
// and "camp-palette-dark" the dark side's (ui/src/stores/themes.store.ts has the whole rule).
const PALETTES = all("[data-palette-pick]").map((b) => b.dataset.palettePick!);
const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const chosenSide = () => { const t = kept("camp-theme"); return t === "light" || t === "dark" ? t : null; };
const side = () => chosenSide() ?? (system?.matches ? "dark" : "light");
const paletteOf = (key: string) => { const v = kept(key); return v === "" ? "camp" : v !== null && PALETTES.includes(v) ? v : null; };
// A side's colours: your choice for it, else (for dark) the light side's, else the pack's, else the camp's.
const paletteNow = () => (side() === "dark" ? paletteOf("camp-palette-dark") : null) ?? paletteOf("camp-palette") ?? (kept("camp-pack") ?? "").split(" ")[1] ?? "camp";

function wear() {
  const now = side();
  root.dataset.theme = now;
  const palette = paletteNow();
  if (PALETTES.includes(palette) && palette !== "camp") root.dataset.palette = palette; else delete root.dataset.palette;
  for (const b of all("[data-palette-pick]")) b.setAttribute("aria-pressed", String(b.dataset.palettePick === (root.dataset.palette ?? "camp")));
  // The button names the side you'd switch to.
  for (const b of all("[data-toggle-theme]")) { const to = now === "dark" ? "Light" : "Dark"; b.textContent = `${to} mode`; b.setAttribute("aria-label", `Switch to ${to.toLowerCase()} mode`); }
}

document.addEventListener("click", (e) => {
  const at = e.target instanceof Element ? e.target : null;
  if (at?.closest("[data-toggle-theme]")) { keep("camp-theme", side() === "dark" ? "light" : "dark"); wear(); }
  const pick = at?.closest<HTMLElement>("[data-palette-pick]");
  if (pick) {
    const value = pick.dataset.palettePick === "camp" ? "" : pick.dataset.palettePick!;
    if (side() === "dark") keep("camp-palette-dark", value);
    else {
      if (kept("camp-palette-dark") === null) keep("camp-palette-dark", root.dataset.palette ?? ""); // dark has worn light's until now: it keeps what it wore
      keep("camp-palette", value);
    }
    wear();
  }
});
addEventListener("storage", (e) => { if (e.key === null || /^camp-(theme|palette|palette-dark)$/.test(e.key)) wear(); });
system?.addEventListener?.("change", wear);
wear();
