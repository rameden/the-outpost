// Spring's visitors: a bunny, a duckling and a bee, here to tend the garden. Who they are, what
// they say, and the odd jobs they do.
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { INK, burst, drift, dyed, fall, floats, fly, gone, grow, juggle, list, lob, nap, notes, pop, rise, reach, sparks, sweep, swing, throws, twinkle } from "./moves.ts";
import type { Cast, Drawing, Job, Look, Paint, Part } from "./visit.ts";

// ---------- Who comes ----------
// Each is drawn as the elves and dwarves are: nine rows of head and body, and two frames for its legs.

const legs = (body: readonly string[], a: readonly [string, string], b: readonly [string, string]): Look["frames"] => [[...body, ...a], [...body, ...b]];

// A bunny: long ears with pink in them, a pink nose, and green dungarees with one yellow button.
const BUNNY_BODY = [
  ".WW...WW.",
  ".WP...PW.",
  ".WP...PW.",
  "..WWWWW..",
  ".WKWWWKW.",
  ".WWWPWWW.",
  "..WWWWW..",
  ".WGGGGGW.",
  "..GGYGG..",
];
export const BUNNY: Look = { // (Spring's petal pile, scenes/spring/pack.ts, draws them as one)
  name: "bunny",
  frames: legs(BUNNY_BODY, ["..WW.WW..", ".WW...WW."], ["...W.W...", "..WW.WW.."]),
  paint: { W: "#efe6dc", P: "#f4a3b8", K: "#2a2118", G: "#4f9a4a", Y: "#ffd84a" },
};

// A duckling: a green sprout on its head, a round yellow body, an orange beak, and orange feet.
const DUCK_BODY = [
  "....G....",
  "...YYY...",
  "..YYYYY..",
  "..YKYYY..",
  "..YYYOOO.",
  "...YYYO..",
  "..YYYYY..",
  ".YYyYYYY.",
  ".YyyyyYY.",
];
const DUCKLING: Look = {
  name: "duckling",
  frames: legs(DUCK_BODY, ["..OO.OO..", ".OO...OO."], ["...O.O...", "..OO.OO.."]),
  paint: { G: "#4f9a4a", Y: "#ffd84a", y: "#e0b02a", K: "#2a2118", O: "#f08a1c" },
};

// A bumblebee: feelers, a black and yellow stripe or two, wings out either side, and no feet to put down.
const BEE_BODY = [
  ".K.....K.",
  "..K...K..",
  "..YYYYY..",
  ".YKYYYKY.",
  "..YYPYY..",
  "LKKKKKKKL",
  "LYYYYYYYL",
  ".KKKKKKK.",
  "..YYYYY..",
];
const BEE: Look = {
  name: "bee", floats: true,
  frames: legs(BEE_BODY, ["..K.K.K..", "..K...K.."], ["...K.K...", ".K.....K."]),
  paint: { K: "#2a2118", Y: "#ffd84a", P: "#e0407a", L: "#a9dcf5" },
};

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Happy spring!", "Spring has sprung. Hi!", "Morning! Dew's still on.", "Mind the seedlings.", "Is this the garden? Lovely.",
  "I was told there'd be tulips.", "Good soil, good day.", "Hop in. The weather's fine.", "Just popping up to say hi.", "Bit of April in the air.",
  "Smells like fresh grass.", "Any eggs round here?", "Don't mind me. Gardening.", "Is it showers or sunshine?", "Everything's coming up daisies.",
  "Excuse me. Weeds to see.", "A fine day for digging.", "The birds are at it again.", "I brought my own sunshine.", "Come on, the lawn's waking up.",
  "Pardon the mud.", "Shh. The crocuses are up.", "Nice patch you have.", "Hello! Spring cleaning.", "Wonderful weather for ducks.",
  "Is that a worm? Hello, worm.", "Spring is in the air. Achoo.", "Buds are budding. So am I.", "Mind the tulips, thanks.", "I'm only here for the blossom.",
  "Did somebody say seeds?", "Pollen count: lovely.", "April showers? I'm ready.", "A garden needs a wanderer.", "Just in time for lunch. Clover.",
  "Hello, hello, hello.", "Spring forward. Always forward.", "Anything need watering?", "The sun's out. So are we.", "Daffodils! Hurrah!",
  "Fresh start. Fresh grass.", "I'm here to help. Roughly.", "Dig it. Dig it a lot.", "Smell that? Rain's coming.", "Blossoms on the breeze.",
  "Nothing like a muddy paw.", "Have you met the compost?", "Winter's over. Told you so.", "Hope you've saved me a patch.", "I don't do much. I just bloom.",
  "Hello, seedlings!", "Don't step on the sprouts.", "A little rain, a lot of green.", "Time to get my hands dirty.", "I'd shake hands, but... soil.",
  "A good day for a nap. After.", "Worms are up, birds are up.", "Look. Buds on the hedge.", "The robin sent me.", "Something's growing. Me, maybe.",
  "Come one, come all. Spring!", "The pond's thawed. Hooray.", "Please. Mind the nest.", "I smell clover and mischief.", "Here to tend the garden.",
  "Lovely day for a wander.", "Greetings from the greenhouse.", "Bring on the blossoms.", "The soil's just right.", "Have you seen my trowel?",
  "Petals on the wind, hello.", "Is it warm? It's warm.", "Did I miss the cherry blossom?",
] as const;

// ---------- The drawings ----------

// The paintbox, with a few more for spring: Q and q a pale green and its shade, H and h blossom
// pink, U and u lavender, C cream.
const DYE: Paint = { ...INK, Q: "#b9e6a3", q: "#8fd07a", H: "#ffb6d0", h: "#e88aae", U: "#c9b3f0", u: "#9a82d0", C: "#ffe9a8" };
const d = (...rows: string[]): Drawing => ({ rows, paint: DYE });

const MOUND = d(".NNN.", "NNNNN");
const SPROUT = d("G.G", ".G.", ".G.");
const FLOWER = (c: string) => dyed(d(".X.", "XYX", ".X.", ".G.", ".G."), "X", c);
const TULIP = (c: string) => dyed(d("X.X.X", "XXXXX", ".XXX.", "..G..", "..G..", ".GG.."), "X", c);
const DAISY = d("..W..", "WWYWW", "..W..", "..G..", ".GG..");
const EGG = (c: string) => dyed(d(".X.", "XXX", "XXX", ".X."), "X", c);
const EGG_PAINTED = d(".P.", "PYP", "VVV", ".V.");
const BIG_EGG = d(".WWW.", "WWWWW", "WWWWW", "WWWWW", "WWWWW", "WWWWW", ".WWW.");
const BIG_EGG_PAINTED = d(".PPP.", "PPPPP", "YYYYY", "VVVVV", "YYYYY", "PPPPP", ".PPP.");
const SEED_PACKET = d("RRRRR", "RWWWR", "RWGWR", "RWWWR", "RRRRR");
const CAN = d("...bb...", "B..b..B.", "BBBBBBB.", "BBBBBBBB", "BBBBBBB.", "bbbbbbb.");
const DROP = d("M", "M");
const BRUSH = d("P", "N", "N", "N");
const BOUQUET = d("R.P.V", ".RPV.", "..G..", "..G..");
const KITE = d("..R..", ".RYR.", "RYYYR", ".RYR.", "..R..");
const KITE_TAIL = d("P", ".", "Y", ".", "B", ".", "P");
const PUDDLE = d(".MMMMMM.", "MLLLLLLM");
const SPLASH = d(".M.", "M.M", ".M.");
const BUTTERFLY = (c: string) => dyed(d("X.X", "XKX", "X.X"), "X", c);
const NET = d(".WWW.", "W...W", "W...W", ".WWW.", "..N..", "..N..", "..N..");
const HOUSE = d("..R..", ".RRR.", "RRRRR", "NNNNN", "NNKNN", "NNNNN");
const BIRD = d(".BB.", "BBBO", ".BB.");
const BARROW = d(".GGGGG...", "BBBBBBBB.", ".BBBBBB..", "..BBBB...", "....KKN..");
const CARROT = d("G.G", ".G.", "OOO", "OOO", ".O.", ".O.");
const UMBRELLA = d("..RRRRR..", ".RRWRRRR.", "RRRRRRRRR", "....N....", "....N....", "....N....");
const NEST = d(".NNNNN.", "NnnnnnN", ".NNNNN.");
const CHICK = d(".YYY.", "YKYYO", "YYYY.", ".O.O.");
const SHELL = d("W.W.W", "WWWWW");
const POND = d(".MMMMMMMM.", "MLLLLLLLLM", ".MMMMMMMM.");
const RIPPLE = d(".M.", "M.M");
const SCARECROW = d("..NNN..", ".NNNNN.", "..nKn..", "RRRRRRR", ".RRRRR.", "..BBB..", "..BBB..", "...N...", "...N...", "...N...");
const CROW = d("KK.", "KKK", ".O.");
const TROWEL = d("S", "N", "N");
const BUBBLE = d(".M.", "M.M", ".M.");
const WAND = d(".M.", "M.M", ".M.", "..N", "..N");
const RAINBOW = d(
  "....RRRRRRR....",
  "..RROOOOOOORR..",
  ".RROOYYYYYOORR.",
  "RROOYY...YYOORR",
  "ROOYY.....YYOOR",
  "RRO.........ORR",
);
const BLANKET = d("RWRWRWRWRWR", "WRWRWRWRWRW");
const BASKET = d(".NNN.", "NNNNN", "NnNnN");
const APPLE = d("g", "R");
const ANT = d("KK");
const PETALS = d("..H..", ".HhH.", "HhHhH");
const SEED_BALL = d(".N.", "NNN", ".N.");
const SEED_MARK = d("R.Y.P", "GGGGG");

// ---------- What they do ----------

const JOBS: Job[] = [
  {
    name: "seeds", ms: 3800, pose: "still",
    hello: ["Seeds in, soil over.", "One for the robin, one to sow.", "Plant now, thank me in June."],
    done: ["Sleep tight, little seeds.", "Now we wait. Not my strong suit.", "Rows straight. Mostly.", "Pat, pat. Good night, seeds.", "Come up soon, please."],
    held: () => [{ k: "held-packet", ...SEED_PACKET, x: 18, y: 6, on: ["in", "hello", "work"], busy: swing(0.4) }],
    // Three little mounds, and a sprout out of each.
    parts: () => [0, 1, 2].flatMap((i): Part[] => [
      { k: "mound", ...MOUND, x: 30 + i * 18, y: 0, a: [pop(0.1 + i * 0.2)] },
      { k: "sprout", ...SPROUT, x: 32 + i * 18, y: 6, a: [grow(0.3 + i * 0.2, 0.2)] },
    ]),
  },
  {
    name: "water", ms: 4000, pose: "still",
    hello: ["Thirsty plants, I see.", "Watering can, reporting.", "Rain on demand."],
    done: ["Drink up, everyone.", "Perfectly damp. Not soggy.", "I got the flowers. And my feet.", "Watering done. Watching starts.", "Glug. That's a good can."],
    held: () => [{ k: "held-can", ...CAN, x: 19, y: 10, busy: swing(0.5) }],
    // Drops fall from the spout onto a flower, which comes up.
    parts: () => [
      ...[0, 1, 2, 3].map((i): Part => ({ k: "drop", ...DROP, x: 38 + (i % 2) * 4, y: 8, vars: { "--dy": "-26px" }, a: [fall(0.14 + i * 0.1, 0.1, "ease-in"), gone(0.24 + i * 0.1)] })),
      { k: "flower", ...FLOWER("P"), x: 38, y: 0, a: [grow(0.4, 0.3)] },
      ...sparks(0.7, [[34, 30], [48, 24]]),
    ],
  },
  {
    name: "eggs", ms: 4200, pose: "still", by: ["bunny"],
    hello: ["Don't peek. I'm hiding things.", "Eggs everywhere. Don't tell.", "Close your eyes. Count to ten."],
    done: ["Hidden. Good luck finding them.", "One's under the fern. Hint.", "I forgot where I put one.", "Find them all for a prize.", "Egg-cellent hiding, if I may."],
    held: () => [{ k: "held-basket", ...BASKET, x: 20, y: 6, on: ["in", "hello", "work"] }],
    // Eggs lobbed out in turn, to land somewhere along the floor.
    parts: () => ([["R", 30], ["B", 46], ["Y", 62], ["P", 78]] as const).map(([c, x], i) => lob("egg", EGG(c), 22, 12, x - 22, -26, 0.12 + i * 0.18, 0.5, 12)),
  },
  {
    name: "paint", ms: 4000, pose: "still",
    hello: ["A little paint, a lot of egg.", "Holding still, egg. Please.", "Brush ready. Egg ready."],
    done: ["Eggs-traordinary, isn't it?", "Stripes. Dots. Both. Why not.", "Some paint made it onto the egg.", "Dry by teatime. Don't touch.", "A masterpiece. Shell-ebrated."],
    held: () => [{ k: "held-brush", ...BRUSH, x: 22, y: 10, busy: swing(0.3) }],
    // A plain egg, and the colours come up it a stripe at a time.
    parts: () => [
      { k: "egg-plain", ...BIG_EGG, x: 32, y: 0 },
      { k: "egg-painted", ...BIG_EGG_PAINTED, x: 32, y: 0, a: [rise(0.15, 0.6, 7)] },
      ...sparks(0.8, [[30, 28], [50, 20]]),
    ],
  },
  {
    name: "pick", ms: 3800, pose: "sway",
    hello: ["Just a few for the vase.", "Pick one, leave two.", "Flowers for somebody lucky."],
    done: ["A bunch for you. Take it.", "Smells like a good idea.", "They'll brighten any desk.", "Petals and all. Lovely.", "Left plenty for the bees."],
    // The flowers are there, and then they're in its hand.
    held: () => [{ k: "held-bouquet", ...BOUQUET, x: 20, y: 6, on: ["done", "out"] }],
    parts: () => ["R", "P", "V"].map((c, i): Part => ({ k: "flower", ...FLOWER(c), x: 32 + i * 12, y: 0, a: [grow(0.04 + i * 0.05, 0.12), gone(0.5 + i * 0.1)] })),
  },
  {
    name: "kite", ms: 4400, pose: "sway",
    hello: ["Wind's up. So's my kite.", "Hold the string. Hold it!", "Today's a kite day."],
    done: ["Up she goes. Higher, higher.", "It's tugging me. Rude.", "Look at it dance.", "Caught a good gust there.", "Lovely. Now to get it down."],
    // A string going up, and a kite dancing at the top of it.
    parts: () => [
      { k: "string", x: 30, y: 18, w: 1, h: 48, fill: INK.S, a: [rise(0.04, 0.2, 8)] },
      { k: "kite", ...KITE, x: 24, y: 66, a: [pop(0.2), swing(0.7, 0.2)] },
      { k: "kite-tail", ...KITE_TAIL, x: 29, y: 50, a: [pop(0.2), swing(0.5, 0.2)] },
    ],
  },
  {
    name: "puddle", ms: 3200, pose: "jump",
    hello: ["Puddle! My favourite.", "Don't mind if I do.", "Rain's left me a gift."],
    done: ["Splash! Worth it.", "Wet toes. Happy toes.", "Best puddle of the year.", "I'm a bit damp now.", "Again? Again."],
    parts: () => [
      { k: "puddle", ...PUDDLE, x: 30, y: 0 },
      { k: "ring", ...SPLASH, x: 36, y: 3, a: [burst(0.5, 0.25)] },
      ...[0, 1, 2].map((i) => lob("splash", d("M", "M"), 39, 5, (i - 1) * 12 + 6, -22 - i * 4, 0.5, 0.5, 0)).map((p): Part => ({ ...p, a: [...p.a ?? [], gone(0.8)] })),
    ],
  },
  {
    name: "net", ms: 4000, pose: "dance",
    hello: ["Butterflies about. Net ready.", "Gently now. They're shy.", "Just looking. Just looking."],
    done: ["Oh, they got away. Lovely.", "Caught a breeze. Let it go.", "Never catch them. That's the fun.", "Fluttered off. Good for them.", "Nearly! I'll get the next one."],
    held: () => [{ k: "held-net", ...NET, x: 22, y: 4, busy: swing(0.35) }],
    parts: () => floats("butterfly", [BUTTERFLY("V"), BUTTERFLY("O"), BUTTERFLY("P")], 40, 26, 0.1, 1.5, 16),
  },
  {
    name: "birdhouse", ms: 4400, pose: "still",
    hello: ["A little house for a little bird.", "Room to let. Sing for rent.", "Hammering. Tweet-ly."],
    done: ["Home sweet home. Nest for rent.", "Move-in ready. Bring seed.", "Door's the right size. Think.", "A bird with a view.", "Tenants incoming. I hope."],
    parts: () => [
      { k: "post", rows: Array<string>(8).fill("N"), paint: DYE, x: 38, y: 0, a: [rise(0.05, 0.25, 8)] },
      { k: "birdhouse", ...HOUSE, x: 33, y: 24, vars: { "--dy": "-30px" }, a: [fall(0.3, 0.15)] },
      { k: "bird", ...BIRD, x: 34, y: 45, a: [pop(0.76), "v-hop .5s ease-out calc(var(--work) * .8) 2"] },
      ...notes(40, 48, 0.8),
    ],
  },
  {
    name: "barrow", travel: { speed: 55, span: 190 }, pose: "still",
    hello: ["Wheelbarrow's loaded. Heavy-ho!", "Mind your toes. Barrow coming.", "Compost run. Don't ask."],
    done: ["Delivered. And it only wobbled.", "Tipped it out. All done.", "That's a load off my paws.", "Wheelie good effort.", "Barrow's empty. So's my tank."],
    held: () => [{ k: "held-barrow", ...BARROW, x: 26, y: 0, busy: swing(0.3), vars: { "--r": "-2deg", "--r2": "2deg" } }],
  },
  {
    name: "carrot", ms: 4000, pose: "still", by: ["bunny"],
    hello: ["I smell a carrot.", "Big one. I can tell.", "Pulling, pulling. Stand back."],
    done: ["Out it comes! Ooh, a beauty.", "Crunch. Worth the wait.", "Orange and proud.", "Dirt on the nose. Worth it.", "What's up, carrot?"],
    parts: () => [
      { k: "mound", ...MOUND, x: 30, y: 0 },
      { k: "carrot", ...CARROT, x: 31, y: 4, a: [gone(0.5)] },
      ...[0, 1, 2].map((i) => lob("dirt", d("N"), 34, 6, 6 + i * 6, -16 - i * 5, 0.5 + i * 0.04, 0.5, 6)),
      lob("carrot-out", CARROT, 31, 6, 14, -40, 0.52, 0.7, 0),
      ...sparks(0.84, [[44, 30], [56, 24]]),
    ],
  },
  {
    name: "shower", ms: 4000, pose: "still",
    hello: ["Rain's coming. Umbrella up.", "A shower. Lovely, lovely.", "Drip, drop. I'm prepared."],
    done: ["Dry as a bone. Mostly.", "The garden's loving this.", "Rain, rain, don't go away.", "Still smiling. Still dripping.", "April's best trick."],
    held: () => [{ k: "held-umbrella", ...UMBRELLA, x: -3, y: 30, on: ["hello", "work", "done"] }],
    // Rain, falling past and off it.
    parts: () => [-6, 4, 14, 26, 36, 48].map((x, i): Part => ({ k: "rain", ...DROP, x, y: 62, vars: { "--dx": "0px", "--dy": "50px" }, a: [drift(0.04, 0.7, i * 0.11)] })),
  },
  {
    name: "nest", ms: 4000, pose: "still",
    hello: ["Careful. Delicate work.", "A nest for the next generation.", "Twigs, moss, and patience."],
    done: ["Cosy as can be.", "Three eggs. Perfect.", "Lined with fluff. Posh.", "Don't disturb the mum.", "Nest, sweet nest."],
    parts: () => [
      { k: "nest", ...NEST, x: 30, y: 0, a: [grow(0.05, 0.3)] },
      ...[0, 1, 2].map((i): Part => ({ k: "egg", ...EGG("B"), x: 32 + i * 5, y: 4, a: [pop(0.4 + i * 0.15)] })),
      ...sparks(0.84, [[32, 26], [48, 20]]),
    ],
  },
  {
    name: "race", travel: { speed: 80, span: 210 }, pose: "hop",
    hello: ["On your marks. Hop!", "First one past the fence wins.", "I'm very fast. Allegedly."],
    done: ["I won! Nobody else entered.", "A close finish. With myself.", "Out of breath. Out of hops.", "Photo finish. It's blurry.", "Hop, skip and a victory."],
  },
  {
    name: "daisies", ms: 4000, pose: "sway",
    hello: ["Small stems, big plans.", "A chain for your neck. Hold on.", "Daisy by daisy."],
    done: ["There. A crown, even.", "Linked and lovely.", "Daisy-chain, complete.", "Wear it with pride.", "Loves me. Loves me not. Loves me."],
    // The chain: a daisy at a time along a green stem.
    parts: () => [
      { k: "stem", x: 28, y: 16, w: 54, h: 1, fill: INK.G, a: [reach(0.05, 0.7, 12)] },
      ...[0, 1, 2, 3, 4].map((i): Part => ({ k: "daisy", ...DAISY, x: 30 + i * 11, y: 14, a: [grow(0.1 + i * 0.13, 0.1)] })),
    ],
  },
  {
    name: "pollinate", ms: 4200, pose: "dance", by: ["bee"],
    hello: ["Buzz, buzz. Business time.", "Pollen run. Back soon.", "Bzzz. May I?"],
    done: ["Sweet work, if I say so.", "Pollen all over. Marvellous.", "Bee-autiful, isn't it?", "That's the buzz.", "Flowers love me. It's mutual."],
    parts: () => [
      ...([["V", 30], ["R", 44], ["O", 58]] as const).map(([c, x], i): Part => ({ k: "flower", ...FLOWER(c), x, y: 0, a: [grow(0.04 + i * 0.06, 0.12)] })),
      ...floats("pollen", [d("Y"), d("y"), d("Y")], 36, 18, 0.25, 1.4, 12),
      ...sparks(0.8, [[34, 30], [62, 28]]),
    ],
  },
  {
    name: "paddle", ms: 4000, pose: "sway", by: ["duckling"],
    hello: ["Pond's open. Quack-tastic.", "Paddling. Quack. Paddling.", "Duck? Yes. Water? Also yes."],
    done: ["Wet feet, warm heart.", "Quack! That's all I've got.", "Smooth as a duck's back.", "Ripples. Look at my ripples.", "Splashed an actual frog."],
    parts: () => [
      { k: "pond", ...POND, x: 26, y: 0, a: [reach(0.04, 0.2, 8)] },
      ...[0, 1, 2].map((i): Part => ({ k: "ripple", ...RIPPLE, x: 32 + i * 9, y: 4, a: [twinkle(0.2, 0.9, i * 0.3)] })),
    ],
  },
  {
    name: "scarecrow", ms: 4600, pose: "still",
    hello: ["Somebody has to stand guard.", "Scarecrow time. Hold still.", "Hat, shirt, and a good stick."],
    done: ["He's quite handsome, really.", "The crows are... unimpressed.", "Stands tall. Doesn't wobble.", "Straw in my fur now.", "One crow's already friends."],
    parts: () => [
      { k: "scarecrow", ...SCARECROW, x: 34, y: 0, a: [rise(0.08, 0.6, 10)] },
      { k: "crow", ...CROW, x: 38, y: 33, a: [pop(0.84), "v-hop .5s ease-out calc(var(--work) * .86) 2"] },
    ],
  },
  {
    name: "bulbs", ms: 4000, pose: "still",
    hello: ["Tulips, six inches deep.", "Pointy end up. Probably.", "Bulbs in. Hope goes in too."],
    done: ["Come spring, they'll thank me.", "Dirty paws, happy heart.", "Row of tulips. Pretty neat.", "Plant now, petals later.", "Now for the hard part: waiting."],
    held: () => [{ k: "held-trowel", ...TROWEL, x: 22, y: 8, busy: swing(0.35) }],
    parts: () => ["R", "P", "O"].flatMap((c, i): Part[] => [
      { k: "mound", ...MOUND, x: 30 + i * 14, y: 0, a: [pop(0.08 + i * 0.2)] },
      { k: "tulip", ...TULIP(c), x: 30 + i * 14, y: 4, a: [grow(0.2 + i * 0.2, 0.2)] },
    ]),
  },
  {
    name: "hatch", ms: 4200, pose: "still", by: ["duckling"],
    hello: ["Shh. Something's wiggling.", "Is it hatching? It's hatching!", "Crack, crack. Any minute."],
    done: ["Peep! Hello, you.", "Out of the shell, into the day.", "What a big world for a chick.", "Welcome to the garden!", "Eggs-actly on time."],
    // An egg that rocks, and then a chick in a broken shell.
    parts: () => [
      { k: "egg", ...BIG_EGG, x: 32, y: 0, a: [swing(0.3, 0.1), gone(0.5)] },
      { k: "shell", ...SHELL, x: 32, y: 0, a: [pop(0.5)] },
      { k: "chick", ...CHICK, x: 33, y: 6, a: [pop(0.52), "v-hop .4s ease-out calc(var(--work) * .6) 3"] },
      ...sparks(0.52, [[28, 24], [52, 22]]),
    ],
  },
  {
    name: "bubbles", ms: 4000, pose: "sway",
    hello: ["Bubbles are good for plants.", "Shh. I'm blowing something.", "Nothing like a bubble."],
    done: ["Pop. Pop. Pop.", "Floated off to the hedges.", "Each one a tiny rainbow.", "I caught one. It popped.", "Soap, water, wonder."],
    held: () => [{ k: "held-wand", ...WAND, x: 21, y: 12 }],
    parts: () => floats("bubble", [BUBBLE, dyed(BUBBLE, "M", "P"), dyed(BUBBLE, "M", "V"), BUBBLE], 30, 20, 0.1, 1.6, 14),
  },
  {
    name: "rainbow", ms: 4400, pose: "still",
    hello: ["Is that a rainbow? Wait for it.", "Sun and rain. Perfect.", "Look up. Look up!"],
    done: ["A whole one. Both ends.", "Pot of gold? Check the tulips.", "Red, yellow, green. And so on.", "Worth getting wet for.", "That's the best bit of spring."],
    parts: () => [
      { k: "rainbow", ...RAINBOW, x: 28, y: 0, a: [reach(0.1, 0.5, 15)] },
      ...sparks(0.7, [[26, 28], [76, 30], [50, 24]]),
    ],
  },
  {
    name: "picnic", ms: 4000, pose: "still",
    hello: ["Blanket's out. So's lunch.", "Picnic time. Clover sandwiches.", "Anyone for a snack?"],
    done: ["Crumbs for the ants. Fair.", "Best lunch of the year.", "Stuffed. Now for a lie-down.", "Jam sandwich. Success.", "Picnic, perfect, plus apples."],
    parts: () => [
      { k: "blanket", ...BLANKET, x: 30, y: 0, a: [reach(0.05, 0.3, 11)] },
      { k: "basket", ...BASKET, x: 34, y: 6, a: [pop(0.4)] },
      { k: "apple", ...APPLE, x: 46, y: 6, a: [pop(0.55)] },
      { k: "ant", ...ANT, x: 52, y: 2, vars: { "--dx": "-16px" }, a: [pop(0.7), fly(0.7, 0.25)] },
    ],
  },
  nap({
    hello: ["Forty winks in the sun.", "The grass is soft. I'm done.", "Just resting my eyes."],
    done: ["That was a good one.", "I dreamt of clover.", "Five more minutes? No. Okay.", "Refreshed. Nearly.", "Zzz... what? I'm up."],
  }, d("QQQQQ", "qqqqq")),
  juggle({
    hello: ["Three eggs. What could go wrong?", "Watch this. Don't blink.", "Carefully, carefully, carefully..."],
    done: ["Didn't drop one. Wow.", "Scrambled eggs, almost.", "Ta-da! Hard-boiled nerves.", "Eggs-cellent, if I may.", "Practice makes it less messy."],
  }, [EGG("R"), EGG("B"), EGG("Y")]),
  { ...sweep({
    hello: ["Spring cleaning. All of it.", "Petals everywhere. Lovely mess.", "Tidy the path, then the world."],
    done: ["Tidy. For a minute.", "A pile of petals. Pretty.", "Swish, swish, done.", "The path's clear. For now.", "More petals falling. Excellent."],
  }, PETALS), ground: true }, // (on the window's bottom edge: it sweeps Spring's petal pile back, scenes/spring/pack.ts)
  list("chores", {
    hello: ["Jobs for the garden today.", "Got a list. Got a pencil.", "Let's see what needs doing."],
    done: ["Everything's ticked. Almost.", "Another list done. Lovely.", "Sowing's done. Weeding's later.", "One tick left. Tomorrow's me.", "Checklists are pretty, too."],
  }, "tick"),
  throws("seedbomb", {
    hello: ["A seed ball? Stand back.", "Fling and flowers. That's the plan.", "This should grow into something."],
    done: ["Splat! Wildflowers soon.", "Aim high, bloom wide.", "Dirt on the wall. Flowers later.", "Thrown. Planted. Done.", "Garden guerrilla, reporting."],
  }, SEED_BALL, SEED_MARK),
];

// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["seeds", "kite", "race", "barrow"], hello: ["Off you go. Grow, grow, grow!", "Seeds are sown. Go on!", "And they're off!"] },
  done: { jobs: ["eggs", "rainbow", "pick", "daisies"], hello: ["In full bloom! Well done!", "Spring-tacular work!", "Some bunny did well today."] },
  failed: { jobs: ["shower", "puddle", "scarecrow"], hello: ["Oh dear. A bit of a wilt.", "Rain on that one. Chin up.", "Weeds got it. We'll replant."] },
  merged: { jobs: ["bulbs", "nest", "hatch"], hello: ["It's merged! Plant a tulip!", "Roots took! Lovely.", "Something new has hatched!"] },
};
// When you click one.
const POKES = ["Hey! I'm gardening here.", "Tickles! My whiskers!", "Oh, hello. Boop.", "Mind the petals!", "Poke it, don't pick it."];

export const BUNNIES: Cast = { id: "bunnies", event: "camp:bunny", looks: [BUNNY, DUCKLING, BEE], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };
