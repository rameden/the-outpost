// A crew member's trading card, as it's worked out (components/TradingCard.tsx shows it): how rich its
// foil is, what its two faces say, and its front drawn as a picture to save.
//
// The foil comes with their badges: none on a new card, a rainbow sheen from FOIL_AT[0] badges, and
// sparkles and a gold edge from FOIL_AT[1]. Everything on the card is read from what their page
// already has (AgentDetail), in the words of the theme pack that's on, so showing one asks the camp
// nothing more.
//
// The picture is drawn on a canvas, not taken from the page: the same ground, mark, foil and words at
// PICTURE's size, still. It is the front only.
import { crewBadgeStep } from "../parts/parts.tsx";
import type { AgentDetail } from "../types/camp.ts";
import { streakWord } from "./crewbadges.ts";
import { shelfItems } from "./crewshelf.ts";
import { took } from "./format.ts";
import { badgeWords, many } from "./words.ts";

/** How many badges bring the sheen, and how many the sparkles and the gold edge. */
export const FOIL_AT = [3, 7] as const;
/** 0: matte. 1: a rainbow sheen. 2: the sheen, sparkles and a gold edge. */
export type Foil = 0 | 1 | 2;
export const foilOf = (badges: number): Foil => (badges >= FOIL_AT[1] ? 2 : badges >= FOIL_AT[0] ? 1 : 0);

const counted = (n: number, word: string) => `${n} ${n === 1 ? word : many(word)}`;

/** What the foil is now, and what the next one takes: the line under the card. */
export function foilLine(badges: number): string {
  const word = badgeWords().badge;
  const foil = foilOf(badges);
  if (foil === 2) return "Full foil: a rainbow sheen, sparkles and a gold edge.";
  if (foil === 1) return `A rainbow sheen. Sparkles and a gold edge come with ${counted(FOIL_AT[1], word)}.`;
  return `A matte card. The foil comes with ${counted(FOIL_AT[0], word)}.`;
}

/** What they're for, short enough for the front: a role's words before its colon ("Research: searches the web…" is "Research"). */
export const shortRole = (role: string): string => role.split(":")[0].trim();

export type CardFacts = {
  name: string;
  role: string;
  /** "Lv 7" */
  level: string;
  /** How many badges they have, and that said: "5 badges". */
  count: number;
  badges: string;
  foil: Foil;
  /** The front's foot: "6 in a row" (nothing before a first finish) and "64 runs". */
  streak: string;
  runs: string;
  /** The back: four figures (the last their streak, with the best when it was better: "6, best 9"), each badge by name with its step, and how they carry themselves. */
  stats: [string, string][];
  earned: string[];
  line: string;
};

/** A crew member's card, from what their page has. Only for someone with badges to show (a.badges). */
export function cardOf(a: AgentDetail): CardFacts {
  const b = a.badges;
  const earned = b ? shelfItems(b).filter((i) => i.step > 0) : [];
  const streak = b?.streak ?? 0;
  const s = a.stats;
  return {
    name: a.name,
    role: shortRole(a.role),
    level: `Lv ${Math.floor(a.xp / 50) + 1}`,
    count: earned.length,
    badges: counted(earned.length, badgeWords().badge),
    foil: foilOf(earned.length),
    streak: streak > 0 ? `${streak} in a row` : "",
    runs: counted(s.runs, "run"),
    stats: [
      ["Runs", String(s.runs)],
      ["Finished", s.successRate != null ? `${s.successRate}%` : "–"],
      ["Average run", s.avgSeconds != null ? took(s.avgSeconds) : "–"],
      [streakWord(), !b ? "–" : b.counts.best > b.streak ? `${b.streak}, best ${b.counts.best}` : String(b.streak)],
    ],
    earned: earned.map((i) => { const step = crewBadgeStep(i.step, i.steps); return step ? `${i.name} ${step}` : i.name; }),
    line: a.personality,
  };
}

// ---------------------------------------------------------------------------
// The picture
// ---------------------------------------------------------------------------

/** The picture's size: a card of the usual shape, 5 by 7. (It is laid out below as 260 by 364 and scaled up.) */
export const PICTURE = { w: 750, h: 1050 } as const;
/** The file it's saved as: "scout-trading-card.png". */
export const pictureName = (name: string): string => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "crew"}-trading-card.png`;

// The card's own two colours, whatever the theme: its ink, and the night its ground deepens into.
// (styles/trading-card.css has the same two, and the same ground, foil and sparkles.)
export const INK = "#fffaf2";
const NIGHT = "#1b1308";
/** How much of the crew member's colour the ground has, at its top, 62% of the way down and its foot. */
export const GROUND = [[0, 0.88], [0.62, 0.48], [1, 0.4]] as const;
const SHEEN: readonly (readonly [number, string])[] = [[0.22, "rgba(255,143,196,0)"], [0.36, "rgba(255,143,196,.4)"], [0.44, "rgba(255,224,138,.5)"], [0.52, "rgba(134,230,204,.5)"], [0.6, "rgba(143,180,255,.4)"], [0.74, "rgba(143,180,255,0)"]];
/** Where the sparkles sit, in hundredths of the card, and how big each is. */
export const SPARKS: readonly (readonly [number, number, number])[] = [[18, 22, 1.6], [72, 14, 1.2], [58, 41, 1.8], [30, 58, 1.2], [86, 63, 1.6], [12, 84, 1.2], [66, 88, 1.4]];
const GOLD = ["#d9a441", "#f6e2a0", "#d98a5b", "#8fcdbd", "#b3a0ee", "#d9a441"];

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** A colour with `share` of itself and the rest the card's night: "#3f7d3a" at 0.5 is "#2d4821". */
export function deepened(hex: string, share: number): string {
  const [a, b] = [rgb(hex), rgb(NIGHT)];
  return `#${a.map((v, i) => Math.round(v * share + b[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** What the canvas can't read from the card's facts: the crew member's colour, and their mark as a picture (or their emoji, with no mark). */
export type CardLook = { colour: string; mark?: CanvasImageSource | null; emoji?: string };

// A line cut to a width, with an ellipsis where it was cut.
function fitted(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && g.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Draws the card's front on a canvas of PICTURE's size. The fonts it names must be loaded (document.fonts.load) for the words to be in them. */
export function drawCard(g: CanvasRenderingContext2D, card: CardFacts, look: CardLook): void {
  const { w, h } = PICTURE;
  const k = w / 260;
  const px = (n: number) => n * k;
  const spaced = (em: number, size: number) => { g.letterSpacing = `${px(size * em)}px`; };
  // The colour as the canvas reads it: "#rrggbb" for any colour it knows, and the camp's amber for one it doesn't.
  g.fillStyle = "#9e5c0c";
  g.fillStyle = look.colour;
  const colour = /^#[0-9a-f]{6}$/i.test(String(g.fillStyle)) ? String(g.fillStyle) : "#9e5c0c";

  g.save();
  g.beginPath();
  g.roundRect(0, 0, w, h, px(14));
  g.clip();

  // The ground: their colour, deepening toward the foot (the stylesheet's 165 degrees).
  const ground = g.createLinearGradient(w * 0.37, 0, w * 0.63, h);
  for (const [at, share] of GROUND) ground.addColorStop(at, deepened(colour, share));
  g.fillStyle = ground;
  g.fillRect(0, 0, w, h);

  // Their mark, large and off the right edge; with no mark, their emoji.
  if (look.mark) g.drawImage(look.mark, px(78), px(40), px(216), px(216));
  else if (look.emoji) {
    g.font = `${px(120)}px "Outpost Sans", sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(look.emoji, px(170), px(150));
  }

  // The foil: one band of the sheen where it rests, fainter on the middle foil, and the sparkles on the full one.
  if (card.foil > 0) {
    const sheen = g.createLinearGradient(0, h * 0.78, w, h * 0.22);
    for (const [at, c] of SHEEN) sheen.addColorStop(at, c);
    g.globalAlpha = card.foil === 2 ? 1 : 0.75;
    g.fillStyle = sheen;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }
  if (card.foil === 2) {
    g.fillStyle = "rgba(255,255,255,.9)";
    for (const [x, y, r] of SPARKS) { g.beginPath(); g.arc((w * x) / 100, (h * y) / 100, px(r), 0, Math.PI * 2); g.fill(); }
  }

  // The two chips across the top: how many badges, and the level.
  g.textBaseline = "middle";
  g.font = `500 ${px(11)}px "Outpost Mono", ui-monospace, monospace`;
  spaced(0.06, 11);
  const chip = (text: string, right: boolean) => {
    const said = text.toUpperCase();
    const wide = g.measureText(said).width + px(18);
    const x = right ? w - px(14) - wide : px(14);
    g.fillStyle = "rgba(27,19,8,.4)";
    g.beginPath(); g.roundRect(x, px(14), wide, px(21.4), px(11)); g.fill();
    g.fillStyle = INK; g.textAlign = "left";
    g.fillText(said, x + px(9), px(14 + 10.9));
  };
  chip(card.badges, false);
  chip(card.level, true);

  // The foot: what they're for, their name, a rule, then the streak and the runs.
  const inner = w - px(28);
  g.fillStyle = INK; g.textAlign = "left"; g.textBaseline = "alphabetic";
  spaced(0.08, 11);
  g.fillText(fitted(g, card.role.toUpperCase(), inner), px(14), px(273));
  spaced(0, 34);
  let size = 34;
  do { g.font = `700 ${px(size)}px "Outpost Display", "Outpost Sans", sans-serif`; size -= 2; } while (size >= 18 && g.measureText(card.name).width > inner);
  g.fillText(fitted(g, card.name, inner), px(14), px(308));
  g.fillStyle = "rgba(255,255,255,.33)";
  g.fillRect(px(14), px(326), inner, Math.max(1, px(1)));
  g.fillStyle = INK;
  g.font = `500 ${px(11)}px "Outpost Mono", ui-monospace, monospace`;
  spaced(0.04, 11);
  g.fillText(card.streak.toUpperCase(), px(14), px(345));
  g.textAlign = "right";
  g.fillText(card.runs.toUpperCase(), w - px(14), px(345));
  spaced(0, 11);
  g.restore();

  // The gold edge of a full foil, inside the card's own edge.
  if (card.foil === 2) {
    const gold = g.createLinearGradient(0, 0, w, h);
    GOLD.forEach((c, i) => gold.addColorStop(i / (GOLD.length - 1), c));
    g.strokeStyle = gold; g.lineWidth = px(3);
    g.beginPath(); g.roundRect(px(1.5), px(1.5), w - px(3), h - px(3), px(12.5)); g.stroke();
  }
}
