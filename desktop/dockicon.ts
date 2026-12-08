// The Dock's icon. macOS gives the app one tile, and it wears the window in front: an outpost's
// window puts up that outpost's icon (its name under the mark, in the colours its page is wearing),
// the star chart's puts up the chart's (orbits round a sun, and "Outposts"). A window that's
// neither (a sign-in popup) leaves the tile as it is. Off macOS there's no Dock, and each window
// carries its own instead (there, a window's icon is the taskbar's).
//
// Each page says what it's wearing through the preload (desktop/preload.ts): the outpost's name
// (its <meta name="outpost">, ui/src/config/outpost.ts) and a few of its colours, read from the
// stylesheet's tokens, so palettes and packs show. A page that has picked light or dark gives its
// colours as they stand; one left to match the system gives its dark side's (darkTokens), so the
// icon is dark unless light was chosen. This file turns that into a
// picture: an SVG, drawn into a PNG by main.ts in a page nobody sees. The frame is the app icon's
// (scripts/desktop-icon.mjs): 824 of 1024, rounded, in the clear margin macOS leaves round an icon.

// The message a page's preload sends whenever its name or colours change.
export const LOOK_CHANNEL = "outpost:look";

// The tokens the icon is drawn from.
export const TOKENS = ["--bg", "--text", "--accent", "--border-strong"] as const;

// Just enough of a stylesheet's rules for darkTokens, so it can be tried without a page.
type Rule = { selectorText?: string; style?: { getPropertyValue(name: string): string }; conditionText?: string; cssRules?: ArrayLike<object> };

const DARK = '[data-theme="dark"]';

// The values `names` take on a page's dark side, read from its rules: every rule written for
// [data-theme="dark"] that would apply to the page with it (`matches`, the root's own matcher,
// asked with that part taken out), the later winning, as the stylesheet orders them. Media rules
// are looked into when they hold (`holds`) or are the dark scheme's own. Unreadable sheets and
// selectors are passed over. Whatever isn't found is left out.
export function darkTokens(sheets: ArrayLike<{ cssRules: ArrayLike<object> }>, matches: (selector: string) => boolean, holds: (condition: string) => boolean, names: readonly string[] = TOKENS): Record<string, string> {
  const got: Record<string, string> = {};
  const walk = (rules: ArrayLike<object>) => {
    for (const r of Array.from(rules) as Rule[]) {
      if (r.selectorText !== undefined && r.style) {
        if (!r.selectorText.includes(DARK)) continue;
        let applies = false;
        try { applies = matches(r.selectorText.split(DARK).join("")); } catch { /* a selector this page can't read */ }
        if (!applies) continue;
        for (const n of names) { const v = r.style.getPropertyValue(n).trim(); if (v) got[n] = v; }
      } else if (r.cssRules && (r.conditionText === undefined || /prefers-color-scheme:\s*dark/.test(r.conditionText) || holds(r.conditionText))) {
        walk(r.cssRules);
      }
    }
  };
  for (const sheet of Array.from(sheets)) {
    try { walk(sheet.cssRules); } catch { /* another origin's sheet: not ours to read */ }
  }
  return got;
}

// The size the icon is drawn at, square.
export const ICON_SIZE = 1024;

export type Look = {
  name: string;   // the outpost's name ("" for a page that has none, like the chart)
  bg: string;     // the page's background: the tile
  text: string;   // its ink: the mark and the name
  accent: string; // its accent: the mark's dots, the chart's sun
  line: string;   // its strong border: the tile's edge, so a pale tile stands off a pale Dock
};

// The brand's own (docs/brand/outpost-app-icon.svg), for anything a page didn't say.
export const BRAND: Look = { name: "", bg: "#14233F", text: "#F3EDE0", accent: "#D9982B", line: "#14233F" };

const NAME_MOST = 18; // longer names are cut, with an ellipsis; the rest are shrunk to fit

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const colour = (v: unknown, fallback: string) => (typeof v === "string" && HEX.test(v.trim()) ? v.trim() : fallback);

// What a page said, made safe: colours only as hex (anything else is the brand's), the name as
// plain text on one line, cut to fit. Nothing that isn't an object is a look.
export function lookFrom(said: unknown): Look | null {
  if (!said || typeof said !== "object") return null;
  const s = said as Record<string, unknown>;
  const raw = typeof s.name === "string" ? s.name.replace(/\s+/g, " ").trim() : "";
  const chars = [...raw];
  const name = chars.length > NAME_MOST ? `${chars.slice(0, NAME_MOST - 1).join("").trimEnd()}…` : raw;
  return { name, bg: colour(s.bg, BRAND.bg), text: colour(s.text, BRAND.text), accent: colour(s.accent, BRAND.accent), line: colour(s.line, BRAND.line) };
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// The frame, as scripts/desktop-icon.mjs draws the app icon: 824 square, inset 100, corners 185.
const EDGE = 100, DRAWN = 824, CORNER = 185;
const LABEL_WIDTH = 680; // the most room the name may take across
const LABEL_SIZE = 150;  // and the largest it's set at
const LABEL_BASE = 812;  // its baseline

// A starting size for the label, from its length; the page it's drawn in shrinks it further if
// the letters turn out wider (iconPage's script), so this only has to be near.
export const labelSize = (label: string) => Math.max(40, Math.min(LABEL_SIZE, Math.floor(LABEL_WIDTH / (0.62 * Math.max(1, [...label].length)))));

function frame(look: Look, picture: string, label: string): string {
  const size = labelSize(label);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}" width="${ICON_SIZE}" height="${ICON_SIZE}">`
    + `<rect x="${EDGE + 3}" y="${EDGE + 3}" width="${DRAWN - 6}" height="${DRAWN - 6}" rx="${CORNER - 3}" fill="${look.bg}" stroke="${look.line}" stroke-width="6"/>`
    + picture
    + (label ? `<text x="512" y="${LABEL_BASE}" text-anchor="middle" font-family="-apple-system, system-ui, 'Helvetica Neue', sans-serif" font-weight="700" font-size="${size}" fill="${look.text}" data-fit="${LABEL_WIDTH}">${xml(label)}</text>` : "")
    + `</svg>`;
}

// The mark, as the small one in the brand kit has it (docs/brand/favicon.svg): bolder rings than
// the app icon's, so it still reads at the Dock's size. In a 200 square, placed by `at`.
const mark = (look: Look, at: string) => `<g transform="${at}">`
  + `<path fill="${look.text}" d="M100 10 A90 90 0 0 0 100 190 L100 157 A57 57 0 0 1 100 43 Z M100 53 A47 47 0 0 0 100 147 L100 130 A30 30 0 0 1 100 70 Z"/>`
  + `<g fill="none" stroke="${look.text}" stroke-width="8"><path d="M100 48 A52 52 0 0 1 100 152"/><path d="M100 14 A86 86 0 0 1 146.21 27.47 M172.53 53.79 A86 86 0 0 1 100 186"/></g>`
  + `<circle cx="100" cy="100" r="20" fill="${look.accent}"/><circle cx="160.81" cy="39.19" r="13" fill="${look.accent}"/>`
  + `</g>`;

// An outpost's icon: the mark, and its name under it. With no name, the mark alone, larger.
export function outpostIcon(look: Look): string {
  if (!look.name) return frame(look, mark(look, "translate(232 232) scale(2.8)"), "");
  return frame(look, mark(look, "translate(322 200) scale(1.9)"), look.name);
}

// The star chart's icon: a sun with outposts going round it on their orbits, a few stars, and
// "Outposts" under it, in the chart page's colours.
export function chartIcon(look: Look = BRAND): string {
  const cx = 512, cy = 400;
  const orbit = (r: number) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${look.text}" stroke-opacity=".38" stroke-width="7"/>`;
  const on = (r: number, deg: number, size: number, fill: string) => {
    const a = (deg * Math.PI) / 180;
    return `<circle cx="${(cx + r * Math.cos(a)).toFixed(1)}" cy="${(cy + r * Math.sin(a)).toFixed(1)}" r="${size}" fill="${fill}"/>`;
  };
  const star = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${look.text}" fill-opacity=".7"/>`;
  const picture = orbit(92) + orbit(150) + orbit(208)
    + `<circle cx="${cx}" cy="${cy}" r="46" fill="${look.accent}"/>`
    + on(92, -50, 18, look.text) + on(150, 160, 22, look.accent) + on(208, -18, 20, look.text)
    + star(212, 226, 8) + star(806, 588, 7) + star(236, 560, 6) + star(790, 214, 6);
  return frame(look, picture, "Outposts");
}

// The page the SVG is drawn in. Its script shrinks a label that came out wider than its room
// (labelSize only guesses), before the page is captured.
export function iconPage(svg: string): string {
  const fit = `for(const t of document.querySelectorAll("text[data-fit]")){const w=t.getComputedTextLength(),most=+t.dataset.fit;if(w>most)t.setAttribute("font-size",String(+t.getAttribute("font-size")*most/w));}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body>${svg}<script>${fit}</script></body></html>`;
}
