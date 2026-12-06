// Autumn's visitors: a squirrel, a hedgehog and a scarecrow, who drop by to do a chore about the
// farm at harvest time. Cosy, not spooky (Halloween has its own scarecrow, and the dark). Who
// they are, what they say, and the odd jobs they do.
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { INK, SPARK, burst, drift, dyed, fall, floats, fly, gone, grow, juggle, list, lob, nap, notes, pop, present, pulse, reach, rise, sparks, sweep, swing, throws, turn, twinkle, unroll, upright } from "./moves.ts";
import type { Cast, Drawing, Job, Look, Paint, Part } from "./visit.ts";

// ---------- Who comes ----------
// Each is drawn as the elves and dwarves are: nine rows of head and body, and two frames for its legs.

const legs = (body: readonly string[], a: readonly [string, string], b: readonly [string, string]): Look["frames"] => [[...body, ...a], [...body, ...b]];

// A squirrel: tufted ears, a cream belly, and a tail as big as the rest of it, held up behind.
const SQUIRREL_BODY = [
  "..N...N..",
  ".NNNNNNN.",
  ".NKNNNKN.",
  ".NNNRNNN.",
  "..NCCCN..", // its cheeks, full
  "nn.NCCCN.",
  "nnnNCCCN.", // and the tail
  "nnnNCCCN.",
  ".nnNNNNN.",
];
export const SQUIRREL: Look = { // (Autumn's leaf pile, scenes/autumn/pack.ts, draws them as one)
  name: "squirrel",
  frames: legs(SQUIRREL_BODY, ["..NN.NN..", ".TT...TT."], ["...N.N...", "..TT.TT.."]),
  paint: { N: "#b5713a", n: "#d9955a", C: "#f3dcb8", K: "#14181f", R: "#d9866a", T: "#7a4a22" },
};

// A hedgehog: a back of prickles, a pale little face, a black nose.
const HEDGEHOG_BODY = [
  "..s.s.s..",
  ".sSsSsSs.",
  "sSsSsSsSs",
  "SsSNNNsSs",
  "sSNKNKNSs", // eyes
  "SsNNNNNsS",
  ".sSNKNSs.", // nose
  "SsSSSSSsS",
  ".sSsSsSs.",
];
const HEDGEHOG: Look = {
  name: "hedgehog",
  frames: legs(HEDGEHOG_BODY, ["..NN.NN..", ".TT...TT."], ["...N.N...", "..TT.TT.."]),
  paint: { s: "#a08258", S: "#5e4630", N: "#e8c9a0", K: "#14181f", T: "#7a4a22" },
};

// A scarecrow: a straw hat, a sack face with a stitched grin, a patched shirt, straw for hands.
const SCARECROW_BODY = [
  "...yyy...",
  ".yyyyyyy.",
  "..nnnnn..",
  "..nKnKn..",
  "..nKKKn..", // a stitched smile
  "yRRRRRRRy",
  "yRBRRGRRy", // the patches
  ".RRRRRRR.",
  ".TTTTTTT.", // and a belt of rope
];
const SCARECROW: Look = {
  name: "scarecrow",
  frames: legs(SCARECROW_BODY, ["..BB.BB..", ".yy...yy."], ["...B.B...", "..yy.yy.."]),
  paint: { y: "#e0b84a", n: "#d9b27a", K: "#3a2110", R: "#c8541c", B: "#3b6ea8", G: "#4c8a3c", T: "#8a5a2b" },
};

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Happy harvest!", "Lovely leaf weather.", "Smells of woodsmoke. Lovely.", "Crisp morning. Crisp leaves.",
  "Morning! Mind the mud.", "Autumn's in. Finally.", "Anything need doing round here?", "I've a chore with your name on.",
  "Sweater weather, this.", "Barn's full. So am I.", "The apples are in. Mostly.", "Fall? Autumn? Both are fine.",
  "Don't mind me. Just gathering.", "Pumpkins are coming on nicely.", "Leaves are on the turn.", "Mind the acorns underfoot.",
  "Nothing like a harvest moon.", "Cosy enough for you?", "Wellies on. Let's go.", "Got any cider going spare?",
  "Fresh from the farmhouse.", "Smell that? Apple pie.", "Gold and amber everywhere.", "Short days. Long chores.",
  "A fine day for a job.", "Let's make hay. Or bales.", "Harvest time. Hands on.", "Rake in one hand, tea in other.",
  "The geese are leaving. Rude.", "Frost on the grass. Lovely.", "Leaf by leaf, we get there.", "Chores won't do themselves.",
  "Everything's gone golden.", "Thought I'd drop by.", "I heard a rustle. Me.", "Brought a basket. Just in case.",
  "Bit nippy. Perfect.", "Elbow grease, anyone?", "Late sun. Long shadows.", "The corn's as high as an eye.",
  "Mist on the fields. Magic.", "Sorry about the mud.", "Just a quick chore, then tea.", "Is that woodsmoke? Me, probably.",
  "Hello, hello. Harvest's on.", "Autumn: my favourite season. Again.", "Warm socks. Warmer hearts.", "The hedge is full of berries.",
  "Bring in the sheaves!", "It's all coming up amber.", "Cider's on. Don't tell the bees.", "A good year for apples.",
  "Come on, there's work to do.", "Oh, hello! Don't stop.", "Good soil this year.", "Mind your step. Conkers.",
  "The hay is in. The tea's on.", "I've brought the good rake.", "Tea first. Then chores.", "Hope you've got a scarf.",
  "A stack of chores. How lovely.", "The farm's looking golden.", "Wind's picking up. Hold your hat.", "Misty, mellow, and me.",
  "Fruitful day ahead.", "Here to lend a paw. Or hand.", "A good day to be outdoors.", "It's a leaf-it-to-me day.",
  "Ready for a bit of harvest?", "Stubble and sunshine.", "Barn door's open. Come in.",
] as const;

// ---------- The drawings ----------

// The paintbox, with a few more for the fields: o a pumpkin's shade, H hay, h hay in shade, C cream, U earth.
const DYE: Paint = { ...INK, o: "#c96a12", H: "#e0b84a", h: "#b08a2e", C: "#f3dcb8", U: "#6b4a2b" };
const d = (...rows: string[]): Drawing => ({ rows, paint: DYE });
const column = (letter: string, tall: number) => d(...Array<string>(tall).fill(letter));

// Leaves, in the colours of the season.
const LEAF = d(".O.", "OOO", ".n.");
const LEAF_RED = dyed(LEAF, "O", "R");
const LEAF_GOLD = dyed(LEAF, "O", "Y");
const PILE = d("....O....", "...OYO...", "..ORYRO..", ".OYRnYRO.", "OYRnOYRnO");
const PILE_SMALL = d("...O...", ".OYRYO.", "OYRnOYR", "nOYRnOY");
const ACORN = d("NNN", "nnn", ".n.");
const MOUND = d("..NNN..", ".NNnNN.", "NNNNNNN");
const APPLE = d(".n.", "RRR", "RRR");
const LADDER = d("N...N", "NNNNN", "N...N", "N...N", "NNNNN", "N...N", "N...N", "NNNNN", "N...N", "N...N", "NNNNN", "N...N");
const BASKET = d("n.....n", "nnnnnnn", "nTnTnTn", ".nnnnn.");
const PUMPKIN = d("...G...", ".OoOoO.", "OOoOoOO", "OOoOoOO", ".OoOoO.");
const HAY = d("HHNHHHNHH", "hHHHhHHHh", "HHNHHHNHH", "hHHHhHHHh", "HHNHHHNHH");
const PRESS = d("..SSS..", "...S...", "...S...", "NNNNNNN", "N.RRR.N", "N.RRR.N", "NNNNNNN");
const MUG = d("nnn.", "nOnn", "nOnn", "nnn.");
const COB = d(".G.", "GYG", "YYY", "YyY", ".Y.");
const STALK = d("..G", "G.G", ".GG", "G.G", ".GG", "G.G");
const PIE = d(".TTTTT.", "TnTnTnT", "TTTTTTT", ".nnnnn.");
const NEEDLES = d("S..S", ".SS.", ".YY.");
const FIRE = d("..R..", ".ROR.", "ROYOR", "NNNNN");
const LOGS = d("N...N", "NNNNN");
const STICK = d("..W.", "..n.", ".n..", "n...");
const BARROW = d("n.OR.O..", "nTTTTTT.", ".TTTTT..", "..SS....");
const SHROOM = d(".nnn.", "nnnnn", "..C..", "..C..");
const SHROOM_RED = d(".RRR.", "RCRRC", "..C..");
const KITE = d("..R..", ".RYR.", "RYYYR", ".RYR.", "..R..");
const MOON = d("..OOO..", ".OOOOO.", "OOoOOOO", "OOOOOoO", "OoOOOOO", ".OOOOO.", "..OOO..");
const JAR = d("nnn", "RRR", "RRR", "RRR");
const SUNFLOWER = d(".YYY.", "YYNYY", "YNNNY", "YYNYY", ".YYY.");
const PUDDLE = d("MMMMMMM", ".MMMMM.");
const DROP = d("M");
const FLAG = d("RRR", ".R.");
const ROBIN = d(".NN..", "NNKN.", "NRRN.", ".NN..");
const HEAP = d("..HHH..", ".HHhHH.", "HHHHHHH");
const STRAW = d("H.H", ".H.");
// A goose, wings up and wings down.
const GOOSE = [d("AA...AA", ".AAAAA.", "...A..."), d(".......", ".AAAAA.", "AA.A.AA")];

// ---------- Parts more than one job uses ----------

// A light: a wide box across a tall one, so it's rounder than a square and brighter in the middle.
const glow = (x: number, y: number, w: number, h: number, f: number, fill = INK.O): Part[] => [
  { k: "glow", x: x - 6, y: y + 6, w: w + 12, h: h - 12, fill, a: [pulse(f)] },
  { k: "glow", x, y, w, h, fill, a: [pulse(f)] },
];
// A goose on the wing: from where it is, away by dx and dy, and gone.
const goose = (x: number, y: number | string, dx: number, dy: number, f: number, len: number): Part => ({
  k: "goose", x, y, w: 21, h: 9, vars: { "--dx": `${dx}px`, "--dy": `${dy}px` },
  a: [pop(f), fly(f, len, "ease-out"), gone(f + len)],
  kids: [{ k: "wings", ...GOOSE[0], x: 0, y: 0, a: [turn(f, 0.3)] }, { k: "wings", ...GOOSE[1], x: 0, y: 0, a: [turn(f, 0.3, true)] }],
});
// Leaves let go and blown about.
const leaves = (x: number, y: number, f: number): Part[] =>
  floats("leaf", [LEAF, LEAF_RED, LEAF_GOLD], x, y, f, 1.6, 20);

// ---------- The jobs ----------

const JOBS: Job[] = [
  { ...sweep({
    hello: ["Leaves, leaves, everywhere.", "Time to rake. Again.", "They fall faster than I rake."],
    done: ["A pile worth jumping in.", "Raked. The wind has views.", "Tidy lawn. For a minute.", "Not a leaf out of place.", "Now to pretend I'm finished."],
  }, PILE_SMALL), name: "rake", ground: true }, // (on the window's bottom edge: it rakes Autumn's fallen leaves into piles, scenes/autumn/pack.ts)
  nap({
    hello: ["Forty winks in the sun.", "That hay's calling me.", "Just resting my eyes."],
    done: ["Dreamt of acorns. Hundreds.", "Best nap of the season.", "Was that the dinner bell?", "Hay in my hair. Worth it.", "Back to it. Slowly."],
  }, d("..G..", ".OOO.", "OOOOO", ".OOO.")),
  juggle({
    hello: ["Apples. Three. Don't dare me.", "Watch the windfalls.", "A little harvest juggling."],
    done: ["Didn't drop one. Mostly.", "Apple of everyone's eye.", "That's a core skill.", "I can do pears. Hardly.", "The bruised ones make cider."],
  }, [APPLE, dyed(APPLE, "R", "G"), dyed(APPLE, "R", "Y")]),
  list("chores", {
    hello: ["Today's chore list.", "Hay, fences, jam. In order.", "Let's see what's left."],
    done: ["All ticked. Kettle's on.", "Done and dusted. Hayed.", "Reaped what I sowed. Neat.", "Everything but the weeding.", "Nothing left but supper."],
  }, "tick"),
  throws("conkers", {
    hello: ["Conker incoming!", "Shiny ones this year.", "Catch! They're only chestnuts."],
    done: ["Bounced beautifully.", "Good length on that one.", "Best of three? Best of ten.", "Gone clean across the field.", "Pocketful of conkers. Heaven."],
  }, d("nn", "nn"), d(".N.N.", "NNNNN", ".NNN.")),
  { ...present({
    hello: ["Brought you a basket.", "Fresh from the orchard.", "A hamper, for the harvest."],
    done: ["Eat the pie first.", "Best pears this side of the hill.", "There's jam. There's always jam.", "Save the plums for me.", "That one's from the whole farm."],
  }, [{ R: "#c8541c", r: "#a8441a", Y: "#ffd84a" }, { R: "#4c8a3c", r: "#246f39", Y: "#e0b84a" }, { R: "#d8382e", r: "#b32b23", Y: "#f3dcb8" }],
  [APPLE, ACORN, JAR, COB, PUMPKIN]), name: "hamper" },
  {
    name: "leaf pile", ms: 4200, pose: "jump", share: 2,
    hello: ["Don't tell the rake. Wheee.", "I've been saving this pile.", "Stand back. Big jump coming."],
    done: ["Best crunch of the year.", "Leaf me alone, I'm happy.", "I'm full of leaves now.", "Again? Again.", "Autumn's finest invention."],
    // A pile grows, and a shower of leaves goes up when somebody lands in it.
    parts: () => [
      { k: "pile", ...PILE, x: 20, y: 0, a: [grow(0, 0.2)] },
      ...leaves(30, 12, 0.45),
      ...sparks(0.5, [[14, 30], [60, 26]]),
    ],
  },
  {
    name: "acorns", ms: 4200, by: ["squirrel"], pose: "hop",
    hello: ["One for me, one for later.", "I forget where I put these.", "Hush. It's a secret stash."],
    done: ["I'll remember. Probably.", "That's next year's oak. Oops.", "Nobody saw. Right?", "Plenty for winter. Maybe.", "Now, where did I bury the last?"],
    // Three little mounds, one after another, and an acorn thrown up for luck.
    parts: () => [
      ...[0, 1, 2].flatMap((i): Part[] => [
        { k: "mound", ...MOUND, x: 18 + i * 20, y: 0, a: [grow(0.12 + i * 0.22, 0.14)] },
        lob("acorn", ACORN, 28 + i * 20 - 6, 18, 6, -14, 0.04 + i * 0.22, 0.4, 12),
      ]),
      lob("acorn", ACORN, 20, 12, 24, -44, 0.78, 0.8, 4),
    ],
  },
  {
    name: "apples", ms: 4400,
    hello: ["Up the ladder I go.", "That one's nearly ripe.", "The best ones are always up high."],
    done: ["Full basket. Fuller tummy.", "An apple a day. Or twelve.", "Windfalls for the pie.", "Didn't fall once. Almost.", "That's the tree picked."],
    // A ladder goes up, apples come down one by one into a basket.
    parts: () => [
      { k: "ladder", ...LADDER, x: 24, y: 0, a: [rise(0, 0.16, 12)] },
      { k: "basket", ...BASKET, x: 40, y: 0, a: [pop(0.1)] },
      ...[0, 1, 2, 3].map((i): Part => ({ k: "apple", ...APPLE, x: 46, y: 9, vars: { "--dx": `${(i % 2) * 6 - 3}px`, "--dy": `-${60 + i * 8}px` }, a: [fall(0.26 + i * 0.14, 0.14), gone(0.4 + i * 0.14)] })),
      ...sparks(0.84, [[8, 40], [56, 38]]),
    ],
  },
  {
    name: "pumpkin", travel: { speed: 50, span: 150 },
    hello: ["Biggest one yet. Heave.", "Rolling a pumpkin to market.", "It's heavier than it looks."],
    done: ["Won't win a prize. Might win pie.", "Round and round we go.", "Gourd grief, that was heavy.", "Pumpkin's in. Patch is out.", "Squash that thought. It's fine."],
    held: () => [{ k: "held-pumpkin", ...PUMPKIN, x: 22, y: 0 }],
  },
  {
    name: "hay bale", ms: 4200, pose: "hop",
    hello: ["Let's make hay.", "Stacking bales before the rain.", "Bale me out. Please."],
    done: ["Stacked! Mind the pointy bits.", "Haystack. No needle, sadly.", "Hay there. Sorry.", "That's the barn sorted.", "Oh, it's high now."],
    // Bales come down onto a stack, one on another.
    parts: () => [
      { k: "bale", ...HAY, x: 20, y: 0, vars: { "--dx": "0px", "--dy": "-60px" }, a: [fall(0.1, 0.16)] },
      { k: "bale", ...HAY, x: 48, y: 0, vars: { "--dx": "0px", "--dy": "-70px" }, a: [fall(0.34, 0.16)] },
      { k: "bale", ...HAY, x: 34, y: 15, vars: { "--dx": "0px", "--dy": "-60px" }, a: [fall(0.58, 0.16)] },
      ...sparks(0.8, [[14, 30], [62, 28]]),
    ],
  },
  {
    name: "cider", ms: 4400, pose: "still",
    hello: ["Squeezing apples. Stand back.", "Cider time. Heavy lifting.", "One turn of the screw."],
    done: ["Fresh as a core.", "Tastes like the whole year.", "A little tart. Like me.", "Pour one for the road.", "That's the last of the windfalls."],
    // A press, the screw turning down, and golden drops.
    parts: () => [
      { k: "press", ...PRESS, x: 18, y: 0, a: [rise(0, 0.12, 7)] },
      ...floats("drop", [dyed(DROP, "M", "O"), dyed(DROP, "M", "Y"), dyed(DROP, "M", "O")], 24, 10, 0.3, 1.2, 6),
      { k: "mug", ...MUG, x: 44, y: 0, a: [pop(0.5)] },
      ...sparks(0.8, [[10, 30], [56, 34]]),
    ],
  },
  {
    name: "corn", ms: 4400,
    hello: ["Corn's as high as a goose.", "Husking time.", "Look at the size of these."],
    done: ["Sweet as anything.", "Ear-resistible. Sorry.", "Corn-gratulations to us.", "Butter next. Always butter.", "A kernel of truth: it's good."],
    // Stalks come up, a cob goes up, and gold kernels pop.
    parts: () => [
      ...[0, 1, 2].map((i): Part => ({ k: "stalk", ...STALK, x: 20 + i * 12, y: 0, a: [rise(i * 0.08, 0.2, 6)] })),
      { k: "cob", ...COB, x: 30, y: 18, vars: { "--dx": "4px", "--dy": "-30px" }, a: [fall(0.5, 0.2, "ease-out")] },
      ...floats("kernel", [d("Y"), d("y"), d("Y")], 34, 30, 0.6, 1.2, 8),
      ...sparks(0.8, [[8, 34], [56, 30]]),
    ],
  },
  {
    name: "pie", ms: 4200, pose: "still", share: 2,
    hello: ["Apple pie. Seconds are free.", "Lattice top. My best.", "Baking for the whole farm."],
    done: ["Needs custard. Always custard.", "It's cooling. Hands off.", "Cut me a slice. Two.", "Crust's flaky. So am I.", "Smells like home."],
    // A pie rises, steam drifts off it, and a crumb or two goes flying.
    parts: () => [
      { k: "pie", ...PIE, x: 22, y: 0, a: [rise(0.04, 0.2, 4)] },
      ...floats("steam", [d("W"), d("w"), d("W")], 28, 14, 0.3, 1.6, 8),
      lob("crumb", d("T"), 34, 12, 12, -16, 0.6, 0.5, 12),
      ...sparks(0.76, [[12, 26], [50, 28]]),
    ],
  },
  {
    name: "knit", ms: 4400, pose: "sway",
    hello: ["Knitting. Don't count the rows.", "Scarf for the long winter.", "Purl one. Drop the plan."],
    done: ["It's only slightly too long.", "Warm for the whole farm.", "Dropped a stitch. Found it.", "Wool you look at that?", "Knit happens."],
    held: () => [{ k: "held-needles", ...NEEDLES, x: 22, y: 6, on: ["work"], busy: swing(0.3) }],
    // A scarf in stripes lengthens down from the needles.
    parts: () => [
      { k: "scarf", ...d("RRYYRRYYRRYY", "RRYYRRYYRRYY", "RRYYRRYYRRYY"), x: 20, y: 0, a: [unroll(0.1, 0.7, 12)] },
      ...sparks(0.84, [[12, 26], [54, 22]]),
    ],
  },
  {
    name: "hot cider", ms: 4000, pose: "still",
    hello: ["Mulling something over.", "Cinnamon. Cloves. Peace.", "Cider's hot. Tongue's not."],
    done: ["Warms the whiskers.", "Don't drink it all. Yes, do.", "Cosy in a cup.", "Mulled to perfection.", "I'll have another. Sorry."],
    held: () => [{ k: "held-mug", ...MUG, x: 24, y: 9, on: ["hello", "work", "done"] }],
    parts: () => [...floats("steam", [d("W"), d("w"), d("W")], 28, 24, 0.14, 1.5, 8), ...sparks(0.7, [[10, 30], [46, 34]])],
  },
  {
    name: "bonfire", ms: 4600, pose: "still", share: 2,
    hello: ["Bonfire's up. Mind the sparks.", "A tidy pile of prunings.", "Hands out. Marshmallows next."],
    done: ["Toasty toes. Toasty lot.", "Smells of woodsmoke for days.", "Fire's low. Spirits aren't.", "One marshmallow. Fine, six.", "Stay for the embers."],
    // Logs, then a fire, glowing, with sparks and a toasting stick.
    parts: () => [
      ...glow(17, 0, 30, 30, 0.2),
      { k: "logs", ...LOGS, x: 24, y: 0, a: [pop(0.04)] },
      { k: "fire", ...FIRE, x: 25, y: 3, a: [pop(0.2), twinkle(0.2, 0.5)] },
      { k: "fire", ...dyed(FIRE, "R", "O"), x: 25, y: 3, a: [twinkle(0.2, 0.5, 0.25)] },
      { k: "stick", ...STICK, x: 46, y: 6, a: [pop(0.5)] },
      ...floats("ember", [d("Y"), d("O"), d("Y")], 30, 21, 0.3, 1.4, 12),
    ],
  },
  {
    name: "geese", ms: 4400, pose: "still",
    hello: ["Look up! Geese going south.", "They're off again. Without me.", "Honk if you'll miss them."],
    done: ["Safe flight, you lot.", "They'll be back in spring.", "Such a tidy V.", "South for the winter. Wise.", "That's autumn done, then."],
    // Three geese, high up, off across the sky.
    parts: () => [goose(20, "min(120px, 30vh)", 260, -30, 0.12, 0.5), goose(8, "min(110px, 28vh)", 260, -24, 0.2, 0.5), goose(32, "min(106px, 26vh)", 260, -28, 0.28, 0.5), ...sparks(0.7, [[14, 40], [50, 36]])],
  },
  {
    name: "wheelbarrow", travel: { speed: 60, span: 170 },
    hello: ["Barrow's full. Mind your toes.", "One load. Then another.", "Out of my way. Kindly."],
    done: ["Squeaky wheel. Never oiled.", "Tipped it. Back for more.", "A wheelie good job.", "My arms ache. Happily.", "Barrow load of fun."],
    held: () => [{ k: "held-barrow", ...BARROW, x: 20, y: 0 }],
  },
  {
    name: "mushrooms", ms: 4200, pose: "hop",
    hello: ["Mushroom hunting. Quietly.", "Look for the ring of them.", "Only the ones I know. Honest."],
    done: ["There's room for more.", "Fun-gi, that. Fungi.", "Basket's full. Eyes too.", "Just the ones I recognise.", "Mush-room for dessert."],
    parts: () => [
      { k: "shroom", ...SHROOM, x: 20, y: 0, a: [rise(0.04, 0.12, 4)] }, { k: "shroom", ...SHROOM_RED, x: 36, y: 0, a: [rise(0.14, 0.12, 3)] }, { k: "shroom", ...SHROOM, x: 50, y: 0, a: [rise(0.24, 0.12, 4)] },
      { k: "basket", ...BASKET, x: 66, y: 0, a: [pop(0.5)] },
      ...sparks(0.7, [[12, 28], [60, 24], [40, 30]]),
    ],
  },
  {
    name: "spikes", ms: 4400, by: ["hedgehog"], pose: "sway",
    hello: ["Apples on my back. Hold still.", "I carry the windfalls. Pointedly.", "Spikes: good for fruit."],
    done: ["Quite the walking orchard.", "Don't prick your finger.", "Mind the apples. Mind me.", "Nobody ever asks for help.", "A prickly business. Worth it."],
    // Apples come down one after another and land on his back.
    parts: () => [-14, -6, 2].map((x, i): Part => ({ k: "apple", ...APPLE, x, y: 27, vars: { "--dx": `${x * -1}px`, "--dy": `-${44 + i * 10}px` }, a: [fall(0.12 + i * 0.22, 0.14)] })),
  },
  {
    name: "stuffing", ms: 4400, by: ["scarecrow"], pose: "sway",
    hello: ["Bit thin around the middle.", "Straw's coming out again.", "Needs restuffing. Hold this."],
    done: ["Plumped. Handsome.", "Back to full strength.", "Never lose your head. Or hay.", "Stuffed. Not for dinner.", "Straight as a post."],
    // Straw comes out of his sleeves and a heap grows at his feet.
    parts: () => [
      { k: "heap", ...HEAP, x: 22, y: 0, a: [grow(0.1, 0.5)] },
      ...[0, 1, 2].map((i) => lob("straw", STRAW, 4, 21, 14 + i * 8, -20 - i * 6, 0.12 + i * 0.2, 0.5, 21)),
      ...sparks(0.82, [[12, 24], [44, 22]]),
    ],
  },
  {
    name: "robin", ms: 4200, by: ["scarecrow"], pose: "still",
    hello: ["A friend dropped in.", "Shh. She's nesting.", "Not a scare in the field."],
    done: ["She sings better than me.", "Birds like me. Weird.", "No crows. Just company.", "She's saved me a worm.", "Best hat I've had."],
    // A robin settles on his shoulder and sings.
    parts: () => [
      { k: "robin", ...ROBIN, x: 4, y: 33, vars: { "--dx": "50px", "--dy": "-80px" }, a: [fall(0.1, 0.22, "ease-out")] },
      ...notes(14, 40, 0.4),
    ],
  },
  {
    name: "kite", ms: 4400, pose: "still",
    hello: ["Breezy enough for a kite.", "Wind's up. So's this.", "Hold my string."],
    done: ["Up and up and up.", "Look at it go.", "It's tugging me. Good tug.", "Reel it in. Reluctantly.", "A kite day. A proper one."],
    // A kite goes up with a bow tail.
    parts: () => [
      { k: "kite", ...KITE, x: 18, y: 12, vars: { "--dx": "50px", "--dy": "-140px" }, a: [pop(0.04), fly(0.06, 0.4, "ease-out")] },
      ...sparks(0.7, [[12, 30], [50, 26]]),
    ],
  },
  {
    name: "harvest moon", ms: 4600, pose: "still",
    hello: ["It's a big one tonight.", "Hang the harvest moon.", "Sky wants a lantern."],
    done: ["Orange as a pumpkin.", "Moon's up. Day's done.", "Hung it a bit low.", "Lovely, isn't it?", "Now the whole field glows."],
    // Up it goes, round and orange, and the stars come out.
    parts: () => [
      { k: "moon", ...MOON, x: 26, y: 0, vars: { "--dy": "calc(min(210px, 50vh) * -1)" }, a: [pop(0.04), fly(0.08, 0.4, "ease-out")] },
      ...([[4, 12], [62, -8], [48, 30]] as const).map(([x, y], i): Part => ({ k: "spark", ...SPARK, x, y: `calc(min(210px, 50vh) + ${y}px)`, a: [twinkle(0.5, 0.8, i * 0.25)] })),
    ],
  },
  {
    name: "preserves", ms: 4200,
    hello: ["Jam jars. Labelled. Almost.", "A shelf of summer.", "Putting a bit by for winter."],
    done: ["Plum, apple, plum. More plum.", "Winter's sorted. Spread thick.", "Good pickle, that.", "Jar-dropping. Not today.", "Jam-packed shelf."],
    // A shelf, and jars lined up on it one after another.
    parts: () => [
      { k: "shelf", x: 18, y: 12, w: 54, h: 3, fill: DYE.n, a: [reach(0, 0.14, 6)] },
      ...[0, 1, 2, 3].map((i): Part => ({ k: "jar", ...dyed(JAR, "R", ["R", "P", "O", "V"][i]), x: 21 + i * 12, y: 15, a: [pop(0.24 + i * 0.14)] })),
      ...sparks(0.84, [[10, 34], [66, 30]]),
    ],
  },
  {
    name: "sunflower", ms: 4400,
    hello: ["Last sunflower of the year.", "She's taller than me now.", "Look up. Keep looking."],
    done: ["Following the sun. Like me.", "Seeds for the birds. And me.", "A real bloomer.", "Big smile on that one.", "Still smiling in October."],
    // A stalk rises and the head turns up on top.
    parts: () => [
      { k: "stem", ...column("G", 14), x: 26, y: 0, a: [rise(0, 0.4, 14)] },
      { k: "head", ...SUNFLOWER, x: 20, y: 42, a: [pop(0.42), grow(0.42, 0.1)] },
      ...sparks(0.7, [[8, 40], [56, 44]]),
    ],
  },
  {
    name: "puddle", ms: 3800, pose: "hop", share: 2,
    hello: ["Wellies on. It's puddle time.", "Rain's gone. Puddles stayed.", "Don't tell me it's deep."],
    done: ["Splish. Splash. Soaked.", "Best puddle of the year.", "Deeper than it looked.", "Dry? Not remotely.", "Worth every squelch."],
    // A puddle, and splashes thrown up.
    parts: () => [
      { k: "puddle", ...PUDDLE, x: 20, y: 0, a: [pop(0.04)] },
      ...[0, 1, 2, 3, 4].map((i) => lob("splash", DROP, 28, 3, (i - 2) * 8, -22 - (i % 2) * 8, 0.2 + i * 0.1, 0.5, 3)),
    ],
  },
  {
    name: "bunting", ms: 4400,
    hello: ["Harvest festival's coming.", "Bunting up. Level? Nearly.", "Hold the other end."],
    done: ["Very festive. Very flappy.", "Straighter than last year.", "Party in the barn!", "Flags, flags, flags.", "Now it looks like a do."],
    // Two posts, a string between them, and the flags hang one after another.
    parts: () => [
      { k: "post", ...column("N", 12), x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...column("N", 12), x: 86, y: 0, a: [rise(0.04, 0.12)] },
      { k: "string", x: 23, y: 33, w: 63, h: 3, fill: DYE.A, a: [reach(0.14, 0.14, 7)] },
      ...[0, 1, 2, 3, 4].map((i): Part => ({ k: "flag", ...dyed(FLAG, "R", ["R", "O", "Y", "G", "B"][i]), x: 27 + i * 12, y: 26, a: [pop(0.32 + i * 0.1)] })),
      ...sparks(0.84, [[12, 42], [92, 40], [52, 46]]),
    ],
  },
];

// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["rake", "wheelbarrow", "apples", "kite"], hello: ["Off to the fields with you!", "Harvest's begun. Go on!", "Wellies on. Away you go!"] },
  done: { jobs: ["pie", "hay bale", "hot cider", "preserves"], hello: ["A bumper crop! Well done!", "Harvest home!", "That's a job well reaped!"] },
  failed: { jobs: ["puddle", "nap", "leaf pile"], hello: ["Never mind. Next year's crop.", "A bad apple. It happens.", "Rain on the harvest. Chin up."] },
  merged: { jobs: ["bunting", "harvest moon", "geese", "bonfire"], hello: ["Brought it all in. Hurrah!", "Harvest festival time!", "Safely gathered in!"] },
};
// When you click one.
const POKES = ["Careful, I'm full of straw!", "That tickles my whiskers.", "Shh, I'm hiding acorns.", "Pricked you? Told you.", "Leaf me alone! Ha."];

export const CRITTERS: Cast = { id: "critters", event: "camp:critter", looks: [SQUIRREL, HEDGEHOG, SCARECROW], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };
