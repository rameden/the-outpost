// Avalanche's slope is the page itself: what the rider runs into on the way down the window.
//   plough  words, icons, small buttons, dots, dividing lines: they go flying in a spray of snow
//           (hidden at once, each once) and score;
//   solid   pictures, text boxes, and cards or buttons with a border or background, up to
//           SOLID_MOST: a crash, and nothing is hidden;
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
// …and anything this thin, however long: a dividing line, a rule.
export const THIN = 4;
// The spray's colour when what went has none of its own to see.
export const SNOW = "rgb(226, 232, 240)";
// The highlight Avalanche paints words out with (styles/whiteout-page.css).
export const HIGHLIGHT = "whiteout";

const HEADING = "h1, h2, h3, h4, h5, h6, [role=heading]";
const PICTURE = new Set(["IMG", "CANVAS", "VIDEO", "IFRAME", "PICTURE", "OBJECT", "EMBED"]);
const TEXT_BOX = new Set(["INPUT", "TEXTAREA", "SELECT"]);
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
const mid = (b: { left: number; top: number; width: number; height: number }) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });

// What a point on an element comes to, words aside (they're asked for at each point).
type Verdict = { what: "plough" | "solid" | "ramp"; el: Element } | null;

export class Piste extends Wreckage implements Ground {
  private ids = new WeakMap<Element, number>();
  private nextId = 1;
  private verdicts = new Map<Element, Verdict>(); // what's under each point, this frame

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
  // thing that draws anything that decides it, by its size.
  private judge(el: Element): Verdict {
    const heading = el.closest(HEADING);
    if (heading && !NEVER(heading) && !this.mine(heading)) return { what: "ramp", el: heading };
    let at: Element | null = el;
    if (isSvg(el)) { at = el.closest("svg"); while (at?.parentElement?.closest("svg")) at = at.parentElement.closest("svg"); } // an icon is one piece
    for (; at && !NEVER(at); at = at.parentElement) {
      if (this.mine(at)) return null;
      const hard = this.solid(at);
      if (!hard && !this.look(at).draws) continue;
      const r = this.rectOf(at);
      if (!r.width || !r.height) continue;
      if (Math.min(r.width, r.height) <= THIN || (r.width <= PLOUGH_MOST && r.height <= PLOUGH_MOST)) return { what: "plough", el: at };
      // Something bigger that draws only by its text or a ::before (a label, a line of words) is
      // skied over: its words are ploughed one by one, and what holds it decides the rest.
      if (!hard) continue;
      return r.width <= SOLID_MOST.w && r.height <= SOLID_MOST.h ? { what: "solid", el: at } : null;
    }
    return null;
  }

  // Something you could hit: a picture, a text box, or a box with a border or background.
  private solid(el: Element): boolean {
    if (PICTURE.has(el.tagName) || TEXT_BOX.has(el.tagName) || (isSvg(el) && el.tagName.toLowerCase() === "svg")) return true;
    const cs = getComputedStyle(el);
    if (cs.pointerEvents === "none") return false; // the browser won't say it's there
    const s = cs as unknown as Record<string, string>;
    if (SIDES.some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none" && visible(s[`border${side}Color`]))) return true;
    return visible(cs.backgroundColor) || (!!cs.backgroundImage && cs.backgroundImage !== "none") || (!!cs.boxShadow && !/\bnone\b/.test(cs.boxShadow));
  }
}
