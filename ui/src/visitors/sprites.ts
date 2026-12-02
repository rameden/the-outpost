// The Retro Arcade's visitors: a little boxy robot, a blob of slime with eyes, and a tiny knight
// in a helmet, all of them pixels the whole way down, all of them after one more go. Who they are,
// what they say, and the odd jobs they do. (Nothing here is anyone's game: the looks are our own.)
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { INK, RING, SPARK, STAR, burst, drift, dyed, fall, floats, fly, gone, grow, juggle, list, lob, nap, notes, number, pop, present, pulse, reach, rise, sparks, sweep, swing, throws, turn, twinkle, unroll, upright, wipe } from "./moves.ts";
import { pick, type Cast, type Drawing, type Job, type Look, type Paint, type Part } from "./visit.ts";

// ---------- Who comes ----------
// Each is drawn as the elves and dwarves are: nine rows of head and body, and two frames for its legs.

const legs = (body: readonly string[], a: readonly [string, string], b: readonly [string, string]): Look["frames"] => [[...body, ...a], [...body, ...b]];

// A boxy robot: an antenna with a bulb on it, two green eyes in a cyan head, and a magenta chest
// with a row of lights.
const BOT_BODY = [
  "....Y....", // the bulb
  "..CCCCC..",
  ".CCCCCCC.",
  ".CEECEEC.", // eyes
  ".CCCCCCC.",
  "..CKMKC..", // a speaker for a mouth
  "CPPPPPPPC", // shoulders, with a bolt each side
  "CPPYGYPPC", // and its lights
  ".PPPPPPP.",
];
const BOT: Look = {
  name: "bot",
  frames: legs(BOT_BODY, ["..CC.CC..", ".CC...CC."], ["...C.C...", "..CC.CC.."]),
  paint: { Y: "#fff23a", C: "#2ef2ff", E: "#39ff8a", K: "#14181f", M: "#12a9c4", P: "#ff3df0", G: "#39ff8a" },
};

// A blob of green slime with two eyes. It has no feet to put down, so it hovers, its hem
// rippling as it goes.
const BLOB_BODY = [
  "...GGG...",
  "..GGGGG..",
  ".GGGGGGG.",
  ".GWKGWKG.", // eyes
  ".GGGGGGG.",
  ".GGGKKGG.", // a small mouth
  "GGGGGGGGG",
  "GgGGGGGgG",
  "GGgGGGgGG",
];
const BLOB: Look = {
  name: "blob", floats: true,
  frames: legs(BLOB_BODY, [".GGGGGGG.", ".G.GGG.G."], [".GGGGGGG.", "..GGGGG.."]),
  paint: { G: "#39ff8a", g: "#1fb860", W: "#ffffff", K: "#14181f" },
};

// A tiny knight: a magenta plume, a steel helmet with its visor slit, gold shoulders over a blue
// tabard.
const KNIGHT_BODY = [
  "....H....", // the plume
  "..SSSSS..",
  ".SSSSSSS.",
  ".SKKKKKS.", // the visor
  ".SSSSSSS.",
  "..SSSSS..",
  "YYBBBBBYY", // shoulders
  "SYBBHBBYS", // and a gauntlet each side
  ".BBBBBBB.",
];
const KNIGHT: Look = {
  name: "knight",
  frames: legs(KNIGHT_BODY, ["..SS.SS..", ".SS...SS."], ["...S.S...", "..SS.SS.."]),
  paint: { H: "#ff3df0", S: "#cfe6ff", K: "#14181f", Y: "#fff23a", B: "#3b8bff" },
};

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Insert coin. Or just say hi.", "Player one has entered the chat.", "Don't mind me. Just passing through.", "Is this the high-score screen?",
  "Press any key. Any key. Oh, hi.", "One credit, and I'm all yours.", "My quarters ran out. Got any?", "Neon's looking good in here.",
  "Is it a bug? Or a feature?", "Hold up. Respawning.", "I'm only here for the high score.", "Warming up my thumbs.",
  "Careful. I bite. In 8 bits.", "Every pixel counts. Count them.", "Nice scanlines. Are they new?", "The arcade never closes.",
  "Quarter-circle forward. Hello.", "Hi. I'm a sprite. Just a sprite.", "It's dark. It's neon. Perfect.", "Level up! ...oh, no, just me.",
  "Buzzing like a CRT in here.", "Hum hum. That's my power supply.", "Wait. Is this the bonus level?", "Got any spare lives?",
  "I'd press start, but I'm busy.", "Pause menu's over there. Hi.", "Was that the loading screen?", "Mind the glitch on the left.",
  "Blink and you'll miss me.", "I'm one frame from vanishing.", "That's a lot of pixels you've got.", "Rank: tiny. Spirit: huge.",
  "My sprite sheet says hello.", "Eight bits. All of them friendly.", "Combo breaker, coming through.", "I just wanna beat my own score.",
  "Never blow on the screen. Rule one.", "I'd love a rematch. Soon.", "Free play tonight, I heard.", "The joystick's a bit sticky.",
  "Just checking the high scores.", "Whoa. That frame rate!", "Smells like hot plastic. Home!", "This place has great lighting.",
  "Do I have a good sprite today?", "Aim for the top of the board.", "Tokens in, fun out.", "I've been here since the beta.",
  "Don't look at my hitbox.", "Everybody gets three lives.", "Quick. Take a screenshot.", "I'm playing on easy. You?",
  "We lag a bit. It's charming.", "Power's on. So am I.", "Hello from the attract mode.", "Pixel perfect. Mostly perfect.",
  "Did the music change?", "A secret level? Where?", "Please keep arms inside the screen.", "Cheats are off. Mostly.",
  "Last one to the exit buys tokens.", "I came for the glow.", "Warp zones? Not that I know.", "The cabinet's warm. Cosy.",
  "Press X to wave. X. Wave!", "All hail the final stage.", "Look at all those lovely pixels.", "The cake is in level nine. Maybe.",
  "Bzzt. That's me saying hi.", "Hello. I'm between lives.", "Is that a new high score?",
] as const;

// ---------- The drawings ----------

// The paintbox, in neon: C cyan, H hot pink, E green, U violet, Y yellow, O orange, R red, B blue,
// D a dusk that shows on a dark page and a light one (the cabinet's).
const NEON: Paint = {
  ...INK, C: "#2ef2ff", c: "#12a9c4", H: "#ff3df0", h: "#b3249f", E: "#39ff8a", e: "#1fb860", U: "#8f6bff", u: "#5a3fd6",
  Y: "#fff23a", y: "#d6bf00", O: "#ff9a1f", R: "#ff4057", r: "#c4243c", B: "#3b8bff", b: "#2a5fc4", D: "#4a4f86", d: "#2c3060",
};
const d = (...rows: string[]): Drawing => ({ rows, paint: NEON });

// Letters and numbers, three pixels by five, for what's spelt out on the floor.
const GLYPHS: Record<string, readonly string[]> = {
  A: [".Y.", "Y.Y", "YYY", "Y.Y", "Y.Y"], C: [".YY", "Y..", "Y..", "Y..", ".YY"], E: ["YYY", "Y..", "YY.", "Y..", "YYY"],
  R: ["YY.", "Y.Y", "YY.", "Y.Y", "Y.Y"], S: [".YY", "Y..", ".Y.", "..Y", "YY."], T: ["YYY", ".Y.", ".Y.", ".Y.", ".Y."],
  V: ["Y.Y", "Y.Y", "Y.Y", "Y.Y", ".Y."], L: ["Y..", "Y..", "Y..", "Y..", "YYY"], O: ["YYY", "Y.Y", "Y.Y", "Y.Y", "YYY"],
  D: ["YY.", "Y.Y", "Y.Y", "Y.Y", "YY."], U: ["Y.Y", "Y.Y", "Y.Y", "Y.Y", "YYY"], P: ["YY.", "Y.Y", "YY.", "Y..", "Y.."],
  1: [".Y.", "YY.", ".Y.", ".Y.", "YYY"],
};
// A word as one drawing; or, in a box of its own, a letter at a time from f on.
const word = (text: string): Drawing => d(...[0, 1, 2, 3, 4].map((row) => [...text].map((ch) => GLYPHS[ch][row]).join(".")));
const spell = (text: string, x: number, y: number, f: number, gap = 0.18): Part =>
  upright(x, y, text.length * 12 - 3, 15, [...text].map((ch, i): Part => ({ k: "letter", ...d(...GLYPHS[ch]), x: i * 12, y: 0, a: [pop(f + i * gap)] })));

const WRAPS: Paint[] = [
  { R: "#ff3df0", r: "#b3249f", Y: "#fff23a" },
  { R: "#2ef2ff", r: "#12a9c4", Y: "#ff3df0" },
  { R: "#39ff8a", r: "#1fb860", Y: "#8f6bff" },
  { R: "#8f6bff", r: "#5a3fd6", Y: "#39ff8a" },
];
const HEART = d(".H.H.", "HHHHH", "HHHHH", ".HHH.", "..H..");
const COIN = d(".YYY.", "YYyYY", "YYyYY", "YYyYY", ".YYY.");
const TOKEN = d("YY", "YY");
const CART = d("UUUUUUU", "UWWWWWU", "UWHHHWU", "UWHHHWU", "UWWWWWU", "UUUUUUU", ".Y.Y.Y.");
const GEM = d("..C..", ".CWC.", "CWCCC", ".CCC.", "..C..");
const ORB = d(".YYY.", "YWYYY", "YYYYY", ".YYY.");
const JOY = d(".HHH.", ".HHH.", "..D..", "..D..", "..D..", "DDDDD", "DuuuD", "DDDDD");
const PIXELS = d("...E.H...", ".C.EHYC.E", "CEHYCEHYC");
const SPLAT = d(".H.C...", "HHCCC.E", ".CCEEE.", "HHCE.E.", ".H..E..");
const CAB = d(
  ".UUUUUUU.", "UuuuuuuuU", "UuKKKKKuU", "UuKCKCKuU", "UuKKKKKuU", "UuuuuuuuU", "UUUUUUUUU",
  "UUHUUYUUU", "UUUUUUUUU", "UUUKKKUUU", "UUUUUUUUU", "UuUUUUUuU", "UuUUUUUuU", "UuUUUUUuU",
);
const PORTAL = d("..CCC..", ".CHHHC.", "CH...HC", "CH.W.HC", "CH...HC", ".CHHHC.", "..CCC..");
const SPEAKER = d("DDDDDD.", "DKKKKD.", "DKCCKD.", "DKCCKD.", "DKKKKD.", "DDDDDD.");
const PAD = d("DDDDDDDDDDD", "DEEDDHHDDCD", "DEEDDHHDDCD", "DDDDDDDDDDD");
const CUP = d("H...H", "HHHHH", ".HHH.", ".HHH.");
const CRYSTAL = d("..C..", ".CWC.", "CWCCC", ".CCC.", ".CCC.", "..C..");
const PLUSH = d(".H.H.", "HHHHH", "HKHKH", "HHHHH", ".H.H.");
const CLAW = d("DDDDD", "D...D", "D...D");
const TICKET_MACHINE = d("DDDDDDDDDDD", "DuuuYuuuuDD", "DuuuuuuuuuD", "DDDDDDDDDDD");
const TICKETS = d("RRRRR", "RWWWR", "RWHWR", "RWWWR", "RRRRR", "RWWWR", "RWHWR", "RWWWR");
const BUG = d("E...E", ".EEE.", "EKEKE", "EEEEE", "E.E.E");
const SWORD = d("..S..", "..S..", "..S..", "..S..", "..S..", "YYYYY", "..N..");
const PAUSEBAR = d("YY.YY", "YY.YY", "YY.YY", "YY.YY", "YY.YY");
const DUST = [d("W"), d("S"), d("W")];
const EYES = d("W.W", "WKW");

// ---------- Parts more than one job uses ----------

// A light: a wide box across a tall one, so it's rounder than a square and brighter in the middle.
const glow = (x: number, y: number, w: number, h: number, f: number, fill = NEON.C): Part[] => [
  { k: "glow", x: x - 6, y: y + 6, w: w + 12, h: h - 12, fill, a: [pulse(f)] },
  { k: "glow", x, y, w, h, fill, a: [pulse(f)] },
];
// The same part, gone from then on.
const vanish = (part: Part, f: number): Part => ({ ...part, a: [...(part.a ?? []), gone(f)] });
// A bar in a frame, filled a little at a time from the left, from f over len.
const bar = (x: number, y: number, w: number, fill: string, f: number, len: number, steps: number): Part => ({
  k: "bar", x, y, w: w + 6, h: 12, fill: NEON.D,
  kids: [{ k: "bar-slot", x: 3, y: 3, w, h: 6, fill: NEON.d }, { k: "bar-fill", x: 3, y: 3, w, h: 6, fill, a: [reach(f, len, steps)] }],
});

// ---------- The jobs ----------

const JOBS: Job[] = [
  present({
    hello: ["Bonus crate for you!", "Found this behind the cabinet.", "Prize drop! Hold still.", "Won it. Now it's yours."],
    done: ["Mystery prize. Surprise!", "That's a rare drop, that.", "Equip it. Go on.", "No tickets needed. This once.", "Loot's better than the last."],
  }, WRAPS, [HEART, COIN, CART, GEM]),
  wipe({
    hello: ["Fingerprints on the glass.", "Screen's got dust. And lint.", "Hold still, I'll polish it.", "Somebody breathed on the CRT."],
    done: ["Crisp. Every pixel.", "Not a smudge. A save point.", "Clean as a fresh cartridge.", "That glows now. Look at that.", "Scanlines never looked better."],
  }),
  sweep({
    hello: ["Stray pixels. Everywhere.", "Somebody dropped a few bits.", "Tidy arcade, tidy mind.", "Sweeping up the dead pixels."],
    done: ["Swept. Not one pixel lost.", "Neat little stack of bits.", "I'll recycle those later.", "Clean floor. Ready to play.", "That's the stage cleared."],
  }, PIXELS),
  throws("toss", {
    hello: ["Catch! It's only a pixel.", "Heads or tails? Go on.", "Incoming splash of neon.", "Think fast. Or don't."],
    done: ["That's a lot of neon.", "Abstract art. Very 8-bit.", "It'll fade out by itself.", "Got some air on that one.", "Neon always washes out. Mostly."],
  }, COIN, SPLAT),
  nap({
    hello: ["Low battery. Forty winks.", "Pausing. Wake me for the boss.", "Just resting my eyes. Pixels.", "Save and quit. For ten minutes."],
    done: ["Dreamt I got a high score.", "Battery's at full. Mostly.", "Slept right through the credits.", "Back to the game. Refreshed.", "Was I snoring in chiptune?"],
  }, d("..U..", ".UUU.", "UuuuU", "UUUUU")),
  juggle({
    hello: ["Three coins. Don't blink.", "Watch closely. Combo time.", "I can juggle. Mostly.", "Keep your eyes on the coins."],
    done: ["Not one coin dropped.", "That's a perfect round.", "Quarters in the air. Lovely.", "Easy. I've had practice.", "All three back in the pocket."],
  }, [COIN, dyed(COIN, "Y", "C"), dyed(COIN, "Y", "H")]),
  list("quests", {
    hello: ["Today's high scores, let's see.", "Daily challenges. Three of them.", "Checking the bonus stages.", "Let me tick off a few."],
    done: ["Stages: all clear.", "Every bonus stage done. Mostly.", "XP earned. Not much, but some.", "Ticked. Nothing to fetch today.", "Log's complete. What a day."],
  }, "tick"),
  {
    name: "coin", ms: 3800, share: 2,
    hello: ["One credit. Here goes.", "Need a coin for this one.", "Rattling my last quarter.", "Don't peek. It's a surprise."],
    done: ["Credit in. Let's play.", "The cabinet loves me now.", "Free play next. That's the rule.", "Pocket change, well spent.", "Insert coin. Always insert coin."],
    held: () => [{ k: "held-coin", ...COIN, x: 23, y: 9, on: ["in", "hello"] }],
    // A cabinet comes up, the coin goes in the slot, and its screen wakes.
    parts: () => [
      { k: "cabinet", ...CAB, x: 34, y: 0, a: [rise(0, 0.2, 14)] },
      vanish(lob("coin", COIN, 22, 14, 16, -24, 0.3, 0.7), 0.54),
      { k: "screen", x: 40, y: 27, w: 15, h: 9, fill: NEON.Y, a: [twinkle(0.56, 0.4)] },
      ...sparks(0.6, [[28, 52], [64, 40]]),
    ],
  },
  {
    name: "cartridge", ms: 3600, pose: "still",
    hello: ["Won't boot. Time to blow.", "Cartridge's gone dusty.", "Everybody does this. Don't deny it.", "Give it a good puff."],
    done: ["There. It works. Magic.", "Totally didn't do anything.", "Blow, wiggle, pray. Works.", "Booted on the third try.", "Dust-free. Nearly."],
    held: () => [{ k: "held-cart", ...CART, x: 21, y: 8, busy: swing(0.35) }],
    parts: () => [...floats("dust", DUST, 40, 28, 0.2, 1.2, 10), ...sparks(0.8, [[30, 38], [58, 26]])],
  },
  {
    name: "initials", ms: 4000, pose: "still", share: 2,
    hello: ["New high score! Three letters.", "Top of the board. Look at it.", "What do I put? Not my name.", "Type fast. The timer's running."],
    done: ["Three letters. A lot of glory.", "That's my name. In lights.", "Forever on the board. Or a week.", "Beat that, I dare you.", "A fine set of initials."],
    // Three letters, one after another, and a blinking cursor.
    parts: (v) => [
      spell(pick(["ACE", "CAT", "ART", "EAT", "SAT", "TEA"], v.a), 22, 42, 0.2),
      { k: "cursor", x: 58, y: 42, w: 9, h: 3, fill: NEON.Y, a: [twinkle(0.2, 0.4)] },
      ...sparks(0.84, [[14, 36], [70, 50]]),
    ],
  },
  {
    name: "joystick", ms: 3800, pose: "sway",
    hello: ["Warming up the joystick.", "Left, right, left. Smooth.", "Stick's loose. Needs a wiggle.", "Hands on the stick. Go."],
    done: ["Quarter-circle. Nailed it.", "No dead zone. Beautiful.", "My thumb's gone numb. Worth it.", "Smooth as the day it shipped.", "That one clicked. Lovely."],
    held: () => [{ k: "held-joy", ...JOY, x: 20, y: 3, busy: swing(0.25) }],
    parts: () => [...sparks(0.5, [[44, 24], [54, 40]])],
  },
  {
    name: "powerup", ms: 3800, pose: "jump", share: 2,
    hello: ["Something's glowing up there.", "A power-up! Don't move.", "Hold on. It's falling this way.", "Free upgrade, anyone?"],
    done: ["Power level: over nine.", "Feeling invincible. For a bit.", "Plus ten speed. Plus ten glow.", "Bonus unlocked. Don't tell.", "I can feel my hitbox shrinking."],
    // An orb falls out of the dark and bursts as it lands.
    parts: () => [
      ...glow(14, 6, 27, 30, 0.44, NEON.Y),
      vanish({ k: "orb", ...ORB, x: 27, y: 12, vars: { "--dx": "0px", "--dy": "-110px" }, a: [fall(0.1, 0.3)] }, 0.42),
      { k: "flash", ...STAR, x: 24, y: 10, a: [burst(0.42, 0.3)] },
      ...sparks(0.5, [[-2, 34], [48, 30], [24, 50]]),
    ],
  },
  {
    name: "heart", ms: 4000, pose: "dance",
    hello: ["Low on health. Heart break.", "Picking up a few extras.", "Hearts are on the house.", "Health pack! Nobody move."],
    done: ["Full health. Full of beans.", "Heart count: all of them.", "Tough. But tender, apparently.", "Back to the full bar.", "You can have one. Don't tell."],
    parts: () => [...floats("heart", [HEART, dyed(HEART, "H", "C"), HEART], 24, 24, 0.1, 1.7, 16), ...sparks(0.7, [[-10, 24], [52, 20]])],
  },
  {
    name: "oneup", ms: 3600, pose: "jump",
    hello: ["Is that an extra life?", "Keep your eyes peeled. 1UP.", "I heard a jingle, I swear.", "One more life. Just one."],
    done: ["Extra life! Don't waste it.", "That makes four. Wait. Three.", "Number of lives: plenty.", "Never gets old, that sound.", "Plus one. Best thing ever."],
    // The words float up out of the air.
    parts: () => [...floats("oneup", [word("1UP")], 6, 40, 0.24, 1.8, 0), ...sparks(0.3, [[0, 56], [40, 54]])],
  },
  {
    name: "mash", ms: 3600, pose: "hop",
    hello: ["Mash every button. Strategy.", "Buttons, don't fail me.", "A-B-A-B. A-B-A-B. Go.", "Controller's seen better days."],
    done: ["That's a lot of buttons.", "Four hits. Maybe two.", "Thumbs: spent.", "That one was pure luck.", "Mashing counts. Mostly."],
    parts: () => [
      { k: "pad", ...PAD, x: 24, y: 0, a: [rise(0, 0.12, 4)] },
      { k: "press", ...d("WW", "WW"), x: 41, y: 6, a: [twinkle(0.12, 0.2)] },
      { k: "press", ...d("WW", "WW"), x: 53, y: 6, a: [twinkle(0.12, 0.2, 0.1)] },
      ...sparks(0.7, [[28, 20], [60, 22]]),
    ],
  },
  {
    name: "portal", ms: 4200, pose: "still",
    hello: ["Opening a warp. Stand clear.", "A portal. It's going to hum.", "Short cut, just here.", "Does anyone have a map?"],
    done: ["Straight through. No lag.", "Warped. In a good way.", "Closed it behind me.", "Don't look in. Seriously.", "Went all the way to level nine."],
    // A ring of light grows, humming, and sends out a spark or two.
    parts: () => [
      ...glow(26, 10, 30, 36, 0.2, NEON.H),
      { k: "portal", ...PORTAL, x: 28, y: 6, a: [grow(0.06, 0.2), twinkle(0.5, 0.9)] },
      { k: "swirl", ...d("W"), x: 38, y: 17, a: [twinkle(0.3, 0.5)] },
      ...floats("zap", [d("C"), d("H"), d("C")], 36, 14, 0.3, 1.4, 12),
      ...sparks(0.7, [[14, 40], [58, 38]]),
    ],
  },
  {
    name: "combo", ms: 4200, pose: "hop",
    hello: ["Don't break the chain.", "Combo meter's climbing.", "Keep hitting. Keep hitting.", "Hits in a row: lots."],
    done: ["Combo! No breaks.", "Maximum multiplier. Mine.", "Meter's full. So am I.", "That chain was glorious.", "I counted twelve. You?"],
    // Bars climb, one taller than the last, and a number comes up after them.
    parts: () => [
      ...[NEON.C, NEON.E, NEON.Y, NEON.O, NEON.H, NEON.R].map((fill, i): Part => ({ k: "bar", x: 20 + i * 6, y: 0, w: 5, h: 6 + i * 6, fill, a: [rise(0.08 + i * 0.1, 0.12, 6)] })),
      number("12", 60, 18, 0.7, 0.1),
      ...sparks(0.8, [[16, 50], [56, 44]]),
    ],
  },
  {
    name: "boss", ms: 4400, pose: "hop", share: 2,
    hello: ["Big health bar. Big problem.", "Boss fight! Hold my coin.", "He's got patterns. I've got snacks.", "Third phase. Any minute now."],
    done: ["Down it goes. Triple damage.", "He never saw it coming.", "Not so tough. All bark.", "That was a dodgy phase.", "Boss defeated. Stage cleared."],
    // A health bar drains from its left, and the boss pops its last.
    parts: () => [
      { k: "hp", x: 20, y: 48, w: 66, h: 12, fill: NEON.D, kids: [
        { k: "hp-full", x: 3, y: 3, w: 60, h: 6, fill: NEON.R },
        { k: "hp-gone", x: 3, y: 3, w: 60, h: 6, fill: NEON.d, a: [reach(0.2, 0.55, 12)] },
      ] },
      vanish({ k: "boss", ...d(".HHH.", "HKHKH", "HHHHH", "H.H.H"), x: 40, y: 0 }, 0.82),
      { k: "boom", ...STAR, x: 40, y: 3, a: [burst(0.82, 0.3)] },
      ...sparks(0.84, [[24, 22], [70, 26]]),
    ],
  },
  {
    name: "save", ms: 4000, pose: "still",
    hello: ["Found a save point. Phew.", "A checkpoint! Gather round.", "Let me save it right here.", "Always save before the boss."],
    done: ["Saved. Safe now. Mostly.", "Progress is progress.", "Restored my health, too.", "Cosy crystal. Warm glow.", "One save slot. Enough."],
    parts: () => [
      ...glow(14, 8, 33, 30, 0.1, NEON.C),
      { k: "crystal", ...CRYSTAL, x: 24, y: 6, a: [rise(0.04, 0.2, 6)] },
      ...floats("wisp", [d("W"), d("C"), d("W")], 30, 24, 0.24, 1.6, 12),
      spell("SAVE", 14, 44, 0.5, 0.1),
      ...sparks(0.7, [[0, 26], [50, 28]]),
    ],
  },
  {
    name: "loading", ms: 4200, pose: "still",
    hello: ["Loading. Please hold the line.", "It'll only be a second. Ish.", "Bar's at ninety-nine. Forever.", "Don't blink. It might finish."],
    done: ["Loaded! Worth the wait.", "That took no time. Honest.", "Done. And one frame to spare.", "Never was stuck. Not really.", "Bar full. Ready player."],
    parts: () => [
      spell("LOAD", 22, 52, 0.05, 0.08),
      bar(20, 30, 66, NEON.E, 0.1, 0.7, 14),
      ...[0, 1, 2].map((i): Part => ({ k: "dot", ...d("Y"), x: 90 + i * 6, y: 33, a: [twinkle(0.1, 0.9, i * 0.15)] })),
      ...sparks(0.84, [[14, 44], [96, 40]]),
    ],
  },
  {
    name: "chiptune", ms: 4400, pose: "dance",
    hello: ["Time for some chiptune.", "Turn it up. Beeps only.", "Square waves, coming through.", "I love this one. All three notes."],
    done: ["That was a banger. Barely.", "The loop's still in my head.", "Three channels. All used.", "Encore? It's the same track.", "Pure square-wave bliss."],
    parts: () => [{ k: "speaker", ...SPEAKER, x: 24, y: 0, a: [rise(0, 0.1, 6)] }, ...notes(34, 20, 0.14), ...sparks(0.4, [[-30, 10], [60, 14]])],
  },
  {
    name: "tokens", ms: 4000, pose: "still", share: 2,
    hello: ["Tokens! Get your tokens.", "Cup's a bit light.", "I'm saving up for a big one.", "Won these fair and square."],
    done: ["That's a decent haul.", "Heavy. And a bit sticky.", "Enough for a few rounds.", "Plenty. Won't spend them all.", "Jingles nicely, doesn't it."],
    held: () => [{ k: "held-cup", ...CUP, x: 17, y: 3 }],
    // Tokens, out of the air and into the cup.
    parts: () => [
      ...[0, 1, 2, 3, 4, 5].map((i): Part => ({
        k: "token", ...TOKEN, x: 20 + (i % 2) * 3, y: 18, vars: { "--dx": `${(i - 2.5) * 14}px`, "--dy": "-96px" }, a: [fall(0.08 + i * 0.13, 0.14), gone(0.22 + i * 0.13)],
      })),
      ...sparks(0.88, [[-8, 40], [40, 36]]),
    ],
  },
  {
    name: "claw", ms: 4400, pose: "still",
    hello: ["The prize claw. My nemesis.", "I can nab it. Trust me.", "Left a bit. Little more.", "Everything in there is a bargain."],
    done: ["Got it. First try. Wait.", "I would have gone for the big one.", "It slipped. Then it didn't.", "Worth every token.", "Prize in hand. Barely."],
    // The claw comes down on a rope, takes the little plush, and they go off in a flash.
    parts: () => [
      { k: "rail", x: 22, y: 78, w: 42, h: 3, fill: NEON.D },
      { k: "rope", x: 41, y: 24, w: 3, h: 54, fill: NEON.A, a: [unroll(0.08, 0.3, 12)] },
      vanish({ k: "plush", ...PLUSH, x: 36, y: 0 }, 0.5),
      vanish({ k: "claw", ...CLAW, x: 37, y: 9, vars: { "--dx": "0px", "--dy": "-45px" }, a: [fall(0.08, 0.3, "linear")] }, 0.8),
      { k: "grabbed", ...PLUSH, x: 36, y: 3, a: [pop(0.5), gone(0.8)] },
      { k: "poof", ...STAR, x: 34, y: 12, a: [burst(0.8, 0.25)] },
      ...sparks(0.84, [[20, 20], [66, 24]]),
    ],
  },
  {
    name: "tickets", ms: 4200, pose: "still",
    hello: ["Ticket machine's jammed. Hang on.", "Counting up my tickets.", "Tickets! Dozens! Maybe six.", "Somebody pull that, please."],
    done: ["That's a long strip.", "Enough for the good prize.", "Don't tear. It's my score.", "Tickets: curly, but mine.", "Almost a metre. Roughly."],
    // A machine comes up and a long strip of tickets feeds out of it.
    parts: () => [
      { k: "machine", ...TICKET_MACHINE, x: 22, y: 24, a: [pop(0.04)] },
      { k: "strip", ...TICKETS, x: 28, y: 0, a: [unroll(0.18, 0.5, 8)] },
      ...sparks(0.82, [[12, 20], [52, 28]]),
    ],
  },
  {
    name: "glitch", ms: 3800, pose: "dance",
    hello: ["Whoa. Something's tearing.", "Don't worry. It's just a glitch.", "Did the screen just flicker?", "Frame skip. Totally normal."],
    done: ["Glitch over. Unless it isn't.", "That was the fun kind of bug.", "Memory's fine. Mostly.", "Let's call that a feature.", "We never speak of that."],
    // Blocks of colour that come and go, none of them where you'd expect.
    parts: () => [
      { k: "glitch", x: 18, y: 6, w: 15, h: 3, fill: NEON.C, a: [twinkle(0.1, 0.3)] },
      { k: "glitch", x: 30, y: 21, w: 24, h: 3, fill: NEON.H, a: [twinkle(0.12, 0.27, 0.1)] },
      { k: "glitch", x: 22, y: 36, w: 9, h: 9, fill: NEON.E, a: [twinkle(0.15, 0.33, 0.2)] },
      { k: "glitch", x: 50, y: 12, w: 12, h: 6, fill: NEON.Y, a: [twinkle(0.2, 0.41, 0.05)] },
    ],
  },
  {
    name: "respawn", ms: 3400, pops: true, pose: "jump",
    hello: ["Hold on. I'm back in a sec.", "Hm. I'm somewhere. Hang on.", "Rebooting me. Stand back.", "That wasn't supposed to hurt."],
    done: ["And I'm back. Shiny.", "Respawned. Good as new.", "Same me, fresh pixels.", "Back on the board. Again.", "Ten seconds of safe time."],
    // A pad on the floor, a beam of light, and a flash.
    parts: () => [
      { k: "beam", x: 3, y: 0, w: 21, h: 66, fill: NEON.C, a: [pulse(0, 0.6)] },
      { k: "pad", ...d(".CCCCCCCCC.", "C.........C"), x: -3, y: 0 },
      { k: "flash", ...STAR, x: 8, y: 14, a: [burst(0.04, 0.3)] },
    ],
  },
  // And one each that only the one of them can do.
  {
    name: "beep", ms: 3800, pose: "dance", by: ["bot"],
    hello: ["Beep boop. Hello, humans.", "Processing. Processing. Hi.", "Running on one bolt.", "I'm fluent in beep."],
    done: ["Beep. Complete. Beep.", "Does not compute. Enjoyed it.", "Battery: lovely. Mood: bleep.", "Systems nominal. Vibes good.", "Boop. That means good."],
    parts: () => [...floats("beep", [d("C"), d("H"), d("C")], 26, 40, 0.1, 1.2, 14), ...sparks(0.5, [[-26, 30], [34, 36]])],
  },
  {
    name: "wobble", ms: 3600, pose: "hop", by: ["blob"],
    hello: ["Squish. Squash. Squish.", "I'm very bouncy today.", "Watch me wobble. Go on.", "Blorp! That's hello."],
    done: ["Blorp! Nailed the landing.", "Jiggled all the way down.", "A small splat. A big smile.", "Squishing is my cardio.", "Don't poke. Wobble, though."],
    parts: () => [...floats("bloop", [d("E"), d("e"), d("E")], 6, 30, 0.1, 1.2, 12), ...sparks(0.6, [[-20, 8], [30, 10]])],
  },
  {
    name: "slash", ms: 3800, pose: "hop", by: ["knight"],
    hello: ["A bug! On guard!", "For the high score! Charge!", "Stand back. Knight business.", "Sword's polished. I'm ready."],
    done: ["Slain. A quick one.", "Back in the scabbard. Neat.", "Honour restored. Mostly.", "Another bug banished.", "That's one stage down."],
    held: () => [{ k: "held-sword", ...SWORD, x: 22, y: 6, busy: swing(0.3) }],
    // A bug comes up on the floor and goes in a puff.
    parts: () => [
      vanish({ k: "bug", ...BUG, x: 40, y: 0, a: [rise(0, 0.15, 5)] }, 0.6),
      { k: "puff", ...STAR, x: 38, y: 3, a: [burst(0.6, 0.3)] },
      ...sparks(0.7, [[24, 30], [58, 26]]),
    ],
  },
];

// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["portal", "loading", "powerup", "joystick"], hello: ["Press START! Off you go!", "3... 2... 1... GO!", "Level begins. Go go go!"] },
  done: { jobs: ["powerup", "oneup", "tokens", "tickets", "heart"], hello: ["LEVEL CLEAR!", "Stage complete. Bonus time!", "Nice run. Take a bow."] },
  failed: { jobs: ["respawn", "glitch", "save"], hello: ["GAME OVER... continue?", "Insert coin to continue.", "Not your best run. Again?"] },
  merged: { jobs: ["combo", "chiptune", "initials", "tickets"], hello: ["NEW HIGH SCORE!", "Merged! Enter your initials.", "You beat the final boss!"] },
};
// When you click one.
const POKES = ["Hey! Hands off the joystick.", "Ow. That's my one life.", "Careful, I'm 8-bit fragile.", "Press A to stop poking.", "Tilt! ...no. Not quite."];

export const SPRITES: Cast = { id: "sprites", event: "camp:sprite", looks: [BOT, BLOB, KNIGHT], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };
