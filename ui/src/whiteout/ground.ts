// Avalanche's slope is the page itself: what the rider runs into on the way down the window.
//   plough  words, icons, dots, dividing lines, and every button, chip, badge, tag, menu item and
//           small box, whatever its border or background: they go flying in a spray (hidden at
//           once, each once) and score;
//   solid   pictures and avatars (a round box AVATAR_MOST at most counts as one), text boxes, and real cards (a box at least CARD_LEAST, drawn with
//           a border, background or shadow), up to SOLID_MOST: a crash, and nothing is hidden;
//   ramp    a heading: into the air;
//   ground  anything bigger, the panels, the page's own background: skied over. (Every part of
//           Outpost's window sits inside some panel, so panels can't be the trees.)
//
// Built on Barnstorm's Wreckage (egg/targets.ts): what's flattened is hidden the way the Wreck
// hides it (an attribute, or a highlight painted in no colour over a word), so React still owns
// every node, and it's mended the same way, so the decoration's visitors can put the page back
// as Barnstorm's gremlins do (a Piste is gremlins.ts's `Site`). Words are painted out under a
// highlight of Whiteout's own, never Barnstorm's.

import { POINTS } from "../egg/flight.ts";
import { GONE, NEVER, Wreckage, isSvg, type Hit } from "../egg/targets.ts";

// Screen px, x and y the middle (as slope.ts's boxes).
export type Box = { x: number; y: number; w: number; h: number };
export type Under =
  | { what: "plough"; points: number; x: number; y: number; color: string } // flattened, and already hidden; color for the spray
  | { what: "solid"; id: number; x: number; y: number } // a crash (x, y: where the rider touched it)
  | { what: "ramp"; id: number; x: number; y: number }; // a heading: into the air
export interface Ground {
  // What the rider's box runs into right now; [] is snow, or ground you ski over.
  touch(box: Box): Under[];
}
// Where the solid things and the headings are, to mark on the slope before the rider gets there.
// id: the one a touch on it answers with.
export type Mark = Box & { id: number };
export type Marks = { solids: Mark[]; ramps: Mark[] };

// Solid things bigger than this are ground you ski over. A first guess, to settle by eye.
// Outpost's buttons are 32px tall and rarely 200 wide; a crew member's card is ~212–300 × ~52;
// a note or ticket card in its grid ~260–340 wide and, clamped to eight lines, under ~220 tall;
// a picture in a chip at most 64. All of those crash. The composer (600–1100 wide), a message in
// the feed (the column's width), the side panels (tall) and the page's columns are all bigger
// on one side or the other, so they're ground.
export const SOLID_MOST = { w: 360, h: 220 };
// Up to this on both sides it's small enough to plough, solid or not: icons, icon buttons
// (Outpost's are 22–32px), dots, badges, a tick box. (Avatars, 38–44, are solid.)
export const PLOUGH_MOST = 32;
// A box drawn with a border, background or shadow is a card you crash into only from this big on
// both sides: Outpost's cards (a crew member ~212 × 52, a note or a ticket 260+ wide and taller) are,
// and its chips, badges, tags, pills and buttons (22–36 tall, 40–200 wide) aren't, so they're ploughed.
export const CARD_LEAST = { w: 120, h: 48 };
// Anything you'd press is a button, ploughed whatever its border or background, up to this tall: a
// button, a menu item, a clickable row. A clickable card taller than this (a note, a ticket) is a card.
export const PRESS_MOST = 64;
// An avatar is often a round box with a letter or an emoji in it (Outpost's crew are 38–44): a round,
// near-square box bigger than PLOUGH_MOST and up to this is a picture, solid even on a button.
export const AVATAR_MOST = 64;
// The marks are found by asking the page what's under a grid of points this far apart, run through
// the same judge as a touch. Fine enough for a heading's line (the shortest thing marked, ~18 tall)
// and a card's edge; a 1440 × 900 window is ~3,300 points, a few ms, once a lap and on resize.
export const MARK_STEP = 16;
// …and anything this thin, however long: a dividing line, a rule.
export const THIN = 4;
// The spray's colour when what went has none of its own to see.
export const SNOW = "rgb(226, 232, 240)";
// The highlight Avalanche paints words out with (styles/whiteout-page.css).
export const HIGHLIGHT = "whiteout";

const HEADING = "h1, h2, h3, h4, h5, h6, [role=heading]";
const PICTURE = new Set(["IMG", "CANVAS", "VIDEO", "IFRAME", "PICTURE", "OBJECT", "EMBED"]);
const TEXT_BOX = new Set(["INPUT", "TEXTAREA", "SELECT"]);
// Things that are, or act as, a button (as does anything with a pointing hand: `cursor: pointer`).
const PRESSABLE = "button, [role=button], a, summary, label";
// A colour with anything to see in it. (Not targets.ts's `seen`, which also takes an opaque colour
// ending in a 0, "rgb(255, 0, 0)", for a see-through one; left as it is there so Barnstorm plays as it always has.)
export const visible = (c: string) => !!c && c !== "transparent" && !/^rgba\(.*,\s*0(\.0+)?\s*\)$/.test(c) && !/\/\s*0(\.0+)?%?\s*\)$/.test(c);
const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
// The colour a flattened thing sprays: its background, or else its border, or else its text (an icon's).
const paint = (el: Element) => {
  const cs = getComputedStyle(el), s = cs as unknown as Record<string, string>;
  const border = SIDES.map((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none" ? s[`border${side}Color`] : "").find(visible);
  return visible(cs.backgroundColor) ? cs.backgroundColor : border ?? cs.color;
};
// What a thing is, as far as crashing into it goes. A background picture (an avatar drawn that
// way) is a picture; a gradient is just a box's paint.
type Kind = "picture" | "text box" | "box";
const mid = (b: { left: number; top: number; width: number; height: number }) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });

// What a point on an element comes to, words aside (they're asked for at each point).
type Verdict = { what: "plough" | "solid" | "ramp"; el: Element } | null;

export class Piste extends Wreckage implements Ground {
  private ids = new WeakMap<Element, number>();
  private nextId = 1;
  private verdicts = new Map<Element, Verdict>(); // what's under each point, this frame
  private marked = new Map<number, Element>(); // what each mark is of

  // own: the game's own overlay (the haze, the canvas, the bar), never part of the slope.
  constructor(own: () => Element | null) { super(own, HIGHLIGHT); }

  // Once a frame, before touch(): the page may have scrolled, or redrawn something.
  override tick() { super.tick(); this.verdicts.clear(); }

  // A number for an element that stays its own as long as it's on the page.
  private idOf(el: Element) { let id = this.ids.get(el); if (!id) this.ids.set(el, id = this.nextId++); return id; }

  touch(box: Box): Under[] {
    // A few points over the rider's box, not every pixel: its corners, the middles of its sides
    // and its middle (inset a pixel, so a box's edge isn't counted as the next thing along).
    const out: Under[] = [];
    const met = new Set<number>(); // a solid or a ramp once a touch, however many points are on it
    const xs = [box.x - box.w / 2 + 1, box.x, box.x + box.w / 2 - 1];
    const ys = [box.y + box.h / 2 - 1, box.y, box.y - box.h / 2 + 1]; // the front (bottom) edge first
    for (const y of ys) for (const x of xs) {
      const u = this.at(x, y);
      if (!u) continue;
      if (u.what !== "plough") { if (met.has(u.id)) continue; met.add(u.id); }
      out.push(u);
    }
    return out;
  }

  // Every solid thing and heading in `area` (from the window's top left) now, as a touch would
  // judge it: a grid of points MARK_STEP apart, each asked what's under it. Not cheap enough for
  // every frame; once a lap and on resize. (A mark can go mid-lap, with what holds it: see shows().)
  marks(area: { width: number; height: number }): Marks {
    const solids = new Map<number, Mark>(), ramps = new Map<number, Mark>();
    this.marked.clear();
    for (let y = MARK_STEP / 2; y < area.height; y += MARK_STEP) for (let x = MARK_STEP / 2; x < area.width; x += MARK_STEP) {
      const el = this.under(x, y);
      if (!el || NEVER(el)) continue;
      const v = this.verdict(el);
      if (!v || v.what === "plough" || v.el.closest(`[${GONE}]`)) continue;
      const id = this.idOf(v.el), into = v.what === "solid" ? solids : ramps;
      if (into.has(id)) continue;
      const r = this.rectOf(v.el);
      this.marked.set(id, v.el);
      into.set(id, { id, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height });
    }
    return { solids: [...solids.values()], ramps: [...ramps.values()] };
  }

  // Whether a mark's thing is still there to hit: not taken off the page, and not ploughed away
  // with whatever holds it (a text box in a small box that's gone flying). Mended, it's back.
  shows(m: Mark): boolean {
    const el = this.marked.get(m.id);
    return !!el && el.isConnected && !el.closest(`[${GONE}]`);
  }

  private at(x: number, y: number): Under | null {
    const el = this.under(x, y); // (never the game's own overlay)
    if (!el || NEVER(el)) return null;
    const v = this.verdict(el);
    if (v?.what === "ramp") return { what: "ramp", id: this.idOf(v.el), x, y };
    // A word under the point goes on its own, before whatever holds it.
    if (this.highlight && !isSvg(el) && this.look(el).text) {
      const hit = this.strikeWord(el, x, y);
      if (hit) return this.plough(hit);
    }
    if (!v) return null;
    if (v.what === "solid") return { what: "solid", id: this.idOf(v.el), x, y };
    if (v.el.closest(`[${GONE}]`)) return null; // already flattened (and the browser should have said so)
    return this.plough(this.wreck(v.el), paint(v.el));
  }

  private plough(hit: Hit, color = hit.color): Under {
    const { x, y } = mid(hit.box);
    return { what: "plough", points: hit.kind === "word" ? POINTS.word : POINTS.part, x, y, color: visible(color) ? color : SNOW };
  }

  private verdict(el: Element): Verdict {
    if (this.verdicts.has(el)) return this.verdicts.get(el)!;
    const v = this.judge(el);
    this.verdicts.set(el, v);
    return v;
  }

  // From the element under a point outwards: a heading is a ramp, and otherwise it's the first
  // thing that draws anything that decides it, by what it is and its size.
  private judge(el: Element): Verdict {
    const heading = el.closest(HEADING);
    if (heading && !NEVER(heading) && !this.mine(heading)) return { what: "ramp", el: heading };
    let at: Element | null = el;
    if (isSvg(el)) { at = el.closest("svg"); while (at?.parentElement?.closest("svg")) at = at.parentElement.closest("svg"); } // an icon is one piece
    for (; at && !NEVER(at); at = at.parentElement) {
      if (this.mine(at)) return null;
      const kind = this.kind(at);
      if (!kind && !this.look(at).draws) continue;
      const r = this.rectOf(at);
      if (!r.width || !r.height) continue;
      if (Math.min(r.width, r.height) <= THIN || (r.width <= PLOUGH_MOST && r.height <= PLOUGH_MOST)) return { what: "plough", el: at };
      // Something bigger that draws only by its text or a ::before (a label, a line of words) is
      // skied over: its words are ploughed one by one, and what holds it decides the rest.
      if (!kind) continue;
      if (r.width > SOLID_MOST.w || r.height > SOLID_MOST.h) return null; // ground
      if (kind !== "box" || this.avatar(at, r)) return { what: "solid", el: at };
      // A button, or a box smaller than a card (a chip, a badge, a tag), goes flying.
      if (r.height <= PRESS_MOST && this.pressable(at)) return { what: "plough", el: at };
      return r.width >= CARD_LEAST.w && r.height >= CARD_LEAST.h ? { what: "solid", el: at } : { what: "plough", el: at };
    }
    return null;
  }

  // Something you could hit: a picture, a text box, or a box with a border, background or shadow.
  private kind(el: Element): Kind | null {
    if (PICTURE.has(el.tagName) || (isSvg(el) && el.tagName.toLowerCase() === "svg")) return "picture";
    if (TEXT_BOX.has(el.tagName)) return "text box";
    const cs = getComputedStyle(el);
    if (cs.pointerEvents === "none") return null; // the browser won't say it's there
    if (/url\(/.test(cs.backgroundImage)) return "picture";
    const s = cs as unknown as Record<string, string>;
    if (SIDES.some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none" && visible(s[`border${side}Color`]))) return "box";
    return visible(cs.backgroundColor) || (!!cs.backgroundImage && cs.backgroundImage !== "none") || (!!cs.boxShadow && !/\bnone\b/.test(cs.boxShadow)) ? "box" : null;
  }

  // A round, near-square box no bigger than AVATAR_MOST: an avatar.
  private avatar(el: Element, r: DOMRect) {
    if (r.width > AVATAR_MOST || r.height > AVATAR_MOST || Math.abs(r.width - r.height) > 4) return false;
    const radius = getComputedStyle(el).borderTopLeftRadius;
    return /%$/.test(radius) ? parseFloat(radius) >= 50 : parseFloat(radius) >= Math.min(r.width, r.height) / 2 - 1;
  }

  // Is it, or does it act as, a button? (A pointing hand is inherited, so what's inside one is too.)
  private pressable(el: Element) { return !!el.closest(PRESSABLE) || getComputedStyle(el).cursor === "pointer"; }
}
