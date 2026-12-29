// The Tour's and the Promo page's script: one file for both, bundled into each page by
// scripts/site-build.ts. Everything it shows is already in the page, so it asks for nothing (the app
// serves the Tour under a policy that lets a script make no request: SPLASH_CSP, ui-files.service.ts).
// What an outpost puts into the page (its name, its pack's names and words) is only ever written as
// text: never as markup, a style or an address.
//
// It does four things, each only where the page has the piece for it:
//   the look      light or dark and one of five palettes, kept under the app's own keys, so the Tour
//                 opens looking like the outpost you came from and a change in either shows in both;
//   the outpost   served by an outpost (/splash), the page carries its name (<meta name="outpost">,
//                 src/config/outpost.ts) and its theme pack (<script id="outpost-pack">, words.service.ts):
//                 the name goes beside the logo and the whole page is said in the pack's names and words;
//   the picker    in the crew chapter, any of the packs the app comes with, tried on that chapter only;
//   the rail      the chapter you're reading, marked as you scroll.
// The page is built in the Guild's words and works without this script, in light.

import { fill } from "../../src/services/crew/wordfill.service.ts";
import { named } from "./said.ts";

type Words = Parameters<typeof fill>[0];
type Named = { name: string; bare?: boolean };
type Pack = { id: string; name: string; about: string; crew: Record<string, Named>; words: Words; marks: Record<string, string> };
type Data = { crew: string[]; packs: Pack[] };

const root = document.documentElement;
const all = <E extends Element = HTMLElement>(sel: string, within: ParentNode = document) => [...within.querySelectorAll<E>(sel)];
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

// ---------- The outpost and its pack ----------
const data = ((): Data | null => { try { return JSON.parse(document.getElementById("site-data")!.textContent!) as Data; } catch { return null; } })();
const builtIn = (id: string) => data?.packs.find((p) => p.id === id);

// The pack the outpost put in the page, if one did: its names and its words. Anything it leaves out is the
// Guild's. One of your own has no drawings, so its crew keeps the Guild's marks.
function served(): Pack | null {
  const guild = data?.packs[0];
  if (!guild) return null;
  try {
    const j = JSON.parse(document.getElementById("outpost-pack")!.textContent!) as { id?: unknown; crew?: Record<string, { name?: unknown }>; words?: Record<string, unknown> };
    const known = typeof j.id === "string" ? builtIn(j.id) : undefined;
    const crew = Object.fromEntries(data!.crew.map((id) => {
      const name = j.crew?.[id]?.name;
      return [id, typeof name === "string" && name ? { name, bare: known?.crew[id].name === name && known.crew[id].bare } : guild.crew[id]];
    }));
    const words = Object.fromEntries(Object.entries(guild.words).map(([k, v]) => { const w = j.words?.[k]; return [k, typeof w === "string" && w ? w : v]; })) as Words;
    return { id: typeof j.id === "string" ? j.id : "", name: known?.name ?? "", about: known?.about ?? "", crew, words, marks: known?.marks ?? guild.marks };
  } catch { return null; }
}

// Say part of the page (all of it, or the crew chapter) in a pack: its names, its marks, and its words.
function dress(within: ParentNode, pack: Pack, words: boolean) {
  for (const el of all("[data-n]", within)) { const n = pack.crew[el.dataset.n!]; if (n) el.textContent = named(n, el.dataset.f); }
  for (const el of all("[data-mark]", within)) { const m = pack.marks[el.dataset.mark!]; if (m) el.querySelector("svg")!.innerHTML = m; }
  if (words) for (const el of all("[data-w]", within)) el.textContent = fill(pack.words, `{${el.dataset.w}}`);
}

const outpost = document.querySelector<HTMLMetaElement>('meta[name="outpost"]')?.content ?? "";
for (const el of all("[data-outpost]")) el.textContent = outpost;
const mine = served();
if (mine) {
  dress(document, mine, true);
  // Served by an outpost, the logo goes back to it.
  for (const a of all<HTMLAnchorElement>("a[data-brand]")) { a.href = "/"; a.title = `Back to ${mine.words.hq}`; a.setAttribute("aria-label", outpost ? `Outpost ${outpost}` : "Outpost"); }
}

const picker = document.querySelector<HTMLElement>("[data-packs]");
if (picker && data) {
  const chapter = picker.closest("section") ?? document;
  const note = chapter.querySelector<HTMLElement>("[data-pack-about]");
  const show = (id: string) => {
    for (const b of all("[data-pack]", picker)) b.setAttribute("aria-pressed", String(b.dataset.pack === id));
    if (note) note.textContent = builtIn(id)?.about ?? ""; // one of your own says nothing here
  };
  picker.addEventListener("click", (e) => {
    const pack = builtIn((e.target as Element).closest<HTMLElement>("[data-pack]")?.dataset.pack ?? "");
    if (!pack) return;
    dress(chapter, pack, false); // the crew's names and marks; the page keeps the words it has
    show(pack.id);
  });
  if (mine) show(mine.id);
}

// ---------- The rail ----------
const links = all<HTMLAnchorElement>(".rail a");
if (links.length && "IntersectionObserver" in window) {
  const seen = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) for (const a of links) {
      const on = a.getAttribute("href") === `#${en.target.id}`;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
    }
  }, { rootMargin: "-20% 0px -70% 0px" });
  for (const c of all(".chapter")) seen.observe(c);
}
