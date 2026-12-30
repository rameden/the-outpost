// What the Tour's page does beyond the look (site.ts), bundled into the Tour after it by
// scripts/site-build.ts. Everything it shows is already in the page, so it asks for nothing.
// What an outpost puts into the page (its name, its pack's names and words) is only ever written as
// text: never as markup, a style or an address.
//
// It does three things, each only where the page has the piece for it:
//   the outpost   served by an outpost (/splash), the page carries its name (<meta name="outpost">,
//                 src/config/outpost.ts) and its theme pack (<script id="outpost-pack">, words.service.ts):
//                 the name goes beside the logo and the whole page is said in the pack's names and words;
//   the picker    in the crew chapter, any of the packs the app comes with, tried on that chapter only;
//   the rail      the chapter you're reading, marked as you scroll.
// The page is built in the Guild's words and works without this script.

import { fill } from "../../src/services/crew/wordfill.service.ts";
import { named } from "./said.ts";

type Words = Parameters<typeof fill>[0];
type Named = { name: string; bare?: boolean };
type Pack = { id: string; name: string; about: string; crew: Record<string, Named>; words: Words; marks: Record<string, string> };
type Data = { crew: string[]; packs: Pack[] };

const all = <E extends Element = HTMLElement>(sel: string, within: ParentNode = document) => [...within.querySelectorAll<E>(sel)];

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
  for (const c of all(".chapter, .faq")) seen.observe(c); // the questions have a row in the rail too
}
