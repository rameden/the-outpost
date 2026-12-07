// Halloween's visitors: a pumpkin-head, a ghost, a witch, a skeleton and a count, none of them
// half as frightening as they'd like. Who they are, what they say, and the odd jobs they do.
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { INK, RING, SPARK, burst, drift, dyed, fall, floats, fly, gone, grow, juggle, list, lob, nap, notes, pop, present, pulse, reach, rise, sparks, sweep, swing, throws, turn, twinkle, unroll, upright, wipe } from "./moves.ts";
import { pick, type Cast, type Drawing, type Job, type Look, type Paint, type Part } from "./visit.ts";

// ---------- Who comes ----------
// Each is drawn as the elves and dwarves are: nine rows of head and body, and two frames for its legs.

const BLANK = ".........";
const legs = (body: readonly string[], a: readonly [string, string], b: readonly [string, string]): Look["frames"] => [[...body, ...a], [...body, ...b]];

// A pumpkin for a head, with a face cut in it, on a ragged purple coat.
const JACK_BODY = [
  "....G....", // the stalk
  "..OOOOO..",
  ".OOOOOOO.",
  ".OKOOOKO.", // eyes
  ".OOOOOOO.",
  ".OKOKOKO.", // and a grin
  "..ooooo..",
  "VVVVVVVVV", // the coat's shoulders
  ".VVVYVVV.", // and its one button
];
// The candle inside it: the face lit, bright and then less so.
const lit = (paint: Paint): Drawing => ({ rows: [BLANK, BLANK, BLANK, "..Y...Y..", BLANK, "..Y.Y.Y..", BLANK, BLANK, BLANK, BLANK, BLANK], paint });
export const JACK: Look = { // (Halloween's pile of sweets, scenes/halloween/pack.ts, draws them as one)
  name: "jack",
  frames: legs(JACK_BODY, ["..TT.TT..", ".NN...NN."], ["...T.T...", "..NN.NN.."]),
  paint: { G: "#4c8a3c", O: "#f08a1c", o: "#c96a12", K: "#3a1a05", V: "#7d48c4", Y: "#ffd84a", T: "#4b3a78", N: "#8a5a2b" },
  glitter: [lit({ Y: "#fff0a8" }), lit({ Y: "#ffb43a" })],
};

// A sheet with two eyes in it. Its last two rows are its hem, which ripples as it goes.
const GHOST_BODY = [
  "...WWW...",
  "..WWWWW..",
  ".WWWWWWL.",
  ".WKWWWKL.",
  ".WKWWWKL.",
  ".WWWKWWL.", // going "ooo"
  "WWWWWWWLL", // its arms, out
  ".WWWWWWL.",
  ".WWWWWWL.",
];
export const GHOST: Look = {
  name: "ghost", floats: true,
  frames: legs(GHOST_BODY, [".WWWWWWL.", ".W.WW.WL."], [".WWWWWWL.", ".WW.WW.L."]),
  paint: { W: "#e2e9fb", L: "#8e9dd2", K: "#2a2440" }, // a cold white, so it shows on a light page too
};

// A pointed hat with a gold band, red hair, a green face, a robe, and orange stockings.
const WITCH_BODY = [
  "...V.....", // the hat's tip, bent back
  "...VVV...",
  "..VVVVV..",
  "..YYYYY..", // its band
  "VVVVVVVVV", // and its brim
  ".HSKSKSH.",
  ".HSSNSSH.", // a nose to be proud of
  "DDDDDDDDD",
  ".DDDYDDD.",
];
export const WITCH: Look = {
  name: "witch",
  frames: legs(WITCH_BODY, ["..OO.OO..", ".FF...FF."], ["...O.O...", "..FF.FF.."]),
  paint: { V: "#7d48c4", Y: "#ffd84a", H: "#e0562a", S: "#8fce5a", K: "#14181f", N: "#5fa03a", D: "#5f3499", O: "#f08a1c", F: "#5a3a20" },
};

// A skeleton: a skull, and its bones showing through the dark.
const BONES_BODY = [
  "..WWWWL..",
  ".WWWWWWL.",
  ".WKKWKKL.",
  ".WKKWKKL.",
  ".LWWKWLL.",
  "..LKWKL..", // teeth
  "UUUUWUUUU",
  "WUWWWWWUW", // ribs, and a hand each side
  ".UUWWWUU.",
];
export const BONES: Look = {
  name: "bones",
  frames: legs(BONES_BODY, ["..WU.UW..", ".WW...WW."], ["...W.W...", "..WW.WW.."]),
  paint: { W: "#e6ebf8", L: "#8e9dd2", K: "#1c1a2c", U: "#3d4266" },
};

// A count: a widow's peak, red eyes, two fangs, and a cape with a high red collar.
const COUNT_BODY = [
  "..HHHHH..",
  ".HSSHSSH.",
  ".SKSSSKS.",
  "RSSSSSSSR", // the collar's points
  "RRSWSWSRR", // fangs
  "CRRRRRRRC",
  "CCCWRWCCC", // a white shirt, a red tie
  "CCCWWWCCC",
  ".CCCWCCC.",
];
export const COUNT: Look = {
  name: "count",
  frames: legs(COUNT_BODY, ["..TT.TT..", ".FF...FF."], ["...T.T...", "..FF.FF.."]),
  paint: { H: "#5d5687", S: "#e6e2f0", K: "#c8303a", R: "#c8303a", W: "#ffffff", C: "#4b2f7a", T: "#5d5687", F: "#5a3a20" },
};

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Boo!", "Happy Halloween!", "Trick or treat!", "Don't mind me. Just haunting.", "Is this the haunted bit?",
  "Evening. Lovely and gloomy.", "Did you hear a creak? Me.", "Nice place. Needs cobwebs.", "I'm not scary. I'm seasonal.",
  "Sorry. Did I startle you?", "Something wicked this way… hi!", "Spooky season. My busy time.", "Any sweets going spare?",
  "Double, double, toil and so on.", "It's only me. And the dark.", "Who goes there? Oh. I do.", "Mwahaha. Ahem. Hello.",
  "The moon's up. So am I.", "Fright night. Light duties.", "I'd knock, but… walls.", "Bit bright in here, isn't it?",
  "Behind you! Kidding.", "No tricks. Mostly treats.", "Things going bump? That's us.", "A chill in the air. You're welcome.",
  "Witching hour's my lunch break.", "Creeping it real.", "Just passing through. Literally.", "Fangs for having me.",
  "Lovely night for a fright.", "Keep the porch light on.", "Is that a cold spot? Cosy.", "One night a year. Worth it.",
  "The cat let me in.", "Mind the bats. They're shy.", "Costume? What costume?", "Fright night, reporting in.",
  "I heard there's a backlog. Spooky.", "Your bugs don't scare me.", "The scariest thing here? Mondays.", "Ooooooh. That's hello.",
  "From the pumpkin patch, with love.", "Don't look under the desk.", "Midnight shift. Again.", "I come in pieces. Peace! Peace.",
  "Eerie in here. Well done.", "Somebody order a haunting?", "I only rattle on request.", "Dead on time. As ever.",
  "It's a graveyard shift thing.", "Hallowe'en. With the apostrophe.", "Hope you like cobwebs.", "Who left the crypt open?",
  "A fine night to be ghastly.", "Sweets for the sweet. That's me.", "Shh. The pumpkins are sleeping.", "Brrr. Oh, that's me.",
  "Nothing to fear. Probably.", "Full moon tonight. Mind the dog.", "I was here before the server.", "Wooo. Sorry, force of habit.",
  "Autumn's best night, this.", "All treats, no tricks. Honest.", "Spirits are high tonight.", "Here for a good time. Not long.",
  "Is it dark enough for you?", "Don't get up. I'll float.", "Fear not. Well, fear a bit.",
] as const;

// ---------- The drawings ----------

// The paintbox, with a few more for the night: D a dusk that shows on a dark page and a light one
// (bats, a cauldron), E slime green, o a pumpkin's shade, F fog.
const DYE: Paint = { ...INK, D: "#5d4a8a", d: "#43346a", E: "#8fce5a", e: "#5fa03a", o: "#c96a12", F: "#aeb4c8" };
const d = (...rows: string[]): Drawing => ({ rows, paint: DYE });
const column = (letter: string, tall: number) => d(...Array<string>(tall).fill(letter));

const WRAPS: Paint[] = [
  { R: "#f08a1c", r: "#c96a12", Y: "#6b3fa0" },
  { R: "#7d48c4", r: "#5f3499", Y: "#f08a1c" },
  { R: "#8fce5a", r: "#5fa03a", Y: "#6b3fa0" },
  { R: "#5d4a8a", r: "#43346a", Y: "#f08a1c" },
];
const PUMPKIN = d("...G...", ".OoOoO.", "OOoOoOO", "OOoOoOO", "OOoOoOO", ".OoOoO.");
// Its face, as cut (and, in yellow, as lit).
const FACE = d("k...k", ".....", "k.k.k", ".kkk.");
const MINI = d(".G.", "OOO", "OOO");
const MINI_LIT = d("Y.Y", ".Y.");
// A bat, wings up and wings down; a spider, legs one way and the other.
const BAT = [d("DD...DD", ".DDDDD.", "...D..."), d(".......", ".DDDDD.", "DD.D.DD")];
const SPIDER = [d("D.D.D", ".DDD.", "D.D.D"), d(".D.D.", "DDDDD", ".D.D.")];
const SWEET = d("P...P", "PWWWP", "P...P");
const CORN = d(".W.", "OOO", "YYY");
const LOLLY = d(".RWR.", ".WRW.", ".RWR.", "..S..", "..S..");
const EYE = d(".W.", "WBW", ".W.");
const SKULL = d(".WWW.", "WKWKW", "WWWWW", ".WSW.");
// Leaves, swept up.
const LEAVES = d("...O.....", ".nOYO.n..", "OYnOOYnO.", "nOOYnOOYn");
const BLOB = d("EE", "EE");
const SPLAT = d(".E.E...", "EEEEE.E", ".EEEEE.", "EEEEEE.", ".EEE.E.", "..E....", "..E....", "..e....");
const KNIFE = d("S", "S", "N");
const CAULDRON = d("DEEEEEEED", "DDDDDDDDD", "DdDDDDDDD", "DdDDDDDDD", ".DDDDDDD.", ".d.....d.");
const LADLE = d("...n", "..n.", ".n..", "n...");
const BUBBLE = d(".E.", "E.E", ".E.");
const POOF = d(".E.E.", "EEEEE", ".EEE.", "EEEEE", ".E.E.");
const CRATE = d("NNNNNNN", "NnnnnnN", "NNNNNNN", "NnnnnnN");
const WEB = d("A...A...A", ".A..A..A.", "..AAAAA..", "..A.A.A..", "AAAAAAAAA", "..A.A.A..", "..AAAAA..", ".A..A..A.", "A...A...A");
const PAIL = d(".DDD.", "D...D", "OOOOO", "OYOYO", "OOOOO", ".OOO.");
const TOMB = d(".SSSSS.", "SSSsSSS", "SSsssSS", "SSSsSSS", "SSSsSSS", "SSSSSSS", "sssssss");
const HAND = d("E.E.E", "EEEEE", ".EEE.", "..E..", "..E..");
const TAPER = d("Y", "n", "n");
// BOO!, a letter at a time.
const BOO = [d("OO.", "O.O", "OO.", "O.O", "OO."), d("OOO", "O.O", "O.O", "O.O", "OOO"), d("OOO", "O.O", "O.O", "O.O", "OOO"), d(".O.", ".O.", ".O.", "...", ".O.")];
const RADIO = d("......A", "DDDDDDD", "DODDDOD", "DDDDDDD");
const BROOMSTICK = d("YY.............", "yYYnnnnnnnnnnnn", "YY.............");
const CHAIN = d("A.", ".A", "A.", ".A", "A.", ".A");
const FLASK = d(".MMM.", "..M..", "..M..", ".MEM.", "MEEEM", "MMMMM");
const FROG = d(".E.E.", "EEEEE", "EeeeE", "E...E");
const MOON = d("..YYY..", ".YYYYY.", "YYyYYYY", "YYYYYyY", "YyYYYYY", ".YYYYY.", "..YYY..");
const TUB = d("N.......N", "NMMMMMMMN", "NNNNNNNNN", ".NNNNNNN.");
const APPLE = d(".n.", "RRR", "RRR");
// A scarecrow's head, its hat, and the crow that isn't scared of either.
const SACK = d(".nnn.", "nKnKn", "nnnnn", ".nRn.");
const STRAW_HAT = d(".yyy.", ".yyy.", "yyyyy");
const CROW = d("DD..", "ODDD", ".DDD", ".D..");
const SHOVEL = d("n", "n", "n", "S", "S");
const MOUND = d("..NNN..", ".NNnNN.", "NNNNNNN");
const FOGGER = d("DDDDD.", "DsDDDD", "DDDDD.");
const PUFF = [d(".FF.", "FFFF"), d("FFF", "FFF")];
const CRYSTAL = d(".MMM.", "MMWMM", "MMMMM", ".MMM.", ".VVV.", "VVVVV");
const COFFIN = d("..NNN..", ".NNNNN.", "NNNYNNN", "NNYYYNN", "NNNYNNN", ".NNYNN.", ".NNNNN.", ".NNNNN.", "..NNN..");

// How high the moon goes: well up the window, however short the window.
const UP = "min(210px, 50vh)";

// ---------- Parts more than one job uses ----------

// A bat on the wing. "off": from where it is, away by dx and dy, and gone. "in": from dx and dy
// away, to where it is, where it stays, flapping.
function bat(how: "off" | "in", x: number, y: number | string, dx: number, dy: number, f: number, len: number): Part {
  return {
    k: "bat", x, y, w: 21, h: 9, vars: { "--dx": `${dx}px`, "--dy": `${dy}px` },
    a: how === "off" ? [pop(f), fly(f, len, "ease-out"), gone(f + len)] : [fall(f, len, "ease-out")],
    kids: [{ k: "wings", ...BAT[0], x: 0, y: 0, a: [turn(f, 0.24)] }, { k: "wings", ...BAT[1], x: 0, y: 0, a: [turn(f, 0.24, true)] }],
  };
}
// A light: a wide box across a tall one, so it's rounder than a square and brighter in the middle.
const glow = (x: number, y: number, w: number, h: number, f: number, fill = INK.Y): Part[] => [
  { k: "glow", x: x - 6, y: y + 6, w: w + 12, h: h - 12, fill, a: [pulse(f)] },
  { k: "glow", x, y, w, h, fill, a: [pulse(f)] },
];

// ---------- The jobs ----------

const JOBS: Job[] = [
  present({
    hello: ["Parcel for you. It's ticking. Joke.", "Found this on the doorstep.", "No return address. Naturally.", "Trick or treat? It's a treat."],
    done: ["It only bites a little.", "Keep it. It likes you.", "No screaming. Good sign.", "That one's from all of us.", "Don't feed it after midnight."],
  }, WRAPS, [SPIDER[0], SWEET, EYE, MINI, SKULL, LOLLY, CORN]),
  wipe({
    hello: ["Cobwebs here. Not even ours.", "Smudge. Might be ectoplasm.", "Let me get that for you.", "Somebody's breathed on this."],
    done: ["Spotless. Spookless, even.", "Clear as a ghost.", "No more ectoplasm.", "I left one cobweb. For luck.", "Gleaming. Unsettling, almost."],
  }),
  { ...sweep({
    hello: ["Leaves. Everywhere. Autumn, eh.", "This broom's for sweeping, mind.", "Who let the outside in?", "Crunchy underfoot. Not for long."],
    done: ["A fine pile. No jumping in it.", "Swept. The wind will undo it.", "Tidy graveyard, tidy mind.", "That's autumn dealt with.", "Gone. Like they were never here."],
  }, LEAVES), ground: true }, // (on the window's bottom edge: it sweeps Halloween's pile of sweets back, scenes/halloween/pack.ts)
  throws("slime", {
    hello: ["Psst. Think fast!", "Slime incoming!", "It's only goo. Probably.", "Duck! Or don't."],
    done: ["It washes out. Eventually.", "Abstract art, that.", "Ectoplasm. Very in this year.", "That'll slide off by itself.", "Got some distance on that one."],
  }, BLOB, SPLAT),
  nap({
    hello: ["Forty winks. Wake me at dusk.", "Been up all night. Obviously.", "Just resting my eyes. Sockets.", "Nobody haunts on no sleep."],
    done: ["Dreamt I was scary.", "Rest in peace? Rest in pieces.", "Dead to the world, I was.", "Right. Back to the gloom.", "Was I snoring or moaning?"],
  }, d("..G..", ".OOO.", "OOOOO", ".OOO.")),
  juggle({
    hello: ["Keep your eyes on these.", "Eye, eye, eye. Watch.", "I've an eye for this.", "They watch you back, mind."],
    done: ["Didn't blink once.", "All eyes on me. Literally.", "Dropped none. See?", "They get dizzy. I don't.", "A real eye-catcher."],
  }, [EYE, dyed(EYE, "B", "E"), dyed(EYE, "B", "R")]),
  list("haunts", {
    hello: ["Tonight's haunting rota.", "Let's see who's scared so far.", "Attic, cellar, stairs…", "Checking the fright list."],
    done: ["Attic: haunted. Cellar: haunted.", "All present and incorrect.", "Everybody's been spooked. Lovely.", "Rota's done. Stairs still creak.", "Ticked off. In a good way."],
  }, "tick"),
  {
    name: "carve", ms: 4400, share: 2,
    hello: ["This one's asked for a face.", "Mind the knife. I do.", "Every pumpkin's got a grin in it.", "Scary or friendly? Both."],
    done: ["Handsome devil.", "There. Somebody to talk to.", "He's got my smile.", "Lit from within. Aren't we all.", "Don't blow him out."],
    held: () => [{ k: "held-knife", ...KNIFE, x: 23, y: 9, on: ["in", "hello", "work"] }],
    // An eye, the other, a grin, a pip or two sent flying, and then the candle's lit.
    parts: () => [
      ...glow(19, 0, 27, 24, 0.74),
      { k: "pumpkin", ...PUMPKIN, x: 22, y: 0, a: [pop(0.04)] },
      { k: "cut", ...d("k"), x: 25, y: 9, a: [pop(0.24)] }, { k: "cut", ...d("k"), x: 37, y: 9, a: [pop(0.38)] },
      { k: "cut", ...d("k.k.k", ".kkk."), x: 25, y: 0, a: [pop(0.54)] },
      { k: "lit", ...dyed(FACE, "k", "Y"), x: 25, y: 0, a: [pop(0.74)] },
      lob("pip", d("O"), 28, 9, -20, -16, 0.24, 0.5, 9), lob("pip", d("O"), 36, 6, 22, -20, 0.54, 0.5, 6),
      ...sparks(0.78, [[12, 28], [52, 24], [32, 36]]),
    ],
  },
  {
    name: "cauldron", ms: 4400, pose: "still",
    hello: ["Stand back. It spits.", "Eye of newt. Well, raisin.", "Soup's on. Don't ask what.", "Bubble, bubble. You know the rest."],
    done: ["Needs salt.", "Should it be that colour?", "Old family recipe. Don't.", "That'll put hairs on your chest.", "Stir widdershins. Always."],
    held: () => [{ k: "held-ladle", ...LADLE, x: 22, y: 10, on: ["work"], busy: swing(0.5) }],
    // It bubbles, and then it does something it shouldn't.
    parts: (v) => [
      { k: "cauldron", ...CAULDRON, x: 18, y: 0, a: [rise(0, 0.14, 6)] },
      ...floats("bubble", [d("E"), BUBBLE, d("E")], 24, 18, 0.2, 1.5, 10),
      { k: "poof", ...dyed(POOF, "E", pick(["E", "V", "O", "P"], v.a)), x: 24, y: 24, a: [burst(0.7, 0.24)] },
      ...sparks(0.74, [[8, 40], [50, 38], [30, 52]]),
    ],
  },
  {
    name: "bats", ms: 4200,
    hello: ["Don't open the box. I'll do it.", "They've been cooped up all day.", "Shh. They're shy.", "Mind your hair."],
    done: ["Off they go. Home by dawn.", "Free-range bats, those.", "They'll find the belfry.", "Counted them out. Not counting in.", "No mosquitoes tonight, then."],
    held: () => [{ k: "held-crate", ...CRATE, x: 15, y: 6, on: ["in", "hello"] }],
    parts: () => [{ k: "crate", ...CRATE, x: 18, y: 0 }, bat("off", 18, 12, -50, -230, 0.18, 0.5), bat("off", 18, 12, 30, -260, 0.3, 0.5), bat("off", 18, 12, 100, -210, 0.42, 0.5)],
  },
  {
    name: "web", ms: 4400,
    hello: ["Place wants a cobweb.", "Every corner needs one.", "Spinning a quick one up.", "Hold still, this is fiddly."],
    done: ["Home sweet home. For somebody.", "Eight legs, no rent.", "Don't dust that.", "He's called Kevin.", "Makes the place look older."],
    // Two posts, a web spun between them, and its tenant lets himself down on a thread.
    parts: () => [
      { k: "post", ...column("N", 20), x: 18, y: 0, a: [rise(0, 0.14, 10)] }, { k: "post", ...column("N", 20), x: 51, y: 0, a: [rise(0.03, 0.14, 10)] },
      { k: "web", ...WEB, x: 22, y: 30, a: [unroll(0.18, 0.3, 9)] },
      { k: "thread", x: 34, y: 15, w: 3, h: 15, fill: DYE.A, a: [unroll(0.54, 0.2, 5)] },
      { k: "spider", ...SPIDER[0], x: 28, y: 21, vars: { "--dy": "15px" }, a: [pop(0.54), fly(0.54, 0.2, "steps(5, jump-none)")] },
      ...sparks(0.8, [[8, 50], [60, 46]]),
    ],
  },
  {
    name: "treats", ms: 4000, pose: "still", share: 2,
    hello: ["Trick or treat! Treat, please.", "Bucket's a bit light.", "Any sweets? Asking for me.", "I did the walk. Pay up."],
    done: ["A good haul.", "Half of these are raisins.", "Sharing? No. Well. One.", "Sugar till November.", "That's dinner sorted."],
    held: () => [{ k: "held-pail", ...PAIL, x: 17, y: 3 }],
    // Sweets, out of the air and into the bucket.
    parts: () => [
      ...[SWEET, CORN, dyed(SWEET, "P", "M"), LOLLY, CORN, dyed(SWEET, "P", "E")].map((sweet, i): Part => ({
        k: "sweet", ...sweet, x: 3 + (i % 2) * 3, y: 18, vars: { "--dx": `${(i - 2.5) * 14}px`, "--dy": "-96px" }, a: [fall(0.08 + i * 0.13, 0.14), gone(0.22 + i * 0.13)],
      })),
      ...sparks(0.88, [[-8, 40], [26, 36]]),
    ],
  },
  {
    name: "grave", ms: 4400, pose: "jump",
    hello: ["Fresh plot. Lovely soil.", "Somebody's stirring down there.", "Here lies… not sure yet.", "Just tidying the plot."],
    done: ["He only wants a high five.", "Wave back. It's polite.", "Rest in peace. Or try.", "He'll settle down.", "Good neighbours. Quiet."],
    // A stone goes up, and a hand comes up after it, and waves.
    parts: () => [
      { k: "tomb", ...TOMB, x: 36, y: 0, a: [rise(0.04, 0.26, 7)] },
      { k: "zombie-hand", ...HAND, x: 17, y: 0, a: [rise(0.48, 0.08, 5), swing(0.4, 0.6)] },
      ...sparks(0.6, [[10, 26], [60, 28]]),
    ],
  },
  {
    name: "candles", ms: 4000,
    hello: ["Bit dark. Good. But still.", "Got a light?", "Mood lighting, coming up.", "Mind the wax."],
    done: ["Flickering nicely.", "Atmosphere: achieved.", "Don't sneeze.", "That's the séance sorted.", "Cosy. In a creepy way."],
    held: () => [{ k: "held-taper", ...TAPER, x: 23, y: 9, on: ["hello", "work"] }],
    // Three, lit one after another.
    parts: () => [
      ...glow(19, 6, 27, 27, 0.62),
      ...([[22, 4], [31, 6], [40, 3]] as const).flatMap(([x, tall], i): Part[] => [
        { k: "candle", ...column("V", tall), x, y: 0, a: [rise(i * 0.06, 0.12, tall)] },
        { k: "flame", ...d("O"), x, y: tall * 3, a: [pop(0.3 + i * 0.14)] },
        { k: "flame", ...d("Y"), x, y: tall * 3 + 3, a: [twinkle(0.3 + i * 0.14, 0.3, i * 0.1)] },
      ]),
      ...sparks(0.76, [[10, 30], [52, 28]]),
    ],
  },
  {
    name: "boo", pops: true, ms: 2600, pose: "jump",
    hello: ["Psst.", "Guess who?", "Is the coast clear?", "Don't look down."],
    done: ["Got you! Did I get you?", "Never gets old.", "Your face!", "Classic.", "Scared myself a bit, there."],
    parts: () => [
      { ...upright(-21, 45, 42, 15, BOO.map((letter, i): Part => ({ k: "letter", ...letter, x: i * 12 - (i === 3 ? 3 : 0), y: 0 }))), a: [grow(0.46, 0.1)] },
      ...sparks(0.56, [[-34, 36], [26, 40]]),
    ],
  },
  {
    name: "bop", ms: 4400, pose: "dance",
    hello: ["They're playing my song.", "Clear the floor. The crypt floor.", "One dance. Then back to lurking.", "Mind your toes. If you've got them."],
    done: ["My bones know that one.", "Still light on my feet.", "Encore at midnight.", "Two left feet. Both borrowed.", "The crypt's never been livelier."],
    parts: () => [{ k: "radio", ...RADIO, x: 24, y: 0, a: [rise(0, 0.1, 4)] }, ...notes(28, 14, 0.14), ...sparks(0.3, [[-36, 4], [54, 6]])],
  },
  {
    name: "lanterns", ms: 4400,
    hello: ["Needs lanterns, this place.", "String's a bit tangled.", "Light the way for the lost.", "Is it level? Roughly?"],
    done: ["A row of little grins.", "That'll guide them home.", "Glowing, the lot of them.", "Nobody blow on those.", "Prettiest fright on the street."],
    // Two posts, a string between them, four little pumpkins hung on it, and then they're lit.
    parts: () => [
      { k: "post", ...column("N", 12), x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...column("N", 12), x: 86, y: 0, a: [rise(0.04, 0.12)] },
      { k: "string", x: 23, y: 33, w: 63, h: 3, fill: DYE.A, a: [reach(0.14, 0.14, 7)] },
      ...[0, 1, 2, 3].flatMap((i): Part[] => [
        { k: "lantern", ...MINI, x: 28 + i * 15, y: 24, a: [pop(0.32 + i * 0.1)] },
        { k: "lit", ...MINI_LIT, x: 28 + i * 15, y: 24, a: [twinkle(0.74, 0.7, i * 0.17)] },
      ]),
      ...sparks(0.84, [[12, 42], [92, 40], [52, 46]]),
    ],
  },
  {
    name: "chains", ms: 3800, pose: "sway",
    hello: ["Rattle, rattle.", "Chains: polished specially.", "Got to keep up appearances.", "Heavy, these. Worth it."],
    done: ["Classic. Never fails.", "That's the old standard.", "Clanked the whole length of it.", "My arms ache. Do I have arms?", "Somebody shivered. Job done."],
    held: () => [{ k: "held-chain", ...CHAIN, x: 22, y: 0, busy: swing(0.3) }],
    parts: () => [{ k: "ring", ...RING, x: 20, y: 6, a: [twinkle(0.08, 0.3)] }, { k: "ring", ...RING, x: 26, y: 12, a: [twinkle(0.08, 0.3, 0.15)] }, ...sparks(0.4, [[-32, 30], [30, 34]])],
  },
  {
    name: "potion", ms: 4200,
    hello: ["Don't drink this. Really.", "A drop of this, a drop of that.", "Should it be smoking?", "Label's come off. We'll see."],
    done: ["It wasn't meant to do that.", "Well. That's new.", "Back to the recipe book.", "It'll wear off by morning.", "Keep it. It's yours now."],
    held: () => [{ k: "held-flask", ...FLASK, x: 17, y: 6, on: ["in", "hello"] }],
    // It fizzes, there's a puff of smoke, and where the flask was there's something else.
    parts: (v) => [
      { k: "flask", ...FLASK, x: 22, y: 0, a: [gone(0.6)] },
      ...floats("bubble", [d("E"), d("V"), d("E")], 25, 18, 0.06, 1.1, 10).map((bubble): Part => ({ ...bubble, a: [...bubble.a ?? [], gone(0.56)] })),
      { k: "poof", ...dyed(POOF, "E", "V"), x: 22, y: 6, a: [burst(0.54, 0.22)] },
      { k: "changed", ...pick([FROG, SPIDER[1], MINI, BAT[1]], v.a), x: 22, y: 0, a: [pop(0.62), "v-hop .5s ease-out calc(var(--work) * .7) 2"] },
      ...sparks(0.66, [[10, 28], [48, 24]]),
    ],
  },
  {
    name: "moon", ms: 4600, pose: "still",
    hello: ["Sky's missing something.", "One moon, going up.", "Can't have Halloween without it.", "Full, I think. Yes. Full."],
    done: ["There. Proper spooky now.", "Somebody howl. Go on.", "Hung it a bit crooked.", "Lovely night for it.", "Bats approve."],
    // Up it goes, the stars come out round it, and a bat crosses it.
    parts: () => [
      { k: "moon", ...MOON, x: 26, y: 0, vars: { "--dy": `calc(${UP} * -1)` }, a: [pop(0.04), fly(0.08, 0.4, "ease-out")] },
      ...([[4, 12], [62, -8], [48, 30]] as const).map(([x, y], i): Part => ({ k: "spark", ...SPARK, x, y: `calc(${UP} + ${y}px)`, a: [twinkle(0.5, 0.8, i * 0.25)] })),
      bat("off", -24, `calc(${UP} + 6px)`, 120, -14, 0.58, 0.34),
    ],
  },
  {
    name: "spider", travel: { speed: 60, span: 170 },
    hello: ["Walkies!", "She needs her exercise.", "Eight legs. One lead. Chaos.", "Come on, Fluffy."],
    done: ["Good girl. No webs indoors.", "She pulls on the lead.", "Twice round the desk. That'll do.", "She likes you. That's rare.", "Tired her out. All eight."],
    held: () => [
      { k: "lead", x: 26, y: 6, w: 15, h: 3, fill: DYE.A },
      { k: "pet", ...SPIDER[0], x: 41, y: 0, a: [turn(0, 0.3)] }, { k: "pet two", ...SPIDER[1], x: 41, y: 0, a: [turn(0, 0.3, true)] },
    ],
  },
  {
    name: "apples", ms: 4200,
    hello: ["Bobbing for apples. No hands.", "Water's freezing. Perfect.", "In I go.", "Got my eye on the red one."],
    done: ["Got one! Nearly.", "Soaked. Worth it.", "Apple a day. Doctor's scared anyway.", "Harder with no lungs. Or easier.", "Anyone got a towel?"],
    // A tub, three apples bobbing in it, and one comes out with a splash.
    parts: () => [
      { k: "tub", ...TUB, x: 18, y: 0, a: [rise(0, 0.12, 4)] },
      ...[0, 1, 2].map((i): Part => ({ k: "bobber", ...d("RR"), x: 22 + i * 8, y: 7, a: [pop(0.14), `v-bob ${0.5 + i * 0.13}s steps(1) infinite`] })),
      lob("apple", APPLE, 27, 9, 0, -36, 0.6, 0.8, 0),
      ...[d("M"), d("W"), d("M")].map((drop, i): Part => ({ k: "splash", ...drop, x: 30, y: 12, vars: { "--dx": `${(i - 1) * 14}px`, "--dy": "-20px" }, a: [drift(0.6, 0.8, i * 0.2), gone(0.9)] })),
    ],
  },
  {
    name: "scarecrow", ms: 4600,
    hello: ["Field's looking empty.", "He just needs a hat.", "Somebody to mind the pumpkins.", "Stuffing's the tricky bit."],
    done: ["Scares nothing. The crow agrees.", "Outstanding in his field.", "Give him a wave.", "Crow's moved in already.", "He's got more straw than sense."],
    // A post, a stick across it, a sack for a head, a hat, and the first crow lands on him.
    parts: () => [
      { k: "post", ...column("N", 12), x: 30, y: 0, a: [rise(0, 0.14, 6)] },
      { k: "arms", x: 18, y: 24, w: 27, h: 3, fill: DYE.N, a: [reach(0.16, 0.1, 5)] },
      { k: "sack", ...SACK, x: 24, y: 30, a: [pop(0.34)] },
      { k: "straw-hat", ...STRAW_HAT, x: 24, y: 42, a: [pop(0.46)] },
      { k: "crow", ...CROW, x: 38, y: 27, vars: { "--dx": "80px", "--dy": "-120px" }, a: [fall(0.6, 0.2, "ease-out")] },
      ...sparks(0.84, [[10, 44], [54, 46]]),
    ],
  },
  {
    name: "dig", ms: 4200,
    hello: ["X marks the plot.", "Something's buried here. I buried it.", "Spade work. Literally.", "Six feet? Two will do."],
    done: ["Found Yorick. Alas.", "Oh. Hello, old friend.", "Finders keepers.", "I'll fill it in later.", "That's where I left it."],
    held: () => [{ k: "held-shovel", ...SHOVEL, x: 24, y: 0, on: ["in", "hello", "work"], busy: swing(0.4) }],
    // Earth over its shoulder, a mound that grows, and what was down there comes up.
    parts: () => [
      { k: "mound", ...MOUND, x: 28, y: 0, a: [grow(0.1, 0.5)] },
      ...[0, 1, 2].map((i) => lob("dirt", d("N"), 20, 3, 16 + i * 6, -18 - i * 5, 0.12 + i * 0.16, 0.5, 3)),
      lob("find", SKULL, 20, 3, 11, -36, 0.66, 0.7, -6),
      ...sparks(0.86, [[14, 30], [56, 26]]),
    ],
  },
  {
    name: "fog", ms: 4200, pose: "sway",
    hello: ["Not eerie enough. Hang on.", "Fog machine. Borrowed.", "Ankle-deep should do it.", "Mind your step in a second."],
    done: ["Now that's atmosphere.", "Can't see my feet. Have I got any?", "Rolling in nicely.", "Proper moors weather.", "Somebody cue the howl."],
    parts: () => [
      { k: "fogger", ...FOGGER, x: 18, y: 0, a: [pop(0.04)] },
      ...[0, 1, 2, 3, 4].map((i): Part => ({ k: "fog", ...PUFF[i % 2], x: 36, y: (i % 3) * 3, vars: { "--dx": `${60 + i * 14}px`, "--dy": `${-4 - (i % 2) * 8}px` }, a: [drift(0.12, 2.2, i * 0.44)] })),
    ],
  },
  {
    name: "fortune", ms: 4200, pose: "still",
    hello: ["Cross my palm with sweets.", "The mists are parting…", "I see… hang on, it's upside down.", "Let's see what tomorrow holds."],
    done: ["I see a merged branch.", "A tall dark stranger. Me.", "Outlook: gloomy. So, good.", "The spirits say: take a break.", "Ask again at midnight."],
    parts: () => [
      ...glow(21, 3, 21, 21, 0.2, DYE.M),
      { k: "crystal", ...CRYSTAL, x: 24, y: 0, a: [pop(0.04)] },
      ...floats("wisp", [d("W"), d("M"), d("W")], 28, 18, 0.24, 1.6, 12),
      ...sparks(0.5, [[10, 30], [46, 34], [28, 44]]),
    ],
  },
  {
    name: "coffin", ms: 4400, pose: "jump",
    hello: ["Delivery. Heavy one.", "Don't knock. He's a light sleeper.", "Is it meant to rattle?", "Lovely bit of oak, this."],
    done: ["Oh. He was in.", "Sorry! Wrong lid.", "He'll be back by dawn.", "Left the door open again.", "Well, that woke him."],
    // Stood on its end, it rattles, two eyes look out, and its tenant leaves in a hurry.
    parts: () => [
      { k: "coffin", ...COFFIN, x: 24, y: 0, vars: { "--r": "-5deg", "--r2": "5deg" }, a: [rise(0, 0.2, 9), "v-swing .2s steps(1) calc(var(--work) * .3) 5"] },
      { k: "peep", ...d("Y.Y"), x: 30, y: 18, a: [twinkle(0.3, 0.4), gone(0.56)] },
      bat("off", 24, 15, 60, -220, 0.56, 0.4),
    ],
  },
  // And one each that only the one of them can do.
  {
    name: "glow", ms: 3600, pose: "still", by: ["jack"],
    hello: ["Mind if I light up?", "Getting dim. Hang on.", "Bright idea coming.", "Let me shed some light."],
    done: ["Head's a bit warm now.", "I'm my own night light.", "Burning bright. Not out.", "Saves on candles. Well. Uses one.", "Glowing review, that."],
    parts: () => [...glow(-17, 6, 33, 30, 0.1, INK.O), ...floats("ember", [d("Y"), d("O"), d("Y")], -6, 33, 0.14, 1.2, 12), ...sparks(0.3, [[-36, 24], [24, 28]])],
  },
  {
    name: "swoop", ms: 4400, pose: "soar", by: ["ghost"],
    hello: ["Watch this. Whoooosh.", "A quick loop of the rafters.", "No strings. Promise.", "Sheets to the wind!"],
    done: ["Wheee. I mean: wooo.", "Draughty up there.", "Went right through a cobweb.", "And not a wall touched.", "That's my cardio."],
    parts: () => [...floats("wisp", [PUFF[0], PUFF[1], PUFF[0]], 24, 36, 0.14, 1.6, 30), ...sparks(0.3, [[100, 80], [10, 70]])],
  },
  {
    name: "ride", ms: 4600, pose: "soar", by: ["witch"],
    hello: ["Broom's warmed up.", "Quick spin round the block.", "Clear the runway.", "Mind the chimney pots."],
    done: ["Smooth landing. For once.", "Bugs in my teeth. Worth it.", "Handles better than a mop.", "The cat hates it. I love it.", "Air traffic was terrible."],
    held: () => [{ k: "held-stick", ...BROOMSTICK, x: -12, y: 0, on: ["work"] }],
    parts: () => ([[30, 40], [64, 76], [100, 52], [8, 84]] as const).map(([x, y], i): Part => ({ k: "spark", ...SPARK, x, y, a: [twinkle(0.16 + i * 0.1, 0.7, i * 0.2)] })),
  },
  {
    name: "ribs", ms: 4000, pose: "sway", by: ["bones"],
    hello: ["A little tune. On me.", "Ribs are in tune tonight.", "I play by ear. Had ears once.", "Xylophone? No. Me."],
    done: ["Felt that in my bones.", "Tickled my own ribs.", "Humerus, wasn't it?", "Nobody plays me like me.", "Bone-a fide classic."],
    held: () => [{ k: "held-stick", ...d("W", "W", "W"), x: 21, y: 6, on: ["work"], busy: swing(0.25) }],
    parts: () => [...notes(12, 30), { k: "ring", ...RING, x: 14, y: 9, a: [twinkle(0.1, 0.25)] }],
  },
  {
    name: "flock", ms: 4400, pose: "still", by: ["count"],
    hello: ["Come along, my little ones.", "I'll call a few friends.", "One whistle. Watch.", "They never miss a party."],
    done: ["Good bats. Very good bats.", "They adore me. Mostly.", "Dismissed. Back by sunrise.", "I vant to… no. Cliché.", "The cape helps."],
    // Three, out of the dark, to flap about its head.
    parts: () => [bat("in", -42, 36, -70, -150, 0.12, 0.2), bat("in", -10, 51, 20, -190, 0.26, 0.2), bat("in", 22, 39, 90, -140, 0.4, 0.2), ...sparks(0.62, [[-30, 60], [28, 62]])],
  },
];

// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["bats", "fog", "swoop", "ride"], hello: ["Off into the night with you!", "Go on, haunt something.", "The moon's up. Off you go!"] },
  done: { jobs: ["treats", "carve", "bop"], hello: ["A treat for a job well done!", "Spooktacular work!", "Frightfully good!"] },
  failed: { jobs: ["grave", "coffin", "chains"], hello: ["That one's dead. Let's bury it.", "Rest in pieces.", "Boo... hoo."] },
  merged: { jobs: ["bop", "potion", "lanterns"], hello: ["It's alive! It's merged!", "The spell took!", "Into the cauldron it goes!"] },
};
// When you click one.
const POKES = ["BOO! ...did I get you?", "Hands off the cape!", "Ooooh, ticklish.", "I'm not scared of you.", "Trick or treat?"];

export const SPOOKS: Cast = { id: "spooks", event: "camp:spook", looks: [JACK, GHOST, WITCH, BONES, COUNT], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };
